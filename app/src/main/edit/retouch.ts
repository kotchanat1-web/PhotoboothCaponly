import { createCanvas, type Canvas } from '@napi-rs/canvas'
import type { PhotoEdit } from '../../shared/edit'
import type { Mesh } from './beauty'
import { pauseForOthers, ROWS, type Pixels } from './pixels'

// DEC-030: smooth skin and pimple removal, calculated on this PC.
// The decisions are made on a small copy, only their result is laid over the full picture,
// so pores, hair and lashes keep their sharpness and a print costs about a second.

/** pixels of the picture it belongs to; the box is tight: brows to chin, temple to temple */
export interface Face {
  x: number
  y: number
  w: number
  h: number
}

type Plane = Float32Array

/** Longest side of the copy used for smoothing. */
const SMALL = 1000
/** Width of a face on the copy used for finding pimples. */
const FACE_PX = 480
/** percent → how much of the skin is replaced, and how big a difference in brightness still counts as skin */
const SMOOTH = [
  { at: 0, amount: 0, edge: 4 },
  { at: 30, amount: 0.5, edge: 7 },
  { at: 70, amount: 0.72, edge: 10 },
  { at: 100, amount: 0.9, edge: 14 }
]
function strength(percent: number): { amount: number; edge: number } {
  const i = Math.max(1, SMOOTH.findIndex((s) => percent <= s.at))
  const [a, b] = [SMOOTH[i - 1]!, SMOOTH[i]!]
  const t = (percent - a.at) / (b.at - a.at)
  return { amount: a.amount + t * (b.amount - a.amount), edge: a.edge + t * (b.edge - a.edge) }
}

/**
 * `meshes`: the face points of each box, in pixels of `canvas` (CHG-058). With them pimples are only taken off the
 * skin of the face, never off lips, eyes, brows, nostrils, the moustache or what is around the face; a box without
 * points (the back of a head) is left alone. Without them at all (the finder could not look) the old way is used.
 */
export async function retouch(
  canvas: Canvas,
  faces: Face[],
  e: Pick<PhotoEdit, 'smooth' | 'blemish'> & Partial<Pick<PhotoEdit, 'moles'>>,
  meshes?: (Mesh | null)[]
): Promise<void> {
  const ctx = canvas.getContext('2d')
  if (e.blemish) {
    for (const [i, f] of faces.entries()) {
      const mesh = meshes ? (meshes[i] ?? null) : undefined
      if (mesh !== null) removeBlemishes(canvas, f, e.moles === true, mesh)
      await pauseForOthers()
    }
  }
  if (e.smooth === 0) return
  const layer = smoothLayer(canvas, faces, e.smooth, meshes)
  await pauseForOthers()
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  await blend(img, layer)
  ctx.putImageData(img, 0, 0)
}

// ---------------------------------------------------------------------------------------------- helpers

function shrunk(src: Canvas, box: Face, w: number, h: number): Pixels {
  const c = createCanvas(w, h)
  const g = c.getContext('2d')
  g.imageSmoothingQuality = 'high'
  g.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, w, h)
  return g.getImageData(0, 0, w, h)
}

/** Average over a (2r+1)² square, edges use what is there. */
export function boxBlur(src: Plane, w: number, h: number, r: number): Plane {
  const tmp = new Float32Array(src.length)
  const out = new Float32Array(src.length)
  for (let y = 0; y < h; y++) {
    const o = y * w
    let sum = 0
    for (let x = 0; x <= Math.min(r, w - 1); x++) sum += src[o + x]!
    for (let x = 0; x < w; x++) {
      tmp[o + x] = sum / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1)
      if (x + r + 1 < w) sum += src[o + x + r + 1]!
      if (x - r >= 0) sum -= src[o + x - r]!
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0
    for (let y = 0; y <= Math.min(r, h - 1); y++) sum += tmp[y * w + x]!
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1)
      if (y + r + 1 < h) sum += tmp[(y + r + 1) * w + x]!
      if (y - r >= 0) sum -= tmp[(y - r) * w + x]!
    }
  }
  return out
}

interface Split {
  rgb: [Plane, Plane, Plane]
  y: Plane
  cb: Plane
  cr: Plane
}

function split(p: Pixels): Split {
  const n = p.width * p.height
  const plane = () => new Float32Array(n)
  const s: Split = { rgb: [plane(), plane(), plane()], y: plane(), cb: plane(), cr: plane() }
  for (let i = 0; i < n; i++) {
    const r = (s.rgb[0][i] = p.data[i * 4]!)
    const g = (s.rgb[1][i] = p.data[i * 4 + 1]!)
    const b = (s.rgb[2][i] = p.data[i * 4 + 2]!)
    s.y[i] = 0.299 * r + 0.587 * g + 0.114 * b
    s.cb[i] = -0.1687 * r - 0.3313 * g + 0.5 * b
    s.cr[i] = 0.5 * r - 0.4187 * g - 0.0813 * b
  }
  return s
}

const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!

interface Skin {
  y: number
  cb: number
  cr: number
}
/** Used when no face was found: the middle of what cameras make of skin, light to dark. */
const ANY_SKIN: Skin = { y: 150, cb: -14, cr: 22 }

/** The colour of these cheeks and this nose under this light. */
function skinOf(s: Split, w: number, h: number, f: Face): Skin {
  const pick: Skin[] = []
  for (let y = Math.max(0, Math.round(f.y + f.h * 0.35)); y < Math.min(h, f.y + f.h * 0.65); y++)
    for (let x = Math.max(0, Math.round(f.x + f.w * 0.2)); x < Math.min(w, f.x + f.w * 0.8); x++) {
      const i = y * w + x
      pick.push({ y: s.y[i]!, cb: s.cb[i]!, cr: s.cr[i]! })
    }
  if (pick.length < 9) return ANY_SKIN
  return { y: median(pick.map((p) => p.y)), cb: median(pick.map((p) => p.cb)), cr: median(pick.map((p) => p.cr)) }
}

/** 1 = the colour of one of these skins, 0 = something else */
function skinMask(s: Split, skins: Skin[]): Plane {
  const m = new Float32Array(s.y.length)
  for (let i = 0; i < m.length; i++) {
    let best = 9
    for (const k of skins) {
      // light skin in shade loses colour with its brightness → compare colour per brightness
      const scale = Math.min(1.6, Math.max(0.6, k.y / Math.max(20, s.y[i]!)))
      best = Math.min(best, Math.hypot((s.cb[i]! * scale - k.cb) / 9, (s.cr[i]! * scale - k.cr) / 11, Math.max(0, k.y * 0.5 - s.y[i]!) / 10))
    }
    const t = Math.min(1, Math.max(0, (2.2 - best) / 1.1))
    m[i] = t * t * (3 - 2 * t)
  }
  return m
}

// ---------------------------------------------------------------------------------------------- smooth skin

interface Layer {
  w: number
  h: number
  /** how much of the picture is replaced (0..1) and by what (already multiplied by it) */
  part: Plane
  rgb: [Plane, Plane, Plane]
}

/** An edge-keeping average (guided filter): flat skin becomes its surroundings, edges and features stay. */
function smoothLayer(canvas: Canvas, faces: Face[], percent: number, meshes?: (Mesh | null)[]): Layer {
  const s = Math.min(1, SMALL / Math.max(canvas.width, canvas.height))
  const w = Math.max(1, Math.round(canvas.width * s))
  const h = Math.max(1, Math.round(canvas.height * s))
  const sp = split(shrunk(canvas, { x: 0, y: 0, w: canvas.width, h: canvas.height }, w, h))
  const small = faces.map((f) => ({ x: f.x * s, y: f.y * s, w: f.w * s, h: f.h * s }))
  const mask = boxBlur(skinMask(sp, small.length ? small.map((f) => skinOf(sp, w, h, f)) : [ANY_SKIN]), w, h, 1)
  const faceW = small.length ? median(small.map((f) => f.w)) : Math.min(w, h) * 0.2
  // CHG-059: only the faces, not everything of a skin colour (clothes, wood, hair, walls, a bald head)
  if (small.length) {
    const near = faceAreas(w, h, s, faces, meshes)
    for (let i = 0; i < mask.length; i++) mask[i] = mask[i]! * near[i]!
  }
  const r = Math.max(1, Math.round(faceW * 0.045))
  const { amount, edge } = strength(percent)

  const mean = boxBlur(sp.y, w, h, r)
  const square = boxBlur(sp.y.map((v) => v * v), w, h, r)
  const part = new Float32Array(w * h)
  for (let i = 0; i < part.length; i++) {
    const variance = Math.max(0, square[i]! - mean[i]! * mean[i]!)
    part[i] = amount * mask[i]! * (edge * edge / (variance + edge * edge)) ** 2
  }
  const rgb = sp.rgb.map((c) => {
    const m = boxBlur(c, w, h, r)
    return boxBlur(m.map((v, i) => v * part[i]!), w, h, 1)
  }) as Layer['rgb']
  return { w, h, part: boxBlur(part, w, h, 1), rgb }
}

/** picture = picture × (1 − part) + layer, the layer enlarged without steps */
async function blend(img: Pixels, l: Layer): Promise<void> {
  const d = img.data
  const x0 = new Int32Array(img.width)
  const fx = new Float32Array(img.width)
  for (let x = 0; x < img.width; x++) {
    const p = Math.min(l.w - 1, Math.max(0, ((x + 0.5) * l.w) / img.width - 0.5))
    x0[x] = Math.min(Math.max(0, l.w - 2), Math.floor(p))
    fx[x] = p - x0[x]!
  }
  const right = l.w > 1 ? 1 : 0
  for (let y = 0; y < img.height; y++) {
    if (y % ROWS === ROWS - 1) await pauseForOthers()
    const p = Math.min(l.h - 1, Math.max(0, ((y + 0.5) * l.h) / img.height - 0.5))
    const y0 = Math.min(Math.max(0, l.h - 2), Math.floor(p))
    const fy = p - y0
    blendRow(d, y * img.width * 4, img.width, y0 * l.w, fy, l.h > 1 ? l.w : 0, right, x0, fx, l.part, l.rgb[0], l.rgb[1], l.rgb[2])
  }
}

/** On its own and with plain arguments: 10 times faster than inside the loop above. */
function blendRow(d: Uint8ClampedArray, i: number, width: number, row: number, fy: number, below: number, right: number, x0: Int32Array, fx: Float32Array, part: Plane, r: Plane, g: Plane, b: Plane): void {
  for (let x = 0; x < width; x++, i += 4) {
    const a = row + x0[x]!
    const e = a + below
    const wd = fx[x]! * fy
    const wb = fx[x]! - wd
    const wc = fy - wd
    const wa = 1 - fx[x]! - wc
    const p = part[a]! * wa + part[a + right]! * wb + part[e]! * wc + part[e + right]! * wd
    if (p < 0.004) continue
    d[i] = d[i]! * (1 - p) + r[a]! * wa + r[a + right]! * wb + r[e]! * wc + r[e + right]! * wd
    d[i + 1] = d[i + 1]! * (1 - p) + g[a]! * wa + g[a + right]! * wb + g[e]! * wc + g[e + right]! * wd
    d[i + 2] = d[i + 2]! * (1 - p) + b[a]! * wa + b[a + right]! * wb + b[e]! * wc + b[e + right]! * wd
  }
}

// ---------------------------------------------------------------------------------------------- pimples

/**
 * Small round spots that are redder or a little darker than the skin around them are filled with that skin.
 * Anything large, long, very dark or next to something that is not skin (eyes, brows, lips, nostrils, beard) is left alone,
 * and so are dark moles unless asked for (DEC-033): they belong to the person. Red patches become paler.
 */
function removeBlemishes(canvas: Canvas, face: Face, moles: boolean, mesh?: Mesh): void {
  // forehead included, the detector's box starts at the brows
  const x0 = Math.max(0, Math.floor(face.x - face.w * 0.15))
  const y0 = Math.max(0, Math.floor(face.y - face.h * 0.35))
  const area: Face = { x: x0, y: y0, w: Math.min(canvas.width, Math.ceil(face.x + face.w * 1.15)) - x0, h: Math.min(canvas.height, Math.ceil(face.y + face.h * 1.1)) - y0 }
  if (area.w < 24 || area.h < 24) return
  const s = Math.min(1, FACE_PX / face.w)
  const w = Math.round(area.w * s)
  const h = Math.round(area.h * s)
  const fw = face.w * s
  const sp = split(shrunk(canvas, area, w, h))
  const free = mesh ? featureFree(mesh, x0, y0, s, w, h) : null
  const skin = skinMask(sp, [skinOf(sp, w, h, { x: (face.x - x0) * s, y: (face.y - y0) * s, w: fw, h: face.h * s })])
  if (free) for (let i = 0; i < skin.length; i++) skin[i] = skin[i]! * free[i]!
  const n = w * h
  const around = Math.max(3, Math.round(fw * 0.05))

  // the skin around every point, spots and everything that is not skin left out
  const surroundings = (weight: Plane) => {
    const total = boxBlur(weight, w, h, around)
    const of = (c: Plane) => boxBlur(c.map((v, i) => v * weight[i]!), w, h, around).map((v, i) => v / Math.max(0.02, total[i]!))
    return { total, y: of(sp.y), cr: of(sp.cr), rgb: sp.rgb.map(of) as Layer['rgb'] }
  }
  const fine = { y: boxBlur(sp.y, w, h, 1), cr: boxBlur(sp.cr, w, h, 1) }
  let base = surroundings(skin.map((v, i) => (sp.y[i]! > 40 ? v : 0)))
  const dark = (i: number) => base.y[i]! - fine.y[i]!
  const red = (i: number) => fine.cr[i]! - base.cr[i]!
  base = surroundings(skin.map((v, i) => (dark(i) > 5 || red(i) > 2.5 ? 0 : v)))

  // A pimple stands out on every side, a shadow, a fold or the edge of the beard does not:
  // compare each point with its surroundings in 8 directions and count the second weakest difference.
  const paleAllowed = moles ? -3 : -Infinity // a dark mole has hardly any colour
  const stands = new Float32Array(n)
  for (const reach of [0.02, 0.035, 0.055]) {
    const d = Math.max(2, Math.round(fw * reach))
    const q = Math.max(1, Math.round(d * 0.7))
    const steps = [d, -d, d * w, -d * w, q * w + q, q * w - q, -q * w + q, -q * w - q]
    for (let y = d; y < h - d; y++)
      for (let x = d; x < w - d; x++) {
        const i = y * w + x
        if (skin[i]! < 0.1 && base.total[i]! < 0.4) continue
        let least = Infinity
        let second = Infinity
        for (const o of steps) {
          const j = i + o
          const v = 0.7 * Math.min(25, fine.y[j]! - fine.y[i]!) + 1.6 * Math.max(paleAllowed, fine.cr[i]! - fine.cr[j]!)
          if (v < least) ((second = least), (least = v))
          else if (v < second) second = v
        }
        if (least > 0 && second > stands[i]!) stands[i] = second
      }
  }
  const spot = new Uint8Array(n)
  for (let i = 0; i < n; i++) if (stands[i]! > 5 && base.total[i]! > 0.2 && (!free || free[i]! > 0.5)) spot[i] = 1

  const spots: Spot[] = []
  const maxSize = Math.max(4, fw * 0.1)
  const seen = new Uint8Array(n)
  for (let start = 0; start < n; start++) {
    if (!spot[start] || seen[start]) continue
    const part = [start]
    seen[start] = 1
    let [left, right, top, bottom] = [w, 0, h, 0]
    let darkest = 0
    let point = 0
    let redness = 0
    for (let q = 0; q < part.length; q++) {
      const i = part[q]!
      const x = i % w
      const y = (i - x) / w
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      darkest = Math.max(darkest, dark(i))
      point = Math.max(point, base.y[i]! - sp.y[i]!)
      redness = Math.max(redness, red(i))
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const j = i + dy * w + dx
          if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h && spot[j] && !seen[j]) {
            seen[j] = 1
            part.push(j)
          }
        }
    }
    const [bw, bh] = [right - left + 1, bottom - top + 1]
    if (Math.max(bw, bh) > maxSize || Math.max(bw, bh) > 2.4 * Math.min(bw, bh) + 1 || part.length < 0.4 * bw * bh || part.length < 3) continue
    // Moles are small and dark without being red; a wide brown spot is what a pimple leaves behind.
    const size = Math.max(bw, bh) / fw
    const px = ((left + right) / 2 / s + x0 - face.x) / face.w
    const py = ((top + bottom) / 2 / s + y0 - face.y) / face.h
    const feature = nearEyesOrMouth(px, py)
    const small = size < 0.028
    let limit = 22 + 4 * Math.max(0, redness - 2)
    if (moles && (small || !feature)) limit = size < 0.06 ? 160 : 90
    else if (feature && redness <= 2) limit = 0 // corners, lashes and bags are dark as well, but not red
    else if (!feature && !small && size < 0.06) limit = Math.max(limit, 45)
    if (darkest > Math.max(90, limit) || (small ? point : darkest) > limit) continue
    // clean skin all the way round?
    const gap = Math.max(2, Math.round(fw * 0.015))
    let ring = 0
    let clean = 0
    for (let y = top - gap - 1; y <= bottom + gap + 1; y++)
      for (let x = left - gap - 1; x <= right + gap + 1; x++) {
        if (x > left - gap && x < right + gap && y > top - gap && y < bottom + gap) continue
        ring++
        if (x < 0 || y < 0 || x >= w || y >= h) continue
        const i = y * w + x
        if (skin[i]! > 0.5 && dark(i) < 16 && dark(i) > -22) clean++
      }
    if (clean < ring * ((feature && redness <= 2) || darkest > 60 ? 0.97 : redness <= 2 && darkest > 22 ? 0.9 : 0.8)) continue
    // with its faint rim, which is below the limit above
    const rim = fw * 0.008 + 1
    spots.push({ x: (left + right) / 2, y: (top + bottom) / 2, rx: bw * 0.65 + rim, ry: bh * 0.65 + rim })
  }

  // CHG-058: many "spots" close together are stubble, pores or a pattern, not pimples
  const crowd = fw * 0.05
  const crowded = spots.map((p) => spots.filter((q) => q !== p && Math.hypot(q.x - p.x, q.y - p.y) < crowd).length >= 4)
  for (let k = spots.length - 1; k >= 0; k--) if (crowded[k]) spots.splice(k, 1)

  const inSpot = new Uint8Array(n)
  for (const p of spots) forEllipse(p, w, h, (i) => (inSpot[i] = 1))
  base = surroundings(skin.map((v, i) => (inSpot[i] || dark(i) > 5 || red(i) > 2.5 ? 0 : v)))
  const calm = redPatches(sp, skin, w, h, { x: (face.x - x0) * s, y: (face.y - y0) * s, w: fw, h: face.h * s }, free !== null)
  const low = sp.rgb.map((c) => boxBlur(c, w, h, 1))

  const ctx = canvas.getContext('2d')
  const img = ctx.getImageData(area.x, area.y, area.w, area.h)
  const d = img.data
  /** value of a small plane at a pixel of the picture */
  const at = (c: Plane, x: number, y: number) => {
    const px = Math.min(w - 1.001, Math.max(0, ((x + 0.5) * w) / area.w - 0.5))
    const py = Math.min(h - 1.001, Math.max(0, ((y + 0.5) * h) / area.h - 0.5))
    const i = Math.floor(py) * w + Math.floor(px)
    const fx = px % 1
    const fy = py % 1
    return (c[i]! * (1 - fx) + c[i + 1]! * fx) * (1 - fy) + (c[i + w]! * (1 - fx) + c[i + w + 1]! * fx) * fy
  }

  // Colour from the skin around the spot, pores from clean skin next to it: nothing of the spot is left, not even its edge.
  const before = spots.length ? d.slice() : d
  for (const p of spots) {
    const from = cleanNeighbour(p, w, h, (i) => (inSpot[i] || skin[i]! < 0.6 ? 60 : Math.abs(sp.y[i]! - base.y[i]!)))
    // The skin level at its edge, carried inwards: in a shadow or beside the nose the average around it would show as a disc.
    const rim = Array.from({ length: 24 }, (_, k) => {
      const a = (k * Math.PI) / 12
      const x = p.x + Math.cos(a) * p.rx
      const y = p.y + Math.sin(a) * p.ry
      const i = Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x)))
      return { x, y, skin: skin[i]! ** 2 + 0.001, off: base.rgb.map((c, j) => Math.min(30, Math.max(-30, low[j]![i]! - c[i]!))) }
    })
    const ox = Math.round(from.x / s)
    const oy = Math.round(from.y / s)
    for (let y = Math.max(0, Math.floor((p.y - p.ry) / s)); y <= Math.min(area.h - 1, (p.y + p.ry + 1) / s); y++)
      for (let x = Math.max(0, Math.floor((p.x - p.rx) / s)); x <= Math.min(area.w - 1, (p.x + p.rx + 1) / s); x++) {
        const far = Math.hypot(((x + 0.5) * s - 0.5 - p.x) / p.rx, ((y + 0.5) * s - 0.5 - p.y) / p.ry)
        if (far >= 1) continue
        const edge = Math.min(1, (1 - far) / 0.35)
        // lips, hair and eyes next to the spot keep their place
        const m = edge * edge * (3 - 2 * edge) * (far < 0.6 ? 1 : at(skin, x, y))
        const sx = Math.min(area.w - 1, Math.max(0, x + ox))
        const sy = Math.min(area.h - 1, Math.max(0, y + oy))
        const o = (y * area.w + x) * 4
        const q = (sy * area.w + sx) * 4
        const sum = [0, 0, 0]
        let total = 0
        for (const e of rim) {
          const near = e.skin / (((x + 0.5) * s - 0.5 - e.x) ** 2 + ((y + 0.5) * s - 0.5 - e.y) ** 2 + 0.5)
          total += near
          for (let k = 0; k < 3; k++) sum[k] = sum[k]! + near * e.off[k]!
        }
        for (let k = 0; k < 3; k++) {
          const pores = Math.min(12, Math.max(-12, before[q + k]! - at(low[k]!, sx, sy)))
          d[o + k] = before[o + k]! + m * (at(base.rgb[k]!, x, y) + sum[k]! / total + pores - before[o + k]!)
        }
      }
  }
  for (let y = 0; y < area.h; y++)
    for (let x = 0; x < area.w; x++) {
      const cr = at(calm.cr, x, y)
      if (cr < 0.1) continue
      const cb = at(calm.cb, x, y)
      const o = (y * area.w + x) * 4
      d[o] = d[o]! - 1.402 * cr
      d[o + 1] = d[o + 1]! + 0.714 * cr + 0.344 * cb
      d[o + 2] = d[o + 2]! - 1.772 * cb
    }
  ctx.putImageData(img, area.x, area.y)
}

/** in pixels of the small copy */
interface Spot {
  x: number
  y: number
  rx: number
  ry: number
}

function forEllipse(p: Spot, w: number, h: number, each: (i: number) => void): void {
  for (let y = Math.max(0, Math.ceil(p.y - p.ry)); y <= Math.min(h - 1, p.y + p.ry); y++)
    for (let x = Math.max(0, Math.ceil(p.x - p.rx)); x <= Math.min(w - 1, p.x + p.rx); x++) if (((x - p.x) / p.rx) ** 2 + ((y - p.y) / p.ry) ** 2 <= 1) each(y * w + x)
}

/** The way to the evenest skin beside a spot. */
function cleanNeighbour(p: Spot, w: number, h: number, flaw: (i: number) => number): { x: number; y: number } {
  let best = { x: 0, y: 0, flaws: Infinity }
  for (const reach of [2.1, 3.2])
    for (let a = 0; a < 12; a++) {
      const x = Math.cos((a * Math.PI) / 6) * reach * p.rx
      const y = Math.sin((a * Math.PI) / 6) * reach * p.ry
      if (p.x + x - p.rx < 0 || p.y + y - p.ry < 0 || p.x + x + p.rx > w - 1 || p.y + y + p.ry > h - 1) continue
      let sum = 0
      let count = 0
      forEllipse({ ...p, x: p.x + x, y: p.y + y }, w, h, (i) => ((sum += flaw(i)), count++))
      if (count && sum / count < best.flaws) best = { x, y, flaws: sum / count }
    }
  return best
}

/**
 * How much red to take out where skin is redder than the skin a little further away.
 * Compared over a short distance on purpose: rosy cheeks and make-up are wider than that and stay.
 */
function redPatches(sp: Split, skin: Plane, w: number, h: number, f: Face, lipsKnown: boolean): { cr: Plane; cb: Plane } {
  const mean = (c: Plane, r: number, weight: Plane) => {
    const total = boxBlur(weight, w, h, r)
    return boxBlur(c.map((v, i) => v * weight[i]!), w, h, r).map((v, i) => v / Math.max(0.02, total[i]!))
  }
  // next to hair, beard, lips and the edge of the face the colour changes for other reasons
  const inner = boxBlur(skin, w, h, Math.max(1, Math.round(f.w * 0.025)))
  const free = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      // (the skin mask has no lips in it already when the face points are known)
      const lips = lipsKnown ? 0 : Math.min(1, Math.max(0, 2.6 - 2 * Math.hypot((x - f.x - f.w * 0.5) / (f.w * 0.27), (y - f.y - f.h * 0.77) / (f.h * 0.11))))
      free[i] = skin[i]! * (1 - lips) * Math.min(1, Math.max(0, (inner[i]! - 0.75) / 0.2))
    }
  const close = Math.max(1, Math.round(f.w * 0.015))
  const wide = Math.max(3, Math.round(f.w * 0.11))
  const here = mean(sp.cr, close, free)
  const first = mean(sp.cr, wide, free)
  const calm = free.map((v, i) => (here[i]! - first[i]! > 1 ? v * 0.1 : v))
  const normal = mean(sp.cr, wide, calm)
  const blue = mean(sp.cb, close, free)
  const normalBlue = mean(sp.cb, wide, calm)
  const part = free.map((v, i) => {
    const more = here[i]! - normal[i]!
    return v * 0.7 * Math.min(1, Math.max(0, (more - 1) / 2.5)) * Math.min(1, Math.max(0, (14 - more) / 5))
  })
  const soft = (c: Plane) => boxBlur(c, w, h, Math.max(1, Math.round(f.w * 0.012)))
  return { cr: soft(part.map((v, i) => v * (here[i]! - normal[i]!))), cb: soft(part.map((v, i) => v * (blue[i]! - normalBlue[i]!))) }
}

// CHG-058: MediaPipe Face Mesh points
const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
/** from the nostrils down to the upper lip: moustache, and the dark edge under the nose */
const UNDER_NOSE = [61, 98, 2, 327, 291, 267, 0, 37]
const EYES = [
  [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
  [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466]
]
const BROWS = [
  [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  [300, 293, 334, 296, 336, 285, 295, 282, 283, 276]
]
/** around the nostrils and the wings of the nose (the tip of the nose stays free) */
const NOSTRILS = [64, 294, 98, 327, 2, 97, 326, 240, 460]

/**
 * On the small copy: 1 = skin of this face where a pimple may be taken off, 0 = not (outside the face or its
 * edge, lips, under the nose, eyes, brows, nostrils). Drawn, not computed point by point: a few shapes on a canvas.
 */
function featureFree(m: Mesh, x0: number, y0: number, s: number, w: number, h: number): Plane {
  const at = (i: number): [number, number] => [(m[i]![0] - x0) * s, (m[i]![1] - y0) * s]
  const fw = Math.hypot(at(454)[0] - at(234)[0], at(454)[1] - at(234)[1])
  const c = createCanvas(w, h)
  const g = c.getContext('2d')
  const shape = (ix: number[]) => {
    g.beginPath()
    ix.forEach((i, k) => (k ? g.lineTo(...at(i)) : g.moveTo(...at(i))))
    g.closePath()
  }
  g.fillStyle = '#fff'
  shape(OVAL)
  g.fill()
  g.strokeStyle = '#000'
  g.fillStyle = '#000'
  g.lineJoin = 'round'
  const off = (ix: number[], margin: number) => {
    shape(ix)
    g.fill()
    g.lineWidth = 2 * margin * fw
    g.stroke()
  }
  // its edge: jaw line, hair line, ears
  shape(OVAL)
  g.lineWidth = 2 * 0.025 * fw
  g.stroke()
  off(LIPS, 0.045)
  off(UNDER_NOSE, 0.01)
  for (const e of EYES) off(e, 0.045)
  for (const b of BROWS) off(b, 0.03)
  for (const i of NOSTRILS) {
    g.beginPath()
    g.arc(...at(i), fw * 0.065, 0, Math.PI * 2)
    g.fill()
  }
  const d = g.getImageData(0, 0, w, h).data
  const out = new Float32Array(w * h)
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4]! / 255
  return out
}

/**
 * On a w×h copy (s = its scale): 1 inside each face, soft at the edge. With the face points: the face outline;
 * without: an ellipse around the detector's box. A face whose points could not be found (null) gets nothing.
 */
function faceAreas(w: number, h: number, s: number, faces: Face[], meshes?: (Mesh | null)[]): Plane {
  const c = createCanvas(w, h)
  const g = c.getContext('2d')
  g.fillStyle = '#fff'
  let soft = 1
  for (const [i, f] of faces.entries()) {
    const m = meshes ? (meshes[i] ?? null) : undefined
    if (m === null) continue
    g.beginPath()
    if (m) {
      OVAL.forEach((k, j) => (j ? g.lineTo(m[k]![0] * s, m[k]![1] * s) : g.moveTo(m[k]![0] * s, m[k]![1] * s)))
      g.closePath()
      soft = Math.max(soft, Math.hypot(m[454]![0] - m[234]![0], m[454]![1] - m[234]![1]) * s * 0.04)
    } else {
      g.ellipse((f.x + f.w / 2) * s, (f.y + f.h * 0.45) * s, f.w * 0.62 * s, f.h * 0.68 * s, 0, 0, Math.PI * 2)
      soft = Math.max(soft, f.w * s * 0.06)
    }
    g.fill()
  }
  const d = g.getImageData(0, 0, w, h).data
  const out = new Float32Array(w * h)
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4]! / 255
  return boxBlur(boxBlur(out, w, h, Math.round(soft)), w, h, Math.round(soft))
}

/** Parts of the detector's box (brows at the top third, chin at the bottom). */
function nearEyesOrMouth(x: number, y: number): boolean {
  return Math.hypot((x - 0.5) / 0.28, (y - 0.77) / 0.08) < 1 || Math.hypot((Math.abs(x - 0.5) - 0.21) / 0.19, (y - 0.41) / 0.11) < 1
}
