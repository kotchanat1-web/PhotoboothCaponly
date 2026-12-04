import { connect } from 'node:net'
import { win32 } from 'node:path'
import { EXPOSURE, type CameraInfo, type ExposureKey } from '../../shared/studio'
import { DigicamProgram } from '../drivers/camera/digicamProgram'
import type { Logger } from '../logger'

// DEC-024: digiCamControl talks to the camera, this program runs it in the background.
// Commands go over its own named pipe (the one CameraControlRemoteCmd.exe uses; checked against PipeServerT.cs and
// CommandLineProcessor.cs on GitHub, master branch). Photos still arrive through the camera folder (ingest.ts),
// so if anything here fails, shooting with digiCamControl or any other camera program keeps working.

export interface TetherDeps {
  /** CameraControl.exe; empty = the camera is handled by another program */
  exe: string
  /** where photos must be saved = studio.inputDir */
  folder: string
  logger: Logger
  /** test hooks */
  pipe?: string
  settingsFile?: string
  isRunning?: () => Promise<boolean>
  launch?: () => void
  pollMs?: number
  now?: () => number
}

const PIPE = '\\\\.\\pipe\\DCCPipe'
const REPLY_MS = 8000
const DETAILS_EVERY = 4

export class Tether {
  private info_: CameraInfo
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  private ticks = 0
  /** the pipe serves one caller at a time */
  private line: Promise<unknown> = Promise.resolve()
  private readonly folder: string
  private readonly program: DigicamProgram

  constructor(private d: TetherDeps) {
    this.folder = win32.normalize(d.folder)
    this.program = new DigicamProgram({ ...d, settings: ['StartMinimized'] })
    this.info_ = { state: d.exe === '' ? 'off' : 'starting', name: null, exposure: {}, lost: false, error: null }
  }

  get info(): CameraInfo {
    return this.info_
  }

  start(): void {
    if (this.d.exe === '') return
    const loop = async () => {
      await this.check()
      if (!this.stopped) this.timer = setTimeout(() => void loop(), this.d.pollMs ?? 4000)
    }
    void loop()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    // digiCamControl stays open on purpose: it may still be receiving the last photos
  }

  /** One look at the camera; public so tests can drive it. */
  async check(): Promise<void> {
    let cameras: unknown
    try {
      cameras = await this.command('list cameras')
      this.program.answered()
    } catch (e) {
      if (!(e instanceof Refused)) return this.update({ state: await this.program.notAnswering(), name: null, exposure: {} })
      this.program.answered()
      return this.update({ state: 'no_camera', name: null, exposure: {} })
    }
    if (!Array.isArray(cameras) || cameras.length === 0) return this.update({ state: 'no_camera', name: null, exposure: {} })

    try {
      const first = this.info_.state !== 'ready'
      if (first || this.ticks++ % DETAILS_EVERY === 0) {
        await this.ensureSettings()
        const name = await this.command('get property.devicename').catch(() => null)
        this.update({ state: 'ready', name: typeof name === 'string' && name ? name : 'กล้อง', exposure: await this.readExposure(), error: null })
      }
    } catch (e) {
      // the camera is there but digiCamControl refuses → staff must know, the folder may be wrong
      this.update({ state: 'ready', error: `ตั้งค่า digiCamControl ไม่ได้: ${text(e)}` })
    }
  }

  async setExposure(key: ExposureKey, value: string): Promise<string | null> {
    const choice = this.info_.exposure[key]
    if (!choice?.values.includes(value)) return 'กล้องไม่มีค่านี้'
    try {
      await this.command(`set ${key} ${value}`)
      this.d.logger.log('info', 'camera.exposure_set', { key, value })
      this.update({ exposure: await this.readExposure() })
      return null
    } catch (e) {
      return text(e)
    }
  }

  /** Press the shutter from the PC. The photo arrives like any other; the answer only says the order was accepted. */
  async shoot(): Promise<string | null> {
    try {
      await this.send(':;command:capture;')
      return null
    } catch (e) {
      return text(e)
    }
  }

  // ------------------------------------------------------------------------------------------ camera settings

  /** Saves photos where this program looks for them, JPEG only (a RAW file would just slow the cable down). */
  private async ensureSettings(): Promise<void> {
    const session = new Map(
      ((await this.command('list session')) as string[]).map((l): [string, string] => {
        const i = l.indexOf('=')
        return [l.slice(0, i), l.slice(i + 1)]
      })
    )
    const want: [string, string][] = [
      ['session.folder', this.folder],
      ['session.downloadonlyjpg', 'True'],
      ['session.downloadthumbonly', 'False'],
      ['session.deletefileaftertransfer', 'False'],
      ['session.asksavepath', 'False']
    ]
    for (const [key, value] of want) {
      const now = session.get(key)
      if (now === undefined || now.toLowerCase() === value.toLowerCase()) continue
      await this.command(`set ${key} ${value}`)
      this.d.logger.log('info', 'camera.setting_fixed', { key, from: now, to: value })
    }
    if ((await this.command('get transfer')) !== 'Save to PC and camera') {
      await this.command('set transfer Save_to_PC_and_camera')
      this.d.logger.log('info', 'camera.setting_fixed', { key: 'transfer' })
    }
  }

  private async readExposure(): Promise<CameraInfo['exposure']> {
    const out: CameraInfo['exposure'] = {}
    for (const key of EXPOSURE) {
      try {
        const values = await this.command(`list ${key}`)
        const value = await this.command(`get ${key}`)
        if (Array.isArray(values) && values.length && typeof value === 'string') out[key] = { value, values: values.map(String) }
      } catch {
        // this camera or its current mode does not offer it
      }
    }
    return out
  }

  private update(change: Partial<CameraInfo>): void {
    const before = this.info_
    const next = { ...before, ...change }
    if (next.state !== 'ready') next.error = null
    next.lost = next.state === 'ready' ? false : before.lost || before.state === 'ready'
    if (next.state !== before.state) {
      this.d.logger.log(next.lost ? 'error' : 'info', 'camera.state', { state: next.state, name: next.name ?? before.name })
      this.ticks = 1
    }
    this.info_ = next
  }

  // ------------------------------------------------------------------------------------------ pipe

  /** One digiCamControl command; returns its (JSON) answer. */
  private command(cmd: string): Promise<unknown> {
    if (/[;\r\n]/.test(cmd)) return Promise.reject(new Refused('ชื่อโฟลเดอร์ห้ามมีเครื่องหมาย ;'))
    return this.send(`:;command:dcc;param:${cmd}`)
  }

  private send(message: string): Promise<unknown> {
    const run = this.line.then(async () => {
      // the pipe is closed and reopened after every answer, so it is missing for a moment
      for (let i = 0; ; i++) {
        try {
          return parseReply(await exchange(this.d.pipe ?? PIPE, message))
        } catch (e) {
          if (e instanceof Refused || (e as { code?: string }).code === 'ETIMEDOUT' || i >= 4) throw e
          await new Promise((r) => setTimeout(r, 60))
        }
      }
    })
    this.line = run.catch(() => undefined)
    return run
  }
}

/** digiCamControl answered, but with an error. */
export class Refused extends Error {}

/** ":;response:<json>;" or ":;response:error;message:<text>" */
export function parseReply(raw: string): unknown {
  const s = raw.trim()
  const bad = /^:;response:error;(?:message:)?([\s\S]*)$/.exec(s)
  if (bad) throw new Refused(bad[1] || 'error')
  const ok = /^:;response:([\s\S]*?);?$/.exec(s)
  if (!ok) throw new Refused(`unexpected answer: ${s.slice(0, 80)}`)
  if (ok[1] === 'ok') return null
  try {
    return JSON.parse(ok[1]!)
  } catch {
    throw new Refused(`unexpected answer: ${s.slice(0, 80)}`)
  }
}

function exchange(pipe: string, message: string): Promise<string> {
  return new Promise((ok, fail) => {
    let out = ''
    const s = connect(pipe)
    s.setEncoding('utf8')
    s.setTimeout(REPLY_MS, () => s.destroy(Object.assign(new Error('digiCamControl does not answer'), { code: 'ETIMEDOUT' })))
    s.on('connect', () => s.write(`${message}\r\n`))
    s.on('data', (d: string) => (out += d))
    s.on('error', (e) => (out ? ok(out) : fail(e)))
    s.on('close', () => (out ? ok(out) : fail(new Error('digiCamControl closed the connection'))))
  })
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e))
