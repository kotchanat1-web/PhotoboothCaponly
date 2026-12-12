import type { SKRSContext2D } from '@napi-rs/canvas'
import type { TextElement } from './templates'

// DEC-058: the words of a newspaper page. Thai has no spaces between words, so lines break between the words
// Intl.Segmenter finds (ICU in Node/Electron); a word longer than the line is broken between letters.

export interface Line {
  text: string
  /** the line ends a paragraph: never stretched when justified */
  last: boolean
}

let segmenter: Intl.Segmenter | null = null
function words(text: string): string[] {
  segmenter ??= new Intl.Segmenter('th', { granularity: 'word' })
  return Array.from(segmenter.segment(text), (s) => s.segment)
}

/** Breaks `text` into lines no wider than `width`; "\n" starts a new paragraph. */
export function wrapText(text: string, width: number, measure: (s: string) => number): Line[] {
  const lines: Line[] = []
  for (const para of text.split('\n')) {
    let line = ''
    const push = (last: boolean) => {
      lines.push({ text: line.trimEnd(), last })
      line = ''
    }
    for (const w of words(para)) {
      if (line === '' && /^\s+$/.test(w)) continue // no space at the start of a line
      if (measure(line + w) <= width) {
        line += w
        continue
      }
      if (line.trim() !== '') push(false)
      line = /^\s+$/.test(w) ? '' : w
      // one word wider than the line: cut it between letters
      while (line !== '' && measure(line) > width) {
        let n = line.length - 1
        while (n > 1 && measure(line.slice(0, n)) > width) n--
        const head = line.slice(0, n)
        line = line.slice(n)
        lines.push({ text: head, last: false })
      }
    }
    push(true)
  }
  return lines
}

export function fontOf(e: Pick<TextElement, 'italic' | 'weight' | 'font'>, size: number): string {
  return `${e.italic ? 'italic ' : ''}${e.weight} ${size}px ${e.font}`
}

/** Draws a text element in its box (0,0 = the box's corner). */
export function drawText(ctx: SKRSContext2D, e: TextElement): void {
  const text = e.upper ? e.text.toUpperCase() : e.text
  let size = e.size
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = e.color
  ctx.letterSpacing = `${e.letterSpacing}px`
  const measure = (s: string) => ctx.measureText(s).width
  const columns = Math.max(1, Math.round(e.columns))
  const colW = (e.w - e.gap * (columns - 1)) / columns

  if (e.fit) {
    // a headline: one line, smaller until it fits (never larger than set)
    ctx.font = fontOf(e, size)
    const wide = measure(text.replace(/\n/g, ' '))
    if (wide > colW) size = Math.max(4, Math.floor((size * colW) / wide))
  }
  ctx.font = fontOf(e, size)
  const lineH = size * e.lineHeight
  const lines = e.fit ? [{ text: text.replace(/\n/g, ' '), last: true }] : wrapText(text, colW, measure)

  // fill the columns one after the other; what does not fit in the box is left out
  const fits = Math.max(1, Math.floor((e.h + 0.01) / lineH))
  // a short article is shared evenly between the columns instead of filling the first ones only
  const perCol = Math.min(fits, Math.max(1, Math.ceil(lines.length / columns)))
  const used = Math.min(lines.length, perCol * columns)
  if (lines.length > used) lines.length = used // what does not fit is left out
  const rowsInCol = (c: number) => Math.max(0, Math.min(perCol, used - c * perCol))
  // the ascent of capitals is about 0.8 of the size; centre a single line on its box by that
  const ascent = size * 0.8
  for (let c = 0; c < columns; c++) {
    const rows = rowsInCol(c)
    if (rows === 0) break
    const blockH = (rows - 1) * lineH + ascent
    const top = e.valign === 'middle' ? (e.h - blockH) / 2 : e.valign === 'bottom' ? e.h - blockH : (lineH - size) / 2
    const x0 = c * (colW + e.gap)
    for (let r = 0; r < rows; r++) {
      const line = lines[c * perCol + r]!
      const y = top + r * lineH + ascent
      drawLine(ctx, line, x0, y, colW, e.align, measure)
    }
  }
  ctx.letterSpacing = '0px'
}

function drawLine(ctx: SKRSContext2D, line: Line, x0: number, y: number, width: number, align: TextElement['align'], measure: (s: string) => number): void {
  const w = measure(line.text)
  if (align === 'justify' && !line.last) {
    const parts = line.text.split(/(\s+)/).filter((p) => p !== '')
    const gaps = parts.filter((p) => /^\s+$/.test(p)).length
    if (gaps > 0 && w < width) {
      const extra = (width - w) / gaps
      let x = x0
      for (const p of parts) {
        if (/^\s+$/.test(p)) x += measure(p) + extra
        else {
          ctx.fillText(p, x, y)
          x += measure(p)
        }
      }
      return
    }
  }
  const x = align === 'center' ? x0 + (width - w) / 2 : align === 'right' ? x0 + width - w : x0
  ctx.fillText(line.text, x, y)
}
