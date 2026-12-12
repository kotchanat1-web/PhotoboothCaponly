import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { GRAPHIC_KEYS, type GraphicKey, type GraphicsInfo, type PortInfo, type RecentPrint } from '../shared/kiosk'
import { deepMerge, validateConfig, type BoothConfig } from './config'

// DEC-055: the kiosk's own look (one full-screen picture per screen, as in the old booth program) and the
// settings window staff open with a right click.

const PICTURE = /\.(png|jpe?g|webp)$/i

/** Pictures copied into the data folder, so the folder they were picked from may go away. */
export class Graphics {
  constructor(private dir: string) {}

  info(): GraphicsInfo {
    const out = {} as GraphicsInfo
    for (const k of GRAPHIC_KEYS) {
      const f = this.file(k)
      out[k] = f ? `booth://graphic/${k}?v=${Math.round(statSync(f).mtimeMs)}` : null
    }
    return out
  }

  /** the picture of a screen, null = the program's own look */
  file(key: GraphicKey): string | null {
    if (!existsSync(this.dir)) return null
    const name = readdirSync(this.dir).find((n) => n.slice(0, n.lastIndexOf('.')) === key && PICTURE.test(n))
    return name ? join(this.dir, name) : null
  }

  set(key: GraphicKey, source: string): void {
    if (!GRAPHIC_KEYS.includes(key)) throw new Error('ไม่รู้จักหน้านี้')
    if (!PICTURE.test(source)) throw new Error('ใช้ได้เฉพาะไฟล์ภาพ PNG JPG หรือ WEBP')
    mkdirSync(this.dir, { recursive: true })
    const target = join(this.dir, key + extname(source).toLowerCase())
    const tmp = target + '.tmp'
    copyFileSync(source, tmp)
    this.clear(key)
    renameSync(tmp, target)
  }

  clear(key: GraphicKey): void {
    const f = this.file(key)
    if (f) unlinkSync(f)
  }

  /**
   * A folder of the old booth program's pictures: named by number in the order of its settings
   * (1 home, 2 quantity, 3 payment, 4 voucher, 5 scan to pay, 6 leave payment, 7 download). Answers what was set.
   */
  setFromFolder(folder: string): GraphicKey[] {
    const set: GraphicKey[] = []
    for (const name of readdirSync(folder)) {
      const m = /^0*(\d+)\.(png|jpe?g|webp)$/i.exec(name)
      const key = m ? GRAPHIC_KEYS[Number(m[1]) - 1] : undefined
      if (!key) continue
      this.set(key, join(folder, name))
      set.push(key)
    }
    if (set.length === 0) throw new Error('ไม่พบไฟล์ภาพชื่อ 1.png ถึง 7.png ในโฟลเดอร์นี้')
    return set
  }
}

/**
 * Settings from the settings window go into local.json next to what is already there (secrets included).
 * The whole result must still be a valid configuration, otherwise nothing is written. Used at the next start.
 */
export function patchLocalConfig(localPath: string, base: BoothConfig, patch: unknown): string | null {
  let local: unknown = {}
  if (existsSync(localPath)) {
    try {
      local = JSON.parse(readFileSync(localPath, 'utf8').replace(/^﻿/, ''))
    } catch {
      return 'อ่านไฟล์ตั้งค่าเดิมไม่ได้ (local.json) ให้ช่างแก้ไฟล์ก่อน'
    }
  }
  const next = deepMerge(local, patch)
  const errors = validateConfig(deepMerge(base, next))
  if (errors.length > 0) return errors.join('\n')
  if (existsSync(localPath)) copyFileSync(localPath, localPath + '.bak')
  writeFileSync(localPath + '.tmp', JSON.stringify(next, null, 2) + '\n', 'utf8')
  renameSync(localPath + '.tmp', localPath)
  return null
}

/** Finished prints of the latest rounds, newest first, for "print again". */
export function recentPrints(sessionsDir: string, limit = 40): RecentPrint[] {
  if (!existsSync(sessionsDir)) return []
  const out: RecentPrint[] = []
  const dirs = readdirSync(sessionsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse()
  for (const id of dirs) {
    let files: string[]
    try {
      files = readdirSync(join(sessionsDir, id))
    } catch {
      continue
    }
    for (const f of files) {
      const m = /-print(2x6|4x6|a3)\.jpg$/.exec(f)
      if (!m) continue
      out.push({ sessionId: id, file: f, size: m[1] as RecentPrint['size'], at: statSync(join(sessionsDir, id, f)).mtime.toISOString() })
    }
    if (out.length >= limit) break
  }
  return out.slice(0, limit)
}

/** COM ports with the names Windows shows, e.g. "Prolific PL2303GT USB Serial COM Port (COM3)". */
export function serialPorts(): Promise<PortInfo[]> {
  if (process.platform !== 'win32') return Promise.resolve([])
  const script = `$n=@{}; Get-CimInstance Win32_PnPEntity -Filter "Name like '%(COM%'" | % { if ($_.Name -match '\\((COM\\d+)\\)') { $n[$Matches[1]]=$_.Name } }
[System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object -Unique | % { "$_|$($n[$_])" }`
  return new Promise((ok) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15_000 }, (e, stdout) => {
      if (e) return ok([])
      ok(
        stdout
          .split(/\r?\n/)
          .filter((l) => /^COM\d+\|/i.test(l))
          .map((l) => {
            const [port, name] = l.split('|')
            return { port: port!, name: name || port! }
          })
      )
    })
  })
}
