import { createHash, randomBytes, randomInt } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { createCanvas, loadImage, type Canvas, type Image } from '@napi-rs/canvas'
import type { PhotoEdit } from '../shared/edit'
import { freeImages } from './compose'
import type { Logger } from './logger'
import type { MotionFile } from './motion'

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
  /** DEC-035: makes the session's moving pictures (files in the session folder); absent = photos only */
  motion?: (dir: string, s: { template: string; photos: string[]; edit: PhotoEdit }) => Promise<MotionFile[]>
  logger: Logger
  fetch?: typeof fetch
  /** wait after a failed upload; doubles up to a minute */
  retryMs?: number
  /** DEC-036 (event mode): every round goes on one page of the event, kept in this file; absent = a page per round */
  eventFile?: string
}

/** DEC-036: the page of one event; a new event = a new code (and a new sign) */
export interface EventPage {
  code: string
  name: string
  started: string
  /** DEC-046: how every photo of this event is edited (set by the operator; none = as the booth's settings) */
  edit?: PhotoEdit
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
  /** template id, for the moving pictures */
  template?: string
  /** moving pictures made for this session; absent = not made yet */
  motion?: MotionFile[]
  /** online pictures by "print" / "photo:<n>" / "motion:<kind>" (s = poster) */
  files: Record<string, Uploaded>
  /** pictures that could not be read: left out instead of holding up the page */
  skipped: string[]
  complete: boolean
  /** DEC-036: a guest asked to take this round off the event page — its files are deleted online */
  hidden?: boolean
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
  private page: EventPage | null = null

  constructor(private d: BoothShareDeps) {
    this.fetch = d.fetch ?? ((...a) => fetch(...a))
    if (d.eventFile) {
      try {
        this.page = JSON.parse(readFileSync(d.eventFile, 'utf8')) as EventPage
      } catch {
        this.page = null
      }
      if (!this.page?.code) this.newEvent('งาน')
    }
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
    return `${this.d.baseUrl.replace(/\/+$/, '')}/${code}?openExternalBrowser=1#${this.page ? 'all' : 'booth'}`
  }

  /** DEC-036: the event's page (for the printed sign), or null when sharing is off / not an event */
  get event(): (EventPage & { link: string | null }) | null {
    return this.page ? { ...this.page, link: this.enabled ? this.link(this.page.code) : null } : null
  }

  /** DEC-036: start a new page — the old sign stops showing new rounds; its rounds stay on the old page */
  newEvent(name: string): void {
    if (!this.d.eventFile) return
    this.page = { code: newCode(), name: name.trim().slice(0, 80) || 'งาน', started: new Date().toISOString() }
    this.savePage()
    this.d.logger.log('info', 'share.event_new', { name: this.page.name })
  }

  /** DEC-046: the editing every round of this event gets from now on */
  setEventEdit(edit: PhotoEdit): void {
    if (!this.page) return
    this.page = { ...this.page, edit }
    this.savePage()
    this.d.logger.log('info', 'share.event_edit', { smooth: edit.smooth, blemish: edit.blemish, moles: edit.moles === true })
  }

  renameEvent(name: string): void {
    if (!this.page) return
    this.page = { ...this.page, name: name.trim().slice(0, 80) || this.page.name }
    this.savePage()
    // the page shows the name: publish again with the newest round
    const newest = this.rounds()[0]
    if (newest) {
      const s = this.read(newest)
      if (s) {
        s.complete = false
        this.write(newest, s)
        this.queue.push(newest)
        this.wake(true)
      }
    }
  }

  /** DEC-036: a guest does not want their round on the page; true when the round was found */
  setHidden(sessionId: string, hidden: boolean): boolean {
    const dir = join(this.d.sessionsDir, sessionId)
    const s = this.read(dir)
    if (!s || !this.page || s.code !== this.page.code) return false
    s.hidden = hidden
    s.complete = false
    this.write(dir, s)
    this.queue = [dir, ...this.queue.filter((q) => q !== dir)]
    this.d.logger.log('info', 'share.round_hidden', { session: sessionId, hidden })
    this.wake(true)
    return true
  }

  /** DEC-036: the event's latest rounds for the operator (newest first) */
  recentRounds(max = 30): { id: string; print: string; hidden: boolean; online: boolean }[] {
    return this.rounds(true)
      .slice(0, max)
      .flatMap((dir) => {
        const s = this.read(dir)
        return s ? [{ id: basename(dir), print: s.print, hidden: !!s.hidden, online: !!s.files['print'] && !s.hidden }] : []
      })
  }

  private savePage(): void {
    try {
      writeFileSync(`${this.d.eventFile}.tmp`, JSON.stringify(this.page))
      renameSync(`${this.d.eventFile}.tmp`, this.d.eventFile!)
    } catch (e) {
      this.d.logger.log('error', 'share.save_failed', { error: String(e) })
    }
  }

  /** folders of this event's rounds, newest first */
  private rounds(withHidden = false): string[] {
    if (!this.page) return []
    let names: string[] = []
    try {
      names = readdirSync(this.d.sessionsDir).sort().reverse()
    } catch {
      return []
    }
    return names
      .map((n) => join(this.d.sessionsDir, n))
      .filter((dir) => {
        const s = this.read(dir)
        return s?.code === this.page!.code && (withHidden || !s.hidden)
      })
  }

  /** After the print is made: remember what goes online and return the customer's link (null = sharing is off). */
  start(dir: string, print: string, photos: string[], edit: PhotoEdit, template = ''): string | null {
    if (!this.enabled) return null
    const old = this.read(dir) // the same session composed again keeps its link
    const same = old && old.print === print && JSON.stringify(old.edit) === JSON.stringify(edit)
    const s: SessionShare = {
      code: this.page?.code ?? old?.code ?? newCode(),
      salt: old?.salt ?? randomBytes(16).toString('hex'),
      edit,
      print,
      photos,
      template,
      ...(same && old.motion ? { motion: old.motion } : {}),
      files: same ? old.files : {},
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

  /** print → page → moving pictures → page → single photos → page: the customer sees the print while the rest goes up. */
  private async sync(dir: string): Promise<void> {
    const s = this.read(dir)
    if (!s || s.complete) return
    if (s.hidden) return this.takeDown(dir, s)
    await this.upload(dir, s, 'print', join(dir, s.print), null)
    await this.publish(s, dir)
    if (this.d.motion && s.template && !s.motion) {
      const started = Date.now()
      try {
        s.motion = await this.d.motion(dir, { template: s.template, photos: s.photos, edit: s.edit })
        this.d.logger.log('info', 'share.motion_made', { session: dir.split(/[\\/]/).pop(), files: s.motion.length, ms: Date.now() - started })
      } catch (e) {
        s.motion = [] // the photos still go up; a broken clip would fail the same way every time
        this.d.logger.log('error', 'share.motion_failed', { session: dir.split(/[\\/]/).pop(), error: e instanceof Error ? e.message : String(e) })
      } finally {
        freeImages()
      }
      this.write(dir, s)
    }
    if (s.motion?.length) {
      for (const m of s.motion) await this.uploadMotion(dir, s, m)
      await this.publish(s, dir)
    }
    for (let i = 0; i < s.photos.length; i++) await this.upload(dir, s, `photo:${i + 1}`, join(dir, 'captures', s.photos[i]!), s.edit)
    s.complete = true
    await this.publish(s, dir)
    this.write(dir, s)
    this.d.logger.log('info', 'share.session_online', { session: dir.split(/[\\/]/).pop(), pictures: Object.keys(s.files).length })
  }

  private async publish(s: SessionShare, dir?: string): Promise<void> {
    if (this.page && dir) return this.publishEvent(s, dir)
    const list = { event: '', queue: 1, kind: 'booth', ...onlineOf(s), complete: s.complete }
    await this.request('PUT', s.code, 'q1.json', Buffer.from(JSON.stringify(list)))
  }

  /** DEC-036: every round of the event, newest first; this round as it is now, the others as saved */
  private async publishEvent(s: SessionShare, dir: string): Promise<void> {
    const rounds = this.rounds()
    if (!rounds.includes(dir)) rounds.unshift(dir)
    const list = {
      event: this.page!.name,
      queue: 1,
      kind: 'all',
      rounds: rounds.flatMap((r) => {
        const one = r === dir ? s : this.read(r)
        if (!one || one.hidden) return []
        const shown = onlineOf(one)
        return shown.prints.length || shown.photos.length ? [{ id: r.split(/[\\/]/).pop()!, ...shown }] : []
      }),
      prints: [],
      photos: [],
      complete: true // more rounds keep coming: the page looks again by itself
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

  /** DEC-036: off the page first, then the files themselves (not just hidden) */
  private async takeDown(dir: string, s: SessionShare): Promise<void> {
    await this.publish(s, dir)
    for (const [key, file] of Object.entries(s.files)) {
      await this.request('DELETE', s.code, file.s)
      await this.request('DELETE', s.code, file.l)
      delete s.files[key]
      this.write(dir, s)
    }
    s.complete = true
    this.write(dir, s)
  }

  /** a poster picture (shown until the video plays) + the mp4 */
  private async uploadMotion(dir: string, s: SessionShare, m: MotionFile): Promise<void> {
    const key = `motion:${m.kind}`
    if (s.files[key] || s.skipped.includes(key)) return
    let poster: Awaited<ReturnType<typeof resized>>
    let video: Buffer
    try {
      poster = await resized(await loadImage(join(dir, m.poster)), SMALL, 82)
      video = await readFile(join(dir, m.file))
    } catch (e) {
      s.skipped.push(key)
      this.write(dir, s)
      this.d.logger.log('error', 'share.picture_unreadable', { picture: m.file, error: String(e) })
      return
    }
    const name = (size: string, ext: string) => `${createHash('sha256').update(`${s.salt}|${key}|${size}`).digest('hex').slice(0, 24)}.${ext}`
    const file: Uploaded = { s: name('s', 'jpg'), l: name('l', 'mp4'), w: m.w, h: m.h }
    try {
      await this.request('PUT', s.code, file.s, poster.bytes)
      await this.request('PUT', s.code, file.l, video)
    } catch (e) {
      // a gallery from before DEC-035 does not take mp4 (405), or the file is refused: the photos must not wait for it
      if (!(e instanceof Refused)) throw e
      s.skipped.push(key)
      this.write(dir, s)
      this.d.logger.log('error', 'share.motion_refused', { file: m.file, error: e.message })
      return
    }
    s.files[key] = file
    this.write(dir, s)
  }

  private async request(method: 'PUT' | 'DELETE', code: string, name: string, body?: Buffer): Promise<void> {
    let res: Response
    try {
      res = await this.fetch(`${this.d.baseUrl.replace(/\/+$/, '')}/api/upload/${code}/${name}`, {
        method,
        headers: { Authorization: `Bearer ${this.d.key}` },
        body: body ? new Uint8Array(body) : undefined,
        signal: AbortSignal.timeout(REQUEST_MS)
      })
    } catch {
      throw new Error('cannot reach the gallery (internet?)')
    }
    if (res.status === 401) throw new Error('gallery upload key does not match (share.key)')
    if (res.status === 400 || res.status === 405 || res.status === 413) throw new Refused(`gallery refused ${name} (${res.status})`)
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

const newCode = () => Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join('')

/** what of a round is online, in page order */
function onlineOf(s: SessionShare) {
  const online = (keys: string[]) => keys.flatMap((k) => s.files[k] ?? [])
  return {
    prints: online(['print']),
    photos: online(s.photos.map((_, i) => `photo:${i + 1}`)),
    videos: (s.motion ?? []).flatMap((m) => {
      const f = s.files[`motion:${m.kind}`]
      return f ? [{ ...f, kind: m.kind }] : []
    })
  }
}

/** the gallery will never take this file: trying again does not help */
class Refused extends Error {}

async function resized(img: Image | Canvas, max: number, quality: number) {
  const scale = Math.min(1, max / Math.max(img.width, img.height))
  const c = createCanvas(Math.max(1, Math.round(img.width * scale)), Math.max(1, Math.round(img.height * scale)))
  const ctx = c.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, c.width, c.height)
  return { bytes: await c.encode('jpeg', quality), w: c.width, h: c.height }
}
