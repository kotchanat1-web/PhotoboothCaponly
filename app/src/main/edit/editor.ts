import { stat } from 'node:fs/promises'
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas'
import { hasBeauty, isEdited, NO_BEAUTY, type Beauty, type LookInfo, type PhotoEdit } from '../../shared/edit'
import { renderTemplate, type Box, type SlotEdit } from '../compose'
import type { TemplateDef } from '../templates'
import { beautify, type Mesh, type Point } from './beauty'
import type { FaceFinder } from './faces'
import { overExposure, softenHighlights } from './highlights'
import type { LandmarkFinder } from './landmarks'
import { applyLook, type Look } from './looks'
import { retouch } from './retouch'

/** Longest side of the copies previews are made from. */
const SMALL = 700
const PREVIEWS_KEPT = 80

/** One way of editing for previews and prints, in Event mode and in the booth (DEC-030). */
export class PhotoEditor {
  readonly looks: LookInfo[]
  private small = new Map<string, Promise<Canvas>>()
  /** DEC-053: how burnt the faces of each photo are (0 = fine), worked out once per photo */
  private burnt = new Map<string, Promise<number>>()
  private protect: boolean
  private landmarks: LandmarkFinder | undefined
  /** DEC-057: the shop's face shape and colour, for every photo */
  private beauty: Beauty = NO_BEAUTY

  constructor(
    private all: Look[],
    private finder: FaceFinder,
    opts: { highlights?: boolean; landmarks?: LandmarkFinder; beauty?: Beauty } = {}
  ) {
    this.looks = all.map(({ id, name }) => ({ id, name }))
    this.protect = opts.highlights === true
    this.landmarks = opts.landmarks
    if (opts.beauty) this.beauty = { ...opts.beauty }
  }

  /** DEC-057: from the next preview or print on */
  setBeauty(b: Beauty): void {
    this.beauty = { ...b }
  }

  private get beautyOn(): boolean {
    return this.landmarks !== undefined && hasBeauty(this.beauty)
  }

  /** DEC-053: with highlight protection on, every photo goes through apply() (it changes only those with burnt faces) */
  private needs(e: PhotoEdit): boolean {
    return this.protect || this.beautyOn || isEdited(e)
  }

  /** For composeLargePhotos: edits each photo at print size, after it was cut to its place in the frame. */
  /** DEC-035: the colour table alone, for video frames (no face retouching there) */
  look(id: string): Look | undefined {
    return this.all.find((l) => l.id === id)
  }

  forPrint(e: PhotoEdit): SlotEdit | undefined {
    if (!this.needs(e)) return undefined
    return async (slot, path, whole) => this.apply(slot, e, await this.key(path), path, whole)
  }

  /** One whole photo, edited, at most `max` pixels long: the single pictures on the guest page. */
  async photo(path: string, e: PhotoEdit, max: number): Promise<Canvas> {
    const img = await loadImage(path)
    const s = Math.min(1, max / Math.max(img.width, img.height))
    const c = createCanvas(Math.max(1, Math.round(img.width * s)), Math.max(1, Math.round(img.height * s)))
    const g = c.getContext('2d')
    g.imageSmoothingQuality = 'high'
    g.drawImage(img, 0, 0, c.width, c.height)
    if (this.needs(e)) await this.apply(c, e, await this.key(path), path, { x: 0, y: 0, w: c.width, h: c.height })
    return c
  }

  /** A small edited copy of a photo; `from` may be an existing thumbnail of it. */
  async preview(path: string, e: PhotoEdit, from = path): Promise<Canvas> {
    const key = await this.key(path)
    const raw = e === RAW
    const b = this.beautyOn ? `${this.beauty.slim},${this.beauty.eyes},${this.beauty.makeup},${this.beauty.tone}` : ''
    const id = `${key}|${from}|${raw ? 'raw' : `${e.look}|${e.smooth}|${e.blemish}|${e.moles === true}|${b}`}`
    const old = this.small.get(id)
    if (old) return old
    const made = (async () => {
      const c = createCanvas(1, 1)
      const g = c.getContext('2d')
      // the small copy as taken is made once and shared by every way of editing it
      const src = !raw && this.needs(e) ? await this.preview(path, RAW, from) : await loadImage(from)
      const s = Math.min(1, SMALL / Math.max(src.width, src.height))
      c.width = Math.max(1, Math.round(src.width * s))
      c.height = Math.max(1, Math.round(src.height * s))
      g.imageSmoothingQuality = 'high'
      g.drawImage(src, 0, 0, c.width, c.height)
      if (!raw && this.needs(e)) await this.apply(c, e, key, path, { x: 0, y: 0, w: c.width, h: c.height })
      return c
    })()
    this.small.set(id, made)
    made.catch(() => this.small.delete(id))
    if (this.small.size > PREVIEWS_KEPT) this.small.delete(this.small.keys().next().value!)
    return made
  }

  /** The frame with edited photos, as JPEG: what the customer sees is what gets printed. */
  async previewFrame(t: TemplateDef, paths: string[], e: PhotoEdit, height: number): Promise<Buffer> {
    const full = await renderTemplate(t, await Promise.all(paths.map((p) => this.preview(p, e))))
    return toJpeg(full, height)
  }

  /**
   * DEC-046 fix: the skin edit cannot be seen on a whole photo shrunk for the screen (a face is a few dozen pixels),
   * so the event's before/after shows the biggest face at full detail, edited the same way as the print.
   * No face found → the whole photo.
   */
  async previewFace(path: string, e: PhotoEdit, size: number): Promise<Buffer> {
    const key = await this.key(path)
    const img = await loadImage(path)
    const faces = await this.finder.of(key, async () => img)
    const f = faces.reduce<(typeof faces)[number] | null>((a, b) => (!a || b.w * b.h > a.w * a.h ? b : a), null)
    if (!f) return this.previewPhoto(path, e, size)
    const box = faceCrop(f, img.width, img.height)
    const s = Math.min(1, size / Math.max(box.w, box.h))
    const c = createCanvas(Math.max(1, Math.round(box.w * s)), Math.max(1, Math.round(box.h * s)))
    const g = c.getContext('2d')
    g.imageSmoothingQuality = 'high'
    g.drawImage(img, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height)
    if (this.needs(e)) await this.apply(c, e, key, path, { x: -box.x * s, y: -box.y * s, w: img.width * s, h: img.height * s })
    return c.encode('jpeg', 88).then((b) => Buffer.from(b))
  }

  async previewPhoto(path: string, e: PhotoEdit, height: number): Promise<Buffer> {
    return toJpeg(await this.preview(path, e), height)
  }

  /** DEC-053: 0 when no face is too bright (or faces cannot be found here); judged on the whole photo, once. */
  burntOf(key: string, path: string): Promise<number> {
    const old = this.burnt.get(key)
    if (old) return old
    const made = (async () => {
      const img = await loadImage(path)
      const faces = await this.finder.of(key, async () => img)
      if (!faces.length) return 0
      const s = Math.min(1, SMALL / Math.max(img.width, img.height))
      const c = createCanvas(Math.max(1, Math.round(img.width * s)), Math.max(1, Math.round(img.height * s)))
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
      return overExposure(c.getContext('2d').getImageData(0, 0, c.width, c.height), faces)
    })().catch(() => 0)
    this.burnt.set(key, made)
    if (this.burnt.size > PREVIEWS_KEPT) this.burnt.delete(this.burnt.keys().next().value!)
    return made
  }

  private async key(path: string): Promise<string> {
    // a photo taken again has the same name
    return `${path}|${(await stat(path)).mtimeMs}`
  }

  /** `whole` = where the whole photo lies, in pixels of `canvas` (parts of it may be outside) */
  private async apply(canvas: Canvas, e: PhotoEdit, key: string, path: string, whole: Box): Promise<void> {
    const burnt = this.protect ? await this.burntOf(key, path) : 0
    if (burnt > 0) {
      const g = canvas.getContext('2d')
      const img = g.getImageData(0, 0, canvas.width, canvas.height)
      await softenHighlights(img, burnt)
      g.putImageData(img, 0, 0)
    }
    // the face points: for the beauty effects, and (CHG-058) to keep pimple removal off lips, eyes, nostrils and hair
    const needPoints = this.landmarks && (this.beautyOn || e.blemish || e.smooth > 0)
    const faces = needPoints || e.smooth > 0 || e.blemish ? await this.finder.of(key, () => loadImage(path)) : []
    const found = needPoints ? await this.landmarks!.of(key, () => loadImage(path), faces) : null
    const meshes = found?.map((m) => (m ? m.map(([x, y, z]): Point => [whole.x + x * whole.w, whole.y + y * whole.h, z === undefined ? undefined : z * whole.w]) : null))
    if (this.beautyOn && meshes) await beautify(canvas, meshes.filter((m): m is Mesh => m !== null), this.beauty)
    if (e.smooth > 0 || e.blemish) {
      const boxes = faces.map((f) => ({ x: whole.x + f.x * whole.w, y: whole.y + f.y * whole.h, w: f.w * whole.w, h: f.h * whole.h }))
      const keep = boxes.map((f) => f.x + f.w > 0 && f.y + f.h > 0 && f.x < canvas.width && f.y < canvas.height)
      await retouch(
        canvas,
        boxes.filter((_, i) => keep[i]),
        e,
        meshes?.filter((_, i) => keep[i])
      )
    }
    const look = this.all.find((l) => l.id === e.look)
    if (!look) return
    const g = canvas.getContext('2d')
    const img = g.getImageData(0, 0, canvas.width, canvas.height)
    await applyLook(img, look)
    g.putImageData(img, 0, 0)
  }
}

/** A preview "as taken": shared by every edit of the photo, never edited itself. */
const RAW: PhotoEdit = { look: '', smooth: 0, blemish: false }

/** Head and shoulders around a face (face box in 0–1 of the photo) → pixels of the photo, kept inside it. */
export function faceCrop(f: { x: number; y: number; w: number; h: number }, width: number, height: number): { x: number; y: number; w: number; h: number } {
  const cx = (f.x + f.w / 2) * width
  const cy = (f.y + f.h / 2) * height
  const side = Math.min(width, height, Math.max(f.w * width, f.h * height) * 2.4)
  const w = Math.min(width, side * 1.25)
  const h = Math.min(height, side)
  const x = Math.round(Math.min(Math.max(0, cx - w / 2), width - w))
  const y = Math.round(Math.min(Math.max(0, cy - h * 0.45), height - h))
  return { x, y, w: Math.round(w), h: Math.round(h) }
}

function toJpeg(src: Canvas, height: number): Promise<Buffer> {
  const s = Math.min(1, height / src.height)
  const c = createCanvas(Math.max(1, Math.round(src.width * s)), Math.max(1, Math.round(src.height * s)))
  const g = c.getContext('2d')
  g.imageSmoothingQuality = 'high'
  g.drawImage(src, 0, 0, c.width, c.height)
  return c.encode('jpeg', 88)
}

