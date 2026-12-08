import type { LiveLook } from '../../shared/types'

/**
 * DEC-043/044: helpers to make the DSLR live view look like the photo. The camera's live view brightens itself, so each frame
 * gets the exposure change (stops of light, with highlights clipping like in a photo) that brings its mean brightness
 * to that of the live view frame the look was made from; then the look (curves to the photo) is applied.
 */

/** 256-bin histogram of luminance (Rec. 709, the same weights main measures the photo with); every `step`-th pixel */
export function histogram(rgba: Uint8ClampedArray, step = 4): Float64Array {
  const h = new Float64Array(256)
  for (let i = 0; i < rgba.length; i += 4 * step) h[Math.round(0.2126 * rgba[i]! + 0.7152 * rgba[i + 1]! + 0.0722 * rgba[i + 2]!)]! += 1
  return h
}

/** sRGB value after `stops` more light: to linear (≈ ^2.2), ×2^stops, clipped at white, back */
function exposed(v: number, stops: number): number {
  return 255 * Math.min(1, Math.pow(v / 255, 2.2) * Math.pow(2, stops)) ** (1 / 2.2)
}

function meanAfter(h: Float64Array, stops: number): number {
  let sum = 0
  let n = 0
  for (let v = 0; v < 256; v++) {
    if (!h[v]) continue
    sum += h[v]! * exposed(v, stops)
    n += h[v]!
  }
  return n ? sum / n : 0
}

export const MAX_STOPS = 8

/** the stops of light that give the frame `target` mean brightness (bisection; the mean rises with the stops) */
export function stopsFor(h: Float64Array, target: number): number {
  let lo = -MAX_STOPS
  let hi = MAX_STOPS
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (meanAfter(h, mid) < target) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

export function lut(stops: number): Uint8ClampedArray {
  const t = new Uint8ClampedArray(256)
  for (let v = 0; v < 256; v++) t[v] = Math.round(exposed(v, stops))
  return t
}

/**
 * DEC-044: shows each live view frame like the last photo. The camera brightens its live view by itself, so the frame
 * is first brought to the brightness of the frame the look was made from, then given the photo's curves.
 */
export class LookMapper {
  private s = 0
  private luts: Uint8ClampedArray[] | null = null
  private builtFor: { s: number; look: LiveLook } | null = null
  constructor(private readonly smooth = 0.35) {}

  apply(rgba: Uint8ClampedArray, look: LiveLook | null | undefined): void {
    if (!look) {
      this.s = 0
      return
    }
    this.s += this.smooth * (stopsFor(histogram(rgba), look.liveMean) - this.s)
    if (!this.luts || this.builtFor?.look !== look || Math.abs(this.builtFor.s - this.s) > 0.01) {
      const e = lut(this.s)
      this.luts = look.curves.map((c) => Uint8ClampedArray.from(e, (v) => c[v] ?? v))
      this.builtFor = { s: this.s, look }
    }
    const [r, g, b] = this.luts as [Uint8ClampedArray, Uint8ClampedArray, Uint8ClampedArray]
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = r[rgba[i]!]!
      rgba[i + 1] = g[rgba[i + 1]!]!
      rgba[i + 2] = b[rgba[i + 2]!]!
    }
  }

  /** stops of light the frame is moved by before the curves */
  get stops(): number {
    return this.s
  }
}
