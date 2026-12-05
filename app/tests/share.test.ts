import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { validateConfig } from '../src/main/config'
import { MemoryLogger } from '../src/main/logger'
import type { PhotoEdit } from '../src/shared/edit'
import { Share } from '../src/main/studio/share'
import { qrGrid, renderSign } from '../src/main/studio/sign'
import type { StudioJob, StudioState } from '../src/shared/studio'
import { defaultConfig } from './helpers'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const f of cleanup.splice(0)) f()
})

const job = (id: string, queue: number, photoIds: string[], over: Partial<StudioJob> = {}): StudioJob => ({
  id, draftId: id, queue, templateId: 't', photoIds, copies: 1, printedCopies: 1, status: 'printed', error: null, createdAt: '', composed: true, ...over
})

/** Share against a fake gallery that stores what the real Worker would. */
async function start(jobs: StudioJob[], dir = mkdtempSync(join(tmpdir(), 'share-'))) {
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  const c = createCanvas(60, 40)
  writeFileSync(join(dir, 'pic.jpg'), await c.encode('jpeg', 90))
  writeFileSync(join(dir, 'broken.jpg'), 'x')
  const online = new Map<string, Uint8Array>()
  const puts: string[] = []
  const edits: PhotoEdit[] = []
  const net = { mode: 'ok' as 'ok' | 'offline' | '401' | '500' }
  const listeners: ((s: StudioState) => void)[] = []
  const state = { jobs } as StudioState
  const logger = new MemoryLogger()
  const share = new Share({
    baseUrl: 'https://g.test/',
    key: 'secret',
    eventName: 'งาน',
    stateFile: join(dir, 'share.json'),
    studio: { state, subscribe: (f) => void listeners.push(f), filePath: (_k, id) => (id === 'GONE' ? null : join(dir, id === 'BAD' ? 'broken.jpg' : 'pic.jpg')) },
    edited: async (path, e, max) => {
      const img = await loadImage(path)
      edits.push(e)
      const out = createCanvas(Math.min(max, img.width), img.height)
      out.getContext('2d').drawImage(img, 0, 0)
      return out
    },
    logger,
    retryMs: 10,
    fetch: (async (url: string, init: RequestInit) => {
      if (net.mode === 'offline') throw new TypeError('fetch failed')
      if (net.mode !== 'ok') return new Response('', { status: Number(net.mode) })
      expect(new Headers(init.headers).get('Authorization')).toBe('Bearer secret')
      const name = url.split('/').at(-1)!
      if (init.method === 'DELETE') online.delete(name)
      else {
        online.set(name, init.body as Uint8Array)
        puts.push(name)
      }
      return new Response('{}')
    }) as typeof fetch
  })
  cleanup.unshift(() => share.stop())
  const list = (q: number) => {
    const b = online.get(`q${q}.json`)
    return b ? (JSON.parse(new TextDecoder().decode(b)) as { complete: boolean; prints: { s: string; l: string }[]; photos: { s: string; l: string }[] }) : null
  }
  return { dir, share, online, puts, edits, net, state, logger, list, changed: () => listeners.forEach((f) => f(state)), idle: () => vi.waitFor(() => expect(share.info).toMatchObject({ pending: 0, error: null })) }
}

describe('guest page upload (DEC-023)', () => {
  it('uploads the framed print first, publishes it, then the photos; every listed picture is really online', async () => {
    const t = await start([job('J1', 23, ['P1', 'P2', 'P1'])])
    t.share.wake()
    await t.idle()
    const l = t.list(23)!
    expect(l).toMatchObject({ event: 'งาน', queue: 23, complete: true })
    expect([l.prints.length, l.photos.length]).toEqual([1, 2]) // a photo used twice is listed once
    for (const p of [...l.prints, ...l.photos]) for (const f of [p.s, p.l]) expect(t.online.has(f)).toBe(true)
    expect(t.puts.slice(0, 3)).toEqual([l.prints[0]!.s, l.prints[0]!.l, 'q23.json'])
    expect(t.puts.at(-1)).toBe('q23.json')
  })

  it('only printed groups go online: not composed yet or cancelled = nothing', async () => {
    const t = await start([job('J1', 1, ['P1'], { composed: false, status: 'composing' }), job('J2', 2, ['P2'], { status: 'cancelled' })])
    t.share.wake()
    await new Promise((r) => setTimeout(r, 30))
    expect(t.online.size).toBe(0)
  })

  it('no internet: reports it, keeps the queue, continues by itself without sending anything twice', async () => {
    const t = await start([job('J1', 1, ['P1']), job('J2', 2, ['P2'])])
    t.net.mode = 'offline'
    t.share.wake()
    await vi.waitFor(() => expect(t.share.info).toMatchObject({ pending: 2, error: expect.stringContaining('ต่อเว็บรับรูปไม่ได้') }))
    t.net.mode = 'ok'
    await t.idle()
    expect(t.list(1)!.complete && t.list(2)!.complete).toBe(true)
    const pictures = t.puts.filter((n) => n.endsWith('.jpg'))
    expect(new Set(pictures).size).toBe(pictures.length)
  })

  it('a wrong upload key says so', async () => {
    const t = await start([job('J1', 1, ['P1'])])
    t.net.mode = '401'
    t.share.wake()
    await vi.waitFor(() => expect(t.share.info.error).toContain('studio.share.key'))
  })

  it('one unreadable photo does not hold up the group or the groups after it', async () => {
    const t = await start([job('J1', 1, ['BAD', 'GONE', 'P1']), job('J2', 2, ['P2'])])
    t.share.wake()
    await t.idle()
    expect(t.list(1)).toMatchObject({ complete: true, photos: [expect.anything()] })
    expect(t.list(2)!.complete).toBe(true)
  })

  it('taking a queue off the page deletes the list and every picture of it; it can be put back', async () => {
    const t = await start([job('J1', 1, ['P1']), job('J2', 2, ['P2'])])
    t.share.wake()
    await t.idle()
    const keep = t.online.size
    t.share.setHidden(1, true)
    await vi.waitFor(() => expect(t.online.size).toBe(keep - 5)) // list + 2 pictures in 2 sizes
    expect(t.list(1)).toBeNull()
    expect(t.list(2)).not.toBeNull()
    t.share.setHidden(1, false)
    await vi.waitFor(() => expect(t.list(1)?.complete).toBe(true))
  })

  it('single photos are edited like their print (DEC-032); printed in two ways = both, and nothing old stays online', async () => {
    const film = { look: 'film', smooth: 40, blemish: true }
    const t = await start([job('J1', 1, ['P1', 'P2'], { edit: film }), job('J2', 1, ['P1'])])
    t.share.wake()
    await t.idle()
    expect(t.edits).toEqual([film, film, { look: '', smooth: 0, blemish: false }])
    const files = t.list(1)!.photos.map((p) => p.l)
    expect(new Set(files).size).toBe(3)
    t.state.jobs[0]!.status = 'cancelled'
    t.changed()
    await vi.waitFor(() => expect(t.list(1)!.photos.map((p) => p.l)).toEqual([files[2]]))
    await vi.waitFor(() => expect(files.map((f) => t.online.has(f))).toEqual([false, false, true]))
  })

  it('a print moved to another queue disappears from the old number', async () => {
    const t = await start([job('J1', 1, ['P1'])])
    t.share.wake()
    await t.idle()
    t.state.jobs[0]!.queue = 7
    t.changed()
    await vi.waitFor(() => expect(t.list(7)?.complete).toBe(true))
    await vi.waitFor(() => expect(t.list(1)).toBeNull())
  })

  it('the QR link stays the same after a restart and nothing is uploaded again', async () => {
    const jobs = [job('J1', 1, ['P1'])]
    const a = await start(jobs)
    a.share.wake()
    await a.idle()
    a.share.stop()
    const b = await start(jobs, a.dir)
    expect(b.share.link).toBe(a.share.link)
    expect(b.share.link).toMatch(/^https:\/\/g\.test\/[a-z0-9]{12}\?openExternalBrowser=1$/)
    b.share.wake()
    await new Promise((r) => setTimeout(r, 30))
    expect(b.puts).toEqual([])
  })
})

describe('QR sign', () => {
  it('is a 4x6 at 600 dpi with a square code that starts with the finder pattern', async () => {
    const img = await loadImage(await renderSign('งานแต่ง', 'https://g.test/abcdefgh2345'))
    expect([img.width, img.height]).toEqual([2400, 3600])
    const g = qrGrid('https://g.test/abcdefgh2345')
    expect(g.every((row) => row.length === g.length)).toBe(true)
    expect(g[0]!.slice(0, 8)).toEqual([true, true, true, true, true, true, true, false])
  })
})

it('config: a gallery address needs its key', () => {
  const studio = { inputDir: 'D:/cam' }
  expect(validateConfig(defaultConfig({ mode: 'studio', studio: { ...studio, share: { baseUrl: 'https://g.test' } } }))).toHaveLength(1)
  expect(validateConfig(defaultConfig({ mode: 'studio', studio: { ...studio, share: { baseUrl: 'https://g.test', key: 'k' } } }))).toEqual([])
})
