import { randomUUID } from 'node:crypto'
import { createCanvas, type Canvas, type Image } from '@napi-rs/canvas'
import type { Logger } from '../logger'
import type { Point } from './beauty'
import type { Face } from './retouch'

// DEC-057: the 478 points of each face, by MediaPipe Face Landmarker (Apache 2.0) running in a hidden window
// of this program: offline, nothing leaves this PC. The Windows face finder says where the faces are; each is cut
// out bigger than the face and looked at on its own, so faces small in a group photo are found as well.

/** Side of the square each face is looked at in. */
const CROP_PX = 512
const TIMEOUT_MS = 20_000

/** Runs one look in the hidden window: picture (JPEG) → the points of the face at its centre, 0..1 of the
 *  picture (z: depth, about the scale of x). */
export type MeshRunner = (jpeg: Buffer) => Promise<Point[] | null>

/** Points as parts (0..1) of the whole photo, like Face (z: depth, in parts of the photo's width). */
export type FaceMesh = Point[]

export class LandmarkFinder {
  private known = new Map<string, Promise<(FaceMesh | null)[] | null>>()
  private reported = false

  constructor(
    private run: MeshRunner,
    private logger: Logger
  ) {}

  /** `faces` as parts (0..1) of the photo → their points in the same order, null where no face was found in the box
   *  (the back of a head, a pattern); null for all = the finder could not look (CHG-058: then the old way is used) */
  of(key: string, open: () => Promise<Image | Canvas>, faces: Face[]): Promise<(FaceMesh | null)[] | null> {
    const old = this.known.get(key)
    if (old) return old
    const found = (async () => {
      if (!faces.length) return []
      const img = await open()
      const out: (FaceMesh | null)[] = []
      for (const f of faces) {
        const side = Math.max(f.w * img.width, f.h * img.height) * 2
        const cx = (f.x + f.w / 2) * img.width
        const cy = (f.y + f.h / 2) * img.height
        const x = cx - side / 2
        const y = cy - side / 2
        const c = createCanvas(CROP_PX, CROP_PX)
        const g = c.getContext('2d')
        g.fillStyle = '#000'
        g.fillRect(0, 0, CROP_PX, CROP_PX)
        g.imageSmoothingQuality = 'high'
        g.drawImage(img, x, y, side, side, 0, 0, CROP_PX, CROP_PX)
        const pts = await this.run(Buffer.from(await c.encode('jpeg', 92)))
        out.push(
          pts && pts.length >= 468
            ? pts.map(([px, py, pz]) => [(x + px * side) / img.width, (y + py * side) / img.height, pz === undefined ? undefined : (pz * side) / img.width])
            : null
        )
      }
      return out
    })().catch((e: unknown) => {
      // no points = the photo is printed without these effects; never a reason to lose a print
      if (!this.reported) this.logger.log('error', 'landmarks.failed', { error: String(e) })
      this.reported = true
      return null
    })
    this.known.set(key, found)
    if (this.known.size > 300) this.known.delete(this.known.keys().next().value!)
    return found
  }
}

/** The pictures waiting for the hidden window, served as booth://landmarks/<id>.jpg */
export class LandmarkInputs {
  private waiting = new Map<string, Buffer>()
  put(jpeg: Buffer): { url: string; done: () => void } {
    const id = randomUUID()
    this.waiting.set(id, jpeg)
    return { url: `booth://landmarks/${id}.jpg`, done: () => this.waiting.delete(id) }
  }
  get(name: string): Buffer | undefined {
    return this.waiting.get(name.replace(/\.jpg$/, ''))
  }
}

export const LANDMARK_TIMEOUT_MS = TIMEOUT_MS

/** What the hidden window may load from booth://mediapipe/ (wasm from the npm package, the model from vendor/mediapipe) */
export const MEDIAPIPE_FILES = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm', 'face_landmarker.task']
