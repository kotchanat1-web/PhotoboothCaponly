import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { EventEdit, EventSummary } from '../../shared/studio'
import type { Logger } from '../logger'

// DEC-031: events are made and opened on the PC screen. Each has its own folder with its queue numbers, photos,
// prints and guest link; event.json says what it is called and where the camera saves.

/** Taken over from the event that was open when this one was made. */
export interface EventStart {
  frames: string[]
  edit: EventEdit
}

interface EventFile {
  name: string
  inputDir: string
  createdAt: string
  start?: EventStart
  /** what local.json said when this was written: a later change there counts again */
  config?: { name: string; inputDir: string }
}

export interface CurrentEvent {
  id: string
  name: string
  inputDir: string
  start?: EventStart
}

export interface EventBookOptions {
  /** holds one folder per event */
  root: string
  /** studio.eventId / eventName / inputDir of local.json; used until an event is made or opened on the screen */
  configured: { id: string; name: string; inputDir: string }
  /** where camera folders go when local.json names none */
  photosDir: string
  /** another camera program saves the photos: a new event must not expect them somewhere else */
  keepFolder: boolean
  logger: Logger
  now?: () => Date
}

const ID = /^[A-Za-z0-9_-]{1,64}$/
export const MAX_NAME = 80

export class EventBook {
  readonly current: CurrentEvent
  private readonly now: () => Date

  constructor(private o: EventBookOptions) {
    this.now = o.now ?? (() => new Date())
    mkdirSync(o.root, { recursive: true })
    this.current = this.resolve()
  }

  list(): EventSummary[] {
    return readdirSync(this.o.root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && ID.test(d.name))
      .map((d): EventSummary => {
        const f = this.read(d.name)
        const s = readJson<{ lastQueue: number; photos: unknown[]; jobs: { printedCopies: number }[] }>(join(this.dir(d.name), 'state.json'))
        return {
          id: d.name,
          name: f?.name ?? d.name,
          createdAt: f?.createdAt ?? statSync(this.dir(d.name)).birthtime.toISOString(),
          inputDir: f?.inputDir ?? '',
          current: d.name === this.current.id,
          queues: s?.lastQueue ?? 0,
          photos: s?.photos?.length ?? 0,
          prints: s?.jobs?.reduce((n, j) => n + (j.printedCopies || 0), 0) ?? 0
        }
      })
      .sort((a, b) => Number(b.current) - Number(a.current) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  }

  /** Makes the event that is opened at the next start. */
  create(name: string, start?: EventStart): string {
    const clean = cleanName(name)
    const d = this.now()
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const taken = (id: string) => existsSync(this.dir(id)) || (!this.o.keepFolder && existsSync(this.folderFor(id)))
    let id = day
    for (let n = 2; taken(id); n++) id = `${day}-${n}`
    mkdirSync(this.dir(id), { recursive: true })
    this.write(id, { name: clean, inputDir: this.o.keepFolder ? this.current.inputDir : this.folderFor(id), createdAt: d.toISOString(), start })
    this.choose(id)
    this.o.logger.log('info', 'event.created', { id })
    return id
  }

  /** The event that is opened at the next start. */
  open(id: string): void {
    if (!ID.test(id) || !existsSync(this.dir(id))) throw new Error('ไม่พบงานนี้')
    this.choose(id)
    this.o.logger.log('info', 'event.opened', { id })
  }

  /** Only what people read changes; the guest link and the sign stay valid. */
  rename(name: string): string {
    const clean = cleanName(name)
    const { id } = this.current
    this.write(id, { ...this.read(id)!, name: clean })
    this.current.name = clean
    this.o.logger.log('info', 'event.renamed', { id })
    return clean
  }

  // ------------------------------------------------------------------------------------------

  private resolve(): CurrentEvent {
    const c = this.o.configured
    const chosen = readJson<{ id: string; configured: string }>(this.chosenFile)
    // a new eventId in local.json is a decision too, and the later one
    const id = chosen && chosen.configured === c.id && ID.test(chosen.id) && existsSync(this.dir(chosen.id)) ? chosen.id : c.id
    const file = this.read(id)
    let f = file
    if (id === c.id) {
      const config = { name: c.name, inputDir: c.inputDir }
      if (!f) f = { name: c.name, inputDir: c.inputDir || this.folderFor(id), createdAt: this.born(id), config }
      else if (f.config?.name !== c.name || f.config.inputDir !== c.inputDir) f = { ...f, name: c.name, inputDir: c.inputDir || f.inputDir, config }
    } else if (!f) {
      // made before this page existed, or event.json is damaged
      const used = readJson<{ baselines: string[] }>(join(this.dir(id), 'state.json'))?.baselines?.at(-1)
      f = { name: id, inputDir: used ?? this.folderFor(id), createdAt: this.born(id) }
    }
    if (f !== file) {
      mkdirSync(this.dir(id), { recursive: true })
      this.write(id, f)
    }
    return { id, name: f.name, inputDir: f.inputDir, start: f.start }
  }

  private born = (id: string) => (existsSync(this.dir(id)) ? statSync(this.dir(id)).birthtime : this.now()).toISOString()
  private dir = (id: string) => join(this.o.root, id)
  /** next to the folder in local.json: that is the disk with room for photos */
  private folderFor = (id: string) => join(this.o.configured.inputDir ? dirname(this.o.configured.inputDir) : this.o.photosDir, id)
  private get chosenFile(): string {
    return join(this.o.root, 'current.json')
  }
  private choose(id: string): void {
    writeJson(this.chosenFile, { id, configured: this.o.configured.id })
  }
  private read(id: string): EventFile | null {
    const f = readJson<EventFile>(join(this.dir(id), 'event.json'))
    return f && typeof f.name === 'string' && typeof f.inputDir === 'string' && typeof f.createdAt === 'string' ? f : null
  }
  private write(id: string, f: EventFile): void {
    writeJson(join(this.dir(id), 'event.json'), f)
  }
}

/** The iPad belongs to this PC, not to one event: it stays connected when another event is opened. */
export function sharedPairing(root: string, eventDir: string): string {
  const file = join(root, 'remote.json')
  const old = join(eventDir, 'remote.json')
  if (!existsSync(file) && existsSync(old)) copyFileSync(old, file)
  return file
}

function cleanName(name: string): string {
  const clean = String(name).replace(/\s+/g, ' ').trim()
  if (!clean) throw new Error('ใส่ชื่องานก่อน')
  if (clean.length > MAX_NAME) throw new Error(`ชื่องานยาวเกิน ${MAX_NAME} ตัวอักษร`)
  return clean
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return null
  }
}

function writeJson(path: string, data: unknown): void {
  writeFileSync(`${path}.tmp`, JSON.stringify(data, null, 1), { flush: true })
  renameSync(`${path}.tmp`, path)
}
