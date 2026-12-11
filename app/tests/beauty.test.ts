import { createCanvas } from '@napi-rs/canvas'
import { describe, expect, it } from 'vitest'
import { beautifyFace, polygonMask, scale, shapeShare, translate, turnOf, type Mesh } from '../src/main/edit/beauty'
import { LandmarkFinder } from '../src/main/edit/landmarks'
import { retouch } from '../src/main/edit/retouch'
import type { Pixels } from '../src/main/edit/pixels'

// DEC-057
const blank = (w: number, h: number, v = 200): Pixels => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(v) })
const at = (p: Pixels, x: number, y: number) => p.data[(y * p.width + x) * 4]!
const darkCount = (p: Pixels) => {
  let n = 0
  for (let i = 0; i < p.width * p.height; i++) if (p.data[i * 4]! < 100) n++
  return n
}
const noLog = { log: () => undefined }

describe('face warps', () => {
  it('translate pulls the picture toward the target, the edge of the circle stays', () => {
    const p = blank(100, 100)
    for (let y = 0; y < 100; y++) for (let x = 40; x < 44; x++) p.data.fill(0, (y * 100 + x) * 4, (y * 100 + x) * 4 + 3)
    translate(p, 42, 50, 48, 50, 20)
    expect(at(p, 47, 50)).toBeLessThan(100) // the dark line moved right in the middle
    expect(at(p, 41, 50)).toBeGreaterThan(100)
    expect(at(p, 41, 5)).toBeLessThan(100) // outside the circle: as it was
  })

  it('scale enlarges the middle of the circle', () => {
    const p = blank(60, 60)
    for (let y = 27; y < 33; y++) for (let x = 27; x < 33; x++) p.data.fill(0, (y * 60 + x) * 4, (y * 60 + x) * 4 + 3)
    const before = darkCount(p)
    scale(p, 30, 30, 20, 0.5)
    expect(darkCount(p)).toBeGreaterThan(before)
  })

  it('slim: neighbouring jaw points do not add up their moves (they tore the ears)', () => {
    const w = 400
    const p: Pixels = { width: w, height: w, data: new Uint8ClampedArray(w * w * 4) }
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) p.data[(y * w + x) * 4] = x * 0.5
    const before = p.data.slice()
    // face 200 wide around x = 200; the jaw points of each side close together, 100 from the middle
    const mesh: Mesh = Array.from({ length: 478 }, () => [200, 200])
    mesh[10] = [200, 80]
    mesh[152] = [200, 320]
    mesh[234] = [100, 180]
    mesh[454] = [300, 180]
    ;[93, 132, 58, 172, 136, 150].forEach((i, k) => (mesh[i] = [100, 200 + k * 12]))
    ;[323, 361, 288, 397, 365, 379].forEach((i, k) => (mesh[i] = [300, 200 + k * 12]))
    beautifyFace(p, mesh, { slim: 100, eyes: 0, makeup: 0, tone: 0 })
    let most = 0
    for (let i = 0; i < w * w; i++) most = Math.max(most, Math.abs(p.data[i * 4]! - before[i * 4]!))
    // at most one point's move: 7.5% of 100 px = 7.5 px = 3.75 in this red ramp (+ rounding)
    expect(most).toBeGreaterThan(2)
    expect(most).toBeLessThanOrEqual(5)
  })

  it('turned face: slim and eyes fade out (CHG-057)', () => {
    const turned = (deg: number): Mesh => {
      const m: Mesh = Array.from({ length: 478 }, () => [200, 200, 0])
      const r = (deg * Math.PI) / 180
      m[234] = [200 - 100 * Math.cos(r), 180, -100 * Math.sin(r)]
      m[454] = [200 + 100 * Math.cos(r), 180, 100 * Math.sin(r)]
      return m
    }
    expect(turnOf(turned(0))).toBeCloseTo(0)
    expect(turnOf(turned(-45))).toBeCloseTo(45)
    expect(shapeShare(turned(20))).toBe(1)
    expect(shapeShare(turned(45))).toBeCloseTo(0.5)
    expect(shapeShare(turned(70))).toBe(0)
    // no depth (older points): treated as looking at the camera
    expect(shapeShare(turned(70).map(([x, y]) => [x, y] as [number, number]))).toBe(1)
    // in profile nothing is moved
    const w = 400
    const p: Pixels = { width: w, height: w, data: new Uint8ClampedArray(w * w * 4) }
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) p.data[(y * w + x) * 4] = x * 0.5
    const before = p.data.slice()
    const m = turned(70)
    m[10] = [200, 80, 0]
    m[152] = [230, 320, 0]
    beautifyFace(p, m, { slim: 100, eyes: 100, makeup: 0, tone: 0 })
    expect(p.data).toEqual(before)
  })

  it('polygon mask: inside the first, outside the hole', () => {
    const sq = (c: number, r: number): [number, number][] => [[c - r, c - r], [c + r, c - r], [c + r, c + r], [c - r, c + r]]
    const m = polygonMask(100, 100, [sq(50, 20), sq(50, 5)], 0)!
    const v = (x: number, y: number) => m.alpha[(y - m.y0) * m.w + (x - m.x0)]
    expect(v(35, 50)).toBe(1)
    expect(v(50, 50)).toBe(0)
    const area = m.alpha.reduce((a, b) => a + b, 0)
    expect(area).toBeGreaterThan(40 * 40 - 10 * 10 - 120)
    expect(area).toBeLessThan(40 * 40 - 10 * 10 + 120)
  })

  it('nothing set or no full face: the pixels stay', () => {
    const p = blank(50, 50)
    const copy = p.data.slice()
    beautifyFace(p, [[10, 10]], { slim: 100, eyes: 100, makeup: 100, tone: 100 })
    const mesh: Mesh = Array.from({ length: 478 }, (_, i) => [5 + (i % 40), 5 + Math.floor(i / 40)])
    beautifyFace(p, mesh, { slim: 0, eyes: 0, makeup: 0, tone: 0 })
    expect(p.data).toEqual(copy)
  })
})

describe('pimple removal with face points (CHG-058)', () => {
  it('a box where no face was found (the back of a head) is left alone', async () => {
    const c = createCanvas(200, 200)
    const g = c.getContext('2d')
    g.fillStyle = 'rgb(220,180,160)'
    g.fillRect(0, 0, 200, 200)
    g.fillStyle = 'rgb(200,120,110)'
    g.beginPath()
    g.arc(100, 110, 3, 0, Math.PI * 2)
    g.fill()
    const before = g.getImageData(0, 0, 200, 200).data.slice()
    await retouch(c, [{ x: 50, y: 50, w: 100, h: 110 }], { smooth: 0, blemish: true }, [null])
    expect(g.getImageData(0, 0, 200, 200).data).toEqual(before)
  })
})

describe('smoothing stays on the faces (CHG-059)', () => {
  it('skin-coloured cloth far from the face keeps its texture', async () => {
    const c = createCanvas(400, 200)
    const g = c.getContext('2d')
    for (let y = 0; y < 200; y++) for (let x = 0; x < 400; x++) {
      const v = (x * 7 + y * 13) % 9
      g.fillStyle = `rgb(${215 + v},${175 + v},${155 + v})`
      g.fillRect(x, y, 1, 1)
    }
    const cloth = g.getImageData(300, 50, 80, 100).data.slice()
    const face = g.getImageData(60, 70, 40, 40).data.slice()
    await retouch(c, [{ x: 40, y: 50, w: 80, h: 90 }], { smooth: 100, blemish: false })
    expect(g.getImageData(300, 50, 80, 100).data).toEqual(cloth)
    expect(g.getImageData(60, 70, 40, 40).data).not.toEqual(face)
  })
})

describe('LandmarkFinder', () => {
  it('maps the points of each cut-out face back onto the whole photo, once per photo', async () => {
    let runs = 0
    // the face is in the middle of the cut-out; one point there must land on the middle of the face box
    const finder = new LandmarkFinder(async () => {
      runs++
      return Array.from({ length: 478 }, () => [0.5, 0.5] as [number, number])
    }, noLog)
    const img = createCanvas(400, 200)
    const faces = [{ x: 0.1, y: 0.2, w: 0.1, h: 0.2 }]
    const a = await finder.of('k', async () => img, faces)
    await finder.of('k', async () => img, faces)
    expect(runs).toBe(1)
    expect(a).toHaveLength(1)
    expect(a![0]![0]![0]).toBeCloseTo(0.15)
    expect(a![0]![0]![1]).toBeCloseTo(0.3)
  })

  it('a box without a face keeps its place as null (CHG-058)', async () => {
    let n = 0
    const finder = new LandmarkFinder(async () => (n++ === 0 ? null : Array.from({ length: 478 }, () => [0.5, 0.5] as [number, number])), noLog)
    const a = await finder.of('k', async () => createCanvas(400, 200), [
      { x: 0.1, y: 0.2, w: 0.1, h: 0.2 },
      { x: 0.6, y: 0.2, w: 0.1, h: 0.2 }
    ])
    expect(a).toHaveLength(2)
    expect(a![0]).toBeNull()
    expect(a![1]![0]![0]).toBeCloseTo(0.65)
  })

  it('a failing finder gives null (= use the old way) instead of an error', async () => {
    const finder = new LandmarkFinder(async () => {
      throw new Error('no wasm')
    }, noLog)
    expect(await finder.of('k', async () => createCanvas(10, 10), [{ x: 0, y: 0, w: 1, h: 1 }])).toBeNull()
  })
})
