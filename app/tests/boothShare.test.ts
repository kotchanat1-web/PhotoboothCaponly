import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BoothShare } from '../src/main/boothShare'
import { validateConfig } from '../src/main/config'
import { MemoryLogger } from '../src/main/logger'
import type { PhotoEdit } from '../src/shared/edit'
import { defaultConfig } from './helpers'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const f of cleanup.splice(0)) f()
})

const EDIT: PhotoEdit = { look: 'film', smooth: 30, blemish: true }

/** A sessions folder with one composed session, and a fake gallery that keeps what the real Worker would. */
async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'boothshare-'))
  cleanup.push(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, '20261205120000')
  mkdirSync(join(dir, 'captures'), { recursive: true })
  const jpeg = await createCanvas(60, 40).encode('jpeg', 90)
  writeFileSync(join(dir, 'print4x6.jpg'), jpeg)
  writeFileSync(join(dir, 'captures', '01.jpg'), jpeg)
  writeFileSync(join(dir, 'captures', '02.jpg'), jpeg)
  const net = { mode: 'ok' as 'ok' | 'offline' }
  const online = new Map<string, Uint8Array>()
  const edits: PhotoEdit[] = []
  const logger = new MemoryLogger()
  const make = () =>
    new BoothShare({
      baseUrl: 'https://g.test/',
      key: 'secret',
      sessionsDir: root,
      logger,
      retryMs: 10,
      edited: async (path, e) => {
        edits.push(e)
        const img = await loadImage(path)
        const c = createCanvas(img.width, img.height)
        c.getContext('2d').drawImage(img, 0, 0)
        return c
      },
      fetch: (async (url: string, init: RequestInit) => {
        if (net.mode === 'offline') throw new TypeError('fetch failed')
        expect(new Headers(init.headers).get('Authorization')).toBe('Bearer secret')
        online.set(url.replace('https://g.test/api/upload/', ''), init.body as Uint8Array)
        return new Response('{}')
      }) as typeof fetch
    })
  const page = (code: string) => {
    const b = online.get(`${code}/q1.json`)
    return b ? JSON.parse(new TextDecoder().decode(b)) : null
  }
  return { root, dir, net, online, edits, logger, make, page }
}

describe('DEC-034: each booth session gets its own page', () => {
  it('gives a link nobody can guess and puts the print, then the edited photos, on it', async () => {
    const t = await setup()
    const share = t.make()
    const link = share.start(t.dir, 'print4x6.jpg', ['01.jpg', '02.jpg'], EDIT)!
    const code = /^https:\/\/g\.test\/([a-z2-9]{12})\?openExternalBrowser=1#booth$/.exec(link)?.[1]
    expect(code).toBeTruthy()
    await vi.waitFor(() => expect(t.page(code!)?.complete).toBe(true))
    const page = t.page(code!)
    expect(page).toMatchObject({ kind: 'booth', queue: 1 })
    expect(page.prints).toHaveLength(1)
    expect(page.photos).toHaveLength(2)
    expect(t.edits).toEqual([EDIT, EDIT]) // single photos look like the print
    expect(JSON.parse(readFileSync(join(t.dir, 'share.json'), 'utf8')).complete).toBe(true)
    // another session gets another code
    expect(share.start(t.dir.replace(/0$/, '1'), 'x.jpg', [], EDIT)).not.toBe(link)
  })

  it('keeps going after the internet comes back, and after a restart', async () => {
    const t = await setup()
    t.net.mode = 'offline'
    const first = t.make()
    const link = first.start(t.dir, 'print4x6.jpg', ['01.jpg', '02.jpg'], EDIT)!
    await vi.waitFor(() => expect(t.logger.entries.some((e) => e.event === 'share.failed')).toBe(true))
    first.stop()
    t.net.mode = 'ok'
    t.make() // the program opened again: finds the session that is not online yet
    const code = link.split('/').pop()!.slice(0, 12)
    await vi.waitFor(() => expect(t.page(code)?.complete).toBe(true))
    expect(t.page(code).photos).toHaveLength(2)
  })

  it('a missing photo is left out instead of holding up the page', async () => {
    const t = await setup()
    const link = t.make().start(t.dir, 'print4x6.jpg', ['01.jpg', 'gone.jpg'], EDIT)!
    const code = link.split('/').pop()!.slice(0, 12)
    await vi.waitFor(() => expect(t.page(code)?.complete).toBe(true))
    expect(t.page(code).photos).toHaveLength(1)
  })

  it('without a gallery address there is no link', async () => {
    const t = await setup()
    const share = new BoothShare({ baseUrl: '', key: '', sessionsDir: t.root, logger: t.logger, edited: async () => createCanvas(1, 1) })
    expect(share.start(t.dir, 'print4x6.jpg', [], EDIT)).toBeNull()
  })

  it('config: share needs https and a key', () => {
    const c = defaultConfig()
    c.share = { baseUrl: 'ftp://x', key: '' }
    expect(validateConfig(c).join()).toContain('share.baseUrl')
    c.share = { baseUrl: 'https://x', key: '' }
    expect(validateConfig(c).join()).toContain('share.key')
  })
})
