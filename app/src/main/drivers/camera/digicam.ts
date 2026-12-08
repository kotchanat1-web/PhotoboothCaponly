import { readdir, rename, stat } from 'node:fs/promises'
import { connect } from 'node:net'
import { basename, dirname, extname, join } from 'node:path'
import type { Logger } from '../../logger'
import { START_MS, type DigicamProgram } from './digicamProgram'
import type { CameraDriver, CameraStatus } from './index'

/**
 * Camera exposure settings sent to digiCamControl (CAM-1). Empty string = leave the camera as it is.
 * Value strings must match what the camera offers — list them with
 *   http://127.0.0.1:5513/?slc=list&param1=shutterspeed&param2=   (also aperture / iso / whitebalance)
 */
export interface DigicamExposure {
  shutterspeed: string
  aperture: string
  iso: string
  whitebalance: string
}

export interface DigicamOptions {
  /** digiCamControl web server, e.g. http://127.0.0.1:5513 (Settings → Webserver) */
  baseUrl: string
  exposure: DigicamExposure
  /** how long to wait for the photo file to appear after the capture command */
  captureTimeoutMs: number
  /** keeps digiCamControl running on an unattended booth (DEC-026); absent = it is opened by hand */
  program?: DigicamProgram
  logger?: Logger
  now?: () => number
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
}

export const EXPOSURE_KEYS = ['shutterspeed', 'aperture', 'iso', 'whitebalance'] as const

/** File poll interval while waiting for digiCamControl to save the photo. */
const POLL_MS = 200
/** Per-request timeout for the web server (capture itself waits up to 30 s inside digiCamControl). */
const REQUEST_MS = 5000
const CAPTURE_REQUEST_MS = 40_000
const WATCH_MS = 5000
/** digiCamControl sometimes does not see a camera that came back; a restart does */
const NO_CAMERA_RESTART_MS = 60_000
const NO_CAMERA_RESTART_EVERY_MS = 300_000

/**
 * DSLR through digiCamControl (free, Windows) — DEC-016.
 * Talks to its built-in web server ("slc" single-command API, verified from digiCamControl source
 * WebServerModule.cs / CommandLineProcessor.cs, master branch):
 *  - GET /?slc=<cmd>&param1=<a>&param2=<b>  → plain text: the value, one list item per line, "OK", or an error message
 *  - capture with a full path sets the session folder + file name (extension is added by digiCamControl)
 *  - GET /liveview.jpg → current live view frame (after ?CMD=LiveViewWnd_Show)
 */
export class DigicamCamera implements CameraDriver {
  readonly id = 'digicam'
  readonly liveViewSource = 'digicam' as const
  private readonly fetch: typeof fetch
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  private noCameraSince: number | null = null
  private restartedAt = -Infinity
  private recovering = false
  /** what the background check saw last; null = ready */
  private problem_: string | null = 'ยังไม่ได้ตรวจกล้อง'

  constructor(readonly opts: DigicamOptions) {
    this.fetch = opts.fetch ?? dccFetch
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.now = opts.now ?? Date.now
  }

  /** for the status report to staff (ADM-4) */
  get problem(): string | null {
    return this.problem_
  }

  /** Background watch: the program is repaired before the next customer comes, not while one is waiting. */
  watch(): void {
    const loop = async () => {
      await this.check()
      if (!this.stopped) this.timer = setTimeout(() => void loop(), WATCH_MS)
    }
    void loop()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
  }

  /** One look; public so tests can drive it. */
  async check(): Promise<void> {
    if (this.recovering) return
    const program = this.opts.program
    let reply: string
    try {
      reply = await this.slc('get', 'shutterspeed')
      program?.answered()
    } catch {
      this.noCameraSince = null
      const state = (await program?.notAnswering()) ?? 'stuck'
      return this.setProblem(
        state === 'not_installed' ? 'ไม่พบโปรแกรม digiCamControl ในเครื่อง' : state === 'starting' ? 'กำลังเปิด digiCamControl' : 'digiCamControl ไม่ตอบ'
      )
    }
    if (looksLikeShutter(reply)) {
      this.noCameraSince = null
      return this.setProblem(null)
    }
    const now = this.now()
    this.noCameraSince ??= now
    this.setProblem('digiCamControl ไม่เห็นกล้อง ตรวจไฟและสาย USB ของกล้อง')
    if (program && now - this.noCameraSince >= NO_CAMERA_RESTART_MS && now - this.restartedAt >= NO_CAMERA_RESTART_EVERY_MS) {
      this.restartedAt = now
      this.noCameraSince = null
      await program.restart('no camera')
    }
  }

  private setProblem(p: string | null): void {
    if (p !== this.problem_) this.opts.logger?.log(p ? 'warn' : 'info', 'camera.watch', { problem: p })
    this.problem_ = p
  }

  /** A paid customer is waiting: restart digiCamControl now and wait until the camera answers again. */
  async recover(): Promise<CameraStatus> {
    if (!this.opts.program) return this.detect()
    this.recovering = true
    try {
      await this.opts.program.restart('shot failed')
      const until = this.now() + START_MS
      for (;;) {
        await this.sleep(1000)
        const status = await this.detect()
        if (status.ready || this.now() >= until) return status
      }
    } finally {
      this.recovering = false
    }
  }

  /** DEC-036: open live view now (an event shows it to the guests all the time, not only during a round) */
  async showLiveView(): Promise<void> {
    await this.fetch(`${this.base()}/?CMD=LiveViewWnd_Show`, { signal: AbortSignal.timeout(REQUEST_MS) }).catch(() => undefined)
  }

  get liveViewUrl(): string {
    return `${this.base()}/liveview.jpg`
  }

  /** Send one slc command; returns the trimmed text body. */
  async slc(cmd: string, param1 = '', param2 = '', timeoutMs = REQUEST_MS): Promise<string> {
    const q = new URLSearchParams({ slc: cmd, param1, param2 })
    const res = await this.fetch(`${this.base()}/?${q.toString()}`, { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) throw new Error(`digiCamControl HTTP ${res.status}`)
    return (await res.text()).trim()
  }

  /** Allowed values for an exposure setting (one per line in the web response). */
  async list(name: (typeof EXPOSURE_KEYS)[number]): Promise<string[]> {
    const body = await this.slc('list', name)
    return body.split(/\r?\n/).map((v) => v.trim()).filter((v) => v && v !== 'OK')
  }

  async detect(): Promise<CameraStatus> {
    let current: string
    try {
      current = await this.slc('get', 'shutterspeed')
    } catch (e) {
      return {
        ready: false,
        error: `digiCamControl web server not reachable at ${this.base()} — open digiCamControl and enable Settings → Webserver (+ "Allow interaction via web server") (${errText(e)})`
      }
    }
    // with a camera the reply is a shutter value ("1/125", "30s", "Bulb"); without one it is "OK" (null) or an error text
    if (!looksLikeShutter(current)) return { ready: false, error: `no camera in digiCamControl (reply: "${current.slice(0, 80)}")` }

    for (const key of EXPOSURE_KEYS) {
      const value = this.opts.exposure[key]?.trim()
      if (!value) continue
      const reply = await this.slc('set', key, value).catch((e: unknown) => errText(e))
      if (reply !== 'OK') {
        const allowed = await this.list(key).catch(() => [] as string[])
        return {
          ready: false,
          error: `set ${key} "${value}" failed: ${reply}${allowed.length ? ` — allowed: ${allowed.join(', ')}` : ''}`
        }
      }
    }

    const exposure: Record<string, string> = {}
    for (const key of EXPOSURE_KEYS) exposure[key] = await this.slc('get', key).catch(() => '?')

    // live view must be started explicitly; failure here does not block shooting
    await this.fetch(`${this.base()}/?CMD=LiveViewWnd_Show`, { signal: AbortSignal.timeout(REQUEST_MS) }).catch(() => undefined)
    return { ready: true, model: 'digiCamControl', exposure }
  }

  /** DEC-039: what each exposure setting is now and may be (a setting the camera does not offer now is left out) */
  async settings(): Promise<{ values: Record<string, { value: string; values: string[] }>; mode?: string }> {
    const out: Record<string, { value: string; values: string[] }> = {}
    for (const key of EXPOSURE_KEYS) {
      const values = await this.list(key).catch(() => [] as string[])
      const value = (await this.slc('get', key).catch(() => '')).trim()
      if (values.length && value) out[key] = { value, values }
    }
    return { values: out }
  }

  async setSetting(key: string, value: string): Promise<void> {
    const reply = await this.slc('set', key, value)
    if (reply !== 'OK') throw new Error(reply)
    keepChoice(this.opts, key, value)
  }

  /** CAM-4: shoot on the DSLR, wait for digiCamControl to save the JPEG, move it to destPath. */
  async capture(destPath: string): Promise<void> {
    const dir = dirname(destPath)
    const stem = `${basename(destPath, extname(destPath))}-dcc-${Date.now()}`
    const reply = await this.slc('capture', join(dir, stem), '', CAPTURE_REQUEST_MS)
    if (/invalid status/i.test(reply)) {
      // DEC-038: a Nikon (seen on the D7100) refuses this while live view is on, which an event keeps on all the
      // time. digiCamControl's live view shutter works, but takes no file name: point its folder and name there.
      for (const [key, value] of [['session.folder', dir], ['session.filenametemplate', stem]] as const) {
        const set = await this.slc('set', key, value)
        if (set !== 'OK') throw new Error(`digiCamControl capture failed: ${reply} (set ${key}: ${set})`)
      }
      await this.fetch(`${this.base()}/?CMD=LiveView_Capture`, { signal: AbortSignal.timeout(CAPTURE_REQUEST_MS) })
    } else if (reply !== 'OK') throw new Error(`digiCamControl capture failed: ${reply}`)

    const until = Date.now() + this.opts.captureTimeoutMs
    let lastSize = -1
    while (Date.now() < until) {
      const files = (await readdir(dir)).filter((f) => f.startsWith(stem))
      const jpg = files.find((f) => /\.jpe?g$/i.test(f))
      if (jpg) {
        // the file is complete when its size stops changing between two polls
        const size = (await stat(join(dir, jpg))).size
        if (size > 0 && size === lastSize) {
          await rename(join(dir, jpg), destPath)
          return
        }
        lastSize = size
      } else if (files.length > 0) {
        throw new Error(`camera saved ${files.join(', ')} — set image quality to JPEG on the camera`)
      }
      await this.sleep(POLL_MS)
    }
    throw new Error(`photo file did not appear within ${this.opts.captureTimeoutMs} ms`)
  }

  private base(): string {
    return this.opts.baseUrl.replace(/\/+$/, '')
  }
}

/**
 * digiCamControl 2.1.7 answers every command with the Content-Length header twice, which fetch and node:http
 * refuse as a broken answer (seen with the real program, ISS-009). So: one GET, read by hand.
 */
export const dccFetch = ((input: string, init?: { signal?: AbortSignal }) =>
  new Promise<Response>((ok, fail) => {
    const u = new URL(input)
    let got = Buffer.alloc(0)
    const s = connect(Number(u.port || 80), u.hostname)
    const end = (e: unknown) => {
      init?.signal?.removeEventListener('abort', onAbort)
      s.destroy()
      fail(e instanceof Error ? e : new Error(String(e)))
    }
    const onAbort = () => end(new Error('digiCamControl does not answer'))
    if (init?.signal?.aborted) return onAbort()
    init?.signal?.addEventListener('abort', onAbort)
    s.on('connect', () => s.write(`GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\nConnection: close\r\n\r\n`))
    s.on('data', (d) => {
      got = Buffer.concat([got, Buffer.from(d)])
      const head = got.indexOf('\r\n\r\n')
      if (head < 0) return
      const text = got.toString('latin1', 0, head)
      const status = Number(/^HTTP\/1\.\d (\d{3})/.exec(text)?.[1])
      const length = Number(/^content-length: *(\d+)/im.exec(text)?.[1])
      if (!(status >= 200 && status <= 599) || Number.isNaN(length)) return end('unexpected answer from digiCamControl')
      // it keeps the connection open, so the length says when the answer is complete
      if (got.length < head + 4 + length) return
      init?.signal?.removeEventListener('abort', onAbort)
      s.destroy()
      ok(new Response(status === 204 || status === 304 ? null : new Uint8Array(got.subarray(head + 4, head + 4 + length)), { status }))
    })
    s.on('error', end)
    s.on('close', () => end('digiCamControl closed the connection'))
  })) as unknown as typeof fetch

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** "1/125", "1/4000", "0.5", "30s", "30\"", "Bulb" */
export function looksLikeShutter(v: string): boolean {
  return /^(bulb|\d+(\.\d+)?(\/\d+)?\s*(s|")?)$/i.test(v.trim())
}

/** DEC-039: a value set in local.json is put back on the camera every round: make it the one just chosen */
export function keepChoice(o: { exposure: DigicamExposure }, key: string, value: string): void {
  const k = key as keyof DigicamExposure
  if (o.exposure[k]?.trim()) o.exposure = { ...o.exposure, [k]: value }
}
