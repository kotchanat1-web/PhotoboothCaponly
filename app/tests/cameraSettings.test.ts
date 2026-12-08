import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { afterEach, describe, expect, it } from 'vitest'
import { DigicamCamera, keepChoice, type DigicamExposure } from '../src/main/drivers/camera/digicam'
import { faceToFocus, lightReport, meanBrightness } from '../src/main/liveBrightness'
import { LookStore, makeLook, matchCurve, usableLook } from '../src/main/liveLook'
import { advise, isoNumber, shutterSeconds, stopsNeeded } from '../src/main/exposureAdvice'
import { readExif, shutterText } from '../src/main/exif'
import { histogram, LookMapper, stopsFor } from '../src/renderer/src/toneMap'

const tmp: string[] = []
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true })
})

const NONE: DigicamExposure = { shutterspeed: '', aperture: '', iso: '', whitebalance: '' }

function digicam(reply: (cmd: string, p1: string, p2: string) => string, exposure: DigicamExposure = NONE) {
  const calls: string[] = []
  const fetchImpl = (async (input: string) => {
    const u = new URL(input)
    const cmd = u.searchParams.get('slc') ?? ''
    const p1 = u.searchParams.get('param1') ?? ''
    const p2 = u.searchParams.get('param2') ?? ''
    calls.push(`${cmd} ${p1} ${p2}`.trim())
    return new Response(reply(cmd, p1, p2))
  }) as unknown as typeof fetch
  const cam = new DigicamCamera({ baseUrl: 'http://x:5513', exposure: { ...exposure }, captureTimeoutMs: 1000, fetch: fetchImpl })
  return { cam, calls }
}

describe('DEC-039 camera settings from the event screen', () => {
  it('digicam: lists what the camera offers now; a setting it does not offer (not in M) is left out', async () => {
    const lists: Record<string, string> = { shutterspeed: '', aperture: '', iso: '100\n200\n400', whitebalance: 'Auto\nDaylight' }
    const now: Record<string, string> = { iso: '200', whitebalance: 'Auto' }
    const { cam } = digicam((cmd, p1) => (cmd === 'list' ? (lists[p1] ?? '') : (now[p1] ?? '')))
    expect((await cam.settings()).values).toEqual({
      iso: { value: '200', values: ['100', '200', '400'] },
      whitebalance: { value: 'Auto', values: ['Auto', 'Daylight'] }
    })
  })

  it('digicam: set → OK, or the camera says why', async () => {
    const { cam, calls } = digicam((cmd, _p1, p2) => (cmd === 'set' && p2 === '1/125' ? 'OK' : 'Wrong value'))
    await cam.setSetting('shutterspeed', '1/125')
    expect(calls).toContain('set shutterspeed 1/125')
    await expect(cam.setSetting('shutterspeed', '1/7')).rejects.toThrow('Wrong value')
  })

  it('a value fixed in local.json follows the choice, so the next round does not put the old one back', () => {
    const o = { exposure: { ...NONE, iso: '100' } }
    keepChoice(o, 'iso', '400')
    keepChoice(o, 'shutterspeed', '1/125') // not fixed in local.json: stays "leave the camera as it is"
    expect(o.exposure).toEqual({ ...NONE, iso: '400' })
  })
})

describe('DEC-040 live view as bright as the photo', () => {
  const grey = (v: number) => {
    const c = createCanvas(40, 30)
    const x = c.getContext('2d')
    x.fillStyle = `rgb(${v},${v},${v})`
    x.fillRect(0, 0, 40, 30)
    return c.toBuffer('image/jpeg')
  }

  it('measures a JPEG', async () => {
    expect(await meanBrightness(grey(60))).toBeCloseTo(60, 0)
  })

  it('DEC-041: focus on the biggest face, at the eyes; no face → null', () => {
    expect(faceToFocus([])).toBeNull()
    expect(faceToFocus([{ x: 0.1, y: 0.1, w: 0.1, h: 0.1 }, { x: 0.5, y: 0.2, w: 0.2, h: 0.3 }])).toEqual({ x: 0.6, y: 0.32 })
  })

})

describe('DEC-042 live view follows the settings; test shot', () => {


  it('test shot report: mean, % too bright, % too dark', async () => {
    const c = createCanvas(100, 100)
    const x = c.getContext('2d')
    x.fillStyle = '#fff'
    x.fillRect(0, 0, 100, 25) // a quarter blown out
    x.fillStyle = '#000'
    x.fillRect(0, 25, 100, 25) // a quarter black
    x.fillStyle = 'rgb(128,128,128)'
    x.fillRect(0, 50, 100, 50)
    const r = await lightReport(c.toBuffer('image/png'))
    expect(Math.abs(r.bright - 25)).toBeLessThan(2)
    expect(Math.abs(r.dark - 25)).toBeLessThan(2)
    expect(r.mean).toBeGreaterThan(110)
    expect(r.mean).toBeLessThan(140)
  })
})

/** a JPEG with only an EXIF block: shutter, F, ISO (little-endian TIFF) */
function jpegWithExif(t: [number, number], f: [number, number], iso: number): Buffer {
  const tiff = Buffer.alloc(120)
  tiff.write('II', 0, 'latin1')
  tiff.writeUInt16LE(42, 2)
  tiff.writeUInt32LE(8, 4)
  // IFD0 at 8: one entry, ExifIFD pointer → 26
  tiff.writeUInt16LE(1, 8)
  tiff.writeUInt16LE(0x8769, 10)
  tiff.writeUInt16LE(4, 12)
  tiff.writeUInt32LE(1, 14)
  tiff.writeUInt32LE(26, 18)
  tiff.writeUInt32LE(0, 22)
  // Exif IFD at 26: three entries, rationals at 70 and 78
  tiff.writeUInt16LE(3, 26)
  const entry = (i: number, tag: number, type: number, value: number) => {
    const o = 28 + i * 12
    tiff.writeUInt16LE(tag, o)
    tiff.writeUInt16LE(type, o + 2)
    tiff.writeUInt32LE(1, o + 4)
    if (type === 3) tiff.writeUInt16LE(value, o + 8)
    else tiff.writeUInt32LE(value, o + 8)
  }
  entry(0, 0x829a, 5, 70)
  entry(1, 0x829d, 5, 78)
  entry(2, 0x8827, 3, iso)
  tiff.writeUInt32LE(0, 64)
  tiff.writeUInt32LE(t[0], 70)
  tiff.writeUInt32LE(t[1], 74)
  tiff.writeUInt32LE(f[0], 78)
  tiff.writeUInt32LE(f[1], 82)
  const app1 = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 0])
  head.writeUInt16BE(app1.length + 2, 4)
  return Buffer.concat([head, app1, Buffer.from([0xff, 0xd9])])
}

describe('DEC-043 what the camera really shot with; recommended settings; live view like the photo', () => {
  it('reads shutter, F and ISO from the photo; no EXIF → {}', () => {
    const e = readExif(jpegWithExif([1, 250], [35, 10], 5000))
    expect(e).toMatchObject({ exposureTime: 1 / 250, fNumber: 3.5, iso: 5000 })
    expect(shutterText(e.exposureTime!)).toBe('1/250')
    expect(shutterText(2)).toBe('2"')
    expect(readExif(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toEqual({})
    expect(readExif(Buffer.from('not a jpeg'))).toEqual({})
  })

  it('parses the values the camera offers', () => {
    expect(shutterSeconds('1/125')).toBeCloseTo(0.008)
    expect(shutterSeconds('2"')).toBe(2)
    expect(isoNumber('Hi 1')).toBe(12800)
    expect(isoNumber('Lo 1')).toBe(50)
    expect(stopsNeeded(70, 140)).toBe(2.2)
    expect(stopsNeeded(140, 140)).toBe(0)
    expect(stopsNeeded(0, 140)).toBe(6)
  })

  const SHUTTERS = ['1/30', '1/60', '1/125', '1/250', '1/500', '1/1000']
  const FS = ['3.5', '4', '5.6', '8', '11']
  const ISOS = ['100', '200', '400', '800', '1600', '3200', '6400']
  const cam = (t: string, f: string, iso: string, enabled = true) => ({
    shutterspeed: { value: t, values: SHUTTERS, enabled },
    aperture: { value: f, values: FS, enabled },
    iso: { value: iso, values: ISOS }
  })

  it('too dark: gives the light, lowest ISO first, not slower than 1/125 when it need not', () => {
    const a = advise(cam('1/250', '8', '100'), 2)!
    expect(Math.abs(a.stops - 2)).toBeLessThan(0.4)
    const t = shutterSeconds(a.change.shutterspeed ?? '1/250')!
    expect(t).toBeLessThanOrEqual(1 / 125 + 1e-9)
  })

  it('too bright: lowers ISO before anything else', () => {
    const a = advise(cam('1/125', '5.6', '1600'), -2)!
    expect(a.change).toEqual({ iso: '400' })
  })

  it('what the photo was really shot with counts over what is set (EXIF ISO 5000, not 100)', () => {
    // the camera said ISO 100 but shot at 5000 (Auto ISO): 1 stop too bright from 5000, not from 100
    const a = advise(cam('1/125', '5.6', '100'), -1, { iso: 5000 })!
    expect(isoNumber(a.change.iso!)).toBeGreaterThanOrEqual(400)
    expect(Math.abs(a.stops + 1)).toBeLessThan(0.4)
  })

  it('shutter and F locked (camera not in M): only ISO moves; nothing left to move → null', () => {
    const a = advise(cam('1/125', '5.6', '400', false), 1)!
    expect(Object.keys(a.change)).toEqual(['iso'])
    expect(advise(cam('1/125', '5.6', '6400', false), 3)).toBeNull()
  })

  it('ISO the camera ignores counts at what it really shot (seen on a D7100: set 400, shot 5000)', () => {
    const s = { ...cam('1/250', '5.6', '400'), iso: { value: '400', values: ISOS, enabled: false } }
    const a = advise(s, 2, { t: 1 / 250, f: 5.6, iso: 5000 })!
    expect(a.change.iso).toBeUndefined()
    expect(Math.abs(a.stops - 2)).toBeLessThan(0.4)
  })

  const frame = (v: number) => {
    const px = new Uint8ClampedArray(64 * 4)
    for (let i = 0; i < px.length; i += 4) px[i] = px[i + 1] = px[i + 2] = (i / 4) % 3 === 0 ? v : v / 2
    return px
  }

  it('stops of light: brings a frame to a brightness, highlights clipping', () => {
    expect(stopsFor(histogram(frame(200), 1), 60)).toBeLessThan(-2)
    expect(stopsFor(histogram(frame(40), 1), 150)).toBeGreaterThan(0)
  })
})

describe('DEC-044 the live view looks like the last photo', () => {
  const pic = (draw: (x: ReturnType<ReturnType<typeof createCanvas>['getContext']>) => void) => {
    const c = createCanvas(80, 60)
    const x = c.getContext('2d')
    draw(x)
    return c.toBuffer('image/png')
  }
  // the same scene: a dark and a light half; the live view is dull and warm, the photo bright and neutral
  const live = pic((x) => {
    x.fillStyle = 'rgb(60,50,40)'
    x.fillRect(0, 0, 40, 60)
    x.fillStyle = 'rgb(120,100,80)'
    x.fillRect(40, 0, 40, 60)
  })
  const photo = pic((x) => {
    x.fillStyle = 'rgb(70,70,70)'
    x.fillRect(0, 0, 40, 60)
    x.fillStyle = 'rgb(230,230,230)'
    x.fillRect(40, 0, 40, 60)
  })

  it('curves turn the live view frame into the photo (brightness, contrast, colour)', async () => {
    const look = (await makeLook(live, photo))!
    expect(look.liveMean).toBeGreaterThan(40)
    const [r, g, b] = look.curves as [number[], number[], number[]]
    expect(Math.abs(r[60]! - 70)).toBeLessThan(6)
    expect(Math.abs(r[120]! - 230)).toBeLessThan(6)
    expect(Math.abs(b[40]! - 70)).toBeLessThan(6)
    expect(Math.abs(b[80]! - 230)).toBeLessThan(6)
    expect(Math.abs(g[100]! - 230)).toBeLessThan(6)
    // never darker for a lighter value
    for (const c of look.curves) for (let v = 1; v < 256; v++) expect(c[v]!).toBeGreaterThanOrEqual(c[v - 1]!)
  })

  it('a flat picture onto itself = no change; a black frame says nothing', async () => {
    const h = new Float64Array(256).fill(1)
    const c = matchCurve(h, h)
    for (let v = 0; v < 256; v++) expect(Math.abs(c[v]! - v)).toBeLessThanOrEqual(1)
    const black = pic((x) => x.fillRect(0, 0, 80, 60))
    expect(await makeLook(black, photo)).toBeNull()
  })

  it('the screen applies it; a live view that brightened itself is brought back first', async () => {
    const look = (await makeLook(live, photo))!
    const frameOf = (k: number) => {
      const px = new Uint8ClampedArray(64 * 4)
      for (let i = 0; i < px.length; i += 4) {
        const light = (i / 4) % 2 === 1
        ;[px[i], px[i + 1], px[i + 2], px[i + 3]] = light ? [120 * k, 100 * k, 80 * k, 255] : [60 * k, 50 * k, 40 * k, 255]
      }
      return px
    }
    for (const k of [1, 1.6]) {
      const px = frameOf(k)
      const m = new LookMapper(1)
      m.apply(px, look)
      // the light half comes out about like the photo, the dark half dark
      expect(Math.abs(px[4]! - 230)).toBeLessThan(25)
      expect(px[0]!).toBeLessThan(130)
    }
    const px = frameOf(1)
    new LookMapper(1).apply(px, null)
    expect(px[0]).toBe(60)
  })

  it('remembers the look and the switch across restarts; a bad file = nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'look-'))
    tmp.push(dir)
    const f = join(dir, 'l.json')
    const seen: unknown[] = []
    const a = new LookStore(f, (l, on) => seen.push([l, on]))
    expect(a.shown).toBeNull()
    a.set((await makeLook(live, photo))!)
    expect(new LookStore(f).shown?.curves.length).toBe(3)
    a.setSimulate(false)
    expect(new LookStore(f).shown).toBeNull()
    expect(new LookStore(f).look).not.toBeNull()
    expect(seen.length).toBe(2)
    writeFileSync(f, '{"look":{"curves":[1]},"simulate":7}')
    const bad = new LookStore(f)
    expect(bad.look).toBeNull()
    expect(bad.simulate).toBe(true)
  })
})

describe('DEC-044 fix: a look from a nearly black live frame is never used', () => {
  it('the look the D7100 left after the aperture changed (live mean 16, everything pushed to white)', () => {
    const ramp = (to: number[]) => Array.from({ length: 256 }, (_, v) => Math.min(255, Math.round(to[0]! + (v * (to[1]! - to[0]!)) / 32)))
    const broken = { liveMean: 16.1, curves: [ramp([20, 236]), ramp([41, 252]), ramp([108, 255])] }
    expect(usableLook(broken)).toBe(false)
    expect(usableLook({ ...broken, liveMean: 250 })).toBe(false) // a white frame says nothing either
    const gentle = Array.from({ length: 256 }, (_, v) => Math.min(255, Math.round(v * 1.3)))
    expect(usableLook({ liveMean: 110, curves: [gentle, gentle, gentle] })).toBe(true)
  })
})
