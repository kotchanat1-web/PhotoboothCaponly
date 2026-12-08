import { readFileSync, writeFileSync } from 'node:fs'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import type { LiveLook } from '../shared/types'

// DEC-044: the live view on screen looks like the last real photo. A live view frame taken just before the photo
// and the photo show the same scene, so the curve that turns one into the other (per colour, by histogram matching)
// is the difference between the camera's live view and its photo: brightness, contrast, colour, blown-out parts.

const SIZE = 160

/** 256-bin histograms of red, green, blue */
export async function channelHistograms(jpeg: Buffer | string): Promise<[Float64Array, Float64Array, Float64Array]> {
  const img = await loadImage(jpeg)
  const h = Math.max(1, Math.round((SIZE * img.height) / img.width))
  const c = createCanvas(SIZE, h)
  const x = c.getContext('2d')
  x.drawImage(img, 0, 0, SIZE, h)
  const d = x.getImageData(0, 0, SIZE, h).data
  const out: [Float64Array, Float64Array, Float64Array] = [new Float64Array(256), new Float64Array(256), new Float64Array(256)]
  for (let i = 0; i < d.length; i += 4) {
    out[0][d[i]!]! += 1
    out[1][d[i + 1]!]! += 1
    out[2][d[i + 2]!]! += 1
  }
  return out
}

function cdf(h: Float64Array): Float64Array {
  const c = new Float64Array(256)
  let n = 0
  for (const v of h) n += v
  let s = 0
  for (let v = 0; v < 256; v++) {
    // the middle of the bin, so a flat picture maps onto itself
    c[v] = n ? (s + h[v]! / 2) / n : v / 255
    s += h[v]!
  }
  return c
}

/** value v of `from` → the value at the same place of `to`; kept rising, so the picture keeps its order of light */
export function matchCurve(from: Float64Array, to: Float64Array): number[] {
  const a = cdf(from)
  const b = cdf(to)
  const out: number[] = []
  let u = 0
  for (let v = 0; v < 256; v++) {
    while (u < 255 && b[u]! < a[v]!) u++
    // between the two neighbouring bins of `to`
    const lo = u > 0 ? b[u - 1]! : 0
    const t = u > 0 && b[u]! > lo ? (a[v]! - lo) / (b[u]! - lo) : 1
    out.push(Math.max(out[v - 1] ?? 0, Math.min(255, Math.round(u - 1 + Math.max(0, Math.min(1, t))))))
  }
  return out
}

export function luma(h: [Float64Array, Float64Array, Float64Array]): number {
  const mean = (x: Float64Array) => {
    let s = 0
    let n = 0
    for (let v = 0; v < 256; v++) {
      s += v * x[v]!
      n += x[v]!
    }
    return n ? s / n : 0
  }
  return 0.2126 * mean(h[0]) + 0.7152 * mean(h[1]) + 0.0722 * mean(h[2])
}

/** a live view frame darker or brighter than this was caught while the camera was busy (shooting, aperture moving) */
export const LIVE_MEAN_RANGE = [40, 235] as const

/**
 * DEC-044 fix: a look made from a nearly black live frame (mean 16 seen on the D7100 right after the aperture changed)
 * turned the whole screen white with magenta/yellow blocks. Such a look is never used.
 */
export function usableLook(look: LiveLook): boolean {
  return look.liveMean >= LIVE_MEAN_RANGE[0] && look.liveMean <= LIVE_MEAN_RANGE[1]
}

export async function makeLook(live: Buffer, photo: Buffer | string): Promise<LiveLook | null> {
  const [l, p] = await Promise.all([channelHistograms(live), channelHistograms(photo)])
  const liveMean = luma(l)
  const look = { curves: [matchCurve(l[0], p[0]), matchCurve(l[1], p[1]), matchCurve(l[2], p[2])], liveMean: Math.round(liveMean * 10) / 10 }
  return usableLook(look) ? look : null
}

/** the last look and whether the screen uses it; kept across restarts */
export class LookStore {
  look: LiveLook | null = null
  simulate = true

  constructor(private file: string, private onChange: (shown: LiveLook | null, simulate: boolean) => void = () => undefined) {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8')) as { look?: LiveLook; simulate?: unknown }
      if (j.simulate === false) this.simulate = false
      const ok = (c: unknown) => Array.isArray(c) && c.length === 256 && c.every((n) => typeof n === 'number')
      if (j.look && Array.isArray(j.look.curves) && j.look.curves.length === 3 && j.look.curves.every(ok) && usableLook(j.look)) this.look = j.look
    } catch {
      // nothing measured yet on this PC
    }
  }

  /** what the screen shows the live view with (null = as the camera sends it) */
  get shown(): LiveLook | null {
    return this.simulate ? this.look : null
  }

  set(look: LiveLook): void {
    this.look = look
    this.save()
  }

  setSimulate(on: boolean): void {
    this.simulate = on
    this.save()
  }

  private save(): void {
    try {
      writeFileSync(this.file, JSON.stringify({ look: this.look, simulate: this.simulate }))
    } catch {
      // only a convenience: the next photo measures again
    }
    this.onChange(this.shown, this.simulate)
  }
}
