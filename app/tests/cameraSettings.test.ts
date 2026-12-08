import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { afterEach, describe, expect, it } from 'vitest'
import { DigicamCamera, keepChoice, type DigicamExposure } from '../src/main/drivers/camera/digicam'
import { exposureOf, faceToFocus, gainFor, LiveBrightness, lightReport, MAX_GAIN, meanBrightness, MIN_GAIN } from '../src/main/liveBrightness'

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

  it('measures a JPEG and gives photo / live view, kept within limits', async () => {
    expect(await meanBrightness(grey(60))).toBeCloseTo(60, 0)
    expect(gainFor(60, 120)).toBe(2)
    expect(gainFor(100, 50)).toBe(0.5)
    expect(gainFor(10, 250)).toBe(MAX_GAIN)
    expect(gainFor(250, 10)).toBe(MIN_GAIN)
    expect(gainFor(0, 120)).toBeNull() // black frame: says nothing
  })

  it('DEC-041: focus on the biggest face, at the eyes; no face → null', () => {
    expect(faceToFocus([])).toBeNull()
    expect(faceToFocus([{ x: 0.1, y: 0.1, w: 0.1, h: 0.1 }, { x: 0.5, y: 0.2, w: 0.2, h: 0.3 }])).toEqual({ x: 0.6, y: 0.32 })
  })

  it('remembers the factor and its exposure across restarts; a bad file = nothing measured', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lvb-'))
    tmp.push(dir)
    const f = join(dir, 'g.json')
    expect(new LiveBrightness(f).gain).toBe(1)
    new LiveBrightness(f).measured(1.8, 0.01)
    expect(new LiveBrightness(f).gain).toBe(1.8)
    writeFileSync(f, '{"gain":99}')
    expect(new LiveBrightness(f).gain).toBe(1)
  })
})

describe('DEC-042 live view follows the settings; test shot', () => {
  it('light let in = shutter × ISO / F²', () => {
    expect(exposureOf({ shutterspeed: '1/125', aperture: '8.0', iso: '100' })).toBeCloseTo((100 / 125) / 64, 6)
    expect(exposureOf({ shutterspeed: '2"', aperture: 'f/4', iso: '200' })).toBeCloseTo((2 * 200) / 16, 6)
    expect(exposureOf({ shutterspeed: '1/60', aperture: '4', iso: 'Hi 1' })).toBeCloseTo((12800 / 60) / 16, 6)
    expect(exposureOf({ shutterspeed: 'Bulb', aperture: '4', iso: '100' })).toBeNull()
    expect(exposureOf({ iso: '100' })).toBeNull()
  })

  it('one stop more light shows about 2^(1/2.2) brighter at once; the next photo measures again', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lvb-'))
    tmp.push(dir)
    const seen: number[] = []
    const lb = new LiveBrightness(join(dir, 'g.json'), (g) => seen.push(g))
    lb.measured(3, 0.01) // photo 3× brighter than live view at exposure 0.01
    expect(lb.gain).toBe(3)
    lb.exposureNow(0.02) // one stop more (e.g. 1/125 → 1/60)
    expect(lb.gain).toBeCloseTo(3 * 2 ** (1 / 2.2), 1)
    lb.exposureNow(0.0025) // two stops less than the photo
    expect(lb.gain).toBeCloseTo(3 * 0.25 ** (1 / 2.2), 1)
    // a photo says 1.5 at 0.0025: that is what counts from now on
    lb.measured(1.5, 0.0025)
    expect(lb.gain).toBe(1.5)
    expect(seen.length).toBe(4)
  })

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
