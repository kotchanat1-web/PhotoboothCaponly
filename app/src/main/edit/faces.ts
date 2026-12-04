import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createCanvas, type Canvas, type Image } from '@napi-rs/canvas'
import type { Logger } from '../logger'
import type { Face } from './retouch'

// DEC-030: the face detector that is part of Windows, through PhotoboothFace.exe. Offline, nothing leaves this PC.

const LONG_SIDE = 1280
const TIMEOUT_MS = 10_000

/** Faces as parts of the picture (0..1), so they fit any size of it. Fails when the detector does not work here. */
export function findFaces(exe: string, img: Image | Canvas): Promise<Face[]> {
  if (!existsSync(exe)) return Promise.reject(new Error(`not found: ${exe}`))
  const s = Math.min(1, LONG_SIDE / Math.max(img.width, img.height))
  const w = Math.max(1, Math.round(img.width * s))
  const h = Math.max(1, Math.round(img.height * s))
  const g = createCanvas(w, h).getContext('2d')
  g.drawImage(img, 0, 0, w, h)
  const d = g.getImageData(0, 0, w, h).data
  const input = Buffer.alloc(8 + w * h)
  input.writeInt32LE(w, 0)
  input.writeInt32LE(h, 4)
  for (let i = 0; i < w * h; i++) input[8 + i] = 0.299 * d[i * 4]! + 0.587 * d[i * 4 + 1]! + 0.114 * d[i * 4 + 2]!
  return new Promise((ok, fail) => {
    const p = spawn(exe, [], { windowsHide: true, timeout: TIMEOUT_MS })
    let out = ''
    p.on('error', fail)
    p.stdin.on('error', () => undefined)
    p.stderr.resume()
    p.stdout.on('data', (b: Buffer) => (out += b.toString()))
    p.on('close', () => {
      try {
        const r = JSON.parse(out) as { ok: true; faces: [number, number, number, number][] } | { ok: false; error: string }
        if (!r.ok) throw new Error(r.error)
        ok(r.faces.map(([x, y, fw, fh]) => ({ x: x / w, y: y / h, w: fw / w, h: fh / h })))
      } catch (e) {
        fail(out ? (e as Error) : new Error('the face finder did not answer'))
      }
    })
    p.stdin.end(input)
  })
}

/** Remembers the faces of each photo: preview and print must treat the same ones. */
export class FaceFinder {
  private known = new Map<string, Promise<Face[]>>()
  private reported = false

  constructor(private exe: string, private logger: Logger) {}

  of(key: string, open: () => Promise<Image | Canvas>): Promise<Face[]> {
    const old = this.known.get(key)
    if (old) return old
    const found = open()
      .then((img) => findFaces(this.exe, img))
      .catch((e: unknown) => {
        // no faces = skin is still smoothed by its colour, pimples stay; never a reason to lose a print
        if (!this.reported) this.logger.log('error', 'faces.failed', { error: String(e) })
        this.reported = true
        return []
      })
    this.known.set(key, found)
    if (this.known.size > 500) this.known.delete(this.known.keys().next().value!)
    return found
  }
}
