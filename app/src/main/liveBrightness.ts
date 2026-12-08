import { readFileSync, writeFileSync } from 'node:fs'
import { createCanvas, loadImage } from '@napi-rs/canvas'

// DEC-040: a Nikon's live view sets its own brightness, not the one of the photo (the D7100 has no exposure
// preview). At every shot compare the live view frame just before it with the photo, and brighten / darken
// the live view on screen by that much, so what the guests see looks like what they get.

export const MIN_GAIN = 0.4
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

/** one shot can be off (someone steps close to the camera): move half way to what it says */
export function blend(prev: number | null, measured: number): number {
  return prev === null ? measured : Math.round(((prev + measured) / 2) * 100) / 100
}

export function loadGain(file: string): number {
  try {
    const g = Number(JSON.parse(readFileSync(file, 'utf8')).gain)
    return g >= MIN_GAIN && g <= MAX_GAIN ? g : 1
  } catch {
    return 1
  }
}

export function saveGain(file: string, gain: number): void {
  try {
    writeFileSync(file, JSON.stringify({ gain }))
  } catch {
    // only a convenience: the next shot measures again
  }
}
