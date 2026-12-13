import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createCanvas, ImageData, loadImage, type Canvas, type Image } from '@napi-rs/canvas'
import { coverRect, freeImages, renderTemplate, type PhotoSource } from './compose'
import { applyLook, type Look } from './edit/looks'
import type { TemplateDef } from './templates'

// DEC-035: the moving pictures of a kiosk session, made from the live view the customer saw while counting down.
// "video" = the print frame with every slot moving; "gif" = one shot, full screen, short loop (an mp4: phones play it
// smaller and sharper than a real GIF). Both play forward then backward, so the loop has no jump.
// The look (colour table) is applied; face smoothing is not — it needs face finding on every frame.

export interface MotionFile {
  kind: 'video' | 'gif'
  /** file names inside the session folder */
  file: string
  poster: string
  w: number
  h: number
}

export interface MotionInput {
  ffmpeg: string
  template: TemplateDef
  /** per PhotoNumber: the clip recorded before that shot, or null */
  clips: (string | null)[]
  /** per PhotoNumber: the photo itself, used where there is no clip */
  stills: string[]
  look?: Look
  dir: string
  /** file name start, e.g. the session id */
  base: string
  /** CHG-069: seconds kept from the end of each clip (default CLIP_SEC; the newspaper booth keeps its 5 s) */
  clipSec?: number
  /** CHG-069: height of the frame video (default VIDEO_HEIGHT) */
  videoHeight?: number
}

export const FPS = 15
/** the last seconds before the shutter: the pose, not the waiting */
const CLIP_SEC = 2.4
const VIDEO_HEIGHT = 1620
const GIF_W = 720
const GIF_H = 1080
const RUN_MS = 180_000

export async function makeMotion(m: MotionInput): Promise<MotionFile[]> {
  const usable = m.clips.map((c) => (c && existsSync(c) ? c : null))
  if (!usable.some(Boolean)) return []
  const out: MotionFile[] = []
  out.push(await frameVideo(m, usable))
  const first = usable.find(Boolean)!
  out.push(await loopOf(m, first))
  return out
}

/** The print frame, every slot moving. */
async function frameVideo(m: MotionInput, clips: (string | null)[]): Promise<MotionFile> {
  const s = (m.videoHeight ?? VIDEO_HEIGHT) / m.template.height
  const t = scaled(m.template, s)
  const slots: Canvas[][] = []
  for (const [i, slot] of t.photos.entries()) {
    const w = Math.ceil(slot.w)
    const h = Math.ceil(slot.h)
    const clip = clips[i]
    let frames: (Buffer | Canvas)[] = clip ? await decode(m.ffmpeg, clip, w, h, m.clipSec).catch(() => []) : []
    if (!frames.length) frames = [await still(m.stills[i]!, w, h)]
    slots.push(await coloured(frames, w, h, m.look))
  }
  const n = Math.max(...slots.map((f) => f.length))
  const images = new Map<string, Image>()
  const file = `${m.base}-video.mp4`
  const poster = `${m.base}-video.jpg`
  await encode(m.ffmpeg, join(m.dir, file), t.width, t.height, boomerang(n), async (i) => {
    const c = await renderTemplate(t, slots.map((f) => f[Math.min(i, f.length - 1)]!) as PhotoSource[], images)
    if (i === n - 1) await writeFile(join(m.dir, poster), await c.encode('jpeg', 85))
    return c
  })
  freeImages()
  return { kind: 'video', file, poster, w: t.width, h: t.height }
}

/** One shot full screen. */
async function loopOf(m: MotionInput, clip: string): Promise<MotionFile> {
  const frames = await coloured(await decode(m.ffmpeg, clip, GIF_W, GIF_H, m.clipSec), GIF_W, GIF_H, m.look)
  const file = `${m.base}-gif.mp4`
  const poster = `${m.base}-gif.jpg`
  await encode(m.ffmpeg, join(m.dir, file), GIF_W, GIF_H, boomerang(frames.length), async (i) => {
    if (i === frames.length - 1) await writeFile(join(m.dir, poster), await frames[i]!.encode('jpeg', 85))
    return frames[i]!
  })
  return { kind: 'gif', file, poster, w: GIF_W, h: GIF_H }
}

/** 0 1 2 … n-1 n-2 … 1 */
export function boomerang(n: number): number[] {
  const fwd = Array.from({ length: n }, (_, i) => i)
  return n < 3 ? fwd : [...fwd, ...fwd.slice(1, -1).reverse()]
}

function scaled(t: TemplateDef, s: number): TemplateDef {
  const even = (v: number) => Math.max(2, Math.round((v * s) / 2) * 2)
  const box = <T extends { x: number; y: number; w: number; h: number }>(e: T): T => ({ ...e, x: e.x * s, y: e.y * s, w: e.w * s, h: e.h * s })
  // CHG-069: a newspaper page's words and lines get smaller with it
  const elements = t.elements.map((e) => {
    const b = box(e)
    if (b.kind === 'text') return { ...b, size: b.size * s, gap: b.gap * s, letterSpacing: b.letterSpacing * s }
    if (b.kind === 'rect') return { ...b, lineWidth: b.lineWidth * s }
    return b
  })
  return { ...t, width: even(t.width), height: even(t.height), photos: t.photos.map(box), elements }
}

async function still(path: string, w: number, h: number): Promise<Canvas> {
  const c = createCanvas(w, h)
  try {
    const img = await loadImage(path)
    const r = coverRect(img.width, img.height, w, h)
    const ctx = c.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, r.x, r.y, r.w, r.h)
  } finally {
    freeImages()
  }
  return c
}

async function coloured(frames: (Canvas | Buffer)[], w: number, h: number, look?: Look): Promise<Canvas[]> {
  const out: Canvas[] = []
  for (const f of frames) {
    let c: Canvas
    if (Buffer.isBuffer(f)) {
      c = createCanvas(w, h)
      c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(f.buffer, f.byteOffset, f.length), w, h), 0, 0)
    } else c = f
    if (look) {
      const g = c.getContext('2d')
      const img = g.getImageData(0, 0, w, h)
      await applyLook(img, look)
      g.putImageData(img, 0, 0)
    }
    out.push(c)
  }
  return out
}

/** The last CLIP_SEC of a clip as RGBA frames of exactly w×h (cover crop). */
export async function decode(ffmpeg: string, clip: string, w: number, h: number, sec = CLIP_SEC): Promise<Buffer[]> {
  const keep = Math.round(sec * FPS)
  const size = w * h * 4
  const frames: Buffer[] = []
  let pending: Buffer = Buffer.alloc(0)
  await run(
    ffmpeg,
    ['-v', 'error', '-i', clip, '-vf', `fps=${FPS},scale=${w}:${h}:force_original_aspect_ratio=increase:flags=bicubic,crop=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'],
    (chunk) => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk
      while (pending.length >= size) {
        frames.push(Buffer.from(pending.subarray(0, size)))
        pending = pending.subarray(size)
        if (frames.length > keep) frames.shift()
      }
    }
  )
  return frames
}

async function encode(ffmpeg: string, out: string, w: number, h: number, order: number[], frame: (i: number) => Promise<Canvas>): Promise<void> {
  const args = ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(FPS), '-i', 'pipe:0']
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out)
  await run(ffmpeg, args, undefined, async (stdin) => {
    // frames are drawn again on the way back: keeping them all would hold ~250 MB
    for (const i of order) {
      const d = (await frame(i)).getContext('2d').getImageData(0, 0, w, h).data
      const raw = Buffer.from(d.buffer, d.byteOffset, d.length)
      if (!stdin.write(raw)) await new Promise((r) => stdin.once('drain', r))
    }
    stdin.end()
  })
}

function run(exe: string, args: string[], onData?: (b: Buffer) => void, feed?: (stdin: NodeJS.WritableStream) => Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let err = ''
    const timer = setTimeout(() => p.kill(), RUN_MS)
    p.stdout.on('data', (b: Buffer) => onData?.(b))
    p.stderr.on('data', (b: Buffer) => (err = (err + b.toString()).slice(-2000)))
    p.stdin.on('error', () => {}) // ffmpeg stopped early: the exit code tells why
    p.on('error', (e) => {
      clearTimeout(timer)
      reject(new Error(`ffmpeg cannot start (${exe}): ${e.message}`))
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`ffmpeg failed (${code}): ${err.trim()}`))
    })
    if (feed) feed(p.stdin).catch((e) => (p.kill(), reject(e)))
    else p.stdin.end()
  })
}
