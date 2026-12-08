import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { afterEach, describe, expect, it } from 'vitest'
import { DigicamCamera, keepChoice, type DigicamExposure } from '../src/main/drivers/camera/digicam'
import { blend, faceToFocus, gainFor, loadGain, MAX_GAIN, meanBrightness, MIN_GAIN, saveGain } from '../src/main/liveBrightness'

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
    expect(blend(null, 3)).toBe(3)
    expect(blend(3, 5)).toBe(4)
  })

  it('DEC-041: focus on the biggest face, at the eyes; no face → null', () => {
    expect(faceToFocus([])).toBeNull()
    expect(faceToFocus([{ x: 0.1, y: 0.1, w: 0.1, h: 0.1 }, { x: 0.5, y: 0.2, w: 0.2, h: 0.3 }])).toEqual({ x: 0.6, y: 0.32 })
  })

  it('remembers the factor across restarts; a bad file = 1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lvb-'))
    tmp.push(dir)
    const f = join(dir, 'g.json')
    expect(loadGain(f)).toBe(1)
    saveGain(f, 1.8)
    expect(loadGain(f)).toBe(1.8)
    saveGain(f, 99)
    expect(loadGain(f)).toBe(1)
  })
})
