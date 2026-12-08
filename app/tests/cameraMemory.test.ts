import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CameraMemory } from '../src/main/cameraMemory'
import type { CameraSettings } from '../src/shared/types'

const file = () => join(mkdtempSync(join(tmpdir(), 'cam-')), 'camera-settings.json')
const cam = (o: Record<string, string>, extra: Partial<Record<string, { enabled?: boolean; values?: string[] }>> = {}): CameraSettings =>
  Object.fromEntries(
    Object.entries(o).map(([k, value]) => [k, { value, values: extra[k]?.values ?? ['1/60', '1/125', '1/250', '4', '5.6', '8', '100', '400', 'Auto', 'Flash', value], enabled: extra[k]?.enabled }])
  ) as CameraSettings

describe('DEC-048: camera settings of last time', () => {
  it('what the operator set is kept in a file and planned back, aperture first', () => {
    const f = file()
    const a = new CameraMemory(f)
    a.remember('shutterspeed', '1/125')
    a.remember('aperture', '5.6')
    a.remember('bogus', 'x')
    expect(JSON.parse(readFileSync(f, 'utf8')).values).toEqual({ shutterspeed: '1/125', aperture: '5.6' })
    const b = new CameraMemory(f) // next start
    expect(b.plan(cam({ shutterspeed: '1/60', aperture: '8', iso: '100' }))).toEqual([
      ['aperture', '5.6'],
      ['shutterspeed', '1/125']
    ])
  })

  it('leaves alone what is already right, not offered, or locked (camera not in M)', () => {
    const m = new CameraMemory(file())
    m.remember('shutterspeed', '1/125')
    m.remember('aperture', '5.6')
    m.remember('whitebalance', 'Flash')
    expect(m.plan(cam({ shutterspeed: '1/125', aperture: '8', whitebalance: 'Auto' }, { aperture: { enabled: false }, whitebalance: { values: ['Auto'] } }))).toEqual([])
  })

  it('a value set on the camera body is learned once it stays put, but only after the start-up restore', () => {
    const m = new CameraMemory(file())
    m.remember('aperture', '5.6')
    const body = cam({ aperture: '8' })
    for (let i = 0; i < 5; i++) m.observe(body)
    expect(m.saved.aperture).toBe('5.6') // before the restore: not learned
    m.startLearning()
    m.observe(body)
    m.observe(cam({ aperture: '4' })) // a moment after a shot
    m.observe(body)
    m.observe(body)
    expect(m.saved.aperture).toBe('5.6')
    m.observe(body)
    expect(m.saved.aperture).toBe('8')
  })
})

describe('DEC-048: F written differently', () => {
  it('"8" from last time matches "8.0" on the camera', () => {
    const m = new CameraMemory(file())
    m.remember('aperture', '8')
    expect(m.plan(cam({ aperture: '5.6' }, { aperture: { values: ['5.6', '8.0'] } }))).toEqual([['aperture', '8.0']])
    expect(m.plan(cam({ aperture: '8.0' }, { aperture: { values: ['5.6', '8.0'] } }))).toEqual([])
  })
})

import { faceCrop } from '../src/main/edit/editor'
describe('DEC-046 fix: the edit preview shows the face up close', () => {
  it('head and shoulders around the face, inside the photo', () => {
    const c = faceCrop({ x: 0.45, y: 0.3, w: 0.1, h: 0.18 }, 6000, 3368)
    expect(c.x).toBeGreaterThanOrEqual(0)
    expect(c.y).toBeGreaterThanOrEqual(0)
    expect(c.x + c.w).toBeLessThanOrEqual(6000)
    expect(c.y + c.h).toBeLessThanOrEqual(3368)
    expect(c.w).toBeLessThan(6000 / 2) // much closer than the whole photo
    const edge = faceCrop({ x: 0.95, y: 0.9, w: 0.05, h: 0.1 }, 6000, 3368)
    expect(edge.x + edge.w).toBeLessThanOrEqual(6000)
    expect(edge.y + edge.h).toBeLessThanOrEqual(3368)
  })
})
