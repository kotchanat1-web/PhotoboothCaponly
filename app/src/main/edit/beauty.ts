import type { Canvas } from '@napi-rs/canvas'
import type { Beauty } from '../../shared/edit'
import { pauseForOthers, type Pixels } from './pixels'
import { boxBlur } from './retouch'

// DEC-057: a narrower face, bigger eyes, lip colour, blush and livelier skin, from the 478 points MediaPipe finds
// on a face. Every effect is kept small on purpose: at 100 it should still pass for the person's own face.

/** One point: x, y and (when known) depth z, all in the same units. */
export type Point = [number, number, number?]
/** Points of one face (MediaPipe Face Mesh order), in pixels of the canvas they are used on. */
export type Mesh = Point[]

const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
const LIPS_OUT = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
const LIPS_IN = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]
/** jaw and lower cheek, each side, with how far each point moves compared to the others */
const SLIM: [number, number][] = [
  [93, 0.4], [132, 0.8], [58, 1], [172, 1], [136, 0.9], [150, 0.6],
  [323, 0.4], [361, 0.8], [288, 1], [397, 1], [365, 0.9], [379, 0.6]
]
/** outer corner, inner corner, upper lid, lower lid */
const EYES: [number, number, number, number][] = [
  [33, 133, 159, 145],
  [263, 362, 386, 374]
]
const CHEEKS = [50, 280]
const FOREHEAD = 10
const CHIN = 152

/** at 100: how far a jaw point moves toward the middle of the face (part of its distance to it) */
const SLIM_MAX = 0.075
/** at 100: how much the middle of an eye is enlarged */
const EYES_MAX = 0.13
/** CHG-057: face turned up to this (degrees) → full slim / eyes; fading to none at TURN_NONE. Moving a turned face
 *  toward its middle line reshapes the side we see (a man in profile lost his jaw line). Measured: faces looking
 *  at the camera 0–26°, a three-quarter face 44°, a profile 51°. */
const TURN_FULL = 30
const TURN_NONE = 60
/** at 100: how much of the lips' colour becomes the lip colour */
const LIPS_MAX = 0.24
/** at 100: how strong the blush is in the middle of the cheek */
const BLUSH_MAX = 0.16
/** at 100: added to red / green / blue of the skin, and the gain of its saturation */
const TONE_MAX = { r: 7, g: 3, b: -2, sat: 0.07 }

const LIP_COLOUR: [number, number, number] = [184, 88, 98]
const BLUSH_COLOUR: [number, number, number] = [236, 120, 128]

/** Edits the faces in place. Faces too small to be worth it (or half outside the picture) are left as they are. */
export async function beautify(canvas: Canvas, meshes: Mesh[], b: Beauty): Promise<void> {
  const g = canvas.getContext('2d')
  for (const m of meshes) {
    const box = around(m, canvas.width, canvas.height)
    if (!box) continue
    const img = g.getImageData(box.x, box.y, box.w, box.h)
    const local: Mesh = m.map(([x, y, z]) => [x - box.x, y - box.y, z])
    beautifyFace(img, local, b)
    g.putImageData(img, box.x, box.y)
    await pauseForOthers()
  }
}

/** The same on pixels that hold the face (the mesh in their coordinates). */
export function beautifyFace(img: Pixels, m: Mesh, b: Beauty): void {
  if (m.length < 468) return
  const width = faceWidth(m)
  const shape = shapeShare(m)
  if (b.slim > 0 && shape > 0) slim(img, m, width, (b.slim / 100) * shape)
  if (b.eyes > 0 && shape > 0) for (const e of EYES) enlargeEye(img, m, e, (b.eyes / 100) * shape)
  if (b.tone > 0) tone(img, m, width, b.tone / 100)
  if (b.makeup > 0) {
    lips(img, m, width, b.makeup / 100)
    for (const c of CHEEKS) blush(img, m[c]!, width, b.makeup / 100)
  }
}

// ---------------------------------------------------------------------------------------------- shape

/** how far the face is turned left / right, in degrees (0 = looking at the camera); 0 when there is no depth */
export function turnOf(m: Mesh): number {
  const [lx, , lz] = m[234]!
  const [rx, , rz] = m[454]!
  if (lz === undefined || rz === undefined) return 0
  return Math.abs((Math.atan2(rz - lz, rx - lx) * 180) / Math.PI)
}

/** how much of slim / eyes this face gets: 1 looking at the camera, fading to 0 in profile */
export function shapeShare(m: Mesh): number {
  const t = turnOf(m)
  return Math.min(1, Math.max(0, (TURN_NONE - t) / (TURN_NONE - TURN_FULL)))
}

function faceWidth(m: Mesh): number {
  return Math.hypot(m[454]![0] - m[234]![0], m[454]![1] - m[234]![1])
}

/** Where the face is, with room for the warps; null = too small or not inside the picture enough */
function around(m: Mesh, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  if (m.length < 468) return null
  const xs = OVAL.map((i) => m[i]![0])
  const ys = OVAL.map((i) => m[i]![1])
  const fw = Math.max(...xs) - Math.min(...xs)
  if (fw < 40) return null
  const pad = fw * 0.3
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - pad))
  const y0 = Math.max(0, Math.floor(Math.min(...ys) - pad))
  const x1 = Math.min(w, Math.ceil(Math.max(...xs) + pad))
  const y1 = Math.min(h, Math.ceil(Math.max(...ys) + pad))
  if (x1 - x0 < fw * 0.8 || y1 - y0 < fw * 0.8) return null
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** the middle line of the face (forehead → chin) at this height */
function middleAt(m: Mesh, y: number): number {
  const [tx, ty] = m[FOREHEAD]!
  const [bx, by] = m[CHIN]!
  if (by === ty) return (tx + bx) / 2
  return tx + ((y - ty) / (by - ty)) * (bx - tx)
}

function slim(img: Pixels, m: Mesh, width: number, s: number): void {
  // one smooth field for all points: where their circles overlap the moves are averaged, not added up
  // (added up, neighbouring points moved the jaw three times as far and tore the ears and the neck)
  const r = width * 0.3
  const r2 = r * r
  const pts = SLIM.map(([i, weight]) => {
    const [x, y] = m[i]!
    return { x, y, dx: (middleAt(m, y) - x) * SLIM_MAX * s * weight }
  })
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  const reach = r + 2
  warpBox(img, Math.min(...xs) - reach, Math.min(...ys) - reach, Math.max(...xs) + reach, Math.max(...ys) + reach, (x, y) => {
    let sum = 0
    let move = 0
    for (const p of pts) {
      const d2 = (x - p.x) ** 2 + (y - p.y) ** 2
      if (d2 >= r2) continue
      const f = (1 - d2 / r2) ** 2
      sum += f
      move += f * p.dx
    }
    if (sum === 0) return null
    // full move only close to a point, fading to nothing at the edge of the circles
    return [x - (move / Math.max(sum, 1e-6)) * Math.min(1, sum), y]
  })
}

function enlargeEye(img: Pixels, m: Mesh, [outer, inner, upper, lower]: [number, number, number, number], s: number): void {
  const cx = (m[outer]![0] + m[inner]![0] + m[upper]![0] + m[lower]![0]) / 4
  const cy = (m[outer]![1] + m[inner]![1] + m[upper]![1] + m[lower]![1]) / 4
  const r = Math.hypot(m[outer]![0] - m[inner]![0], m[outer]![1] - m[inner]![1]) * 0.95
  scale(img, cx, cy, r, EYES_MAX * s)
}

/**
 * Moves what is around (cx, cy) toward (mx, my), less and less to the edge of the circle r
 * (local translation warp, A. Gustafsson 1993).
 */
export function translate(img: Pixels, cx: number, cy: number, mx: number, my: number, r: number): void {
  const dx = mx - cx
  const dy = my - cy
  const move2 = dx * dx + dy * dy
  if (move2 < 0.01 || r < 2) return
  const r2 = r * r
  warp(img, cx, cy, r + Math.sqrt(move2) + 2, (x, y) => {
    const d2 = (x - cx) ** 2 + (y - cy) ** 2
    if (d2 >= r2) return null
    const f = ((r2 - d2) / (r2 - d2 + move2)) ** 2
    return [x - f * dx, y - f * dy]
  })
}

/** Enlarges the middle of the circle r by up to `a`, nothing at its edge (local scaling warp). */
export function scale(img: Pixels, cx: number, cy: number, r: number, a: number): void {
  if (a <= 0 || r < 2) return
  warp(img, cx, cy, r, (x, y) => {
    const d = Math.hypot(x - cx, y - cy)
    if (d >= r) return null
    const f = 1 - (d / r - 1) ** 2 * a
    return [cx + (x - cx) * f, cy + (y - cy) * f]
  })
}

/** For each pixel of the square around (cx, cy): where its colour comes from (null = stays) */
function warp(img: Pixels, cx: number, cy: number, reach: number, from: (x: number, y: number) => [number, number] | null): void {
  warpBox(img, cx - reach, cy - reach, cx + reach, cy + reach, from)
}

/** The same for every pixel of a box */
function warpBox(img: Pixels, left: number, top: number, right: number, bottom: number, from: (x: number, y: number) => [number, number] | null): void {
  const { width: w, height: h, data } = img
  const x0 = Math.max(0, Math.floor(left))
  const y0 = Math.max(0, Math.floor(top))
  const x1 = Math.min(w - 1, Math.ceil(right))
  const y1 = Math.min(h - 1, Math.ceil(bottom))
  if (x1 - x0 < 1 || y1 - y0 < 1) return
  const sw = x1 - x0 + 1
  const src = new Uint8ClampedArray(sw * (y1 - y0 + 1) * 4)
  for (let y = y0; y <= y1; y++) src.set(data.subarray((y * w + x0) * 4, (y * w + x1 + 1) * 4), (y - y0) * sw * 4)
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const s = from(x, y)
      if (!s) continue
      // sample inside the copied square, edges held
      const sx = Math.min(x1 - x0, Math.max(0, s[0] - x0))
      const sy = Math.min(y1 - y0, Math.max(0, s[1] - y0))
      const ix = Math.min(sw - 2, Math.floor(sx))
      const iy = Math.min(y1 - y0 - 1, Math.floor(sy))
      const fx = sx - ix
      const fy = sy - iy
      const o = (y * w + x) * 4
      for (let c = 0; c < 3; c++) {
        const a = src[(iy * sw + ix) * 4 + c]!
        const b = src[(iy * sw + ix + 1) * 4 + c]!
        const d = src[((iy + 1) * sw + ix) * 4 + c]!
        const e = src[((iy + 1) * sw + ix + 1) * 4 + c]!
        data[o + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------- colour

const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b

/** Lays a colour over a pixel keeping its brightness (texture stays, only the colour changes) */
function tint(data: Uint8ClampedArray, o: number, colour: [number, number, number], amount: number): void {
  const l = luma(data[o]!, data[o + 1]!, data[o + 2]!)
  const k = l / luma(...colour)
  for (let c = 0; c < 3; c++) data[o + c] = data[o + c]! + (Math.min(255, colour[c]! * k) - data[o + c]!) * amount
}

function lips(img: Pixels, m: Mesh, width: number, s: number): void {
  const outer = LIPS_OUT.map((i) => m[i]!)
  const inner = LIPS_IN.map((i) => m[i]!)
  const mask = polygonMask(img.width, img.height, [outer, inner], Math.max(1, Math.round(width * 0.012)))
  if (!mask) return
  const { x0, y0, w, h, alpha } = mask
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = alpha[y * w + x]!
      if (a > 0.004) tint(img.data, ((y + y0) * img.width + x + x0) * 4, LIP_COLOUR, a * LIPS_MAX * s)
    }
  }
}

function blush(img: Pixels, [cx, cy]: Point, width: number, s: number): void {
  const rx = width * 0.17
  const ry = width * 0.12
  const x0 = Math.max(0, Math.floor(cx - rx))
  const x1 = Math.min(img.width - 1, Math.ceil(cx + rx))
  const y0 = Math.max(0, Math.floor(cy - ry))
  const y1 = Math.min(img.height - 1, Math.ceil(cy + ry))
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d2 = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2
      if (d2 >= 1) continue
      tint(img.data, (y * img.width + x) * 4, BLUSH_COLOUR, (1 - d2) ** 2 * BLUSH_MAX * s)
    }
  }
}

function tone(img: Pixels, m: Mesh, width: number, s: number): void {
  const mask = polygonMask(img.width, img.height, [OVAL.map((i) => m[i]!)], Math.max(2, Math.round(width * 0.04)))
  if (!mask) return
  const { x0, y0, w, h, alpha } = mask
  const d = img.data
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = alpha[y * w + x]! * s
      if (a <= 0.004) continue
      const o = ((y + y0) * img.width + x + x0) * 4
      const l = luma(d[o]!, d[o + 1]!, d[o + 2]!)
      const sat = 1 + TONE_MAX.sat * a
      d[o] = l + (d[o]! - l) * sat + TONE_MAX.r * a
      d[o + 1] = l + (d[o + 1]! - l) * sat + TONE_MAX.g * a
      d[o + 2] = l + (d[o + 2]! - l) * sat + TONE_MAX.b * a
    }
  }
}

/**
 * 0..1 for the area inside the first polygon and outside the others (even-odd), soft at the edge by `soft` pixels.
 * Covers only the polygons' box; null = nothing of it in the picture.
 */
export function polygonMask(
  width: number,
  height: number,
  polys: Point[][],
  soft: number
): { x0: number; y0: number; w: number; h: number; alpha: Float32Array } | null {
  const xs = polys.flat().map((p) => p[0])
  const ys = polys.flat().map((p) => p[1])
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - soft * 2)
  const y0 = Math.max(0, Math.floor(Math.min(...ys)) - soft * 2)
  const x1 = Math.min(width - 1, Math.ceil(Math.max(...xs)) + soft * 2)
  const y1 = Math.min(height - 1, Math.ceil(Math.max(...ys)) + soft * 2)
  if (x1 < x0 || y1 < y0) return null
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  const inside = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const py = y + y0 + 0.5
    const cross: number[] = []
    for (const poly of polys) {
      for (let i = 0; i < poly.length; i++) {
        const [ax, ay] = poly[i]!
        const [bx, by] = poly[(i + 1) % poly.length]!
        if (ay <= py !== by <= py) cross.push(ax + ((py - ay) / (by - ay)) * (bx - ax))
      }
    }
    cross.sort((a, b) => a - b)
    for (let i = 0; i + 1 < cross.length; i += 2) {
      const from = Math.max(0, Math.ceil(cross[i]! - x0 - 0.5))
      const to = Math.min(w - 1, Math.floor(cross[i + 1]! - x0 - 0.5))
      for (let x = from; x <= to; x++) inside[y * w + x] = 1
    }
  }
  return { x0, y0, w, h, alpha: soft > 0 ? boxBlur(boxBlur(inside, w, h, soft), w, h, soft) : inside }
}
