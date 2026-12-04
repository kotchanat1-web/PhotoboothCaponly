import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, win32 } from 'node:path'
import type { Logger } from '../../logger'

/** digiCamControl needs a while to start and find the camera; do not start a second one meanwhile */
export const START_MS = 40_000

export interface DigicamProgramOptions {
  /** CameraControl.exe */
  exe: string
  /** switches in its settings.json that must be on when it starts */
  settings: string[]
  logger: Logger
  /** unattended booth (DEC-026): close and reopen it when it hangs; with staff present they decide (DEC-024) */
  restartWhenStuck?: boolean
  /** test hooks */
  settingsFile?: string
  isRunning?: () => Promise<boolean>
  launch?: () => void
  kill?: () => Promise<void>
  now?: () => number
}

/** Keeps the digiCamControl program itself running. Whether it answers is for the caller to find out. */
export class DigicamProgram {
  private launchedAt = -Infinity
  /** open but not answering since then */
  private silentSince: number | null = null
  private readonly now: () => number

  constructor(private d: DigicamProgramOptions) {
    this.now = d.now ?? Date.now
  }

  answered(): void {
    this.silentSince = null
  }

  async notAnswering(): Promise<'not_installed' | 'starting' | 'stuck'> {
    if (!existsSync(this.d.exe)) return 'not_installed'
    const now = this.now()
    if (await (this.d.isRunning ?? processRunning)()) {
      // open but silent: starting up, closing down, or hung
      this.silentSince ??= now
      if (now - this.silentSince < START_MS) return 'starting'
      if (!this.d.restartWhenStuck) return 'stuck'
      await this.restart('not answering')
      return 'starting'
    }
    this.silentSince = null
    if (now - this.launchedAt >= START_MS) this.launch()
    return 'starting'
  }

  async restart(why: string): Promise<void> {
    if (!existsSync(this.d.exe)) return
    this.d.logger.log('warn', 'camera.program_restart', { why })
    await (this.d.kill ?? killProcess)()
    this.silentSince = null
    this.launch()
  }

  private launch(): void {
    this.launchedAt = this.now()
    this.d.logger.log('info', 'camera.program_started')
    if (this.d.launch) return this.d.launch()
    switchOn(this.d.settingsFile ?? join(process.env['ProgramData'] ?? 'C:\\ProgramData', 'digiCamControl', 'settings.json'), this.d.settings, this.d.logger)
    const p = spawn(this.d.exe, [], { detached: true, stdio: 'ignore', cwd: win32.dirname(win32.normalize(this.d.exe)) })
    p.on('error', (e) => this.d.logger.log('error', 'camera.program_failed', { error: String(e) }))
    p.unref()
  }
}

/** Turns on single true/false switches in digiCamControl's settings.json; nothing else in the file is touched. */
export function switchOn(file: string, keys: string[], logger: Logger): void {
  try {
    if (!existsSync(file)) {
      // never opened on this PC: it fills in the rest by itself (tried with 2.1.7)
      mkdirSync(dirname(file), { recursive: true })
      return writeFileSync(file, JSON.stringify(Object.fromEntries(keys.map((k) => [k, true]))))
    }
    const text = readFileSync(file, 'utf8')
    const next = keys.reduce((t, k) => t.replace(new RegExp(`("${k}"\\s*:\\s*)false`), '$1true'), text)
    if (next !== text) writeFileSync(file, next)
  } catch (e) {
    logger.log('warn', 'camera.program_settings_failed', { error: String(e) })
  }
}

function processRunning(): Promise<boolean> {
  return new Promise((ok) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq CameraControl.exe', '/FO', 'CSV', '/NH'], { windowsHide: true }, (_e, out) => ok(/CameraControl\.exe/i.test(out ?? '')))
  })
}

function killProcess(): Promise<void> {
  return new Promise((ok) => {
    execFile('taskkill', ['/F', '/IM', 'CameraControl.exe'], { windowsHide: true }, () => setTimeout(ok, 1500)) // Windows frees the camera a moment later
  })
}
