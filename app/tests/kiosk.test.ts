import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Graphics, patchLocalConfig, recentPrints } from '../src/main/kiosk'
import { defaultConfig } from './helpers'

const tmp = () => mkdtempSync(join(tmpdir(), 'kiosk-'))

describe('DEC-055 kiosk pictures', () => {
  it('copies a picture per screen and gives a booth:// address that changes with the file', () => {
    const src = tmp()
    writeFileSync(join(src, 'home.png'), 'x')
    const g = new Graphics(join(tmp(), 'graphics'))
    expect(g.info().home).toBeNull()
    g.set('home', join(src, 'home.png'))
    expect(g.info().home).toMatch(/^booth:\/\/graphic\/home\?v=\d+$/)
    expect(g.file('home')).toMatch(/home\.png$/)
    writeFileSync(join(src, 'other.JPG'), 'y')
    g.set('home', join(src, 'other.JPG')) // a new type replaces the old file
    expect(g.file('home')).toMatch(/home\.jpg$/)
    g.clear('home')
    expect(g.file('home')).toBeNull()
  })

  it('takes a folder of the old program (1.png … 7.png) in its order', () => {
    const src = tmp()
    for (let i = 1; i <= 7; i++) writeFileSync(join(src, `${i}.png`), String(i))
    writeFileSync(join(src, 'notes.txt'), '')
    const g = new Graphics(join(tmp(), 'graphics'))
    expect(g.setFromFolder(src)).toEqual(['home', 'qty', 'payment', 'coupon', 'scan', 'cancel', 'download'])
    expect(readFileSync(g.file('scan')!, 'utf8')).toBe('5')
  })

  it('refuses files that are not pictures and folders without numbered pictures', () => {
    const src = tmp()
    writeFileSync(join(src, 'a.exe'), '')
    const g = new Graphics(join(tmp(), 'graphics'))
    expect(() => g.set('home', join(src, 'a.exe'))).toThrow()
    expect(() => g.setFromFolder(src)).toThrow()
  })
})

describe('DEC-055 settings into local.json', () => {
  it('keeps what local.json had (secrets included) and adds the change', () => {
    const dir = tmp()
    const local = join(dir, 'local.json')
    writeFileSync(local, JSON.stringify({ mode: 'kiosk', coupons: { SECRET1: { qty: 1 } }, prices: { '1': 100 } }))
    expect(patchLocalConfig(local, defaultConfig(), { prices: { '2': 180 }, capture: { countdownSec: 7 } })).toBeNull()
    const out = JSON.parse(readFileSync(local, 'utf8'))
    expect(out.coupons).toEqual({ SECRET1: { qty: 1 } })
    expect(out.prices).toEqual({ '1': 100, '2': 180 })
    expect(out.capture.countdownSec).toBe(7)
    expect(existsSync(local + '.bak')).toBe(true)
  })

  it('writes nothing when the result would not be a valid configuration', () => {
    const dir = tmp()
    const local = join(dir, 'local.json')
    writeFileSync(local, '{"prices":{"1":100}}')
    expect(patchLocalConfig(local, defaultConfig(), { relay: { channels: { printerPower: 999 } } })).toMatch(/printerPower/)
    expect(readFileSync(local, 'utf8')).toBe('{"prices":{"1":100}}')
  })

  it('makes local.json when there is none', () => {
    const local = join(tmp(), 'local.json')
    expect(patchLocalConfig(local, defaultConfig(), { capture: { maxRetakes: 3 } })).toBeNull()
    expect(JSON.parse(readFileSync(local, 'utf8'))).toEqual({ capture: { maxRetakes: 3 } })
  })
})

describe('DEC-055 print again', () => {
  it('lists finished prints, newest round first', () => {
    const dir = tmp()
    for (const [id, f] of [['20261210-090000-a', 'x-print4x6.jpg'], ['20261211-100000-b', 'y-print2x6.jpg'], ['20261211-110000-c', '01.jpg']]) {
      mkdirSync(join(dir, id!), { recursive: true })
      writeFileSync(join(dir, id!, f!), '')
    }
    expect(recentPrints(dir).map((p) => [p.sessionId, p.size])).toEqual([
      ['20261211-100000-b', '2x6'],
      ['20261210-090000-a', '4x6']
    ])
    expect(recentPrints(join(dir, 'none'))).toEqual([])
  })
})
