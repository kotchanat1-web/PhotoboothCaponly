import { describe, expect, it } from 'vitest'
import { keptPart } from '../src/shared/guide'

// DEC-051: the guide shows the part of the live view that the print keeps (centred, frame fills the slot)
describe('keptPart', () => {
  it('keeps a centred column for a portrait slot in a wide frame', () => {
    const k = keptPart(640, 360, 2 / 3)
    expect(k).toEqual({ x: 200, y: 0, w: 240, h: 360 })
  })
  it('keeps a centred band for a wide slot in a taller frame', () => {
    const k = keptPart(600, 600, 2)
    expect(k).toEqual({ x: 0, y: 150, w: 600, h: 300 })
  })
  it('keeps the whole frame when the shapes match', () => {
    expect(keptPart(640, 360, 16 / 9)).toEqual({ x: 0, y: 0, w: 640, h: 360 })
  })
})
