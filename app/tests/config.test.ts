import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/main/config'

const defaults = join(import.meta.dirname, '../config/default.json')
let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'cfg-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('local.json', () => {
  it('the starter file of the installer is valid and holds no key', () => {
    const c = loadConfig(defaults, join(import.meta.dirname, '../installer/starter-settings.json'))
    expect(c.mode).toBe('studio')
    expect(c.studio.share.key).toBe('')
    expect(c.payment.server.boothKey).toBe('')
  })

  it('names the file when it is not valid JSON (ISS-006)', () => {
    const f = join(dir, 'local.json')
    writeFileSync(f, '{ "paths": { "templatesDir": "D:\\AI" } }')
    expect(() => loadConfig(defaults, f)).toThrow(f)
  })

  it('accepts a file saved with a byte order mark', () => {
    const f = join(dir, 'local.json')
    writeFileSync(f, '\uFEFF{ "boothName": "X" }')
    expect(loadConfig(defaults, f).boothName).toBe('X')
  })
})
