import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { validateConfig } from '../src/main/config'
import { MemoryLogger } from '../src/main/logger'
import { Studio, type StudioDeps } from '../src/main/studio/studio'
import { autoFill, nextToServe, parseQueue, summarizeQueues } from '../src/shared/studio'
import { defaultConfig, fakeTemplate, StubPrinter } from './helpers'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const f of cleanup.splice(0)) f()
})

async function jpeg(color: string, w = 60, h = 40): Promise<Buffer> {
  const c = createCanvas(w, h)
  const x = c.getContext('2d')
  x.fillStyle = color
  x.fillRect(0, 0, w, h)
  return c.encode('jpeg', 90)
}

const TEMPLATES = [fakeTemplate('one', 1, { width: 120, height: 180 }), fakeTemplate('two', 2, { width: 120, height: 180 })]

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), 'studio-'))
  cleanup.push(() => rmSync(root, { recursive: true, force: true }))
  const input = join(root, 'camera')
  mkdirSync(input)
  return { root, input, eventDir: join(root, 'event') }
}

function open(r: ReturnType<typeof makeRoot>, over: Partial<StudioDeps> = {}) {
  const printer = new StubPrinter()
  const logger = new MemoryLogger()
  const studio = new Studio({
    config: { eventId: 'e1', eventName: 'Test', inputDir: r.input, queueMax: 999, maxCopies: 10, pollMs: 1000, port: 8088, camera: 'digicam' as const, digicamExe: '', share: { baseUrl: '', key: '' } },
    eventDir: r.eventDir,
    templates: TEMPLATES,
    printer,
    logger,
    previewUrl: (id) => id,
    printerRetryMs: 20,
    freeBytes: async () => 100e9,
    ...over
  })
  cleanup.unshift(() => studio.stop())
  return { ...r, studio, printer, logger }
}

const next = async (s: Studio) => {
  await s.command({ type: 'nextQueue', from: s.state.currentQueue })
  return s.state.currentQueue
}

/** studio with `n` imported photos in queue 50 */
async function withPhotos(n: number, over: Partial<StudioDeps> = {}) {
  const ctx = open(makeRoot(), over)
  await ctx.studio.poll() // baseline
  for (let i = 0; i < 50; i++) await next(ctx.studio)
  for (let i = 1; i <= n; i++) writeFileSync(join(ctx.input, `IMG_${String(i).padStart(4, '0')}.JPG`), await jpeg('red'))
  await ctx.studio.poll()
  await ctx.studio.poll()
  expect(ctx.studio.state.photos).toHaveLength(n)
  return ctx
}

const submit = (s: Studio, o: Partial<{ draftId: string; queue: string; templateId: string; photoIds: string[]; copies: number }> = {}) =>
  s.command({ type: 'submit', draftId: crypto.randomUUID(), queue: '23', templateId: 'one', photoIds: ['P00001'], copies: 1, ...o })

describe('queue numbers and photo order', () => {
  it('parseQueue accepts 23 / 023 / Thai digits, rejects everything else', () => {
    expect(['23', '023', ' 23 ', '๐๒๓'].map((x) => parseQueue(x, 999))).toEqual([23, 23, 23, 23])
    expect(['', '0', '1000', '-5', '2.5', 'A23', '1e2'].map((x) => parseQueue(x, 999))).toEqual(Array(7).fill(null))
  })
  it('autoFill uses shooting order and repeats photos when the group has too few', () => {
    expect(autoFill(['a', 'b', 'c', 'd', 'e'], 4)).toEqual(['a', 'b', 'c', 'd'])
    expect(autoFill(['a', 'b', 'c'], 4)).toEqual(['a', 'b', 'c', 'a'])
    expect(autoFill([], 2)).toEqual([null, null])
  })
})

describe('camera folder', () => {
  it('skips photos that were there before the event, imports new ones in shooting order', async () => {
    const ctx = open(makeRoot())
    writeFileSync(join(ctx.input, 'OLD.JPG'), await jpeg('blue'))
    await ctx.studio.poll()
    for (const n of ['IMG_10.JPG', 'IMG_9.JPG']) writeFileSync(join(ctx.input, n), await jpeg('red'))
    for (let i = 0; i < 3; i++) await ctx.studio.poll()
    expect(ctx.studio.state.photos.map((p) => p.name)).toEqual(['IMG_9.JPG', 'IMG_10.JPG'])
  })

  it('finds photos in the dated sub-folder EOS Utility creates', async () => {
    const ctx = open(makeRoot())
    await ctx.studio.poll()
    mkdirSync(join(ctx.input, '2026_12_04'))
    writeFileSync(join(ctx.input, '2026_12_04', 'IMG_1.JPG'), await jpeg('red'))
    await ctx.studio.poll()
    await ctx.studio.poll()
    expect(ctx.studio.state.photos).toHaveLength(1)
  })

  it('does not read a file that is still being written', async () => {
    const ctx = open(makeRoot())
    await ctx.studio.poll()
    const full = await jpeg('red', 400, 300)
    const p = join(ctx.input, 'IMG_1.JPG')
    writeFileSync(p, full.subarray(0, 200))
    await ctx.studio.poll()
    writeFileSync(p, full)
    await ctx.studio.poll()
    expect(ctx.studio.state.photos).toHaveLength(0)
    await ctx.studio.poll()
    expect(ctx.studio.state.photos).toHaveLength(1)
    expect(readFileSync(ctx.studio.filePath('photo', 'P00001')!)).toEqual(full)
  })

  it('a camera that reuses a file name still gives a new photo', async () => {
    const ctx = await withPhotos(1)
    writeFileSync(join(ctx.input, 'IMG_0001.JPG'), await jpeg('blue', 80, 80))
    await ctx.studio.poll()
    await ctx.studio.poll()
    expect(ctx.studio.state.photos.map((p) => p.id)).toEqual(['P00001', 'P00002'])
  })

  it('a damaged file is reported after retries and does not block the photos after it', async () => {
    const ctx = open(makeRoot())
    await ctx.studio.poll()
    writeFileSync(join(ctx.input, 'IMG_1.JPG'), 'not a photo')
    writeFileSync(join(ctx.input, 'IMG_2.JPG'), await jpeg('red'))
    await ctx.studio.poll()
    await ctx.studio.poll()
    expect(ctx.studio.state.photos.map((p) => p.name)).toEqual(['IMG_2.JPG'])
    for (let i = 0; i < 12; i++) await ctx.studio.poll()
    expect(ctx.studio.state.ingest.rejected).toEqual(['IMG_1.JPG'])
  })

  it('camera folder disappears → clear error, continues when it is back, nothing imported twice', async () => {
    const ctx = await withPhotos(1)
    renameSync(ctx.input, `${ctx.input}-x`)
    await ctx.studio.poll()
    expect(ctx.studio.state.ingest).toMatchObject({ ok: false })
    expect(ctx.studio.state.ingest.error).toContain(ctx.input)
    renameSync(`${ctx.input}-x`, ctx.input)
    writeFileSync(join(ctx.input, 'IMG_0002.JPG'), await jpeg('red'))
    for (let i = 0; i < 3; i++) await ctx.studio.poll()
    expect(ctx.studio.state.ingest).toMatchObject({ ok: true, error: null })
    expect(ctx.studio.state.photos).toHaveLength(2)
  })

  it('our disk cannot be written → the photo is never dropped, it is imported once writing works again', async () => {
    const ctx = open(makeRoot())
    await ctx.studio.poll()
    rmSync(join(ctx.eventDir, 'photos'), { recursive: true })
    writeFileSync(join(ctx.input, 'IMG_1.JPG'), await jpeg('red'))
    for (let i = 0; i < 15; i++) await ctx.studio.poll()
    expect(ctx.studio.state.photos).toHaveLength(0)
    expect(ctx.studio.state.ingest.rejected).toEqual([])
    expect(ctx.studio.state.ingest.error).toContain('บันทึกรูปลงเครื่องไม่ได้')
    mkdirSync(join(ctx.eventDir, 'photos'))
    await ctx.studio.poll()
    expect(ctx.studio.state.photos).toHaveLength(1)
    expect(ctx.studio.state.ingest.error).toBeNull()
  })

  it('warns about RAW files and low disk space', async () => {
    const ctx = open(makeRoot(), { freeBytes: async () => 2e9 })
    writeFileSync(join(ctx.input, 'IMG_1.CR2'), 'raw')
    await ctx.studio.poll()
    expect(ctx.studio.state.ingest.rawSeen).toBe(true)
    expect(ctx.studio.state.disk).toEqual({ freeGb: 2, low: true })
  })
})

describe('jobs and print queue', () => {
  it('composes with the chosen photos and prints the chosen number of copies', async () => {
    const ctx = await withPhotos(2)
    expect(await submit(ctx.studio, { templateId: 'two', photoIds: ['P00002', 'P00001'], copies: 3 })).toEqual({ ok: true, jobId: 'J00001' })
    await vi.waitFor(() => expect(ctx.studio.state.jobs[0]!.status).toBe('printed'))
    const file = ctx.studio.filePath('job', 'J00001')!
    expect(ctx.printer.jobs).toEqual([{ file, copies: 3 }])
    expect(await loadImage(file)).toMatchObject({ width: 120, height: 180 })
    expect(ctx.studio.state.jobs[0]).toMatchObject({ queue: 23, printedCopies: 3, photoIds: ['P00002', 'P00001'] })
  })

  it('rejects a wrong queue number, photo count, unknown photo and copies', async () => {
    const { studio } = await withPhotos(1)
    for (const bad of [{ queue: '0' }, { queue: 'abc' }, { queue: '51' }, { templateId: 'two' }, { photoIds: ['P99999'] }, { copies: 0 }, { copies: 11 }, { templateId: 'nope' }]) {
      expect((await submit(studio, bad)).ok, JSON.stringify(bad)).toBe(false)
    }
    expect(studio.state.jobs).toEqual([])
  })

  it('double click on print = one job', async () => {
    const ctx = await withPhotos(1)
    const [a, b] = await Promise.all([submit(ctx.studio, { draftId: 'd1' }), submit(ctx.studio, { draftId: 'd1' })])
    expect(a).toEqual(b)
    await vi.waitFor(() => expect(ctx.studio.state.jobs[0]!.status).toBe('printed'))
    expect(ctx.printer.jobs).toHaveLength(1)
  })

  it('printer out of paper: jobs keep waiting, new ones are accepted, all print in order afterwards', async () => {
    const ctx = await withPhotos(1)
    ctx.printer.ready = false
    for (const q of ['1', '2', '3']) await submit(ctx.studio, { queue: q })
    await vi.waitFor(() => expect(ctx.studio.state.jobs.map((j) => j.status)).toEqual(['waiting', 'waiting', 'waiting']))
    await vi.waitFor(() => expect(ctx.studio.state.printer).toMatchObject({ ready: false, error: 'no paper' }))
    ctx.printer.ready = true
    await vi.waitFor(() => expect(ctx.studio.state.jobs.every((j) => j.status === 'printed')).toBe(true))
    expect(ctx.printer.jobs.map((j) => j.file)).toEqual(['J00001', 'J00002', 'J00003'].map((id) => ctx.studio.filePath('job', id)))
    expect(ctx.studio.state.printer.ready).toBe(true)
  })

  it('a job that waits at the printer can be given up, one that is coming out cannot', async () => {
    const ctx = await withPhotos(1)
    let problem: (p: string | null) => void = () => {}
    ctx.printer.printImpl = (o) =>
      new Promise((_, fail) => {
        problem = o.onProblem!
        o.signal!.addEventListener('abort', () => fail(new Error('ยกเลิกแล้ว')))
      })
    await submit(ctx.studio, { queue: '1' })
    await vi.waitFor(() => expect(ctx.studio.state.jobs[0]!.status).toBe('printing'))
    expect(await ctx.studio.command({ type: 'cancel', jobId: 'J00001' })).toMatchObject({ ok: false })
    problem('กระดาษหมด')
    expect(ctx.studio.state.printer).toMatchObject({ ready: false, error: 'กระดาษหมด' })
    expect(await ctx.studio.command({ type: 'cancel', jobId: 'J00001' })).toEqual({ ok: true })
    await vi.waitFor(() => expect(ctx.studio.state.jobs[0]).toMatchObject({ status: 'failed', printedCopies: 0 }))
    await vi.waitFor(() => expect(ctx.studio.state.printer.ready).toBe(true))
  })

  it('one failed print does not stop the queue and is never reprinted by itself', async () => {
    const ctx = await withPhotos(1)
    let n = 0
    ctx.printer.printImpl = async () => {
      if (++n === 1) throw new Error('paper jam')
    }
    await submit(ctx.studio, { queue: '1', copies: 2 })
    await submit(ctx.studio, { queue: '2' })
    await vi.waitFor(() => expect(ctx.studio.state.jobs.map((j) => j.status)).toEqual(['failed', 'printed']))
    expect(ctx.studio.state.jobs[0]!.error).toContain('paper jam')
    expect(await ctx.studio.command({ type: 'reprint', jobId: 'J00001', copies: 2 })).toMatchObject({ ok: true })
    await vi.waitFor(() => expect(ctx.studio.state.jobs[0]).toMatchObject({ status: 'printed', printedCopies: 2, error: null }))
  })

  it('a composing error fails only that job', async () => {
    const ctx = await withPhotos(1, {
      compose: async (t, _p, out) => {
        if (t.id === 'two') throw new Error('broken frame')
        writeFileSync(out, 'x')
      }
    })
    await submit(ctx.studio, { templateId: 'two', photoIds: ['P00001', 'P00001'] })
    await submit(ctx.studio)
    await vi.waitFor(() => expect(ctx.studio.state.jobs.map((j) => j.status)).toEqual(['failed', 'printed']))
  })

  it('pause, cancel, and moving a job to the right queue number', async () => {
    const ctx = await withPhotos(1)
    await ctx.studio.command({ type: 'pause', paused: true })
    await submit(ctx.studio, { queue: '1' })
    await submit(ctx.studio, { queue: '2' })
    await vi.waitFor(() => expect(ctx.studio.state.jobs.map((j) => j.status)).toEqual(['waiting', 'waiting']))
    expect(await ctx.studio.command({ type: 'cancel', jobId: 'J00001' })).toEqual({ ok: true })
    expect(await ctx.studio.command({ type: 'setQueue', jobId: 'J00002', queue: '045' })).toEqual({ ok: true })
    expect((await ctx.studio.command({ type: 'setQueue', jobId: 'J00002', queue: '' })).ok).toBe(false)
    await ctx.studio.command({ type: 'pause', paused: false })
    await vi.waitFor(() => expect(ctx.studio.state.jobs.map((j) => [j.queue, j.status])).toEqual([[1, 'cancelled'], [45, 'printed']]))
    expect(ctx.printer.jobs).toHaveLength(1)
  })

  it('preview is drawn even while some slots are empty', async () => {
    const ctx = await withPhotos(1)
    const r = await ctx.studio.command({ type: 'preview', templateId: 'two', photoIds: ['P00001', null] })
    expect(r).toMatchObject({ ok: true, image: expect.stringMatching(/^data:image\/jpeg;base64,/) })
  })
})

describe('program closes or the power goes out', () => {
  it('waiting jobs print after restart; a job that was at the printer waits for staff; photos are not imported twice', async () => {
    const first = await withPhotos(1)
    first.printer.printImpl = () => new Promise(() => {}) // never finishes
    await submit(first.studio, { queue: '1' })
    await submit(first.studio, { queue: '2' })
    await vi.waitFor(() => expect(first.studio.state.jobs.map((j) => j.status)).toEqual(['printing', 'waiting']))
    first.studio.stop()

    const second = open(first)
    expect(second.studio.state.jobs.map((j) => j.status)).toEqual(['failed', 'waiting'])
    second.studio.start()
    await vi.waitFor(() => expect(second.studio.state.jobs.map((j) => j.status)).toEqual(['failed', 'printed']))
    expect(second.printer.jobs).toHaveLength(1)
    writeFileSync(join(second.input, 'IMG_0002.JPG'), await jpeg('red'))
    await vi.waitFor(() => expect(second.studio.state.photos.map((p) => p.id)).toEqual(['P00001', 'P00002']), { timeout: 5000 })
    expect(await submit(second.studio)).toMatchObject({ jobId: 'J00003' })
  })

  it('a damaged state.json falls back to the backup; both damaged → refuses to start over', async () => {
    const first = await withPhotos(2)
    first.studio.stop()
    writeFileSync(join(first.eventDir, 'state.json'), '{"version":1,"pho')
    const second = open(first)
    expect(second.studio.state.photos.length).toBeGreaterThanOrEqual(1)
    second.studio.stop()
    for (const f of ['state.json', 'state.json.bak']) writeFileSync(join(first.eventDir, f), 'x')
    expect(() => open(first)).toThrow(/อ่านข้อมูลงานไม่ได้/)
    expect(existsSync(join(first.eventDir, 'photos', 'P00001.jpg'))).toBe(true)
  })
})

describe('config', () => {
  it('studio needs an input folder and a safe event id', () => {
    expect(validateConfig(defaultConfig({ mode: 'studio', studio: { camera: 'digicam', digicamExe: '' } }))).toEqual(['studio.inputDir must be the folder where the camera software saves photos'])
    expect(validateConfig(defaultConfig({ mode: 'studio', studio: { inputDir: 'D:/cam' } }))).toEqual([])
    expect(validateConfig(defaultConfig({ mode: 'studio', studio: { inputDir: 'D:/cam', eventId: '../x' } }))).toHaveLength(1)
  })
})

describe('composing DSLR files', () => {
  it('opening photos one at a time gives the same picture as the normal composer (real 6-photo frame)', async () => {
    const { composeLargePhotos, composeToFile } = await import('../src/main/compose')
    const { loadTemplates } = await import('../src/main/templates')
    const t = loadTemplates(join(__dirname, '../../Templates')).templates.find((x) => x.id === '4x6-601')!
    const { root } = makeRoot()
    const paths: string[] = []
    for (let i = 0; i < 6; i++) {
      const c = createCanvas(3000, 2000)
      const x = c.getContext('2d')
      const g = x.createLinearGradient(0, 0, 3000, 2000)
      g.addColorStop(0, `hsl(${i * 60},80%,60%)`)
      g.addColorStop(1, '#123')
      x.fillStyle = g
      x.fillRect(0, 0, 3000, 2000)
      paths.push(join(root, `${i}.jpg`))
      writeFileSync(paths[i]!, await c.encode('jpeg', 95))
    }
    await composeToFile(t, paths, join(root, 'a.jpg'))
    await composeLargePhotos(t, paths, join(root, 'b.jpg'))
    const px = async (f: string) => {
      const img = await loadImage(join(root, f))
      const c = createCanvas(240, 360)
      c.getContext('2d').drawImage(img, 0, 0, 240, 360)
      return c.getContext('2d').getImageData(0, 0, 240, 360).data
    }
    const [a, b] = [await px('a.jpg'), await px('b.jpg')]
    let diff = 0
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i]! - b[i]!)
    expect(diff / a.length).toBeLessThan(1) // average difference per channel, out of 255
  }, 30_000)
})

describe('queues opened by the photographer', () => {
  const shoot = async (ctx: ReturnType<typeof open>, name: string) => writeFileSync(join(ctx.input, name), await jpeg('red'))

  it('photos go to the open queue; photos before the first queue have none', async () => {
    const ctx = open(makeRoot())
    await ctx.studio.poll()
    const scan = async () => {
      await ctx.studio.poll()
      await ctx.studio.poll()
    }
    await shoot(ctx, '1.JPG')
    await scan()
    expect(await next(ctx.studio)).toBe(1)
    await shoot(ctx, '2.JPG')
    await shoot(ctx, '3.JPG')
    await scan()
    expect(await next(ctx.studio)).toBe(2)
    await shoot(ctx, '4.JPG')
    await scan()
    expect(ctx.studio.state.photos.map((p) => p.queue)).toEqual([null, 1, 1, 2])
  })

  it('the last shot stays in its queue even when "next" is tapped before the file was noticed or finished', async () => {
    const ctx = open(makeRoot())
    await ctx.studio.poll()
    await next(ctx.studio)
    await new Promise((r) => setTimeout(r, 20))
    await shoot(ctx, '1.JPG') // on disk, but the folder has not been looked at yet
    await new Promise((r) => setTimeout(r, 20))
    await next(ctx.studio)
    await ctx.studio.poll()
    await ctx.studio.poll()
    expect(ctx.studio.state.photos.map((p) => p.queue)).toEqual([1])
  })

  it('a double click cannot skip a number', async () => {
    const { studio } = open(makeRoot())
    await Promise.all([1, 2, 3].map(() => studio.command({ type: 'nextQueue', from: null })))
    expect(studio.state).toMatchObject({ currentQueue: 1, lastQueue: 1 })
  })

  it('reopening an earlier queue adds photos to it, and the next new number is still unused', async () => {
    const ctx = open(makeRoot())
    await ctx.studio.poll()
    for (let i = 0; i < 3; i++) await next(ctx.studio)
    expect((await ctx.studio.command({ type: 'openQueue', queue: 9 })).ok).toBe(false)
    await ctx.studio.command({ type: 'openQueue', queue: 1 })
    await shoot(ctx, '1.JPG')
    await ctx.studio.poll()
    await ctx.studio.poll()
    expect(ctx.studio.state.photos[0]!.queue).toBe(1)
    expect(await next(ctx.studio)).toBe(4)
  })

  it('moving photos to the right queue takes their print along', async () => {
    const ctx = await withPhotos(2)
    await submit(ctx.studio, { queue: '50' })
    await ctx.studio.command({ type: 'movePhotos', photoIds: ['P00001'], queue: 7 })
    expect(ctx.studio.state.photos.map((p) => p.queue)).toEqual([7, 50])
    expect(ctx.studio.state.jobs[0]!.queue).toBe(7)
  })

  it('queue numbers and the open queue survive a restart', async () => {
    const first = open(makeRoot())
    await next(first.studio)
    await next(first.studio)
    first.studio.stop()
    const second = open(first)
    expect(second.studio.state).toMatchObject({ currentQueue: 2, lastQueue: 2 })
  })

  it('the iPad serves the oldest group that has photos and no print yet', async () => {
    const ctx = await withPhotos(2)
    await ctx.studio.command({ type: 'movePhotos', photoIds: ['P00001'], queue: 3 })
    expect(nextToServe(summarizeQueues(ctx.studio.state))).toBe(3)
    await submit(ctx.studio, { queue: '3' })
    expect(nextToServe(summarizeQueues(ctx.studio.state))).toBe(50)
  })

  it('only existing frames can be offered, in the chosen order', async () => {
    const { studio } = open(makeRoot())
    await studio.command({ type: 'setFrames', frames: ['two', 'nope', 'one', 'two'] })
    expect(studio.state.frames).toEqual(['two', 'one'])
  })
})

describe('editing (DEC-030)', () => {
  it('offers the looks staff chose, refuses others, keeps the choice with the job and after a restart', async () => {
    const { PhotoEditor } = await import('../src/main/edit/editor')
    const { FaceFinder } = await import('../src/main/edit/faces')
    const { loadLooks } = await import('../src/main/edit/looks')
    const editor = new PhotoEditor(loadLooks('none').looks, new FaceFinder('none', new MemoryLogger()))
    const over = { editor, editDefaults: { looks: ['warm', 'gone'], smooth: 30, blemish: true } }
    const ctx = await withPhotos(1, over)
    expect(ctx.studio.state.edit).toEqual({ looks: ['warm'], smooth: 30, blemish: true })
    await ctx.studio.command({ type: 'setEdit', edit: { looks: ['gray', 'nonsense'], smooth: 70, blemish: false } })
    expect(ctx.studio.state.edit).toEqual({ looks: ['gray'], smooth: 70, blemish: false })
    const preview = async (look: string) => {
      const r = await ctx.studio.command({ type: 'preview', templateId: 'one', photoIds: ['P00001'], edit: { look, smooth: 70, blemish: true } })
      return r.ok ? r.image! : r.error
    }
    expect(await preview('nonsense')).not.toContain('data:')
    expect(await preview('gray')).not.toBe(await preview(''))
    expect((await ctx.studio.command({ type: 'submit', draftId: 'x1', queue: '1', templateId: 'one', photoIds: ['P00001'], copies: 1, edit: { look: 'nonsense', smooth: 0, blemish: false } })).ok).toBe(false)
    await ctx.studio.command({ type: 'submit', draftId: 'x2', queue: '1', templateId: 'one', photoIds: ['P00001'], copies: 1, edit: { look: 'gray', smooth: 0, blemish: false } })
    await vi.waitFor(() => expect(ctx.studio.state.jobs[0]!.status).toBe('printed'))
    const c = createCanvas(120, 180)
    c.getContext('2d').drawImage(await loadImage(ctx.printer.jobs[0]!.file), 0, 0)
    const [r, g] = c.getContext('2d').getImageData(50, 50, 1, 1).data
    expect(Math.abs(r! - g!)).toBeLessThan(4) // the photo was red
    ctx.studio.stop()
    expect(open(ctx, over).studio.state).toMatchObject({ edit: { looks: ['gray'] }, jobs: [{ edit: { look: 'gray' } }] })
  })
})

describe('events of version 0.5.0 and older (DEC-032)', () => {
  it('their smoothing steps become percent', async () => {
    const r = makeRoot()
    const { studio } = open(r, { start: { frames: [], edit: { looks: [], smooth: 2, blemish: false } } })
    await studio.command({ type: 'setFrames', frames: [] }) // writes the file
    studio.stop()
    expect(open(r).studio.state.edit.smooth).toBe(70)
  })
})

describe('a new event (DEC-031)', () => {
  it('begins with the frames and editing of the last one, later changes are its own', async () => {
    const r = makeRoot()
    const start = { frames: ['two', 'gone'], edit: { looks: [], smooth: 70, blemish: true } }
    const { studio } = open(r, { start })
    expect(studio.state).toMatchObject({ frames: ['two'], edit: { smooth: 70, blemish: true }, lastQueue: 0, photos: [] })
    await studio.command({ type: 'setFrames', frames: ['one'] })
    studio.stop()
    expect(open(r, { start }).studio.state.frames).toEqual(['one'])
  })
})
