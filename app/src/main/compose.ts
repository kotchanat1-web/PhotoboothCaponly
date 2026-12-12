import { writeFile } from 'node:fs/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { createCanvas, loadImage, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas'
import type { TemplateDef } from './templates'
import { drawText } from './textLayout'

// IMG-3: compose captured photos into the template at full print resolution (600 dpi).
// DEC-011: @napi-rs/canvas (Skia).

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** "cover" fit: scale the source so it fills the box, centred; the overflow is cropped. */
export function coverRect(srcW: number, srcH: number, boxW: number, boxH: number): Box {
  const scale = Math.max(boxW / srcW, boxH / srcH)
  const w = srcW * scale
  const h = srcH * scale
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h }
}

/** "contain" fit: scale the source to fit inside the box, centred. */
export function containRect(srcW: number, srcH: number, boxW: number, boxH: number): Box {
  const scale = Math.min(boxW / srcW, boxH / srcH)
  const w = srcW * scale
  const h = srcH * scale
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h }
}

export type PhotoSource = Image | Canvas | { fill: string }

function drawInBox(
  ctx: SKRSContext2D,
  box: Box,
  rotation: number,
  opacity: number,
  draw: (w: number, h: number) => void
): void {
  ctx.save()
  ctx.globalAlpha = opacity
  // rotate around the element centre *(inferred from the old designer — verified against preview.png in tests)*
  ctx.translate(box.x + box.w / 2, box.y + box.h / 2)
  ctx.rotate((rotation * Math.PI) / 180)
  ctx.translate(-box.w / 2, -box.h / 2)
  draw(box.w, box.h)
  ctx.restore()
}

/** Render a template with the given photos (index 0 = PhotoNumber 1). Returns the canvas.
 * `images` keeps the frame's own pictures open between calls (a video draws the same template many times). */
export async function renderTemplate(t: TemplateDef, photos: PhotoSource[], images?: Map<string, Image>) {
  if (photos.length < t.photos.length) throw new Error(`template ${t.id} needs ${t.photos.length} photos, got ${photos.length}`)
  const canvas = createCanvas(t.width, t.height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = t.background
  ctx.fillRect(0, 0, t.width, t.height)
  ctx.imageSmoothingQuality = 'high'

  for (const el of t.elements) {
    if (el.kind === 'photo') {
      const src = photos[el.photoNumber - 1]!
      drawInBox(ctx, el, el.rotation, el.opacity, (w, h) => {
        ctx.beginPath()
        ctx.rect(0, 0, w, h)
        ctx.clip()
        if ('fill' in src) {
          ctx.fillStyle = src.fill
          ctx.fillRect(0, 0, w, h)
        } else {
          const r = coverRect(src.width, src.height, w, h)
          ctx.drawImage(src, r.x, r.y, r.w, r.h)
        }
      })
    } else if (el.kind === 'text') {
      drawInBox(ctx, el, el.rotation, el.opacity, () => drawText(ctx, el))
    } else if (el.kind === 'rect') {
      drawInBox(ctx, el, el.rotation, el.opacity, (w, h) => {
        if (el.fill) {
          ctx.fillStyle = el.fill
          ctx.fillRect(0, 0, w, h)
        }
        if (el.stroke && el.lineWidth > 0) {
          ctx.strokeStyle = el.stroke
          ctx.lineWidth = el.lineWidth
          ctx.strokeRect(el.lineWidth / 2, el.lineWidth / 2, w - el.lineWidth, h - el.lineWidth)
        }
      })
    } else {
      let img = images?.get(el.path)
      if (!img) {
        img = await loadImage(el.path)
        images?.set(el.path, img)
      }
      drawInBox(ctx, el, el.rotation, el.opacity, (w, h) => {
        // KeepAspect=True → fit inside the box *(inferred)*; False → stretch to the box
        const r = el.keepAspect ? containRect(img.width, img.height, w, h) : { x: 0, y: 0, w, h }
        ctx.drawImage(img, r.x, r.y, r.w, r.h)
      })
    }
  }
  if (t.mono) toGray(ctx, t.width, t.height)
  return canvas
}

/** DEC-058: a black-and-white newspaper page (Rec. 601 luma, the way newsprint photos usually look) */
export function toGray(ctx: SKRSContext2D, w: number, h: number): void {
  // in bands, so a 17 MP page does not need a second full copy of its pixels at once
  const band = 512
  for (let y = 0; y < h; y += band) {
    const rows = Math.min(band, h - y)
    const img = ctx.getImageData(0, y, w, rows)
    const d = img.data
    for (let i = 0; i < d.length; i += 4) {
      const v = (d[i]! * 299 + d[i + 1]! * 587 + d[i + 2]! * 114 + 500) / 1000
      d[i] = d[i + 1] = d[i + 2] = v
    }
    ctx.putImageData(img, 0, y)
  }
}

/**
 * A decoded 24 MP photo holds ~96 MB outside the JS heap, where V8 does not notice it, so unused ones pile up.
 * Ask for a collection explicitly after each large image.
 */
let collect: (() => void) | null = null
export function freeImages(): void {
  if (!collect) {
    setFlagsFromString('--expose-gc')
    collect = runInNewContext('gc') as () => void
  }
  collect()
}

/** Changes one photo at print size; `whole` = where the whole photo lies in pixels of `slot` (its edges may be cut off). */
export type SlotEdit = (slot: Canvas, path: string, whole: Box) => Promise<void>

/**
 * Like composeToFile, for DSLR files: photos are opened one at a time and reduced to their slot size first.
 * Six 24 MP photos open together need ~600 MB; a long print queue made the program grow to 2.8 GB (CHG-012).
 */
export async function composeLargePhotos(t: TemplateDef, photoPaths: string[], outPath: string, edit?: SlotEdit): Promise<void> {
  const photos: Canvas[] = []
  for (const [i, slot] of t.photos.entries()) {
    photos.push(await openAtSlotSize(photoPaths[i]!, slot, edit))
    freeImages()
  }
  const canvas = await renderTemplate(t, photos)
  await writeFile(outPath, await canvas.encode('jpeg', 95))
}

async function openAtSlotSize(path: string, slot: { w: number; h: number }, edit?: SlotEdit): Promise<Canvas> {
  const img = await loadImage(path)
  const c = createCanvas(Math.ceil(slot.w), Math.ceil(slot.h))
  const ctx = c.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  const r = coverRect(img.width, img.height, c.width, c.height)
  ctx.drawImage(img, r.x, r.y, r.w, r.h)
  await edit?.(c, path, r)
  return c
}

/** Compose captured JPEG files into the template and write a JPEG to `outPath`. */
export async function composeToFile(t: TemplateDef, photoPaths: string[], outPath: string): Promise<void> {
  const photos = await Promise.all(photoPaths.map((p) => loadImage(p)))
  const canvas = await renderTemplate(t, photos)
  await writeFile(outPath, await canvas.encode('jpeg', 95))
}
