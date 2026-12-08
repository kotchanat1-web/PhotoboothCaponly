import type { Face } from './retouch'
import { pauseForOthers, ROWS, type Pixels } from './pixels'

// DEC-053: fair skin under strong light burns to white. Only when a FACE is too bright, the brightest tones of the
// photo are pulled down a little (a soft shoulder) — every other photo is left exactly as taken.
// Pure white (255) carries no detail any more: this makes it softer and less glaring, it cannot bring skin texture back.

/** a channel at or above this counts as burnt out */
const CLIPPED = 250
/** below this nothing ever changes */
export const KNEE = 165
/** at full strength, pure white becomes this */
const DEEPEST = 232

/**
 * How far over the faces are: 0 = fine (leave the photo alone) … 1 = badly burnt.
 * Looks at the middle of each face box (cheeks, forehead, nose), where skin is.
 */
export function overExposure(p: Pixels, faces: Face[]): number {
  let n = 0
  let clipped = 0
  let sum = 0
  for (const f of faces) {
    const x0 = Math.max(0, Math.floor((f.x + f.w * 0.2) * p.width))
    const x1 = Math.min(p.width, Math.ceil((f.x + f.w * 0.8) * p.width))
    const y0 = Math.max(0, Math.floor((f.y + f.h * 0.15) * p.height))
    const y1 = Math.min(p.height, Math.ceil((f.y + f.h * 0.85) * p.height))
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * p.width + x) * 4
        const r = p.data[i]!
        const g = p.data[i + 1]!
        const b = p.data[i + 2]!
        if (Math.max(r, g, b) >= CLIPPED) clipped++
        sum += 0.299 * r + 0.587 * g + 0.114 * b
        n++
      }
    }
  }
  if (n < 100) return 0 // no face, or too small to judge
  const clipFrac = clipped / n
  const mean = sum / n
  // a few shiny spots (nose, forehead) are normal; a face that is mostly near white is not
  const s = Math.max((clipFrac - 0.04) / 0.16, (mean - 220) / 25)
  return Math.round(Math.min(1, Math.max(0, s)) * 100) / 100
}

/** Brightness curve for `strength` 0..1: unchanged up to KNEE, then bends so 255 lands on 255 → DEEPEST. Slope 1 at the knee. */
export function shoulder(strength: number): Uint8Array {
  const table = new Uint8Array(256)
  const target = 255 - (255 - DEEPEST) * strength
  const c = (255 - target) / (255 - KNEE)
  for (let v = 0; v < 256; v++) {
    if (v <= KNEE) table[v] = v
    else {
      const t = (v - KNEE) / (255 - KNEE)
      table[v] = Math.round(KNEE + (255 - KNEE) * (t - c * t * t))
    }
  }
  return table
}

/**
 * Pulls the highlights down by `strength`. Follows the brightest channel and scales R, G, B together, so skin keeps its colour
 * (doing each channel alone would turn burnt skin grey-pink).
 */
export async function softenHighlights(p: Pixels, strength: number): Promise<void> {
  if (strength <= 0) return
  const curve = shoulder(strength)
  const d = p.data
  for (let row = 0; row < p.height; row += ROWS) {
    const end = Math.min(p.height, row + ROWS) * p.width * 4
    for (let i = row * p.width * 4; i < end; i += 4) {
      const r = d[i]!
      const g = d[i + 1]!
      const b = d[i + 2]!
      const top = Math.max(r, g, b)
      if (top <= KNEE) continue
      // the brightest channel decides how close to burning this pixel is
      const k = curve[top]! / top
      d[i] = r * k
      d[i + 1] = g * k
      d[i + 2] = b * k
    }
    await pauseForOthers()
  }
}
