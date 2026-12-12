import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { afterAll, describe, expect, it } from 'vitest'
import { composeLargePhotos, renderTemplate } from '../src/main/compose'
import { A3_PX, fillDate, loadLayouts, onDay, parseLayout, previewPng, slotsOf } from '../src/main/newspaper'
import type { TextElement } from '../src/main/templates'
import { wrapText } from '../src/main/textLayout'

const SAMPLES = join(__dirname, '../newspapers')
const tmp = mkdtempSync(join(tmpdir(), 'booth-news-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const minimal = (items: unknown[], extra: object = {}) => ({ name: 'Test', items, ...extra })
const photo = { type: 'photo', x: 10, y: 10, w: 100, h: 80 }

describe('newspaper layouts (DEC-058)', () => {
  it('the samples all load, A3 at 300 dpi, 1–3 photos', () => {
    const { templates, errors } = loadLayouts([SAMPLES])
    expect(errors).toEqual([])
    expect(templates.map((t) => t.id)).toEqual(['daily-moment', 'extra-edition', 'khao-sod'])
    for (const t of templates) {
      expect(t.size).toBe('a3')
      expect([t.width, t.height]).toEqual([3508, 4961])
      expect(t.photos.length).toBeGreaterThanOrEqual(1)
      expect(t.photos.length).toBeLessThanOrEqual(3)
    }
    expect(templates.find((t) => t.id === 'extra-edition')!.mono).toBe(true)
  })

  it('millimetres become pixels and photos are numbered in order', () => {
    const t = parseLayout('x', tmp, minimal([{ type: 'text', x: 0, y: 0, w: 50, h: 10, size: 5, text: 'A' }, photo, { ...photo, x: 150 }]))
    expect(t.photos.map((p) => p.photoNumber)).toEqual([1, 2])
    expect(t.photos[0]!.x).toBeCloseTo((10 * 300) / 25.4, 3)
    expect(slotsOf(t)[1]!.x).toBeCloseTo(150 / 297, 3)
    const text = t.elements.find((e) => e.kind === 'text') as TextElement
    expect(text.size).toBeCloseTo((5 * 300) / 25.4, 3)
  })

  it('a broken layout says what is wrong; the others still load', () => {
    expect(() => parseLayout('x', tmp, minimal([{ type: 'text', x: 0, y: 0, w: 50, h: 10, size: 5, text: 'no photo' }]))).toThrow(/no photo/)
    expect(() => parseLayout('x', tmp, minimal([photo, photo, photo, photo]))).toThrow(/at most 3/)
    expect(() => parseLayout('x', tmp, minimal([{ ...photo, w: 'wide' }]))).toThrow(/"w" must be a number/)
    expect(() => parseLayout('x', tmp, minimal([photo, { type: 'image', file: '../logo.png', x: 0, y: 0, w: 1, h: 1 }]))).toThrow(/same folder/)
    const dir = mkdtempSync(join(tmp, 'mix-'))
    writeFileSync(join(dir, 'good.json'), JSON.stringify(minimal([photo])))
    writeFileSync(join(dir, 'bad.json'), '{ "name": "oops", ')
    const r = loadLayouts([dir])
    expect(r.templates.map((t) => t.id)).toEqual(['good'])
    expect(r.errors.map((e) => e.id)).toEqual(['bad'])
  })

  it("the booth's own file replaces the sample with the same id; `only` picks and orders", () => {
    const own = mkdtempSync(join(tmp, 'own-'))
    writeFileSync(join(own, 'khao-sod.json'), '﻿' + JSON.stringify(minimal([photo], { name: 'Our event' })))
    const r = loadLayouts([SAMPLES, own])
    expect(r.templates.find((t) => t.id === 'khao-sod')!.name).toBe('Our event')
    expect(loadLayouts([SAMPLES, own], ['khao-sod', 'daily-moment']).templates.map((t) => t.id)).toEqual(['khao-sod', 'daily-moment'])
  })

  it('{date} words are the day of printing', () => {
    const d = new Date(2026, 11, 12)
    expect(fillDate('{date}', d)).toBe('SATURDAY 12 DECEMBER 2026')
    expect(fillDate('{dateTh}', d)).toBe('วันเสาร์ที่ 12 ธันวาคม 2569')
    expect(fillDate('{dateShort} / {year}', d)).toBe('12.12.2026 / 2026')
    const t = parseLayout('x', tmp, minimal([photo, { type: 'text', x: 0, y: 0, w: 50, h: 10, size: 5, text: 'Issue of {dateShort}' }]))
    expect((onDay(t, d).elements.find((e) => e.kind === 'text') as TextElement).text).toBe('Issue of 12.12.2026')
    expect((t.elements.find((e) => e.kind === 'text') as TextElement).text).toBe('Issue of {dateShort}') // the layout itself is kept
  })
})

describe('words on the page', () => {
  const measure = (s: string) => s.length * 10
  it('breaks English between words and keeps paragraphs', () => {
    const lines = wrapText('one two three four\nfive', 100, measure)
    expect(lines.map((l) => l.text)).toEqual(['one two', 'three four', 'five'])
    expect(lines.map((l) => l.last)).toEqual([false, true, true])
  })
  it('breaks Thai between words, not in the middle of one', () => {
    const lines = wrapText('สวัสดีครับยินดีต้อนรับ', 60, measure)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.map((l) => l.text).join('')).toBe('สวัสดีครับยินดีต้อนรับ')
    for (const l of lines) expect(measure(l.text)).toBeLessThanOrEqual(60)
  })
  it('cuts a word longer than the line', () => {
    expect(wrapText('abcdefghij', 40, measure).map((l) => l.text)).toEqual(['abcd', 'efgh', 'ij'])
  })
})

describe('composing a page', () => {
  async function shot(file: string, color: string) {
    const c = createCanvas(1500, 1000)
    const g = c.getContext('2d')
    g.fillStyle = color
    g.fillRect(0, 0, 1500, 1000)
    g.fillStyle = '#ffffff'
    g.fillRect(600, 300, 300, 400)
    writeFileSync(file, c.toBuffer('image/jpeg', 90))
    return file
  }

  it('prints at A3 size with the photo in its place; a black-and-white page has no colour', async () => {
    const red = await shot(join(tmp, 'red.jpg'), '#d02020')
    const { templates } = loadLayouts([SAMPLES])
    for (const t of templates) {
      const out = join(tmp, `${t.id}.jpg`)
      await composeLargePhotos(onDay(t, new Date(2026, 11, 12)), t.photos.map(() => red), out)
      const img = await loadImage(out)
      expect([img.width, img.height]).toEqual([A3_PX.w, A3_PX.h])
      const c = createCanvas(img.width, img.height)
      const g = c.getContext('2d')
      g.drawImage(img, 0, 0)
      const p = t.photos[0]!
      const [r, gr, b] = g.getImageData(Math.round(p.x + 20), Math.round(p.y + 20), 1, 1).data
      if (t.mono) {
        expect(Math.abs(r! - gr!)).toBeLessThan(6)
        expect(Math.abs(r! - b!)).toBeLessThan(6)
      } else {
        expect(r).toBeGreaterThan(160)
        expect(gr).toBeLessThan(80)
      }
      if (process.env['NEWSPAPER_DUMP']) writeFileSync(join(process.env['NEWSPAPER_DUMP'], `${t.id}.jpg`), await c.encode('jpeg', 85))
    }
  }, 60_000)

  it('the screen preview has see-through holes where the photos go', async () => {
    const t = loadLayouts([SAMPLES]).templates[0]!
    const img = await loadImage(await previewPng(t, 600, new Date(2026, 11, 12)))
    expect(img.width).toBe(600)
    const c = createCanvas(img.width, img.height)
    const g = c.getContext('2d')
    g.drawImage(img, 0, 0)
    const s = slotsOf(t)[0]!
    expect(g.getImageData(Math.round((s.x + s.w / 2) * img.width), Math.round((s.y + s.h / 2) * img.height), 1, 1).data[3]).toBe(0)
    expect(g.getImageData(5, 5, 1, 1).data[3]).toBe(255) // the paper
  })

  it('text and lines are drawn (the page is not blank outside the photo)', async () => {
    const t = parseLayout('x', tmp, minimal([photo, { type: 'rect', x: 150, y: 10, w: 100, h: 5, fill: '#000' }, { type: 'text', x: 150, y: 30, w: 120, h: 30, size: 12, weight: 'bold', text: 'NEWS ข่าว' }]))
    const c = await renderTemplate(t, [{ fill: '#888' }])
    const g = c.getContext('2d')
    const px = (mmX: number, mmY: number) => g.getImageData(Math.round((mmX * 300) / 25.4), Math.round((mmY * 300) / 25.4), 1, 1).data[0]
    expect(px(200, 12)).toBe(0)
    const area = g.getImageData(Math.round((150 * 300) / 25.4), Math.round((30 * 300) / 25.4), Math.round((120 * 300) / 25.4), Math.round((15 * 300) / 25.4)).data
    let dark = 0
    for (let i = 0; i < area.length; i += 4) if (area[i]! < 100) dark++
    expect(dark).toBeGreaterThan(1000)
  })
})
