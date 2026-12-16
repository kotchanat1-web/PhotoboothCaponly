import { createCanvas } from '@napi-rs/canvas'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { PaperForm, PrinterInfo, PrintSize } from '../../../shared/studio'
import type { Logger } from '../../logger'
import type { PrinterDriver, PrinterStatus, PrintOptions } from './index'

// DEC-028: prints through the Windows driver of whatever printer staff chose on the setup page.
// The choice lives in printer.json next to the events, so Event mode and the booth on one PC share it.

interface Saved {
  name: string | null
  /** what was chosen in the driver's own window, one set per print size (2x6 needs the cutter) */
  forms: Partial<Record<PrintSize, PaperForm & { devmode: string }>>
}

export interface WindowsPrinterOptions {
  /** PhotoboothPrint.exe */
  exe: string
  /** printer.json */
  file: string
  logger: Logger
  /** used until a printer is chosen; absent = then the printer counts as not ready */
  fallback?: PrinterDriver
  /** DEC-058: how an A3 newspaper page meets the paper (config newspaper.fit) */
  newspaperFit?: 'auto' | 'fill' | 'fit'
  /** for tests with Microsoft Print to PDF, which would ask for a file name: the folder to print into */
  toFileDir?: string
}

const SIZES: PrintSize[] = ['4x6', '2x6', 'a3']
const PROBLEM: Record<string, string> = {
  paper_out: 'กระดาษหมด',
  paper_jam: 'กระดาษติด',
  paper_problem: 'กระดาษมีปัญหา',
  ribbon_out: 'ผ้าหมึกหมด',
  door_open: 'ฝาเครื่องเปิดอยู่',
  offline: 'ปริ้นเตอร์ปิดอยู่หรือสายหลุด',
  paused: 'ปริ้นเตอร์ถูกพักไว้ใน Windows',
  needs_attention: 'ปริ้นเตอร์ต้องการให้ไปดูที่เครื่อง',
  error: 'ปริ้นเตอร์แจ้งว่ามีปัญหา ดูที่เครื่อง',
  printer_missing: 'ไม่พบปริ้นเตอร์นี้ใน Windows',
  no_cutter: 'ปริ้นเตอร์นี้ไม่มีตัวเลือกตัดครึ่ง — ใช้ปุ่ม "ตั้งค่า" แทน',
  spooler_off: 'ระบบพิมพ์ของ Windows (Print Spooler) ปิดอยู่',
  job_deleted: 'งานถูกลบออกจากคิวพิมพ์ของ Windows',
  cancelled: 'ยกเลิกแล้ว ตรวจว่ารูปออกไปบ้างหรือยัง',
  cancel_failed: 'ยกเลิกงานใน Windows ไม่ได้ ลบเองที่คิวพิมพ์ของ Windows ก่อนพิมพ์ต่อ',
  too_slow: 'พิมพ์ไม่เสร็จในเวลาที่กำหนด'
}
const say = (code: string) => PROBLEM[code] ?? code

/** A3 (11.69 × 16.54 in) either way round, a little larger when borderless (DEC-058) */
const isA3 = (f: { width: number; height: number }) => {
  const [a, b] = [Math.min(f.width, f.height), Math.max(f.width, f.height)]
  return a >= 11.4 && a <= 12.1 && b >= 16.2 && b <= 17
}
const isPaperFor = (size: PrintSize, f: { width: number; height: number }) => (size === 'a3' ? isA3(f) : isPhotoPaper(f))

/** 4x6 photo paper, either way round, with the few hundredths of an inch the driver adds for borderless prints */
const isPhotoPaper = (f: { width: number; height: number }) => {
  const [a, b] = [Math.min(f.width, f.height), Math.max(f.width, f.height)]
  return a >= 3.8 && a <= 4.4 && b >= 5.7 && b <= 6.6
}

export class WindowsPrinter implements PrinterDriver {
  private saved: Saved

  constructor(private o: WindowsPrinterOptions) {
    this.saved = this.load()
  }

  get id(): string {
    return this.saved.name ? 'windows' : (this.o.fallback?.id ?? 'windows')
  }

  async status(): Promise<PrinterStatus> {
    const name = this.saved.name
    if (!name) return this.o.fallback?.status() ?? { ready: false, error: 'ยังไม่ได้เลือกปริ้นเตอร์' }
    try {
      const { problem } = await this.ask<{ problem: string | null }>({ cmd: 'status', printer: name }, 10_000)
      return problem ? { ready: false, model: name, error: say(problem) } : { ready: true, model: name }
    } catch (e) {
      return { ready: false, model: name, error: text(e) }
    }
  }

  /** Resolves when the printer has taken the whole job from Windows. */
  async print(filePath: string, copies: number, o: PrintOptions): Promise<void> {
    const name = this.saved.name
    if (!name) {
      if (!this.o.fallback) throw new Error('ยังไม่ได้เลือกปริ้นเตอร์')
      return this.o.fallback.print(filePath, copies, o)
    }
    const title = `Photobooth ${randomUUID().slice(0, 8)}`
    const started = Date.now()
    const r = await this.ask<{ paperWidth: number; paperHeight: number; filled?: boolean }>(
      {
        cmd: 'print',
        printer: name,
        // without a setting of its own, a strip is printed like a 4x6: right, only not cut; an A3 page never takes
        // the photo paper's setting (it would come out on 4x6)
        devmode: (o.size === 'a3' ? this.saved.forms.a3 : (this.saved.forms[o.size] ?? this.saved.forms['4x6']))?.devmode,
        ...(o.size === 'a3' ? { fit: this.o.newspaperFit ?? 'auto' } : {}),
        file: filePath,
        size: o.size,
        copies,
        title,
        timeoutMs: o.timeoutMs ?? 0,
        ...(this.o.toFileDir ? { toFile: join(this.o.toFileDir, `${title}.pdf`) } : {})
      },
      0,
      { signal: o.signal, onProblem: (p) => o.onProblem?.(p && say(p)) }
    )
    this.o.logger.log('info', 'printer.done', { name, size: o.size, copies, paper: `${r.paperWidth}x${r.paperHeight}`, ...(r.filled !== undefined ? { filled: r.filled } : {}), ms: Date.now() - started })
  }

  // ------------------------------------------------------------------------------------------ setup page

  async info(): Promise<PrinterInfo> {
    let printers: string[] = []
    let error: string | null = null
    try {
      printers = (await this.ask<{ printers: string[] }>({ cmd: 'list' }, 10_000)).printers
    } catch (e) {
      error = text(e)
    }
    const name = this.saved.name
    if (name && !error && !printers.includes(name)) error = `${say('printer_missing')}: ${name}`
    const form = (s: PrintSize): PaperForm | null => {
      const f = this.saved.forms[s]
      return f ? { paper: f.paper, width: f.width, height: f.height, ok: isPaperFor(s, f) } : null
    }
    return { name, printers, error, forms: { '4x6': form('4x6'), '2x6': form('2x6'), a3: form('a3') } }
  }

  choose(name: string | null): void {
    if (name === this.saved.name) return
    // driver settings belong to one printer model and may even crash another driver
    this.save({ name, forms: {} })
    this.o.logger.log('info', 'printer.chosen', { name })
  }

  /** Opens the driver's own settings window; resolves when staff close it. */
  async setup(size: PrintSize, owner: string): Promise<void> {
    const name = this.saved.name
    if (!name) throw new Error('เลือกปริ้นเตอร์ก่อน')
    const before = (size === 'a3' ? this.saved.forms.a3 : (this.saved.forms[size] ?? this.saved.forms['4x6']))?.devmode
    const r = await this.ask<{ changed: boolean; devmode: string; paper: string; width: number; height: number }>({ cmd: 'setup', printer: name, devmode: before, owner }, 0)
    if (!r.changed || name !== this.saved.name) return
    this.save({ name, forms: { ...this.saved.forms, [size]: { devmode: r.devmode, paper: r.paper, width: r.width, height: r.height, ok: isPaperFor(size, r) } } })
    this.o.logger.log('info', 'printer.setup', { name, size, paper: r.paper, width: r.width, height: r.height })
  }

  /**
   * CHG-071: 4x6 (no cut) or 2x6 (cut in the middle) set by Photobooth itself, from the 4x6 settings there are, without
   * the driver's window. A3 stays with the driver's window (DEC-058).
   */
  async auto(size: '4x6' | '2x6'): Promise<void> {
    const name = this.saved.name
    if (!name) throw new Error('เลือกปริ้นเตอร์ก่อน')
    const base = this.saved.forms['4x6']?.devmode
    let r: { devmode: string; paper: string; width: number; height: number; cut: string | null }
    try {
      r = await this.ask({ cmd: 'preset', printer: name, size, devmode: base }, 30_000)
    } catch (e) {
      const m = text(e)
      throw new Error(m === 'no_cutter' ? say(m) : m)
    }
    if (name !== this.saved.name) return
    this.save({ name, forms: { ...this.saved.forms, [size]: { devmode: r.devmode, paper: r.paper, width: r.width, height: r.height, ok: isPaperFor(size, r) } } })
    this.o.logger.log('info', 'printer.auto', { name, size, paper: r.paper, cut: r.cut })
  }

  /** CHG-071: a printer just chosen gets 4x6 and, where it can cut, 2x6 at once */
  async autoAll(): Promise<void> {
    for (const size of ['4x6', '2x6'] as const) {
      await this.auto(size).catch((e) => this.o.logger.log('warn', 'printer.auto_failed', { size, error: text(e) }))
    }
  }

  async test(size: PrintSize): Promise<void> {
    const file = join(dirname(this.o.file), `test-${size}.jpg`)
    writeFileSync(file, testCard(size))
    await this.print(file, 1, { size, timeoutMs: 120_000 })
  }

  // ------------------------------------------------------------------------------------------

  private load(): Saved {
    try {
      const s = JSON.parse(readFileSync(this.o.file, 'utf8')) as Saved
      if (typeof s.name === 'string') return { name: s.name, forms: Object.fromEntries(SIZES.flatMap((k) => (s.forms?.[k]?.devmode ? [[k, s.forms[k]]] : []))) }
    } catch (e) {
      if (existsSync(this.o.file)) this.o.logger.log('error', 'printer.settings_unreadable', { error: String(e) })
    }
    return { name: null, forms: {} }
  }

  private save(s: Saved): void {
    mkdirSync(dirname(this.o.file), { recursive: true })
    writeFileSync(`${this.o.file}.tmp`, JSON.stringify(s, null, 1))
    renameSync(`${this.o.file}.tmp`, this.o.file)
    this.saved = s
  }

  private ask<T>(req: Record<string, unknown>, timeoutMs: number, o: { signal?: AbortSignal; onProblem?: (p: string | null) => void } = {}): Promise<T> {
    return new Promise<T>((ok, fail) => {
      if (!existsSync(this.o.exe)) return fail(new Error('ไม่พบตัวสั่งพิมพ์ในโปรแกรม ให้ติดตั้ง Photobooth ใหม่'))
      const p = spawn(this.o.exe, [], { windowsHide: false })
      const timer = timeoutMs ? setTimeout(() => p.kill(), timeoutMs) : undefined
      let last: ({ ok: true } & T) | { ok: false; error: string } | null = null
      const cancel = () => p.stdin.write('cancel\n')
      o.signal?.addEventListener('abort', cancel)
      p.on('error', (e) => fail(e))
      p.stdin.on('error', () => undefined)
      p.stderr.resume()
      const lines = createInterface({ input: p.stdout })
      lines.on('line', (l) => {
        const m = JSON.parse(l)
        if ('ok' in m) last = m
        else o.onProblem?.(m.problem)
      })
      lines.on('close', () => {
        clearTimeout(timer)
        o.signal?.removeEventListener('abort', cancel)
        if (last?.ok) ok(last)
        else fail(new Error(last ? say(last.error) : 'ระบบพิมพ์ของ Windows ไม่ตอบ'))
      })
      p.stdin.write(`${JSON.stringify(req)}\n`)
      if (o.signal?.aborted) cancel()
    })
  }
}

/** Shows at one glance what the paper cuts off, whether the strips are cut in the middle and whether colours are sane. */
export function testCard(size: PrintSize): Buffer {
  if (size === 'a3') return testPage()
  const w = size === '2x6' ? 1200 : 2400
  const c = createCanvas(w, 3600)
  const g = c.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, w, 3600)
  // one ring per 1/20 inch from the edge: the outermost complete one tells how much is lost
  const ring = ['#d00', '#e80', '#0a0', '#06c', '#70b']
  g.lineWidth = 8
  ring.forEach((color, i) => {
    g.strokeStyle = color
    g.strokeRect(i * 30 + 4, i * 30 + 4, w - i * 60 - 8, 3600 - i * 60 - 8)
  })
  const bars = ['#f00', '#0f0', '#00f', '#0ff', '#f0f', '#ff0', '#e8b89a', '#8d5a3c']
  const bw = (w - 400) / bars.length
  bars.forEach((color, i) => {
    g.fillStyle = color
    g.fillRect(200 + i * bw, 1900, bw, 600)
  })
  for (let i = 0; i < 16; i++) {
    const v = Math.round((i * 255) / 15)
    g.fillStyle = `rgb(${v},${v},${v})`
    g.fillRect(200 + (i * (w - 400)) / 16, 2500, (w - 400) / 16 + 1, 400)
  }
  g.fillStyle = '#000'
  g.textAlign = 'center'
  g.font = 'bold 190px sans-serif'
  g.fillText(`TEST ${size}`, w / 2, 900)
  g.font = '90px sans-serif'
  g.fillText('Photobooth', w / 2, 1050)
  g.strokeStyle = '#000'
  g.lineWidth = 6
  g.strokeRect(w / 2 - 300, 1200, 600, 600) // exactly 1 inch
  g.fillText('1 inch', w / 2, 1530)
  return c.toBuffer('image/jpeg', 95)
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** DEC-058: an A3 test page at 150 dpi — rings every 2 mm from the edge show what the printer cuts off; a 10 cm box */
function testPage(): Buffer {
  const mm = 150 / 25.4
  const w = Math.round(297 * mm)
  const h = Math.round(420 * mm)
  const c = createCanvas(w, h)
  const g = c.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, w, h)
  const ring = ['#d00', '#e80', '#0a0', '#06c', '#70b']
  g.lineWidth = 4
  ring.forEach((color, i) => {
    g.strokeStyle = color
    const d = (i * 2 + 0.5) * mm
    g.strokeRect(d, d, w - 2 * d, h - 2 * d)
  })
  const bars = ['#f00', '#0f0', '#00f', '#0ff', '#f0f', '#ff0', '#e8b89a', '#8d5a3c']
  const bw = (w - 40 * mm) / bars.length
  bars.forEach((color, i) => {
    g.fillStyle = color
    g.fillRect(20 * mm + i * bw, 260 * mm, bw, 50 * mm)
  })
  for (let i = 0; i < 16; i++) {
    const v = Math.round((i * 255) / 15)
    g.fillStyle = `rgb(${v},${v},${v})`
    g.fillRect(20 * mm + (i * (w - 40 * mm)) / 16, 315 * mm, (w - 40 * mm) / 16 + 1, 30 * mm)
  }
  g.fillStyle = '#000'
  g.textAlign = 'center'
  g.font = `bold ${Math.round(30 * mm)}px sans-serif`
  g.fillText('TEST A3', w / 2, 80 * mm)
  g.font = `${Math.round(9 * mm)}px sans-serif`
  g.fillText('Photobooth · newspaper page', w / 2, 100 * mm)
  g.strokeStyle = '#000'
  g.lineWidth = 3
  g.strokeRect(w / 2 - 50 * mm, 130 * mm, 100 * mm, 100 * mm) // exactly 10 cm
  g.fillText('10 cm', w / 2, 185 * mm)
  return c.toBuffer('image/jpeg', 92)
}
