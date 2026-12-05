import { createHash, randomBytes, randomInt } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createCanvas, loadImage, type Canvas, type Image } from '@napi-rs/canvas'
import { isEdited, NO_EDIT, type PhotoEdit } from '../../shared/edit'
import type { ShareInfo, StudioState } from '../../shared/studio'
import { freeImages } from '../compose'
import type { Logger } from '../logger'

// DEC-023: puts each queue's framed pictures and the photos used in them on the guest page.
// It compares what should be online with what is, and fixes the difference — so a lost connection, a restart,
// photos moved to another queue and removals all go through the same path.

export interface ShareDeps {
  /** e.g. https://photobooth-gallery.<account>.workers.dev; empty = sharing is off */
  baseUrl: string
  key: string
  /** read again for every list: an event can get another name */
  readonly eventName: string
  stateFile: string
  studio: {
    readonly state: StudioState
    subscribe(fn: (s: StudioState) => void): void
    filePath(kind: string, id: string): string | null
  }
  /** the whole photo, edited like the print it is in (DEC-032) */
  edited: (path: string, e: PhotoEdit, max: number) => Promise<Canvas>
  logger: Logger
  fetch?: typeof fetch
  /** wait after a failed upload; doubles up to a minute */
  retryMs?: number
}

interface Picture {
  kind: 'job' | 'photo'
  id: string
  /** names this version of the picture; an unedited photo keeps the short name it always had */
  key: string
  edit: PhotoEdit
}
interface Uploaded {
  s: string
  l: string
  w: number
  h: number
}
interface Persisted {
  /** the part of the link that cannot be guessed; one per event */
  event: string
  /** makes file names unguessable */
  salt: string
  /** pictures that are online, by Picture.key */
  files: Record<string, Uploaded>
  /** hash of the list that is online, by queue number */
  lists: Record<string, string>
  /** queues taken off the page because a guest asked */
  hidden: number[]
}

const SMALL = 900
const LARGE = 3000
const REQUEST_MS = 60_000
const MAX_RETRY_MS = 60_000

export class Share {
  private s: Persisted
  private running = false
  private stopped = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private failures = 0
  /** pictures that cannot be read from this disk: left out, so one bad file never holds up the other queues */
  private unreadable = new Set<string>()
  private error: string | null = null
  private readonly fetch: typeof fetch

  constructor(private d: ShareDeps) {
    this.fetch = d.fetch ?? ((...a) => fetch(...a))
    this.s = this.load()
    this.save()
    d.studio.subscribe(() => this.wake())
  }

  get enabled(): boolean {
    return this.d.baseUrl !== ''
  }

  /** openExternalBrowser=1: LINE opens the link in the phone's real browser, where saving pictures works. */
  get link(): string | null {
    return this.enabled ? `${this.d.baseUrl.replace(/\/+$/, '')}/${this.s.event}?openExternalBrowser=1` : null
  }

  get info(): ShareInfo {
    return { link: this.link, pending: this.enabled ? this.todo().length : 0, error: this.error, hidden: this.s.hidden }
  }

  setHidden(queue: number, hidden: boolean): void {
    this.s.hidden = this.s.hidden.filter((q) => q !== queue)
    if (hidden) this.s.hidden.push(queue)
    this.save()
    this.d.logger.log('info', 'share.hidden', { queue, hidden })
    this.wake(true)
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

  // ------------------------------------------------------------------------------------------ what should be online

  private wanted(): Map<number, Picture[]> {
    const out = new Map<number, Picture[]>()
    for (const j of this.d.studio.state.jobs) {
      if (!j.composed || j.status === 'cancelled' || this.s.hidden.includes(j.queue)) continue
      const list = out.get(j.queue) ?? []
      list.push({ kind: 'job', id: j.id, key: `job:${j.id}`, edit: NO_EDIT })
      const edit = j.edit ?? NO_EDIT
      const version = isEdited(edit) ? `:${edit.look}:${edit.smooth}:${edit.blemish}${edit.moles ? ':moles' : ''}` : ''
      for (const id of j.photoIds) {
        const key = `photo:${id}${version}`
        if (!list.some((p) => p.key === key)) list.push({ kind: 'photo', id, key, edit })
      }
      out.set(j.queue, list.filter((p) => !this.unreadable.has(p.key)))
    }
    // framed pictures first: guests wait for those
    for (const list of out.values()) list.sort((a, b) => Number(a.kind === 'photo') - Number(b.kind === 'photo'))
    return out
  }

  private listFor(queue: number, pictures: Picture[]) {
    const online = (kind: Picture['kind']) => pictures.filter((p) => p.kind === kind).flatMap((p) => this.s.files[p.key] ?? [])
    return {
      event: this.d.eventName,
      queue,
      prints: online('job'),
      photos: online('photo'),
      complete: pictures.every((p) => this.s.files[p.key])
    }
  }

  private todo(): number[] {
    const wanted = this.wanted()
    const changed = [...wanted].filter(([q, pics]) => this.s.lists[q] !== hash(this.listFor(q, pics)) || !this.listFor(q, pics).complete).map(([q]) => q)
    const gone = Object.keys(this.s.lists).map(Number).filter((q) => !wanted.has(q))
    return [...gone, ...changed]
  }

  private async run(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      for (let q = this.todo()[0]; q !== undefined && !this.stopped; q = this.todo()[0]) await this.sync(q)
      await this.removeUnused()
      if (this.error) this.d.logger.log('info', 'share.recovered')
      this.error = null
      this.failures = 0
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e)
      if (!this.error) this.d.logger.log('error', 'share.failed', { error: text })
      this.error = text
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

  /** One queue: framed pictures → list → single photos → list. Guests see the first part while the rest uploads. */
  private async sync(queue: number): Promise<void> {
    const pictures = this.wanted().get(queue)
    if (!pictures) {
      await this.request('DELETE', `q${queue}.json`)
      delete this.s.lists[queue]
      this.save()
      this.d.logger.log('info', 'share.queue_removed', { queue })
      return
    }
    for (const kind of ['job', 'photo'] as const) {
      for (const p of pictures) if (p.kind === kind) await this.uploadPicture(p)
      // the group may have changed while uploading (photos moved, taken off the page) → publish what is right now
      const now = this.wanted().get(queue)
      if (!now) return
      const list = this.listFor(queue, now)
      if (this.s.lists[queue] === hash(list)) continue
      await this.request('PUT', `q${queue}.json`, Buffer.from(JSON.stringify(list)))
      this.s.lists[queue] = hash(list)
      this.save()
    }
    this.d.logger.log('info', 'share.queue_online', { queue, pictures: pictures.length })
  }

  private async uploadPicture(p: Picture): Promise<void> {
    const { key } = p
    if (this.s.files[key]) return
    let small: Awaited<ReturnType<typeof resized>>
    let large: Buffer
    try {
      const path = this.d.studio.filePath(p.kind, p.id)
      if (!path) throw new Error('not found')
      // the framed print goes up as it is; camera files are reduced (and lose their EXIF data such as location)
      if (p.kind === 'job') {
        large = await readFile(path)
        small = await resized(await loadImage(large), SMALL, 82)
      } else {
        const photo = await this.d.edited(path, p.edit, LARGE)
        large = await photo.encode('jpeg', 90)
        small = await resized(photo, SMALL, 82)
      }
    } catch (e) {
      this.unreadable.add(key)
      this.d.logger.log('error', 'share.picture_unreadable', { picture: key, error: String(e) })
      return
    }
    const name = (size: string) => `${createHash('sha256').update(`${this.s.salt}|${key}|${size}`).digest('hex').slice(0, 24)}.jpg`
    const file: Uploaded = { s: name('s'), l: name('l'), w: small.w, h: small.h }
    freeImages()
    await this.request('PUT', file.s, small.bytes)
    await this.request('PUT', file.l, large)
    this.s.files[key] = file
    this.save()
  }

  /** Pictures no list shows any more (guest asked for removal, photos moved) are deleted, not just hidden. */
  private async removeUnused(): Promise<void> {
    const used = new Set([...this.wanted().values()].flat().map((p) => p.key))
    for (const [key, file] of Object.entries(this.s.files)) {
      if (used.has(key) || this.stopped) continue
      await this.request('DELETE', file.s)
      await this.request('DELETE', file.l)
      delete this.s.files[key]
      this.save()
    }
  }

  private async request(method: 'PUT' | 'DELETE', name: string, body?: Buffer): Promise<void> {
    let res: Response
    try {
      res = await this.fetch(`${this.d.baseUrl.replace(/\/+$/, '')}/api/upload/${this.s.event}/${name}`, {
        method,
        headers: { Authorization: `Bearer ${this.d.key}` },
        body: body ? new Uint8Array(body) : undefined,
        signal: AbortSignal.timeout(REQUEST_MS)
      })
    } catch {
      throw new Error('ต่อเว็บรับรูปไม่ได้ ตรวจอินเทอร์เน็ตของคอม')
    }
    if (res.status === 401) throw new Error('รหัสอัปโหลดไม่ตรงกับเว็บรับรูป (studio.share.key)')
    if (!res.ok) throw new Error(`เว็บรับรูปตอบกลับผิดปกติ (${res.status})`)
  }

  // ------------------------------------------------------------------------------------------ saved progress

  private load(): Persisted {
    for (const f of [this.d.stateFile, `${this.d.stateFile}.bak`]) {
      if (!existsSync(f)) continue
      try {
        return JSON.parse(readFileSync(f, 'utf8')) as Persisted
      } catch (e) {
        this.d.logger.log('error', 'share.state_unreadable', { error: String(e) })
      }
    }
    const letters = 'abcdefghijkmnpqrstuvwxyz23456789'
    return {
      event: Array.from({ length: 12 }, () => letters[randomInt(letters.length)]).join(''),
      salt: randomBytes(16).toString('hex'),
      files: {},
      lists: {},
      hidden: []
    }
  }

  /** The event code is on printed signs, so losing this file would break every QR code → atomic write + backup. */
  private save(): void {
    try {
      const text = JSON.stringify(this.s)
      writeFileSync(`${this.d.stateFile}.tmp`, text, { flush: true })
      renameSync(`${this.d.stateFile}.tmp`, this.d.stateFile)
      writeFileSync(`${this.d.stateFile}.bak`, text)
    } catch (e) {
      this.d.logger.log('error', 'share.save_failed', { error: String(e) })
    }
  }
}

const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16)

async function resized(img: Image | Canvas, max: number, quality: number) {
  const scale = Math.min(1, max / Math.max(img.width, img.height))
  const c = createCanvas(Math.max(1, Math.round(img.width * scale)), Math.max(1, Math.round(img.height * scale)))
  const ctx = c.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, c.width, c.height)
  return { bytes: await c.encode('jpeg', quality), w: c.width, h: c.height }
}
