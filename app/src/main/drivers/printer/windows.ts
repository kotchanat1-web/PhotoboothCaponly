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
  /** for tests with Microsoft Print to PDF, which would ask for a file name: the folder to print into */
  toFileDir?: string
}

const SIZES: PrintSize[] = ['4x6', '2x6']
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
  spooler_off: 'ระบบพิมพ์ของ Windows (Print Spooler) ปิดอยู่',
  job_deleted: 'งานถูกลบออกจากคิวพิมพ์ของ Windows',
  cancelled: 'ยกเลิกแล้ว ตรวจว่ารูปออกไปบ้างหรือยัง',
  cancel_failed: 'ยกเลิกงานใน Windows ไม่ได้ ลบเองที่คิวพิมพ์ของ Windows ก่อนพิมพ์ต่อ',
  too_slow: 'พิมพ์ไม่เสร็จในเวลาที่กำหนด'
}
const say = (code: string) => PROBLEM[code] ?? code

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
    const r = await this.ask<{ paperWidth: number; paperHeight: number }>(
      {
        cmd: 'print',
        printer: name,
        // without a setting of its own, a strip is printed like a 4x6: right, only not cut
        devmode: (this.saved.forms[o.size] ?? this.saved.forms['4x6'])?.devmode,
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
    this.o.logger.log('info', 'printer.done', { name, size: o.size, copies, paper: `${r.paperWidth}x${r.paperHeight}`, ms: Date.now() - started })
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
      return f ? { paper: f.paper, width: f.width, height: f.height, ok: isPhotoPaper(f) } : null
    }
    return { name, printers, error, forms: { '4x6': form('4x6'), '2x6': form('2x6') } }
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
    const before = (this.saved.forms[size] ?? this.saved.forms['4x6'])?.devmode
    const r = await this.ask<{ changed: boolean; devmode: string; paper: string; width: number; height: number }>({ cmd: 'setup', printer: name, devmode: before, owner }, 0)
    if (!r.changed || name !== this.saved.name) return
    this.save({ name, forms: { ...this.saved.forms, [size]: { devmode: r.devmode, paper: r.paper, width: r.width, height: r.height, ok: isPhotoPaper(r) } } })
    this.o.logger.log('info', 'printer.setup', { name, size, paper: r.paper, width: r.width, height: r.height })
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
