import { createHash, randomBytes, randomInt } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createCanvas, loadImage, type Canvas, type Image } from '@napi-rs/canvas'
import type { PhotoEdit } from '../shared/edit'
import { freeImages } from './compose'
import type { Logger } from './logger'

// DEC-034: every booth session gets its own page on the gallery Worker — <baseUrl>/<code>#booth.
// The code is random and appears only on that customer's screen, so nobody else can find the pictures.
// Progress lives in <session>/share.json, written only here: a restart or a lost connection picks up where it stopped.

export interface BoothShareDeps {
  /** gallery Worker address; empty = no QR at the end */
  baseUrl: string
  key: string
  sessionsDir: string
  /** a camera photo edited like the print (DEC-032) */
  edited: (path: string, e: PhotoEdit, max: number) => Promise<Canvas>
  logger: Logger
  fetch?: typeof fetch
  /** wait after a failed upload; doubles up to a minute */
  retryMs?: number
}

interface Uploaded {
  s: string
  l: string
  w: number
  h: number
}
export interface SessionShare {
  code: string
  salt: string
  edit: PhotoEdit
  /** file names inside the session folder */
  print: string
  photos: string[]
  /** online pictures by "print" / "photo:<n>" */
  files: Record<string, Uploaded>
  /** pictures that could not be read: left out instead of holding up the page */
  skipped: string[]
  complete: boolean
}

const FILE = 'share.json'
const SMALL = 900
const LARGE = 3000
const REQUEST_MS = 60_000
const MAX_RETRY_MS = 60_000
const LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789'

export class BoothShare {
  private queue: string[] = []
  private running = false
  private stopped = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private failures = 0
  private readonly fetch: typeof fetch

  constructor(private d: BoothShareDeps) {
    this.fetch = d.fetch ?? ((...a) => fetch(...a))
    if (!this.enabled) return
    // sessions from before a restart that are not online yet, newest first (the customer may still be waiting)
    let dirs: string[] = []
    try {
      dirs = readdirSync(d.sessionsDir).sort().reverse()
    } catch {
      /* no sessions yet */
    }
    for (const name of dirs) {
      const s = this.read(join(d.sessionsDir, name))
      if (s && !s.complete) this.queue.push(join(d.sessionsDir, name))
    }
    if (this.queue.length) this.wake()
  }

  get enabled(): boolean {
    return this.d.baseUrl !== ''
  }

  /** openExternalBrowser=1: LINE opens the link in the phone's real browser, where saving pictures works. */
  link(code: string): string {
    return `${this.d.baseUrl.replace(/\/+$/, '')}/${code}?openExternalBrowser=1#booth`
  }

  /** After the print is made: remember what goes online and return the customer's link (null = sharing is off). */
  start(dir: string, print: string, photos: string[], edit: PhotoEdit): string | null {
    if (!this.enabled) return null
    const old = this.read(dir) // the same session composed again keeps its link
    const s: SessionShare = {
      code: old?.code ?? Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join(''),
      salt: old?.salt ?? randomBytes(16).toString('hex'),
      edit,
      print,
      photos,
      files: old && old.print === print && JSON.stringify(old.edit) === JSON.stringify(edit) ? old.files : {},
      skipped: [],
      complete: false
    }
    this.write(dir, s)
    this.queue = [dir, ...this.queue.filter((q) => q !== dir)]
    this.d.logger.log('info', 'share.session_start', { session: dir.split(/[\\/]/).pop(), photos: photos.length })
    this.wake(true)
    return this.link(s.code)
  }

  /** Something changed, or (now = true) try immediately even while waiting after an error. */
  wake(now = false): void {
    if (!this.enabled || this.stopped || (this.timer && !now)) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    void this.run()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
  }

  get pending(): number {
    return this.queue.length
  }

  private async run(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length && !this.stopped) {
        const dir = this.queue[0]!
        await this.sync(dir)
        if (this.queue[0] === dir) this.queue.shift()
      }
      this.failures = 0
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e)
      if (this.failures === 0) this.d.logger.log('error', 'share.failed', { error: text })
      const wait = Math.min((this.d.retryMs ?? 5000) * 2 ** this.failures++, MAX_RETRY_MS)
      if (!this.stopped) {
        this.timer = setTimeout(() => {
          this.timer = null
          void this.run()
        }, wait)
      }
    } finally {
      this.running = false
    }
  }

  /** print → page → single photos → page: the customer sees the print while the rest goes up. */
  private async sync(dir: string): Promise<void> {
    const s = this.read(dir)
    if (!s || s.complete) return
    await this.upload(dir, s, 'print', join(dir, s.print), null)
    await this.publish(s)
    for (let i = 0; i < s.photos.length; i++) await this.upload(dir, s, `photo:${i + 1}`, join(dir, 'captures', s.photos[i]!), s.edit)
    s.complete = true
    await this.publish(s)
    this.write(dir, s)
    this.d.logger.log('info', 'share.session_online', { session: dir.split(/[\\/]/).pop(), pictures: Object.keys(s.files).length })
  }

  private async publish(s: SessionShare): Promise<void> {
    const online = (keys: string[]) => keys.flatMap((k) => s.files[k] ?? [])
    const list = {
      event: '',
      queue: 1,
      kind: 'booth',
      prints: online(['print']),
      photos: online(s.photos.map((_, i) => `photo:${i + 1}`)),
      complete: s.complete
    }
    await this.request('PUT', s.code, 'q1.json', Buffer.from(JSON.stringify(list)))
  }

  private async upload(dir: string, s: SessionShare, key: string, path: string, edit: PhotoEdit | null): Promise<void> {
    if (s.files[key] || s.skipped.includes(key)) return
    let small: Awaited<ReturnType<typeof resized>>
    let large: Buffer
    try {
      // the print goes up as it is; camera files are reduced (and lose their EXIF data)
      if (!edit) {
        large = await readFile(path)
        small = await resized(await loadImage(large), SMALL, 82)
      } else {
        const photo = await this.d.edited(path, edit, LARGE)
        large = await photo.encode('jpeg', 90)
        small = await resized(photo, SMALL, 82)
      }
    } catch (e) {
      s.skipped.push(key)
      this.write(dir, s)
      this.d.logger.log('error', 'share.picture_unreadable', { picture: path, error: String(e) })
      return
    } finally {
      freeImages()
    }
    const name = (size: string) => `${createHash('sha256').update(`${s.salt}|${key}|${size}`).digest('hex').slice(0, 24)}.jpg`
    const file: Uploaded = { s: name('s'), l: name('l'), w: small.w, h: small.h }
    await this.request('PUT', s.code, file.s, small.bytes)
    await this.request('PUT', s.code, file.l, large)
    s.files[key] = file
    this.write(dir, s)
  }

  private async request(method: 'PUT', code: string, name: string, body: Buffer): Promise<void> {
    let res: Response
    try {
      res = await this.fetch(`${this.d.baseUrl.replace(/\/+$/, '')}/api/upload/${code}/${name}`, {
        method,
        headers: { Authorization: `Bearer ${this.d.key}` },
        body: new Uint8Array(body),
        signal: AbortSignal.timeout(REQUEST_MS)
      })
    } catch {
      throw new Error('cannot reach the gallery (internet?)')
    }
    if (res.status === 401) throw new Error('gallery upload key does not match (share.key)')
    if (!res.ok) throw new Error(`gallery answered ${res.status}`)
  }

  private read(dir: string): SessionShare | null {
    const f = join(dir, FILE)
    if (!existsSync(f)) return null
    try {
      return JSON.parse(readFileSync(f, 'utf8')) as SessionShare
    } catch (e) {
      this.d.logger.log('error', 'share.state_unreadable', { file: f, error: String(e) })
      return null
    }
  }

  private write(dir: string, s: SessionShare): void {
    try {
      writeFileSync(join(dir, `${FILE}.tmp`), JSON.stringify(s))
      renameSync(join(dir, `${FILE}.tmp`), join(dir, FILE))
    } catch (e) {
      this.d.logger.log('error', 'share.save_failed', { error: String(e) })
    }
  }
}

async function resized(img: Image | Canvas, max: number, quality: number) {
  const scale = Math.min(1, max / Math.max(img.width, img.height))
  const c = createCanvas(Math.max(1, Math.round(img.width * scale)), Math.max(1, Math.round(img.height * scale)))
  const ctx = c.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, c.width, c.height)
  return { bytes: await c.encode('jpeg', quality), w: c.width, h: c.height }
}
