import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { createCanvas, loadImage, type Canvas, type Image } from '@napi-rs/canvas'
import { fromSteps, NO_EDIT, parseEdit, type PhotoEdit } from '../../shared/edit'
import { parseQueue, type EventEdit, type StudioCommand, type StudioJob, type StudioPhoto, type StudioResult, type StudioState } from '../../shared/studio'
import type { BoothConfig } from '../config'
import { composeLargePhotos, freeImages, renderTemplate, type PhotoSource, type SlotEdit } from '../compose'
import type { PrinterDriver } from '../drivers/printer'
import type { PhotoEditor } from '../edit/editor'
import type { Logger } from '../logger'
import type { TemplateDef } from '../templates'
import { exifTime, FolderScanner, ShotClock, type FoundFile } from './ingest'

interface Persisted {
  version: 1
  nextPhoto: number
  nextJob: number
  paused: boolean
  lastQueue: number
  /** which queue was open from which moment (epoch ms) */
  turns: { queue: number; at: number }[]
  frames: string[]
  /** absent = the values of config.edit */
  edit?: EventEdit
  /** camera folders whose existing files were already noted as "before this event" */
  baselines: string[]
  /** keys of files that must not be imported (again): old files, imported files, unreadable files */
  known: string[]
  photos: StudioPhoto[]
  jobs: StudioJob[]
}

export interface StudioDeps {
  config: BoothConfig['studio']
  /** this event's folder: state.json, photos/, thumbs/, prints/ */
  eventDir: string
  templates: TemplateDef[]
  printer: PrinterDriver
  logger: Logger
  previewUrl: (templateId: string) => string
  /** absent = photos are printed as taken */
  editor?: PhotoEditor
  editDefaults?: EventEdit
  /** frames and editing a new event begins with (DEC-031) */
  start?: { frames: string[]; edit: EventEdit }
  compose?: (t: TemplateDef, photoPaths: string[], outPath: string, edit?: SlotEdit) => Promise<void>
  /** ms between attempts while the printer is not ready */
  printerRetryMs?: number
  freeBytes?: (dir: string) => Promise<number>
  now?: () => number
}

const PRINTER_WATCH_MS = 15_000
const THUMB = 600
const PREVIEW = 900
const JOB_THUMB = 240
/** an incomplete or damaged JPEG is retried on this many scans before it is reported to staff */
const MAX_READ_ATTEMPTS = 10
const LOW_DISK_GB = 5

/**
 * The `studio` mode core (DEC-020). Every step that can be slow or fail (camera folder, composing, printer)
 * runs on its own loop, so a printer problem never blocks new photos or new jobs.
 */
export class Studio {
  private s: Persisted
  private known: Set<string>
  private attempts = new Map<string, number>()
  private scanner: FolderScanner
  private clock = new ShotClock()
  private listeners: ((s: StudioState) => void)[] = []
  private ingest: StudioState['ingest'] = { ok: true, error: null, lastPhotoAt: null, rejected: [], rawSeen: false }
  private printerState: { ready: boolean; error: string | null } = { ready: true, error: null }
  private disk: StudioState['disk'] = { freeGb: null, low: false }
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private emitTimer: ReturnType<typeof setTimeout> | null = null
  private printRetry: ReturnType<typeof setTimeout> | null = null
  private scanning = false
  private composing = false
  private printing = false
  /** the job that is at the printer */
  private atPrinter: { job: string; abort: AbortController } | null = null
  private stopped = false
  private writeError = false
  private readonly compose: NonNullable<StudioDeps['compose']>
  private readonly now: () => number

  constructor(private d: StudioDeps) {
    this.compose = d.compose ?? composeLargePhotos
    this.now = d.now ?? Date.now
    for (const sub of ['photos', 'thumbs', 'prints']) mkdirSync(join(d.eventDir, sub), { recursive: true })
    this.s = this.load()
    this.known = new Set(this.s.known)
    this.scanner = new FolderScanner(d.config.inputDir, this.now)
    this.ingest.lastPhotoAt = this.s.photos.at(-1)?.addedAt ?? null
    // the program closed while a job was at the printer: we cannot know whether paper came out → staff checks, no auto reprint
    for (const j of this.s.jobs) {
      if (j.status === 'printing') {
        j.status = 'failed'
        j.error = 'โปรแกรมปิดระหว่างพิมพ์ — ตรวจว่ารูปออกครบหรือยังก่อนกดพิมพ์ซ้ำ'
      }
    }
    this.save()
  }

  start(): void {
    this.d.logger.log('info', 'studio.start', {
      eventId: this.d.config.eventId,
      inputDir: this.d.config.inputDir,
      photos: this.s.photos.length,
      jobs: this.s.jobs.length
    })
    const loop = async () => {
      await this.poll()
      if (!this.stopped) this.later(() => void loop(), this.d.config.pollMs)
    }
    void loop()
    // staff should know about an empty or unplugged printer before the next guest stands there
    const watch = async () => {
      if (!this.printing) await this.checkPrinter()
      if (!this.stopped) this.later(() => void watch(), PRINTER_WATCH_MS)
    }
    void watch()
    void this.runCompose()
    void this.runPrint()
  }

  stop(): void {
    this.stopped = true
    for (const t of this.timers) clearTimeout(t)
    this.timers.clear()
    if (this.emitTimer) clearTimeout(this.emitTimer)
    if (this.printRetry) clearTimeout(this.printRetry)
  }

  subscribe(fn: (s: StudioState) => void): void {
    this.listeners.push(fn)
  }

  get state(): StudioState {
    const c = this.d.config
    return {
      eventId: c.eventId,
      eventName: c.eventName,
      inputDir: c.inputDir,
      queueMax: c.queueMax,
      maxCopies: c.maxCopies,
      templates: this.d.templates
        .filter((t) => t.visible)
        .map((t) => ({ id: t.id, name: t.name, size: t.size, shots: t.photos.length, previewUrl: t.previewPath ? this.d.previewUrl(t.id) : null })),
      currentQueue: this.s.turns.at(-1)?.queue ?? null,
      lastQueue: this.s.lastQueue,
      frames: this.s.frames,
      looks: this.d.editor?.looks ?? [],
      edit: this.eventEdit,
      photos: this.s.photos,
      jobs: this.s.jobs,
      ingest: this.ingest,
      printer: { id: this.d.printer.id, ...this.printerState, paused: this.s.paused },
      disk: this.disk
    }
  }

  /** File for booth://studio/<kind>/<id>.jpg — looked up by a known id, never a raw path. */
  filePath(kind: string, id: string): string | null {
    if (kind === 'thumb' && this.photo(id)) return this.thumbPath(id)
    if (kind === 'photo' && this.photo(id)) return this.photoPath(id)
    if (kind === 'job' && this.job(id)?.composed) return this.printPath(id)
    if (kind === 'jobthumb' && this.job(id)?.composed) return existsSync(this.thumbPath(id)) ? this.thumbPath(id) : this.printPath(id)
    return null
  }

  async command(cmd: StudioCommand): Promise<StudioResult> {
    try {
      switch (cmd.type) {
        case 'submit':
          return this.submit(cmd)
        case 'nextQueue': {
          if (cmd.from !== (this.s.turns.at(-1)?.queue ?? null)) return { ok: true } // already advanced by another tap
          if (this.s.lastQueue >= this.d.config.queueMax) return { ok: false, error: `เลขคิวเต็มที่ ${this.d.config.queueMax}` }
          this.s.lastQueue++
          this.s.turns.push({ queue: this.s.lastQueue, at: this.now() })
          this.changed('studio.queue_opened', { queue: this.s.lastQueue })
          return { ok: true }
        }
        case 'openQueue':
          if (!this.issued(cmd.queue)) return { ok: false, error: 'ยังไม่มีคิวนี้' }
          this.s.turns.push({ queue: cmd.queue, at: this.now() })
          this.changed('studio.queue_opened', { queue: cmd.queue, again: true })
          return { ok: true }
        case 'movePhotos': {
          if (!this.issued(cmd.queue)) return { ok: false, error: 'ยังไม่มีคิวนี้' }
          const moved = this.s.photos.filter((p) => cmd.photoIds.includes(p.id))
          for (const p of moved) p.queue = cmd.queue
          // a print made only of these photos belongs to the same guests → it follows them
          for (const j of this.s.jobs) if (j.photoIds.every((id) => this.photo(id)?.queue === cmd.queue)) j.queue = cmd.queue
          this.changed('studio.photos_moved', { photos: moved.map((p) => p.id), queue: cmd.queue })
          return { ok: true }
        }
        case 'deletePhotos': {
          const used = new Set(this.s.jobs.filter((j) => j.status !== 'cancelled').flatMap((j) => j.photoIds))
          if (cmd.photoIds.some((id) => used.has(id))) return { ok: false, error: 'มีรูปที่สั่งพิมพ์ไปแล้ว ลบไม่ได้' }
          this.s.photos = this.s.photos.filter((p) => !cmd.photoIds.includes(p.id))
          this.changed('studio.photos_deleted', { photos: cmd.photoIds })
          return { ok: true }
        }
        case 'setFrames': {
          const frames = cmd.frames.filter((id) => this.template(id)?.visible)
          this.s.frames = [...new Set(frames)]
          this.changed('studio.frames', { frames: this.s.frames })
          return { ok: true }
        }
        case 'setEdit': {
          const start = parseEdit({ ...cmd.edit, look: '' }, [])!
          const known = (this.d.editor?.looks ?? []).map((l) => l.id)
          this.s.edit = { looks: known.filter((id) => cmd.edit.looks.includes(id)), smooth: start.smooth, blemish: start.blemish }
          this.changed('studio.edit', { ...this.s.edit })
          return { ok: true }
        }
        case 'preview': {
          const edit = this.parseEdit(cmd.edit)
          return edit ? { ok: true, image: await this.preview(cmd.templateId, cmd.photoIds, edit) } : { ok: false, error: 'ไม่พบฟิลเตอร์นี้' }
        }
        case 'reprint':
          return this.reprint(cmd.jobId, cmd.copies)
        case 'cancel': {
          const j = this.job(cmd.jobId)
          // a job that waits for paper or a cable can be given up, one that is coming out cannot
          if (j?.status === 'printing' && this.atPrinter?.job === j.id && !this.printerState.ready) {
            this.atPrinter.abort.abort()
            return { ok: true }
          }
          if (!j || !['composing', 'waiting', 'failed'].includes(j.status)) return { ok: false, error: 'งานนี้ยกเลิกไม่ได้แล้ว' }
          j.status = 'cancelled'
          this.changed('studio.job_cancelled', { job: j.id })
          return { ok: true }
        }
        case 'setQueue': {
          const j = this.job(cmd.jobId)
          const q = this.parseIssued(cmd.queue)
          if (!j) return { ok: false, error: 'ไม่พบงานนี้' }
          if (q === null) return { ok: false, error: this.queueError() }
          const from = j.queue
          j.queue = q
          this.changed('studio.queue_changed', { job: j.id, from, to: q })
          return { ok: true }
        }
        case 'pause':
          this.s.paused = cmd.paused
          this.changed('studio.printer_paused', { paused: cmd.paused })
          void this.runPrint()
          return { ok: true }
      }
    } catch (e) {
      this.d.logger.log('error', 'studio.command_failed', { command: cmd.type, error: String(e) })
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }

  // ------------------------------------------------------------------------------------------ camera folder

  /** One scan of the camera folder; public so tests can drive it without timers. */
  async poll(): Promise<void> {
    if (this.scanning) return
    this.scanning = true
    try {
      await this.checkDisk()
      let found
      try {
        found = await this.scanner.scan()
      } catch (e) {
        if (this.ingest.ok) this.d.logger.log('error', 'studio.folder_unreadable', { dir: this.d.config.inputDir, error: String(e) })
        this.ingest = { ...this.ingest, ok: false, error: `เปิดโฟลเดอร์กล้องไม่ได้: ${this.d.config.inputDir}` }
        this.emitSoon()
        return
      }
      if (!this.ingest.ok || this.ingest.rawSeen !== found.rawSeen) {
        this.ingest = { ...this.ingest, ok: true, error: null, rawSeen: found.rawSeen }
        this.emitSoon()
      }
      // photos that were already in the folder when it was first used belong to something else
      if (!this.s.baselines.includes(this.d.config.inputDir)) {
        this.s.baselines.push(this.d.config.inputDir)
        for (const f of found.all) this.remember(f.key)
        this.changed('studio.baseline', { skipped: found.all.length })
        return
      }
      for (const f of found.ready) {
        if (this.stopped) return
        if (this.known.has(f.key)) continue
        await this.importFile(f)
        freeImages()
      }
    } finally {
      this.scanning = false
    }
  }

  private async importFile(f: FoundFile): Promise<void> {
    const id = `P${String(this.s.nextPhoto).padStart(5, '0')}`
    let bytes: Buffer
    let thumb: Buffer
    try {
      bytes = await readFile(f.path)
      if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('not a JPEG')
      const img = await loadImage(bytes) // applies the camera's EXIF rotation
      thumb = await shrink(img, THUMB)
    } catch (e) {
      const n = (this.attempts.get(f.key) ?? 0) + 1
      this.attempts.set(f.key, n)
      if (n < MAX_READ_ATTEMPTS) return
      this.attempts.delete(f.key)
      this.remember(f.key)
      this.ingest = { ...this.ingest, rejected: [...this.ingest.rejected, basename(f.path)] }
      this.changed('studio.photo_rejected', { file: basename(f.path), error: String(e) }, 'error')
      return
    }
    try {
      await writeAtomic(this.thumbPath(id), thumb)
      // our own copy: staff may clean the camera folder, jobs must still compose
      await writeAtomic(this.photoPath(id), bytes)
    } catch (e) {
      // the photo is fine, our disk is not (full / locked) → never drop it, the next scan tries again
      if (!this.writeError) this.d.logger.log('error', 'studio.photo_write_failed', { file: basename(f.path), error: String(e) })
      this.writeError = true
      this.ingest = { ...this.ingest, error: `บันทึกรูปลงเครื่องไม่ได้ (ดิสก์เต็ม?) กำลังลองใหม่: ${basename(f.path)}` }
      this.emitSoon()
      return
    }
    if (this.writeError) {
      this.writeError = false
      this.ingest = { ...this.ingest, error: null }
    }
    this.attempts.delete(f.key)
    this.remember(f.key)
    this.s.nextPhoto++
    const addedAt = new Date().toISOString()
    // the queue that was open when the shutter was pressed, not now: a burst may still be transferring when "next" is tapped
    const shotAt = this.clock.shotAt(f.firstSeen, exifTime(bytes))
    const queue = this.s.turns.filter((t) => t.at <= shotAt).at(-1)?.queue ?? null
    this.s.photos.push({ id, addedAt, name: basename(f.path), queue })
    this.ingest = { ...this.ingest, lastPhotoAt: addedAt }
    this.changed('studio.photo_added', { photo: id, file: basename(f.path), queue })
  }

  private remember(key: string): void {
    this.known.add(key)
    this.s.known.push(key)
  }

  private async checkDisk(): Promise<void> {
    try {
      const free = this.d.freeBytes ? await this.d.freeBytes(this.d.eventDir) : await freeBytes(this.d.eventDir)
      const freeGb = Math.round(free / 1e8) / 10
      const low = freeGb < LOW_DISK_GB
      if (low && !this.disk.low) this.d.logger.log('error', 'studio.disk_low', { freeGb })
      if (low !== this.disk.low || this.disk.freeGb === null) this.emitSoon()
      this.disk = { freeGb, low }
    } catch {
      // not worth stopping an event for
    }
  }

  // ------------------------------------------------------------------------------------------ jobs

  private submit(cmd: Extract<StudioCommand, { type: 'submit' }>): StudioResult {
    const existing = this.s.jobs.find((j) => j.draftId === cmd.draftId)
    if (existing) return { ok: true, jobId: existing.id }
    const queue = this.parseIssued(cmd.queue)
    if (queue === null) return { ok: false, error: this.queueError() }
    const t = this.template(cmd.templateId)
    if (!t) return { ok: false, error: 'ไม่พบกรอบนี้' }
    if (cmd.photoIds.length !== t.photos.length || !cmd.photoIds.every((id) => this.photo(id))) {
      return { ok: false, error: `กรอบนี้ต้องเลือกรูป ${t.photos.length} รูป` }
    }
    if (!this.validCopies(cmd.copies)) return { ok: false, error: this.copiesError() }
    const edit = this.parseEdit(cmd.edit)
    if (!edit) return { ok: false, error: 'ไม่พบฟิลเตอร์นี้' }
    const job: StudioJob = {
      id: `J${String(this.s.nextJob++).padStart(5, '0')}`,
      draftId: cmd.draftId,
      queue,
      templateId: t.id,
      photoIds: [...cmd.photoIds],
      edit,
      copies: cmd.copies,
      printedCopies: 0,
      status: 'composing',
      error: null,
      createdAt: new Date().toISOString(),
      composed: false
    }
    this.s.jobs.push(job)
    this.changed('studio.job_created', { job: job.id, queue, template: t.id, copies: job.copies, ...edit })
    void this.runCompose()
    return { ok: true, jobId: job.id }
  }

  private reprint(jobId: string, copies: number): StudioResult {
    const j = this.job(jobId)
    if (!j || !['printed', 'failed', 'cancelled'].includes(j.status)) return { ok: false, error: 'งานนี้ยังอยู่ในคิวพิมพ์' }
    if (!this.validCopies(copies)) return { ok: false, error: this.copiesError() }
    j.copies = copies
    j.error = null
    j.status = j.composed ? 'waiting' : 'composing'
    this.changed('studio.job_reprint', { job: j.id, copies })
    void this.runCompose()
    void this.runPrint()
    return { ok: true, jobId: j.id }
  }

  private async runCompose(): Promise<void> {
    if (this.composing) return
    this.composing = true
    try {
      for (;;) {
        const j = this.stopped ? undefined : this.s.jobs.find((x) => x.status === 'composing')
        if (!j) return
        try {
          const t = this.template(j.templateId)
          if (!t) throw new Error(`ไม่พบกรอบ ${j.templateId}`)
          const tmp = `${this.printPath(j.id)}.tmp`
          const t0 = Date.now()
          await this.compose(t, j.photoIds.map((id) => this.photoPath(id)), tmp, this.d.editor?.forPrint(j.edit ?? NO_EDIT))
          await rename(tmp, this.printPath(j.id))
          // small picture for the queue list; without it the list falls back to the full file
          await loadImage(this.printPath(j.id))
            .then(async (img) => writeAtomic(this.thumbPath(j.id), await shrink(img, JOB_THUMB)))
            .catch((e: unknown) => this.d.logger.log('warn', 'studio.job_thumb_failed', { job: j.id, error: String(e) }))
          j.composed = true
          // staff may have cancelled while the picture was being made
          if (j.status === 'composing') j.status = 'waiting'
          this.changed('studio.job_composed', { job: j.id, ms: Date.now() - t0 })
        } catch (e) {
          j.status = 'failed'
          j.error = `ประกอบรูปไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}`
          this.changed('studio.compose_failed', { job: j.id, error: String(e) }, 'error')
        }
        freeImages()
        void this.runPrint()
      }
    } finally {
      this.composing = false
    }
  }

  /** One job at a time, in order. Printer not ready → the job keeps waiting and is tried again. */
  private async runPrint(): Promise<void> {
    if (this.printing) return
    this.printing = true
    try {
      for (;;) {
        const next = () => (this.stopped || this.s.paused ? undefined : this.s.jobs.find((x) => x.status === 'waiting'))
        if (!next()) return
        if (!(await this.checkPrinter())) {
          if (this.printRetry) clearTimeout(this.printRetry)
          if (!this.stopped) this.printRetry = setTimeout(() => void this.runPrint(), this.d.printerRetryMs ?? 5000)
          return
        }
        const j = next() // pause / cancel may have happened during status()
        if (!j) return
        j.status = 'printing'
        this.changed('studio.job_printing', { job: j.id, copies: j.copies })
        const abort = new AbortController()
        this.atPrinter = { job: j.id, abort }
        try {
          await this.d.printer.print(this.printPath(j.id), j.copies, {
            size: this.template(j.templateId)?.size ?? '4x6',
            signal: abort.signal,
            onProblem: (p) => this.setPrinter(p)
          })
          j.status = 'printed'
          j.printedCopies += j.copies
          this.changed('studio.job_printed', { job: j.id, copies: j.copies })
        } catch (e) {
          j.status = 'failed'
          j.error = `พิมพ์ไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}`
          this.changed('studio.print_failed', { job: j.id, error: String(e) }, 'error')
        } finally {
          this.atPrinter = null
        }
        await this.checkPrinter()
      }
    } finally {
      this.printing = false
    }
  }

  /** The event was given another name. */
  renamed(): void {
    this.emitSoon()
  }

  /** Another printer was chosen on the setup page. */
  async printerChanged(): Promise<void> {
    await this.checkPrinter()
    this.emitSoon()
    void this.runPrint()
  }

  private async checkPrinter(): Promise<boolean> {
    const st = await this.d.printer.status().catch((e: unknown) => ({ ready: false, error: String(e) }))
    this.setPrinter(st.ready ? null : (st.error ?? 'ไม่ทราบสาเหตุ'))
    return st.ready
  }

  private setPrinter(error: string | null): void {
    if (error === this.printerState.error) return
    this.printerState = { ready: error === null, error }
    this.d.logger.log(error === null ? 'info' : 'error', 'studio.printer', this.printerState)
    this.emitSoon()
  }

  /** Same renderer as the print, fed with thumbnails → what staff see is what gets printed. */
  private async preview(templateId: string, photoIds: (string | null)[], edit: PhotoEdit): Promise<string> {
    const t = this.template(templateId)
    if (!t) throw new Error('ไม่พบกรอบนี้')
    const photos: PhotoSource[] = await Promise.all(
      t.photos.map(async (_, i): Promise<PhotoSource> => {
        const id = photoIds[i]
        if (!id || !this.photo(id)) return { fill: '#9aa0a6' }
        return this.d.editor ? this.d.editor.preview(this.photoPath(id), edit, this.thumbPath(id)) : loadImage(this.thumbPath(id))
      })
    )
    const full = await renderTemplate(t, photos)
    return `data:image/jpeg;base64,${(await shrink(full, PREVIEW)).toString('base64')}`
  }

  // ------------------------------------------------------------------------------------------ helpers

  private get eventEdit(): EventEdit {
    const e = this.s.edit ?? this.d.editDefaults ?? { looks: [], smooth: 0, blemish: false }
    return { ...e, looks: e.looks.filter((id) => this.d.editor?.looks.some((l) => l.id === id)) }
  }
  private parseEdit = (x: unknown) => (this.d.editor ? parseEdit(x, this.d.editor.looks) : NO_EDIT)
  private issued = (q: number) => Number.isInteger(q) && q >= 1 && q <= this.s.lastQueue
  private photo = (id: string) => this.s.photos.find((p) => p.id === id)
  private job = (id: string) => this.s.jobs.find((j) => j.id === id)
  private template = (id: string) => this.d.templates.find((t) => t.id === id)
  private photoPath = (id: string) => join(this.d.eventDir, 'photos', `${id}.jpg`)
  private thumbPath = (id: string) => join(this.d.eventDir, 'thumbs', `${id}.jpg`)
  private printPath = (id: string) => join(this.d.eventDir, 'prints', `${id}.jpg`)
  /** guests only get numbers that were opened, so a typo like 203 for 023 is refused */
  private parseIssued = (text: string) => {
    const q = parseQueue(text, this.d.config.queueMax)
    return q !== null && this.issued(q) ? q : null
  }
  private queueError = () => (this.s.lastQueue ? `เลขคิวต้องเป็น 1–${this.s.lastQueue}` : 'ยังไม่ได้เปิดคิวแรก')
  private copiesError = () => `จำนวนใบต้องเป็น 1–${this.d.config.maxCopies}`
  private validCopies = (n: number) => Number.isInteger(n) && n >= 1 && n <= this.d.config.maxCopies

  private later(fn: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.timers.delete(t)
      fn()
    }, ms)
    this.timers.add(t)
  }

  private changed(event: string, data: Record<string, unknown>, level: 'info' | 'error' = 'info'): void {
    this.d.logger.log(level, event, data)
    this.save()
    this.emitSoon()
  }

  /** A burst of photos becomes a few UI updates instead of one per photo. */
  private emitSoon(): void {
    if (this.emitTimer || this.stopped) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      const s = this.state
      for (const l of this.listeners) l(s)
    }, 100)
  }

  private get stateFile(): string {
    return join(this.d.eventDir, 'state.json')
  }

  private load(): Persisted {
    const files = [this.stateFile, `${this.stateFile}.bak`].filter((f) => existsSync(f))
    for (const f of files) {
      try {
        const s = JSON.parse(readFileSync(f, 'utf8')) as Persisted
        if (s.edit) s.edit = fromSteps(s.edit)
        for (const j of s.jobs) if (j.edit) j.edit = fromSteps(j.edit)
        return s
      } catch (e) {
        this.d.logger.log('error', 'studio.state_unreadable', { file: basename(f), error: String(e) })
      }
    }
    // never silently start an event over: numbering would restart and overwrite photos
    if (files.length > 0) throw new Error(`อ่านข้อมูลงานไม่ได้: ${this.stateFile}`)
    return { version: 1, nextPhoto: 1, nextJob: 1, paused: false, lastQueue: 0, turns: [], frames: this.d.start?.frames.filter((id) => this.template(id)?.visible) ?? [], edit: this.d.start?.edit, baselines: [], known: [], photos: [], jobs: [] }
  }

  /** Atomic: power loss leaves either the old or the new file, plus the previous one as .bak. */
  private save(): void {
    try {
      const tmp = `${this.stateFile}.tmp`
      writeFileSync(tmp, JSON.stringify(this.s), { flush: true })
      if (existsSync(this.stateFile)) copyFileSync(this.stateFile, `${this.stateFile}.bak`)
      renameSync(tmp, this.stateFile)
    } catch (e) {
      // e.g. antivirus holding the file — the next change saves everything again
      this.d.logger.log('error', 'studio.save_failed', { error: String(e) })
    }
  }
}

/** JPEG whose longer side is at most `max` pixels. */
async function shrink(src: Image | Canvas, max: number): Promise<Buffer> {
  const scale = Math.min(1, max / Math.max(src.width, src.height))
  const c = createCanvas(Math.max(1, Math.round(src.width * scale)), Math.max(1, Math.round(src.height * scale)))
  const ctx = c.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, c.width, c.height)
  return c.encode('jpeg', 85)
}

async function writeAtomic(path: string, bytes: Buffer): Promise<void> {
  const tmp = `${path}.tmp`
  try {
    await writeFile(tmp, bytes)
    await rename(tmp, path)
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw e
  }
}

async function freeBytes(dir: string): Promise<number> {
  const s = await statfs(dir)
  return s.bavail * s.bsize
}
