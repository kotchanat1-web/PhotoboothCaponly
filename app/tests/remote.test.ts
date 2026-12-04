import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request as rawRequest } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryLogger } from '../src/main/logger'
import { RemoteServer } from '../src/main/studio/remote'
import type { StudioCommand, StudioState } from '../src/shared/studio'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const f of cleanup.splice(0)) f()
})

const STATE = {
  eventId: 'e1', eventName: 'งาน', inputDir: 'D:/secret-folder', queueMax: 999, maxCopies: 5, templates: [], currentQueue: 2, lastQueue: 2,
  looks: [], edit: { looks: [], smooth: 0, blemish: false }, frames: [], photos: [{ id: 'P00001', addedAt: '', name: 'IMG_1.JPG', queue: 1 }], jobs: [],
  ingest: { ok: true, error: null, lastPhotoAt: null, rejected: [], rawSeen: false },
  printer: { id: 'mock', ready: true, error: null, paused: false }, disk: { freeGb: 1, low: false }
} satisfies StudioState

async function start(over: { dir?: string; port?: number; now?: () => number } = {}) {
  const dir = over.dir ?? mkdtempSync(join(tmpdir(), 'remote-'))
  if (!over.dir) cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'index.html'), '<title>iPad</title>')
  writeFileSync(join(dir, 'thumb.jpg'), 'THUMB')
  const commands: StudioCommand[] = []
  let notify: () => void = () => undefined
  const server = new RemoteServer({
    port: over.port ?? 0,
    host: '127.0.0.1',
    secretFile: join(dir, 'remote.json'),
    webDir: dir,
    studio: {
      state: STATE,
      subscribe: (fn) => (notify = () => fn(STATE)),
      command: async (c) => (commands.push(c), { ok: true, jobId: 'J1' }),
      filePath: (kind, id) => (kind === 'thumb' && id === 'P00001' ? join(dir, 'thumb.jpg') : null)
    },
    templatePreview: () => null,
    logger: new MemoryLogger(),
    now: over.now
  })
  await server.start()
  cleanup.unshift(() => server.stop())
  const base = `http://127.0.0.1:${server.port}`
  const post = (path: string, body: unknown, cookie = '') =>
    fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) })
  const pair = async () => (await post('/api/pair', { pin: server.info.pin })).headers.get('set-cookie')!.split(';')[0]!
  return { dir, server, base, post, pair, commands, notify: () => notify() }
}

describe('iPad access', () => {
  it('without the PIN only the empty page loads: no photos, no state, no commands', async () => {
    const r = await start()
    expect(await (await fetch(r.base)).text()).toContain('iPad')
    for (const p of ['/api/state', '/api/events', '/media/thumb/P00001.jpg']) expect((await fetch(r.base + p)).status, p).toBe(401)
    expect((await r.post('/api/command', { type: 'submit' })).status).toBe(401)
    expect((await r.post('/api/command', { type: 'submit' }, `studio=${'0'.repeat(64)}`)).status).toBe(401)
    expect(r.commands).toEqual([])
  })

  it('with the PIN: state without details of the PC, thumbnails, print', async () => {
    const r = await start()
    const cookie = await r.pair()
    const s = (await (await fetch(`${r.base}/api/state`, { headers: { Cookie: cookie } })).json()) as Record<string, unknown>
    expect(s).toMatchObject({ eventName: 'งาน', currentQueue: 2, photos: [{ id: 'P00001', queue: 1 }] })
    expect(JSON.stringify(s)).not.toMatch(/secret-folder|pin/)
    expect(await (await fetch(`${r.base}/media/thumb/P00001.jpg`, { headers: { Cookie: cookie } })).text()).toBe('THUMB')
    expect(await (await r.post('/api/command', { type: 'submit', queue: '1' }, cookie)).json()).toEqual({ ok: true, jobId: 'J1' })
  })

  it('the iPad can only preview and print — every other command is refused', async () => {
    const r = await start()
    const cookie = await r.pair()
    for (const type of ['nextQueue', 'openQueue', 'movePhotos', 'setFrames', 'reprint', 'cancel', 'setQueue', 'pause']) {
      expect((await r.post('/api/command', { type }, cookie)).status, type).toBe(403)
    }
    expect(r.commands).toEqual([])
  })

  it('five wrong PINs lock that device for a minute, even for the right PIN', async () => {
    let now = 1_000_000
    const r = await start({ now: () => now })
    const wrong = r.server.info.pin === '000000' ? '000001' : '000000'
    for (let i = 0; i < 5; i++) expect((await r.post('/api/pair', { pin: wrong })).status).toBe(403)
    expect((await r.post('/api/pair', { pin: r.server.info.pin })).status).toBe(429)
    now += 61_000
    expect((await r.post('/api/pair', { pin: r.server.info.pin })).status).toBe(200)
  })

  it('stays paired after the program restarts; changing the PIN disconnects every iPad', async () => {
    const first = await start()
    const cookie = await first.pair()
    first.server.stop()
    const second = await start({ dir: first.dir })
    const state = () => fetch(`${second.base}/api/state`, { headers: { Cookie: cookie } })
    expect((await state()).status).toBe(200)
    second.server.resetPairing()
    expect((await state()).status).toBe(401)
  })

  it('refuses foreign host names, foreign web pages and paths outside the page folder', async () => {
    const r = await start()
    const raw = (path: string, headers: Record<string, string>) =>
      new Promise<number>((ok) => rawRequest({ host: '127.0.0.1', port: r.server.port, path, headers }, (res) => (res.resume(), ok(res.statusCode!))).end())
    expect(await raw('/', { Host: 'evil.example' })).toBe(400)
    expect(await raw('/', { Origin: 'http://evil.example' })).toBe(400)
    for (const p of ['/../remote.test.ts', '/..%2f..%2fpackage.json', '/..\\..\\package.json']) expect(await raw(p, {}), p).toBe(404)
  })

  it('tells the iPad that something changed', async () => {
    const r = await start()
    const ctrl = new AbortController()
    cleanup.push(() => ctrl.abort())
    const res = await fetch(`${r.base}/api/events`, { headers: { Cookie: await r.pair() }, signal: ctrl.signal })
    const reader = res.body!.getReader()
    const read = async () => new TextDecoder().decode((await reader.read()).value)
    expect(await read()).toContain('data: changed')
    await vi.waitFor(() => expect(r.server.info.devices).toBe(1))
    r.notify()
    expect(await read()).toBe('data: changed\n\n')
  })

  it('a busy port is reported and does not crash the program', async () => {
    const blocker = createServer()
    await new Promise<void>((ok) => blocker.listen(0, '127.0.0.1', ok))
    cleanup.push(() => blocker.close())
    const r = await start({ port: (blocker.address() as { port: number }).port })
    expect(r.server.info.error).toContain('ถูกโปรแกรมอื่นใช้อยู่')
  })
})
