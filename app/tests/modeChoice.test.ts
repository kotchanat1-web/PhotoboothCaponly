import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { chooserHtml, modeFromArgs, modeFromUrl, readLastMode, saveLastMode } from '../src/main/modeChoice'

const tmp: string[] = []
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('DEC-046 which mode the program opens in', () => {
  it('--mode= on the command line skips the question; anything else is no choice', () => {
    expect(modeFromArgs(['electron.exe', '.', '--mode=event'])).toBe('event')
    expect(modeFromArgs(['electron.exe', '.', '--mode=studio'])).toBe('studio')
    expect(modeFromArgs(['electron.exe', '.', '--mode=newspaper'])).toBe('newspaper')
    expect(modeFromArgs(['electron.exe', '.', '--mode=party'])).toBeNull()
    expect(modeFromArgs(['electron.exe', '.'])).toBeNull()
  })

  it('a button of the chooser goes to choose:<mode>', () => {
    expect(modeFromUrl('choose:kiosk')).toBe('kiosk')
    expect(modeFromUrl('choose://event/')).toBe('event')
    expect(modeFromUrl('https://evil.test/choose:kiosk')).toBeNull()
    expect(modeFromUrl('choose:admin')).toBeNull()
  })

  it('remembers the last mode; nothing / a bad file = kiosk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mode-'))
    tmp.push(dir)
    const f = join(dir, 'last-mode.json')
    expect(readLastMode(f)).toBe('kiosk')
    saveLastMode(f, 'event')
    expect(readLastMode(f)).toBe('event')
    writeFileSync(f, '{"mode":"x"}')
    expect(readLastMode(f)).toBe('kiosk')
  })

  it('the page offers the four modes and starts the last one by itself', () => {
    const h = chooserHtml('event', 15)
    for (const m of ['kiosk', 'event', 'studio', 'newspaper']) expect(h).toContain(`choose:${m}`)
    expect(h).toContain("location.href='choose:event'};")
    expect(h).toContain('>15<')
  })
})
