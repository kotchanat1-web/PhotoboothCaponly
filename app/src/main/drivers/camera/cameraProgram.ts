import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline'
import type { Logger } from '../../logger'
import { START_MS } from './digicamProgram'

// DEC-027: our own camera program (app/camera/PhotoboothCamera.cs), so digiCamControl need not be installed or open.
// This side starts it, talks to it over stdin/stdout and starts a new one whenever it dies or hangs.

export interface CameraProgramOptions {
  /** PhotoboothCamera.exe */
  exe: string
  /** save every photo here (Event mode); absent = photos only go where capture() asks (booth) */
  folder?: string
  logger: Logger
  onEvent?: (e: CameraEvent) => void
  /** test hooks */
  env?: Record<string, string>
  pollMs?: number
  answerMs?: number
  restartMs?: number
  noCameraRestartMs?: number
  transferMaxSec?: number
}

export interface CameraEvent {
  event: 'ready' | 'receiving' | 'photo' | 'photo_failed' | 'raw_skipped' | 'log'
  file?: string
  name?: string
  error?: string
  level?: 'info' | 'error'
  message?: string
}

export interface CameraReport {
  /** null = no camera */
  name: string | null
  battery?: number
  /** enabled false = the camera's mode does not let us set it now (DEC-039) */
  exposure?: Record<string, { value: string; values: string[]; enabled?: boolean }>
  /** exposure mode on the camera's dial, e.g. "M", "A", "P" (DEC-039) */
  mode?: string
  /** how long the current photo has been on its way */
  transferSec: number
  /** another camera program that is open and may be holding the camera */
  otherProgram?: string | null
}

export type ProgramState = 'not_installed' | 'starting' | 'running'

interface Waiting {
  ok: (v: unknown) => void
  fail: (e: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export class CameraProgram {
  private child: ChildProcessWithoutNullStreams | null = null
  private waiting = new Map<number, Waiting>()
  private nextId = 1
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = true
  private failures = 0
  private ready = false
  private noCameraSince: number | null = null
  private report_: CameraReport | null = null
  /** the photo on its way; lost with the program if that ends now */
  private receiving: string | null = null
  private listeners = new Set<() => void>()

  constructor(private o: CameraProgramOptions) {}

  get state(): ProgramState {
    return this.report_ ? 'running' : existsSync(this.o.exe) ? 'starting' : 'not_installed'
  }

  /** the last look at the camera (every pollMs); null while the program is starting */
  get report(): CameraReport | null {
    return this.report_
  }

  /** called after every look and whenever the program goes away */
  subscribe(f: () => void): void {
    this.listeners.add(f)
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    this.launch()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    const c = this.child
    this.child = null
    // it finishes the photo it is receiving, lets go of the camera and ends by itself
    c?.stdin.end()
    this.failAll('the camera program was closed')
  }

  /** A new program, for a camera that misbehaves. */
  restart(why: string): void {
    if (this.stopped) return
    this.o.logger.log('warn', 'camera.program_restart', { why })
    const c = this.child
    this.child = null
    c?.kill()
    this.gone()
    this.again(this.o.restartMs ?? 1500) // Windows frees the camera a moment later
  }

  request<T = null>(cmd: string, params: Record<string, unknown> = {}, timeoutMs = this.o.answerMs ?? 8000): Promise<T> {
    const child = this.child
    if (!child) return Promise.reject(new Error('the camera program is not running'))
    const id = this.nextId++
    return new Promise<T>((ok, fail) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        fail(new NoAnswer(`the camera program did not answer (${cmd})`))
      }, timeoutMs)
      this.waiting.set(id, { ok: ok as (v: unknown) => void, fail, timer })
      child.stdin.write(`${JSON.stringify({ id, cmd, ...params })}\n`)
    })
  }

  /** One look at the camera, also used right after something changed. */
  async look(): Promise<CameraReport | null> {
    const child = this.child
    try {
      const r = await this.request<CameraReport>('status')
      if (child !== this.child) return this.report_
      this.report_ = r
      this.failures = 0
    } catch (e) {
      // still starting: the timer in launch() decides
      if (child && child === this.child && this.ready) this.restart(text(e))
      return this.report_
    }
    if (this.report_.transferSec > (this.o.transferMaxSec ?? 60)) this.restart('a photo has been on its way for too long')
    else if (this.report_.name !== null) this.noCameraSince = null
    else {
      // the library sometimes misses a camera that came back; a new program finds it
      this.noCameraSince ??= Date.now()
      if (Date.now() - this.noCameraSince >= (this.o.noCameraRestartMs ?? 60_000)) {
        this.noCameraSince = null
        this.restart('no camera')
      }
    }
    this.tell()
    return this.report_
  }

  // ------------------------------------------------------------------------------------------

  private launch(): void {
    if (this.stopped) return
    if (!existsSync(this.o.exe)) {
      this.tell()
      return this.again(10_000)
    }
    const child = spawn(this.o.exe, this.o.folder ? ['--folder', this.o.folder] : [], {
      cwd: dirname(this.o.exe),
      windowsHide: true,
      ...(this.o.env ? { env: { ...process.env, ...this.o.env } } : {})
    })
    this.child = child
    this.ready = false
    this.o.logger.log('info', 'camera.program_started')
    const ended = (why: string) => {
      if (child !== this.child) return
      this.child = null
      this.o.logger.log('error', 'camera.program_ended', { why })
      this.gone()
      // a program that cannot run at all must not be started a hundred times a minute
      this.again(Math.min(30_000, (this.o.restartMs ?? 1500) * 2 ** this.failures++))
    }
    child.on('error', (e) => ended(text(e)))
    child.on('exit', (code) => ended(`exit code ${code}`))
    child.stdin.on('error', () => undefined) // 'exit' tells the story
    child.stderr.resume()
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (child === this.child) this.read(line)
    })
    // it says "ready" once it has looked for cameras, which can take a while
    this.timer = setTimeout(() => this.restart('did not start'), START_MS)
  }

  private poll(child: ChildProcessWithoutNullStreams, ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      void this.look().finally(() => {
        if (child === this.child && !this.stopped) this.poll(child, this.o.pollMs ?? 2000)
      })
    }, ms)
  }

  private again(ms: number): void {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.launch(), ms)
  }

  private gone(): void {
    this.report_ = null
    this.failAll('the camera program stopped')
    if (this.receiving !== null) this.event({ event: 'photo_failed', name: this.receiving, error: 'the camera program stopped' })
    this.tell()
  }

  private failAll(why: string): void {
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer)
      w.fail(new Error(why))
    }
    this.waiting.clear()
  }

  private tell(): void {
    for (const f of this.listeners) f()
  }

  private read(line: string): void {
    let m: { id?: number; ok?: boolean; result?: unknown; error?: string } & Partial<CameraEvent>
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    if (m.event) return this.event(m as CameraEvent)
    const w = this.waiting.get(m.id ?? -1)
    if (!w) return
    this.waiting.delete(m.id!)
    clearTimeout(w.timer)
    if (m.ok) w.ok(m.result)
    else w.fail(new Error(m.error ?? 'error'))
  }

  private event(e: CameraEvent): void {
    if (e.event === 'log') this.o.logger.log(e.level === 'error' ? 'warn' : 'info', 'camera.program', { message: e.message })
    else if (e.event === 'ready' && this.child) {
      this.ready = true
      this.poll(this.child, 0)
    } else if (e.event === 'receiving') this.receiving = e.name ?? '?'
    else if (e.event === 'photo' || e.event === 'photo_failed') this.receiving = null
    if (e.event === 'photo_failed') this.o.logger.log('error', 'camera.photo_failed', { name: e.name, error: e.error })
    this.o.onEvent?.(e)
  }
}

export class NoAnswer extends Error {}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e))
