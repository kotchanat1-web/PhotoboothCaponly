import { readFileSync, writeFileSync } from 'node:fs'
import { createCanvas, loadImage } from '@napi-rs/canvas'

// DEC-040/042: a Nikon's live view sets its own brightness, not the one of the photo (the D7100 has no exposure
// preview). At every shot compare the live view frame just before it with the photo, and brighten / darken
// the live view on screen by that much, so what the guests see looks like what they get.

export const MIN_GAIN = 0.1
export const MAX_GAIN = 5

/** mean brightness 0–255 of a JPEG (sRGB values, what CSS brightness() multiplies) */
export async function meanBrightness(jpeg: Buffer | string): Promise<number> {
  const img = await loadImage(jpeg)
  const c = createCanvas(32, 32)
  const x = c.getContext('2d')
  x.drawImage(img, 0, 0, 32, 32)
  const d = x.getImageData(0, 0, 32, 32).data
  let sum = 0
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!
  return sum / (d.length / 4)
}

/** the factor for the live view on screen; null = this pair says nothing (a black frame, nothing to see) */
export function gainFor(liveMean: number, photoMean: number): number | null {
  if (liveMean < 3 || photoMean < 3) return null
  const g = photoMean / liveMean
  return Math.round(Math.min(MAX_GAIN, Math.max(MIN_GAIN, g)) * 100) / 100
}

/**
 * DEC-042: how much light a setting lets in (shutter s × ISO / F²); null = cannot tell (Bulb, unknown text).
 * The D7100's live view keeps its own brightness whatever the settings (measured: 1/80 → 1/4000 left it the same),
 * so a change of setting is put on the screen by this, until the next photo measures again.
 */
export function exposureOf(s: { shutterspeed?: string; aperture?: string; iso?: string }): number | null {
  const t = shutterSeconds(s.shutterspeed ?? '')
  const f = Number.parseFloat((s.aperture ?? '').replace(/^f\/?/i, ''))
  const iso = isoNumber(s.iso ?? '')
  if (!t || !(f > 0) || !iso) return null
  return (t * iso) / (f * f)
}

function shutterSeconds(v: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/.exec(v)
  if (m) return Number(m[1]) / Number(m[2])
  const n = /^\s*(\d+(?:\.\d+)?)\s*(s|"|'')?\s*$/i.exec(v)
  return n ? Number(n[1]) : null
}

/** "100", "Hi 1" (Nikon: steps above 6400), "Lo 0.7" (steps below 100) */
function isoNumber(v: string): number | null {
  const hi = /^\s*hi\s*(\d+(?:\.\d+)?)/i.exec(v)
  if (hi) return 6400 * 2 ** Number(hi[1])
  const lo = /^\s*lo\s*(\d+(?:\.\d+)?)/i.exec(v)
  if (lo) return 100 / 2 ** Number(lo[1])
  const n = Number.parseFloat(v)
  return n > 0 ? n : null
}

const SHOWN_MIN = 0.05
const SHOWN_MAX = 10

/**
 * The live view brightening: measured at each photo (photo ÷ live view, at that photo's exposure), then moved by
 * how much more / less light the settings let in now. sRGB values: light ×k shows as about ×k^(1/2.2).
 */
export class LiveBrightness {
  private base: number | null = null
  private refE: number | null = null
  private nowE: number | null = null

  constructor(private file: string, private onChange: (gain: number) => void = () => undefined) {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8')) as { gain?: unknown; exposure?: unknown }
      const g = Number(j.gain)
      if (g >= MIN_GAIN && g <= MAX_GAIN) this.base = g
      const e = Number(j.exposure)
      if (e > 0) this.refE = this.nowE = e
    } catch {
      // nothing measured yet on this PC
    }
  }

  get gain(): number {
    const g = (this.base ?? 1) * this.shift(this.refE, this.nowE)
    return Math.round(Math.min(SHOWN_MAX, Math.max(SHOWN_MIN, g)) * 100) / 100
  }

  /** a photo was taken at exposure e (null = unknown): it is the truth now — the lights may just have been moved */
  measured(measured: number, e: number | null): number {
    this.base = measured
    // unknown → the settings did not change since they were last read
    this.refE = this.nowE = e ?? this.nowE
    this.save()
    this.onChange(this.gain)
    return this.base
  }

  /** the settings now (read from the camera or just set) */
  exposureNow(e: number | null): void {
    if (e === null || e === this.nowE) return
    this.nowE = e
    this.onChange(this.gain)
  }

  private shift(from: number | null, to: number | null): number {
    return from && to ? (to / from) ** (1 / 2.2) : 1
  }

  private save(): void {
    try {
      writeFileSync(this.file, JSON.stringify({ gain: this.base, exposure: this.refE }))
    } catch {
      // only a convenience: the next shot measures again
    }
  }
}

/** DEC-042: what a test shot says about the light: mean 0–255 and the parts too bright / too dark to show detail */
export async function lightReport(jpeg: Buffer | string): Promise<{ mean: number; bright: number; dark: number }> {
  const img = await loadImage(jpeg)
  const w = 200
  const h = Math.max(1, Math.round((img.height / img.width) * w))
  const x = createCanvas(w, h).getContext('2d')
  x.drawImage(img, 0, 0, w, h)
  const d = x.getImageData(0, 0, w, h).data
  let sum = 0
  let bright = 0
  let dark = 0
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!
    sum += y
    if (Math.max(d[i]!, d[i + 1]!, d[i + 2]!) >= 250) bright++
    if (y <= 8) dark++
  }
  const n = d.length / 4
  return { mean: Math.round(sum / n), bright: Math.round((bright / n) * 1000) / 10, dark: Math.round((dark / n) * 1000) / 10 }
}

/** a JPEG small enough to show on screen, as a data: URL */
export async function previewUrl(jpeg: Buffer | string, longSide = 1600): Promise<string> {
  const img = await loadImage(jpeg)
  const s = Math.min(1, longSide / Math.max(img.width, img.height))
  const c = createCanvas(Math.round(img.width * s), Math.round(img.height * s))
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  return `data:image/jpeg;base64,${(await c.encode('jpeg', 85)).toString('base64')}`
}

/** DEC-041: where to focus for these faces (parts 0..1): the biggest one, a little above its middle (the eyes) */
export function faceToFocus(faces: { x: number; y: number; w: number; h: number }[]): { x: number; y: number } | null {
  const f = [...faces].sort((a, b) => b.w * b.h - a.w * a.h)[0]
  if (!f) return null
  const r = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000
  return { x: r(f.x + f.w / 2), y: r(f.y + f.h * 0.4) }
}
