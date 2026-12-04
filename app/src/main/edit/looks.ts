import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { LookInfo } from '../../shared/edit'
import { pauseForOthers, ROWS, type Pixels } from './pixels'

// IMG-2: every look is a table "this colour becomes that colour" (3D LUT), the built-in ones are calculated,
// others are .cube files as exported by Lightroom, Photoshop, DaVinci and most preset shops.

export interface Look extends LookInfo {
  /** values per axis */
  n: number
  /** n*n*n * rgb, red changes fastest, 0..1 */
  table: Float32Array
}

type Rgb = [number, number, number]
const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const luma = ([r, g, b]: Rgb) => 0.299 * r + 0.587 * g + 0.114 * b
const each = (c: Rgb, f: (v: number, i: number) => number): Rgb => [f(c[0], 0), f(c[1], 1), f(c[2], 2)]
const saturate = (c: Rgb, s: number): Rgb => each(c, (v) => luma(c) + (v - luma(c)) * s)
/** S-curve around the middle; k = 0 does nothing, black and white stay */
const contrast = (c: Rgb, k: number): Rgb => each(c, (v) => v + k * (clamp(v) * clamp(v) * (3 - 2 * clamp(v)) - clamp(v)))
const gamma = (c: Rgb, g: number): Rgb => each(c, (v) => clamp(v) ** g)
const gain = (c: Rgb, r: number, g: number, b: number): Rgb => [c[0] * r, c[1] * g, c[2] * b]
/** lifts black and lowers white, like an old print */
const fade = (c: Rgb, low: number, high: number): Rgb => each(c, (v) => low + clamp(v) * (high - low))
/** one colour into the shadows, another into the lights */
const tone = (c: Rgb, shadow: Rgb, light: Rgb): Rgb => {
  const l = clamp(luma(c))
  return each(c, (v, i) => v + shadow[i]! * (1 - l) ** 2 * 4 * l + light[i]! * l * l * 4 * (1 - l))
}
const grey = (c: Rgb): Rgb => each(c, () => luma(c))

/** The 14 of the old booth (PRD archive 2.4: names only, the colours are ours). */
const BUILT_IN: [string, string, (c: Rgb) => Rgb][] = [
  ['bright', 'สว่างใส', (c) => saturate(gamma(c, 0.82), 1.04)],
  ['soft', 'นุ่มละมุน', (c) => gain(fade(saturate(gamma(c, 0.88), 0.92), 0.03, 1), 1.015, 1, 0.985)],
  ['warm', 'โทนอุ่น', (c) => gain(gamma(c, 0.96), 1.06, 1.005, 0.9)],
  ['cool', 'โทนเย็น', (c) => gain(gamma(c, 0.95), 0.94, 1.0, 1.07)],
  ['vivid', 'สีสด', (c) => saturate(contrast(c, 0.35), 1.28)],
  ['film', 'ฟิล์ม', (c) => fade(tone(saturate(contrast(c, 0.3), 0.9), [-0.02, 0.012, 0.02], [0.035, 0.012, -0.04]), 0.035, 0.97)],
  ['vintage', 'วินเทจ', (c) => fade(gain(saturate(contrast(c, 0.2), 0.72), 1.08, 1.0, 0.82), 0.07, 0.95)],
  ['cinematic', 'ภาพยนตร์', (c) => tone(saturate(contrast(c, 0.5), 0.95), [-0.05, 0.01, 0.05], [0.05, 0.015, -0.05])],
  ['fade', 'สีจาง', (c) => fade(saturate(c, 0.78), 0.11, 0.94)],
  ['gray', 'ขาวดำ', grey],
  ['bw', 'ขาวดำเข้ม', (c) => contrast(grey(c), 0.55)],
  ['bw-high', 'ขาวดำจัด', (c) => contrast(contrast(grey(c), 1), 0.7)],
  ['sepia', 'ซีเปีย', (c) => fade(gain(grey(c), 1.08, 0.95, 0.76), 0.03, 0.98)],
  ['negative', 'เนกาทิฟ', (c) => each(c, (v) => 1 - v)]
]

function build(f: (c: Rgb) => Rgb, n = 33): Float32Array {
  const t = new Float32Array(n * n * n * 3)
  let i = 0
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) for (const v of f([r / (n - 1), g / (n - 1), b / (n - 1)])) t[i++] = clamp(v)
  return t
}

/** Adobe .cube, 3D only. */
export function parseCube(text: string): Pick<Look, 'n' | 'table'> {
  let n = 0
  let table = new Float32Array(0)
  let i = 0
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    if (!line) continue
    const [key, ...rest] = line.split(/\s+/)
    if (key === 'LUT_1D_SIZE') throw new Error('1D LUT ใช้ไม่ได้ ต้องเป็น 3D LUT')
    if (key === 'LUT_3D_SIZE') {
      n = Number(rest[0])
      if (!Number.isInteger(n) || n < 2 || n > 65) throw new Error(`LUT_3D_SIZE ${rest[0]} ใช้ไม่ได้ (2–65)`)
      table = new Float32Array(n * n * n * 3)
    } else if (key === 'DOMAIN_MIN' || key === 'DOMAIN_MAX') {
      if (rest.some((v) => Number(v) !== (key === 'DOMAIN_MIN' ? 0 : 1))) throw new Error(`${key} ต้องเป็น ${key === 'DOMAIN_MIN' ? 0 : 1}`)
    } else if (/^[-+.\d]/.test(line)) {
      const v = line.split(/\s+/).map(Number)
      if (!n || v.length !== 3 || v.some((x) => !Number.isFinite(x)) || i >= table.length) throw new Error(`บรรทัดนี้อ่านไม่ได้: ${line.slice(0, 40)}`)
      for (const x of v) table[i++] = clamp(x)
    }
  }
  if (!n || i !== table.length) throw new Error('ไฟล์ .cube ไม่ครบ')
  return { n, table }
}

/** Built-in looks, then the .cube files of `dir`; the file name is the name staff see. */
export function loadLooks(dir: string): { looks: Look[]; errors: { file: string; error: string }[] } {
  const looks: Look[] = BUILT_IN.map(([id, name, f]) => ({ id, name, n: 33, table: build(f) }))
  const errors: { file: string; error: string }[] = []
  for (const file of existsSync(dir) ? readdirSync(dir).sort() : []) {
    if (extname(file).toLowerCase() !== '.cube') continue
    const name = basename(file, extname(file))
    try {
      looks.push({ id: `cube:${name}`, name, ...parseCube(readFileSync(join(dir, file), 'utf8')) })
    } catch (e) {
      errors.push({ file, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return { looks, errors }
}

/** Changes the pixels in place. */
export async function applyLook(p: Pixels, look: Look): Promise<void> {
  const { n, table } = look
  const d = p.data
  // position of every 8-bit value on an axis
  const at = new Uint8Array(256)
  const part = new Float32Array(256)
  for (let v = 0; v < 256; v++) {
    const x = (v / 255) * (n - 1)
    at[v] = Math.min(n - 2, Math.floor(x))
    part[v] = x - at[v]!
  }
  const [R, G, B] = [3, 3 * n, 3 * n * n]
  for (let y = 0; y < p.height; y++) {
    if (y % ROWS === ROWS - 1) await pauseForOthers()
    for (let i = y * p.width * 4, end = i + p.width * 4; i < end; i += 4) {
      const r = d[i]!
      const g = d[i + 1]!
      const b = d[i + 2]!
      const o = at[r]! * R + at[g]! * G + at[b]! * B
      const fr = part[r]!
      const fg = part[g]!
      const fb = part[b]!
      // tetrahedral: 4 neighbours instead of 8, and greys stay exactly grey
      let i1: number, i2: number, w1: number, w2: number, w3: number
      if (fr > fg) {
        if (fg > fb) ((i1 = R), (i2 = R + G), (w1 = fr), (w2 = fg), (w3 = fb))
        else if (fr > fb) ((i1 = R), (i2 = R + B), (w1 = fr), (w2 = fb), (w3 = fg))
        else ((i1 = B), (i2 = R + B), (w1 = fb), (w2 = fr), (w3 = fg))
      } else if (fb > fg) ((i1 = B), (i2 = G + B), (w1 = fb), (w2 = fg), (w3 = fr))
      else if (fb > fr) ((i1 = G), (i2 = G + B), (w1 = fg), (w2 = fb), (w3 = fr))
      else ((i1 = G), (i2 = R + G), (w1 = fg), (w2 = fr), (w3 = fb))
      const a = o + i1
      const c = o + i2
      const e = o + R + G + B
      for (let k = 0; k < 3; k++) d[i + k] = 255 * ((1 - w1) * table[o + k]! + (w1 - w2) * table[a + k]! + (w2 - w3) * table[c + k]! + w3 * table[e + k]!)
    }
  }
}
