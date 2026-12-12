import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderTemplate } from './compose'
import type { ImageElement, PhotoElement, RectElement, TemplateDef, TemplateElement, TextElement } from './templates'

// DEC-058: newspaper pages (A3) are written as data: one <id>.json per page, sizes in millimetres from the top left
// corner of an upright A3 sheet. Staff change the words of an event in the file; {date} and friends become the day
// the page is printed. The program's own samples are in app/newspapers; files in the booth's own folder
// (%APPDATA%\photobooth\newspapers) are added, and one with the same id replaces the sample.

export const A3_MM = { w: 297, h: 420 } as const
/** print resolution of the page */
export const DPI = 300
const PX_PER_MM = DPI / 25.4
export const A3_PX = { w: Math.round(A3_MM.w * PX_PER_MM), h: Math.round(A3_MM.h * PX_PER_MM) } // 3508 × 4961

interface Base {
  x: number
  y: number
  w: number
  h: number
  rotation?: number
  opacity?: number
}
export type LayoutItem =
  | (Base & { type: 'photo' })
  | (Base & { type: 'rect'; fill?: string; stroke?: string; lineWidth?: number })
  | (Base & { type: 'image'; file: string; keepAspect?: boolean })
  | (Base & {
      type: 'text'
      text: string
      font?: string
      /** millimetres (about 0.35 mm = 1 pt) */
      size: number
      weight?: 'normal' | 'bold' | '900'
      italic?: boolean
      color?: string
      align?: TextElement['align']
      valign?: TextElement['valign']
      lineHeight?: number
      columns?: number
      /** millimetres */
      gap?: number
      fit?: boolean
      upper?: boolean
      /** millimetres */
      letterSpacing?: number
    })

export interface LayoutFile {
  name: string
  /** the whole page in black and white */
  mono?: boolean
  /** colour of the paper */
  paper?: string
  /** fonts and colour of text items that do not set their own */
  font?: string
  color?: string
  items: LayoutItem[]
}

const ALIGN = ['left', 'center', 'right', 'justify']
const VALIGN = ['top', 'middle', 'bottom']
const WEIGHT = ['normal', 'bold', '900']
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Turns one layout file into a template the booth composes like any frame. Throws with a clear message. */
export function parseLayout(id: string, dir: string, json: unknown): TemplateDef {
  if (typeof json !== 'object' || json === null) throw new Error(`${id}: not a JSON object`)
  const f = json as Partial<LayoutFile>
  if (typeof f.name !== 'string' || f.name.trim() === '') throw new Error(`${id}: "name" is missing`)
  if (!Array.isArray(f.items) || f.items.length === 0) throw new Error(`${id}: "items" is missing`)
  const font = typeof f.font === 'string' && f.font ? f.font : 'Georgia, "Leelawadee UI", Tahoma, serif'
  const color = typeof f.color === 'string' && f.color ? f.color : '#111111'
  const px = (mm: number) => mm * PX_PER_MM
  const elements: TemplateElement[] = []
  let photoNumber = 0
  f.items.forEach((it, i) => {
    const where = `${id} item ${i + 1}`
    if (typeof it !== 'object' || it === null) throw new Error(`${where}: not an object`)
    for (const k of ['x', 'y', 'w', 'h'] as const) if (!isNum(it[k])) throw new Error(`${where} (${String(it.type)}): "${k}" must be a number (mm)`)
    if (it.w <= 0 || it.h <= 0) throw new Error(`${where}: w and h must be > 0`)
    const base = {
      x: px(it.x),
      y: px(it.y),
      w: px(it.w),
      h: px(it.h),
      rotation: isNum(it.rotation) ? it.rotation : 0,
      opacity: isNum(it.opacity) ? Math.min(1, Math.max(0, it.opacity)) : 1,
      z: i
    }
    if (it.type === 'photo') {
      elements.push({ kind: 'photo', photoNumber: ++photoNumber, ...base } satisfies PhotoElement)
    } else if (it.type === 'rect') {
      elements.push({ kind: 'rect', ...base, fill: it.fill ?? (it.stroke ? null : color), stroke: it.stroke ?? null, lineWidth: px(isNum(it.lineWidth) ? it.lineWidth : 0.5) } satisfies RectElement)
    } else if (it.type === 'image') {
      const file = String(it.file ?? '')
      if (!file || file.includes('/') || file.includes('\\') || file.includes('..')) throw new Error(`${where}: "file" must be a picture in the same folder`)
      const path = join(dir, file)
      if (!existsSync(path)) throw new Error(`${where}: picture not found: ${file}`)
      elements.push({ kind: 'image', path, keepAspect: it.keepAspect !== false, ...base } satisfies ImageElement)
    } else if (it.type === 'text') {
      if (typeof it.text !== 'string') throw new Error(`${where}: "text" must be words in quotes`)
      if (!isNum(it.size) || it.size <= 0) throw new Error(`${where}: "size" must be a number (mm)`)
      if (it.align !== undefined && !ALIGN.includes(it.align)) throw new Error(`${where}: "align" must be ${ALIGN.join(', ')}`)
      if (it.valign !== undefined && !VALIGN.includes(it.valign)) throw new Error(`${where}: "valign" must be ${VALIGN.join(', ')}`)
      if (it.weight !== undefined && !WEIGHT.includes(it.weight)) throw new Error(`${where}: "weight" must be ${WEIGHT.join(', ')}`)
      elements.push({
        kind: 'text',
        ...base,
        text: it.text,
        font: it.font || font,
        size: px(it.size),
        weight: it.weight ?? 'normal',
        italic: it.italic === true,
        color: it.color || color,
        align: it.align ?? 'left',
        valign: it.valign ?? 'top',
        lineHeight: isNum(it.lineHeight) && it.lineHeight > 0 ? it.lineHeight : 1.25,
        columns: isNum(it.columns) && it.columns >= 1 ? Math.round(it.columns) : 1,
        gap: px(isNum(it.gap) ? it.gap : 5),
        fit: it.fit === true,
        upper: it.upper === true,
        letterSpacing: px(isNum(it.letterSpacing) ? it.letterSpacing : 0)
      } satisfies TextElement)
    } else {
      throw new Error(`${where}: "type" must be photo, text, rect or image`)
    }
  })
  const photos = elements.filter((e): e is PhotoElement => e.kind === 'photo')
  if (photos.length === 0) throw new Error(`${id}: the page has no photo`)
  if (photos.length > 3) throw new Error(`${id}: at most 3 photos on a page`)
  return {
    id,
    legacyId: '',
    name: f.name.trim(),
    dir,
    width: A3_PX.w,
    height: A3_PX.h,
    size: 'a3',
    mono: f.mono === true,
    background: typeof f.paper === 'string' && f.paper ? f.paper : '#ffffff',
    print2PerPage: false,
    printToSecondary: false,
    seasonal: false,
    visible: true,
    previewPath: null,
    photos,
    elements
  }
}

export interface NewspaperLoad {
  templates: TemplateDef[]
  errors: { id: string; error: string }[]
}

/** Every <id>.json of the folders, in name order; a later folder replaces a page of the same id. */
export function loadLayouts(dirs: string[], only: string[] = []): NewspaperLoad {
  const byId = new Map<string, TemplateDef>()
  const errors: NewspaperLoad['errors'] = []
  for (const dir of dirs) {
    if (!existsSync(dir)) continue
    for (const file of readdirSync(dir).sort()) {
      const m = /^([A-Za-z0-9_-]+)\.json$/.exec(file)
      if (!m) continue
      const id = m[1]!
      try {
        // Notepad may put a mark at the start of the file
        const json: unknown = JSON.parse(readFileSync(join(dir, file), 'utf8').replace(/^﻿/, ''))
        byId.set(id, parseLayout(id, dir, json))
      } catch (e) {
        errors.push({ id, error: e instanceof Error ? e.message : String(e) })
      }
    }
  }
  let templates = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
  if (only.length > 0) templates = only.flatMap((id) => templates.filter((t) => t.id === id))
  return { templates, errors }
}

const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
const TH_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์']
const EN_MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER']
const EN_DAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY']

/** {date} SATURDAY 12 DECEMBER 2026 · {dateTh} วันเสาร์ที่ 12 ธันวาคม 2569 · {dateShort} 12.12.2026 · {year} 2026 */
export function fillDate(text: string, d: Date): string {
  const day = d.getDate()
  const m = d.getMonth()
  const y = d.getFullYear()
  return text
    .replace(/\{date\}/g, `${EN_DAYS[d.getDay()]} ${day} ${EN_MONTHS[m]} ${y}`)
    .replace(/\{dateTh\}/g, `วัน${TH_DAYS[d.getDay()]}ที่ ${day} ${TH_MONTHS[m]} ${y + 543}`)
    .replace(/\{dateShort\}/g, `${String(day).padStart(2, '0')}.${String(m + 1).padStart(2, '0')}.${y}`)
    .replace(/\{year\}/g, String(y))
}

/** The page as printed on day `d`. */
export function onDay(t: TemplateDef, d: Date): TemplateDef {
  if (!t.elements.some((e) => e.kind === 'text' && e.text.includes('{'))) return t
  return { ...t, elements: t.elements.map((e) => (e.kind === 'text' ? { ...e, text: fillDate(e.text, d) } : e)) }
}

/** The same page `s` times the size (for the small picture on the screen). */
export function scaled(t: TemplateDef, s: number): TemplateDef {
  const box = <E extends TemplateElement>(e: E): E => ({ ...e, x: e.x * s, y: e.y * s, w: e.w * s, h: e.h * s })
  const elements = t.elements.map((e) => {
    const b = box(e)
    if (b.kind === 'text') return { ...b, size: b.size * s, gap: b.gap * s, letterSpacing: b.letterSpacing * s }
    if (b.kind === 'rect') return { ...b, lineWidth: b.lineWidth * s }
    return b
  })
  return { ...t, width: Math.round(t.width * s), height: Math.round(t.height * s), elements, photos: elements.filter((e): e is PhotoElement => e.kind === 'photo') }
}

/** Where each photo lies, as parts of the page (the screen puts the live view there). */
export function slotsOf(t: TemplateDef): { x: number; y: number; w: number; h: number }[] {
  return t.photos.map((p) => ({ x: p.x / t.width, y: p.y / t.height, w: p.w / t.width, h: p.h / t.height }))
}

/** A small PNG of the page with see-through holes where the photos go. */
export async function previewPng(t: TemplateDef, width: number, d: Date): Promise<Buffer> {
  const small = scaled(onDay(t, d), width / t.width)
  const canvas = await renderTemplate(small, small.photos.map(() => ({ fill: '#000' })))
  const ctx = canvas.getContext('2d')
  for (const p of small.photos) ctx.clearRect(Math.floor(p.x), Math.floor(p.y), Math.ceil(p.w) + 1, Math.ceil(p.h) + 1)
  return canvas.encode('png')
}

/** Writes the previews into `dir` and points each page at its own; a page whose preview fails keeps none. */
export async function writePreviews(templates: TemplateDef[], dir: string, d: Date, width = 900): Promise<{ id: string; error: string }[]> {
  mkdirSync(dir, { recursive: true })
  const errors: { id: string; error: string }[] = []
  for (const t of templates) {
    try {
      const file = join(dir, `${t.id}.png`)
      writeFileSync(file, await previewPng(t, width, d))
      t.previewPath = file
    } catch (e) {
      errors.push({ id: t.id, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return errors
}
