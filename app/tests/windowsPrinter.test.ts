import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MockPrinter } from '../src/main/drivers/printer'
import { testCard, WindowsPrinter, type WindowsPrinterOptions } from '../src/main/drivers/printer/windows'
import { MemoryLogger } from '../src/main/logger'

// The real PhotoboothPrint.exe and the real Windows queue; the paper is a PDF (DEC-028).
const exe = join(import.meta.dirname, '../vendor/print/PhotoboothPrint.exe')
const PDF = 'Microsoft Print to PDF'
const usable =
  process.platform === 'win32' &&
  existsSync(exe) &&
  spawnSync(exe, { input: '{"cmd":"list"}\n', encoding: 'utf8' }).stdout.includes(PDF)

let dir: string
let opts: WindowsPrinterOptions
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'พิมพ์ '))
  opts = { exe, file: join(dir, 'printer.json'), logger: new MemoryLogger(), toFileDir: dir }
})
afterEach(() => vi.waitFor(() => rmSync(dir, { recursive: true, force: true }), { timeout: 20_000, interval: 300 }), 25_000)
const pdfs = () => readdirSync(dir).filter((f) => f.endsWith('.pdf'))

describe('before a printer is chosen', () => {
  it('prints into files, or counts as not ready when real money is taken', async () => {
    const mock = new WindowsPrinter({ ...opts, fallback: new MockPrinter(join(dir, 'mock')) })
    expect(mock.id).toBe('mock')
    expect(await mock.status()).toMatchObject({ ready: true })
    const strict = new WindowsPrinter(opts)
    expect(strict.id).toBe('windows')
    expect(await strict.status()).toEqual({ ready: false, error: 'ยังไม่ได้เลือกปริ้นเตอร์' })
    await expect(strict.print('x.jpg', 1, { size: '4x6' })).rejects.toThrow('ยังไม่ได้เลือกปริ้นเตอร์')
  })

  it('a damaged settings file is reported and means "not chosen"', () => {
    writeFileSync(opts.file, '{ "name": ')
    expect(new WindowsPrinter(opts).id).toBe('windows')
    expect((opts.logger as MemoryLogger).entries[0]?.event).toBe('printer.settings_unreadable')
  })
})

describe.skipIf(!usable)('with the Windows queue', { timeout: 60_000 }, () => {
  const chosen = () => {
    const p = new WindowsPrinter(opts)
    p.choose(PDF)
    return p
  }

  it('remembers the choice; another printer starts with its own settings', async () => {
    chosen()
    const saved = JSON.parse(readFileSync(opts.file, 'utf8'))
    writeFileSync(opts.file, JSON.stringify({ ...saved, forms: { '4x6': { devmode: 'AAAA', paper: 'PC (6x4)', width: 6.15, height: 4.13 }, '2x6': { devmode: 'AAAA', paper: 'A4', width: 8.27, height: 11.69 } } }))
    const p = new WindowsPrinter(opts)
    const info = await p.info()
    expect(info).toMatchObject({ name: PDF, error: null, forms: { '4x6': { ok: true }, '2x6': { ok: false } } })
    expect(info.printers).toContain(PDF)
    p.choose('Other')
    expect((await p.info()).forms).toEqual({ '4x6': null, '2x6': null, a3: null })
    expect((await p.info()).error).toContain('Other')
    expect(await p.status()).toMatchObject({ ready: false, error: 'ไม่พบปริ้นเตอร์นี้ใน Windows' })
  })

  it('prints every copy and both sizes', async () => {
    const p = chosen()
    expect(await p.status()).toEqual({ ready: true, model: PDF })
    const file = join(dir, 'คิว 001.jpg')
    writeFileSync(file, testCard('4x6'))
    await p.print(file, 3, { size: '4x6' })
    const pages = readFileSync(join(dir, pdfs()[0]!), 'latin1').match(/\/Type\s*\/Page\b/g)
    expect(pages).toHaveLength(3)
    await p.test('2x6')
    expect(pdfs()).toHaveLength(2)
  })

  it('DEC-058: prints an A3 newspaper page whole on one sheet, filling it when the paper has no margins', async () => {
    const logger = new MemoryLogger()
    const p = new WindowsPrinter({ ...opts, logger, newspaperFit: 'auto' })
    p.choose(PDF)
    await p.test('a3')
    expect(pdfs()).toHaveLength(1)
    const pages = readFileSync(join(dir, pdfs()[0]!), 'latin1').match(/\/Type\s*\/Page\b/g)
    expect(pages).toHaveLength(1)
    const done = logger.entries.find((e) => e.event === 'printer.done')
    expect(done?.data).toMatchObject({ size: 'a3' })
    expect(typeof done?.data?.['filled']).toBe('boolean')
  })

  it('says what a waiting job needs, and takes it out of the queue when staff give up', async () => {
    const p = chosen()
    const file = join(dir, 'a.jpg')
    writeFileSync(file, testCard('4x6'))
    const abort = new AbortController()
    const problems: (string | null)[] = []
    const job = p.print(file, 60, { size: '4x6', signal: abort.signal, onProblem: (x) => problems.push(x) })
    const failed = expect(job).rejects.toThrow('ยกเลิกแล้ว')
    const ps = (c: string) => execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8' })
    const mine = `Get-PrintJob -PrinterName '${PDF}' | Where-Object DocumentName -like 'Photobooth*'`
    ps(`Add-Type -Name W -Namespace T -MemberDefinition '[DllImport("winspool.drv",CharSet=CharSet.Unicode)] public static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d); [DllImport("winspool.drv")] public static extern bool SetJob(IntPtr h, uint j, int l, IntPtr b, int c);'
      $h = [IntPtr]::Zero; [void][T.W]::OpenPrinter('${PDF}', [ref]$h, [IntPtr]::Zero)
      for ($i = 0; $i -lt 200; $i++) { $j = ${mine}; if ($j) { [void][T.W]::SetJob($h, $j.Id, 0, [IntPtr]::Zero, 1); break }; Start-Sleep -Milliseconds 50 }`)
    await vi.waitFor(() => expect(problems).toContain('ปริ้นเตอร์ถูกพักไว้ใน Windows'), { timeout: 20_000 })
    abort.abort()
    await failed
    await vi.waitFor(() => expect(ps(`@(${mine}).Count`).trim()).toBe('0'), { timeout: 20_000, interval: 500 })
  })
})
