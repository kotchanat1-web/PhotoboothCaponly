import { readFileSync, writeFileSync } from 'node:fs'
import { createCanvas, loadImage } from '@napi-rs/canvas'

// DEC-040/042/043: a Nikon's live view sets its own brightness, not the one of the photo (the D7100 has no exposure
// preview). At every shot compare the live view frame just before it with the photo, and brighten / darken
// the live view on screen by that much, so what the guests see looks like what they get.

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

/** DEC-042: what a test shot says about the light: mean 0–255 and the parts too bright / too dark to show detail */
export async function lightReport(
  jpeg: Buffer | string,
  faces: { x: number; y: number; w: number; h: number }[] = []
): Promise<{ mean: number; bright: number; dark: number; faceMean?: number }> {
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
  // DEC-043: the skin of the biggest face (the middle of its box: no hair, no background)
  let faceMean: number | undefined
  const f = [...faces].sort((a, b) => b.w * b.h - a.w * a.h)[0]
  if (f) {
    const x0 = Math.floor((f.x + f.w * 0.25) * w), x1 = Math.ceil((f.x + f.w * 0.75) * w)
    const y0 = Math.floor((f.y + f.h * 0.3) * h), y1 = Math.ceil((f.y + f.h * 0.8) * h)
    let fs = 0, fn = 0
    for (let y = Math.max(0, y0); y < Math.min(h, y1); y++)
      for (let xx = Math.max(0, x0); xx < Math.min(w, x1); xx++) {
        const i = (y * w + xx) * 4
        fs += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!
        fn++
      }
    if (fn) faceMean = Math.round(fs / fn)
  }
  return { mean: Math.round(sum / n), bright: Math.round((bright / n) * 1000) / 10, dark: Math.round((dark / n) * 1000) / 10, faceMean }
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
