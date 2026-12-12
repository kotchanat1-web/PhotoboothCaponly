// Types shared by main and renderer for the `studio` mode (DEC-020):
// the photographer taps "next queue" and shoots, staff pick the frame and print, guests fetch photos by queue number.
import type { LookInfo, PhotoEdit } from './edit'
import type { TemplateInfo } from './types'

export interface StudioPhoto {
  id: string
  addedAt: string
  /** original file name from the camera, shown to staff */
  name: string
  /** the group this photo belongs to; null = taken before the first queue was opened */
  queue: number | null
}

/**
 * composing → waiting → printing → printed
 *                 ↘ cancelled      ↘ failed (staff decides about a reprint — never automatic)
 */
export type JobStatus = 'composing' | 'waiting' | 'printing' | 'printed' | 'failed' | 'cancelled'

export interface StudioJob {
  id: string
  /** created by the UI; submitting the same draft twice returns the same job (double click) */
  draftId: string
  queue: number
  templateId: string
  /** slot order: index 0 = PhotoNumber 1 */
  photoIds: string[]
  /** copies to print in the current run */
  copies: number
  /** copies confirmed handed to the printer so far (all runs) */
  printedCopies: number
  status: JobStatus
  error: string | null
  createdAt: string
  /** absent = as taken (jobs made before DEC-030) */
  edit?: PhotoEdit
  /** true once the framed image file exists */
  composed: boolean
}

/** Set on the setup page for the whole event. */
export interface EventEdit {
  looks: string[]
  smooth: PhotoEdit['smooth']
  blemish: boolean
}

export interface StudioState {
  eventId: string
  eventName: string
  inputDir: string
  queueMax: number
  maxCopies: number
  templates: TemplateInfo[]
  /** queue number new photos go to; null until the photographer opens the first one */
  currentQueue: number | null
  /** highest number handed out so far */
  lastQueue: number
  /** frame ids offered at this event, in order; empty = all */
  frames: string[]
  /** every look there is; `edit` = those offered at this event and how each group starts (DEC-030) */
  looks: LookInfo[]
  edit: EventEdit
  photos: StudioPhoto[]
  jobs: StudioJob[]
  ingest: { ok: boolean; error: string | null; lastPhotoAt: string | null; rejected: string[]; rawSeen: boolean }
  printer: { id: string; ready: boolean; error: string | null; paused: boolean }
  disk: { freeGb: number | null; low: boolean }
}

export type StudioCommand =
  /** `from` = the number the device was showing: a double tap or a second device cannot skip a number */
  | { type: 'nextQueue'; from: number | null }
  /** back to an earlier group, e.g. they want one more shot */
  | { type: 'openQueue'; queue: number }
  | { type: 'movePhotos'; photoIds: string[]; queue: number }
  /** test shots and bad shots; the file in the camera folder stays */
  | { type: 'deletePhotos'; photoIds: string[] }
  | { type: 'setFrames'; frames: string[] }
  | { type: 'setEdit'; edit: EventEdit }
  | { type: 'submit'; draftId: string; queue: string; templateId: string; photoIds: string[]; copies: number; edit?: PhotoEdit }
  | { type: 'preview'; templateId: string; photoIds: (string | null)[]; edit?: PhotoEdit }
  | { type: 'reprint'; jobId: string; copies: number }
  | { type: 'cancel'; jobId: string }
  | { type: 'setQueue'; jobId: string; queue: string }
  | { type: 'pause'; paused: boolean }

export type StudioResult = { ok: true; jobId?: string; image?: string } | { ok: false; error: string }

/** "023" / "23" / "๐๒๓" → 23; null when it is not a queue number in 1..max. */
export function parseQueue(input: string, max: number): number | null {
  const s = input.trim().replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50))
  if (!/^\d{1,6}$/.test(s)) return null
  const n = Number(s)
  return n >= 1 && n <= max ? n : null
}

export const formatQueue = (n: number): string => String(n).padStart(3, '0')

/**
 * Photos for a frame in shooting order. A group with fewer photos than the frame has slots gets its photos repeated,
 * so every frame can always be shown and printed.
 */
export function autoFill(photoIds: string[], count: number): (string | null)[] {
  return Array.from({ length: count }, (_, i) => (photoIds.length ? photoIds[i % photoIds.length]! : null))
}

export interface QueueSummary {
  /** null = photos without a queue */
  queue: number | null
  photoIds: string[]
  /** jobs that were not cancelled */
  jobs: StudioJob[]
}

/** Every queue that has photos or jobs, plus the current one, lowest number first; photos without a queue come first. */
export function summarizeQueues(s: Pick<StudioState, 'photos' | 'jobs' | 'currentQueue'>): QueueSummary[] {
  const map = new Map<number | null, QueueSummary>()
  const get = (q: number | null) => {
    let x = map.get(q)
    if (!x) map.set(q, (x = { queue: q, photoIds: [], jobs: [] }))
    return x
  }
  if (s.currentQueue !== null) get(s.currentQueue)
  for (const p of s.photos) get(p.queue).photoIds.push(p.id)
  for (const j of s.jobs) if (j.status !== 'cancelled') get(j.queue).jobs.push(j)
  return [...map.values()].sort((a, b) => (a.queue ?? 0) - (b.queue ?? 0))
}

/** What the iPad gets: enough to choose a frame, nothing about this PC. */
export type FrameState = Pick<StudioState, 'eventId' | 'eventName' | 'currentQueue' | 'lastQueue' | 'frames' | 'templates' | 'photos' | 'jobs' | 'maxCopies' | 'looks' | 'edit'>

/** The only things an iPad may ask for. */
export type FrameCommand = Extract<StudioCommand, { type: 'submit' | 'preview' }>

/** How an iPad reaches this PC (shown on the PC only, it contains the PIN). */
export interface RemoteInfo {
  urls: string[]
  pin: string
  devices: number
  error: string | null
}

export const EXPOSURE = ['shutterspeed', 'aperture', 'iso'] as const
export type ExposureKey = (typeof EXPOSURE)[number]

/** The camera, through digiCamControl (DEC-024) or our own camera program (DEC-027). */
export interface CameraInfo {
  /** off = another program handles the camera; stuck = digiCamControl is open but does not answer;
   *  other_program = no camera seen, and another camera program is open that may be holding it */
  state: 'off' | 'not_installed' | 'starting' | 'no_camera' | 'ready' | 'stuck' | 'other_program'
  name: string | null
  exposure: Partial<Record<ExposureKey, { value: string; values: string[] }>>
  /** it was connected before and is gone now */
  lost: boolean
  error: string | null
}

/** a3 = the newspaper page (DEC-058) */
export type PrintSize = '4x6' | '2x6' | 'a3'
export interface PaperForm {
  paper: string
  /** inches */
  width: number
  height: number
  /** it is the paper for this size: 4x6 photo paper, or A3 for a3 */
  ok: boolean
}
/** The printer chosen on this PC (DEC-028). */
export interface PrinterInfo {
  name: string | null
  printers: string[]
  error: string | null
  /** null = the driver's own default */
  forms: Record<PrintSize, PaperForm | null>
}

/** Lights and power (DEC-029). */
export interface SwitchInfo {
  /** mock = nothing is connected yet */
  driver: 'mock' | 'none' | 'serial' | 'http'
  /** on = what was last asked for; null = not known */
  switches: { channel: number; name: string; on: boolean | null; error: string | null; resetting: boolean }[]
}
export type SwitchAction = 'on' | 'off' | 'reset'

/** An event on this PC (DEC-031). */
export interface EventSummary {
  id: string
  name: string
  createdAt: string
  /** where the camera saves */
  inputDir: string
  current: boolean
  queues: number
  photos: number
  prints: number
}
/** ok = the program starts again with that event; ask = staff must confirm (call again with sure = true) */
export type EventSwitch = { ok: true } | { ok: false; error: string } | { ok: false; ask: string }

/** The guest page (DEC-023), shown on the PC. */
export interface ShareInfo {
  /** link behind the event's QR code; null = sharing is not set up */
  link: string | null
  /** queues that still have something to upload or remove */
  pending: number
  error: string | null
  /** queues taken off the page on request */
  hidden: number[]
}

/** Frames offered at this event, in the chosen order; none chosen = all. */
export function offeredFrames(s: Pick<StudioState, 'frames' | 'templates'>): TemplateInfo[] {
  const chosen = s.frames.map((id) => s.templates.find((t) => t.id === id)).filter((t): t is TemplateInfo => !!t)
  return chosen.length ? chosen : s.templates
}

/** The group to serve next: the oldest one with photos and nothing sent to print yet. */
export function nextToServe(queues: QueueSummary[]): number | null {
  return queues.find((q) => q.queue !== null && q.photoIds.length > 0 && q.jobs.length === 0)?.queue ?? null
}
