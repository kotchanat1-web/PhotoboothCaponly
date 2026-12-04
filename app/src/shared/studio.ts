// Types shared by main and renderer for the `studio` mode (DEC-020):
// a photographer shoots with a DSLR, staff pick photos + frame, print, guests fetch photos by queue number.
import type { TemplateInfo } from './types'

export interface StudioPhoto {
  id: string
  addedAt: string
  /** original file name from the camera, shown to staff */
  name: string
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
  /** true once the framed image file exists */
  composed: boolean
}

export interface StudioState {
  eventId: string
  eventName: string
  inputDir: string
  queueMax: number
  maxCopies: number
  templates: TemplateInfo[]
  photos: StudioPhoto[]
  jobs: StudioJob[]
  ingest: { ok: boolean; error: string | null; lastPhotoAt: string | null; rejected: string[]; rawSeen: boolean }
  printer: { id: string; ready: boolean; error: string | null; paused: boolean }
  disk: { freeGb: number | null; low: boolean }
}

export type StudioCommand =
  | { type: 'submit'; draftId: string; queue: string; templateId: string; photoIds: string[]; copies: number }
  | { type: 'preview'; templateId: string; photoIds: (string | null)[] }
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
 * Put a photo into the active slot. If it already sits in another slot the two slots swap;
 * clicking the photo that is already in the active slot removes it.
 */
export function placePhoto(slots: (string | null)[], active: number, photoId: string): (string | null)[] {
  const next = [...slots]
  if (next[active] === photoId) {
    next[active] = null
    return next
  }
  const other = next.indexOf(photoId)
  if (other >= 0) next[other] = next[active] ?? null
  next[active] = photoId
  return next
}

/** Keep the chosen photos when the frame changes to one with a different number of slots. */
export function resizeSlots(slots: (string | null)[], count: number): (string | null)[] {
  const chosen = slots.filter((s): s is string => s !== null)
  return Array.from({ length: count }, (_, i) => chosen[i] ?? null)
}
