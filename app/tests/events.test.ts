import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { validateConfig } from '../src/main/config'
import { MemoryLogger } from '../src/main/logger'
import { EventBook, sharedPairing, type EventBookOptions } from '../src/main/studio/events'
import { defaultConfig } from './helpers'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })))

function place(over: Partial<EventBookOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'events-'))
  roots.push(dir)
  const root = join(dir, 'events')
  const o: EventBookOptions = {
    root,
    configured: { id: 'event1', name: 'Event', inputDir: join(dir, 'photos', 'event1') },
    photosDir: join(dir, 'pictures'),
    keepFolder: false,
    logger: new MemoryLogger(),
    now: () => new Date(2026, 11, 20, 9),
    ...over
  }
  /** what the program does at its next start */
  const start = (change: Partial<EventBookOptions> = {}) => new EventBook(Object.assign(o, change))
  return { dir, root, start }
}

describe('events (DEC-031)', () => {
  it('starts with the event of local.json, opens a new one from then on, and goes back', () => {
    const { dir, start } = place()
    const first = start()
    expect(first.current).toMatchObject({ id: 'event1', name: 'Event', inputDir: join(dir, 'photos', 'event1') })
    const settings = { frames: ['a'], edit: { looks: ['gray'], smooth: 30, blemish: true } }
    first.create('  งานแต่ง   มายด์ ', settings)
    const second = start()
    expect(second.current).toEqual({ id: '2026-12-20', name: 'งานแต่ง มายด์', inputDir: join(dir, 'photos', '2026-12-20'), start: settings })
    expect(second.list().map((e) => [e.id, e.current])).toEqual([['2026-12-20', true], ['event1', false]])
    second.open('event1')
    expect(start().current.id).toBe('event1')
  })

  it('never reuses a number or a camera folder that already exists', () => {
    const { dir, start } = place()
    mkdirSync(join(dir, 'photos', '2026-12-20-2'), { recursive: true })
    expect(start().create('a')).toBe('2026-12-20')
    expect(start().create('b')).toBe('2026-12-20-3')
  })

  it('keeps the folder when another camera program saves the photos, and picks one when none is set', () => {
    const a = place({ keepFolder: true })
    const before = a.start().current.inputDir
    a.start().create('x')
    expect(a.start().current.inputDir).toBe(before)
    const b = place({ configured: { id: 'event1', name: 'Event', inputDir: '' } })
    expect(b.start().current.inputDir).toBe(join(b.dir, 'pictures', 'event1'))
  })

  it('a later change in local.json counts', () => {
    const { start, dir } = place()
    start().create('x')
    const changed = start({ configured: { id: 'wedding', name: 'Wedding', inputDir: join(dir, 'w') } })
    expect(changed.current).toMatchObject({ id: 'wedding', name: 'Wedding' })
    changed.rename('ชื่อใหม่')
    expect(start().current.name).toBe('ชื่อใหม่')
    expect(start({ configured: { id: 'wedding', name: 'Wedding 2', inputDir: join(dir, 'w') } }).current.name).toBe('Wedding 2')
  })

  it('opens events made before this page existed, with the folder they used', () => {
    const { root, start } = place()
    mkdirSync(join(root, 'phone-test'), { recursive: true })
    writeFileSync(join(root, 'phone-test', 'state.json'), JSON.stringify({ lastQueue: 3, photos: [1, 2], jobs: [{ printedCopies: 2 }, { printedCopies: 0 }], baselines: ['D:/old', 'D:/p'] }))
    const b = start()
    expect(b.list().find((e) => e.id === 'phone-test')).toMatchObject({ name: 'phone-test', queues: 3, photos: 2, prints: 2 })
    b.open('phone-test')
    expect(start().current).toMatchObject({ id: 'phone-test', inputDir: 'D:/p' })
  })

  it('refuses bad names and unknown events; damaged files do not stop the program', () => {
    const { root, start } = place()
    const b = start()
    expect(() => b.create('   ')).toThrow()
    expect(() => b.rename('x'.repeat(81))).toThrow()
    expect(() => b.open('../..')).toThrow()
    expect(() => b.open('nothing')).toThrow()
    b.create('x')
    writeFileSync(join(root, '2026-12-20', 'event.json'), '{')
    expect(start().current).toMatchObject({ id: '2026-12-20', name: '2026-12-20' })
    writeFileSync(join(root, 'current.json'), '{')
    expect(start().current.id).toBe('event1')
  })

  it('an iPad stays paired when another event is opened', () => {
    const { root, start } = place()
    start()
    writeFileSync(join(root, 'event1', 'remote.json'), 'old')
    const file = sharedPairing(root, join(root, 'event1'))
    expect(readFileSync(file, 'utf8')).toBe('old')
    writeFileSync(file, 'new')
    expect(sharedPairing(root, join(root, 'event1'))).toBe(file)
    expect(readFileSync(file, 'utf8')).toBe('new')
    expect(existsSync(join(root, 'current.json'))).toBe(false)
  })

  it('local.json needs a camera folder only with another camera program', () => {
    expect(validateConfig(defaultConfig({ mode: 'studio' }))).toEqual([])
    expect(validateConfig(defaultConfig({ mode: 'studio', studio: { camera: 'digicam', digicamExe: '' } })).join()).toContain('inputDir')
  })
})
