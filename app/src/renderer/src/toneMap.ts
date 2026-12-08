/**
 * DEC-043: make the DSLR live view look like the photo will. The camera's live view brightens itself, so each frame
 * gets the exposure change (stops of light, with highlights clipping like in a photo) that brings its mean brightness
 * to the target — what the next photo will measure, worked out by main from the last photo and the settings now.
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

/** red ÷ green and blue ÷ green of the frame's mean linear light (every 4th pixel) */
export function channelRatios(rgba: Uint8ClampedArray): [number, number] {
  let r = 0
  let g = 0
  let b = 0
  for (let i = 0; i < rgba.length; i += 16) {
    r += LIN[rgba[i]!]!
    g += LIN[rgba[i + 1]!]!
    b += LIN[rgba[i + 2]!]!
  }
  return g > 0 ? [r / g, b / g] : [0, 0]
}
const LIN = Float64Array.from({ length: 256 }, (_, v) => (v / 255) ** 2.2)

/** remembers the change between frames so the picture does not flicker when the camera's own brightness jumps */
export class ToneMapper {
  private s = 0
  private r = 0
  private b = 0
  constructor(private readonly smooth = 0.35) {}

  apply(rgba: Uint8ClampedArray, target: number | null | undefined, tint?: [number, number] | null): void {
    if (target == null) {
      this.s = 0
      this.r = this.b = 0
      return
    }
    this.s += this.smooth * (stopsFor(histogram(rgba), target) - this.s)
    if (tint) {
      // the photo's colour: red and blue moved against green, in stops, at most ±1.5
      const [fr, fb] = channelRatios(rgba)
      const clamp = (x: number) => Math.max(-1.5, Math.min(1.5, x))
      if (fr > 0) this.r += this.smooth * (clamp(Math.log2(tint[0] / fr)) - this.r)
      if (fb > 0) this.b += this.smooth * (clamp(Math.log2(tint[1] / fb)) - this.b)
    } else this.r = this.b = 0
    if (Math.abs(this.s) < 0.02 && Math.abs(this.r) < 0.02 && Math.abs(this.b) < 0.02) return
    const tr = lut(this.s + this.r)
    const tg = lut(this.s)
    const tb = lut(this.s + this.b)
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = tr[rgba[i]!]!
      rgba[i + 1] = tg[rgba[i + 1]!]!
      rgba[i + 2] = tb[rgba[i + 2]!]!
    }
  }

  /** stops of light added to the live view now */
  get stops(): number {
    return this.s
  }
}
