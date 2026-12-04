import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { extname, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import type { FrameState, RemoteInfo, StudioCommand, StudioResult, StudioState } from '../../shared/studio'
import type { Logger } from '../logger'

// DEC-022: the iPad shows one page (choose a frame, print) in Safari over the local Wi-Fi.
// Guests may be on that Wi-Fi too: photos and commands need the pairing cookie, and only `submit` and `preview` exist here.

export interface RemoteDeps {
  port: number
  /** 0.0.0.0 in the app; tests use 127.0.0.1 */
  host?: string
  /** PIN + token survive a restart, so a paired iPad stays connected */
  secretFile: string
  /** built renderer (index.html + assets) */
  webDir: string
  /** dev only: take the page from the Vite server instead of webDir */
  devUrl?: string
  studio: {
    readonly state: StudioState
    subscribe(fn: (s: StudioState) => void): void
    command(cmd: StudioCommand): Promise<StudioResult>
    filePath(kind: string, id: string): string | null
  }
  templatePreview: (id: string) => string | null
  logger: Logger
  now?: () => number
}

const COOKIE = 'studio'
const MAX_BODY = 64 * 1024
const MAX_WRONG_PINS = 5
const LOCK_MS = 60_000
const PING_MS = 15_000
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg'
}
const zip = promisify(gzip)

export class RemoteServer {
  private server: Server | null = null
  private secret: { pin: string; token: string }
  private streams = new Set<ServerResponse>()
  private wrong = new Map<string, { count: number; until: number }>()
  private error: string | null = null
  private ping: ReturnType<typeof setInterval> | null = null
  private readonly now: () => number

  constructor(private d: RemoteDeps) {
    this.now = d.now ?? Date.now
    this.secret = this.loadSecret()
    // only "something changed" is pushed; the iPad then fetches the state once, however many photos just arrived
    d.studio.subscribe(() => this.streams.forEach((s) => s.write('data: changed\n\n')))
  }

  /** A busy port must not stop the event: the PC screen keeps working and shows the reason. */
  async start(): Promise<void> {
    const server = createServer((req, res) => {
      this.handle(req, res).catch((e: unknown) => {
        this.d.logger.log('error', 'remote.request_failed', { path: req.url?.split('?')[0], error: String(e) })
        if (!res.headersSent) res.writeHead(500)
        res.end()
      })
    })
    this.server = server
    await new Promise<void>((done) => {
      server.once('error', (e: NodeJS.ErrnoException) => {
        this.error = e.code === 'EADDRINUSE' ? `พอร์ต ${this.d.port} ถูกโปรแกรมอื่นใช้อยู่ ให้เปลี่ยน studio.port ใน local.json` : String(e)
        this.d.logger.log('error', 'remote.start_failed', { error: String(e) })
        done()
      })
      server.listen(this.d.port, this.d.host ?? '0.0.0.0', () => {
        this.d.logger.log('info', 'remote.started', { port: this.port })
        done()
      })
    })
    this.ping = setInterval(() => this.streams.forEach((s) => s.write(': ping\n\n')), PING_MS)
  }

  stop(): void {
    if (this.ping) clearInterval(this.ping)
    this.dropDevices()
    this.server?.close()
    this.server?.closeAllConnections()
  }

  get port(): number {
    const a = this.server?.address()
    return a && typeof a === 'object' ? a.port : this.d.port
  }

  /** Shown on the PC only — never sent over the network. */
  get info(): RemoteInfo {
    return { urls: lanAddresses().map((ip) => `http://${ip}:${this.port}`), pin: this.secret.pin, devices: this.streams.size, error: this.error }
  }

  /** New PIN + token: every iPad has to pair again (lost iPad, a guest saw the PIN). */
  resetPairing(): void {
    this.secret = newSecret()
    this.saveSecret()
    this.dropDevices()
    this.d.logger.log('info', 'remote.pairing_reset')
  }

  private dropDevices(): void {
    for (const s of this.streams) s.end()
    this.streams.clear()
  }

  // ------------------------------------------------------------------------------------------ requests

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x')
    const path = url.pathname
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (!this.hostAllowed(req)) return end(res, 400)

    if (path === '/api/pair' && req.method === 'POST') return this.pair(req, res)
    if (path.startsWith('/api/') || path.startsWith('/media/')) {
      if (!this.authorized(req)) return json(res, 401, { error: 'not paired' })
      if (path === '/api/state' && req.method === 'GET') return this.sendState(res)
      if (path === '/api/events' && req.method === 'GET') return this.openStream(req, res)
      if (path === '/api/command' && req.method === 'POST') {
        const cmd = await readJson(req)
        if (cmd?.['type'] !== 'submit' && cmd?.['type'] !== 'preview') return json(res, 403, { ok: false, error: 'iPad ทำคำสั่งนี้ไม่ได้' })
        return json(res, 200, await this.d.studio.command(cmd as unknown as StudioCommand))
      }
      const m = /^\/media\/(thumb|template)\/([A-Za-z0-9._-]+)\.(?:jpg|png)$/.exec(path)
      if (m && req.method === 'GET') {
        const file = m[1] === 'template' ? this.d.templatePreview(m[2]!) : this.d.studio.filePath('thumb', m[2]!)
        return file ? sendFile(res, file, 'private, max-age=3600') : end(res, 404)
      }
      return end(res, 404)
    }
    if (req.method !== 'GET') return end(res, 405)
    if (this.d.devUrl) {
      const r = await fetch(new URL(url.pathname + url.search, this.d.devUrl))
      res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') ?? 'text/plain' })
      res.end(Buffer.from(await r.arrayBuffer()))
      return
    }
    const root = resolve(this.d.webDir)
    const file = resolve(root, `.${path === '/' ? '/index.html' : path}`)
    return file.startsWith(root + sep) ? sendFile(res, file, 'no-cache') : end(res, 404)
  }

  private async sendState(res: ServerResponse): Promise<void> {
    const { eventId, eventName, currentQueue, lastQueue, frames, templates, photos, jobs, maxCopies, looks, edit } = this.d.studio.state
    const state: FrameState = { eventId, eventName, currentQueue, lastQueue, frames, templates, photos, jobs, maxCopies, looks, edit }
    const body = await zip(JSON.stringify(state), { level: 1 })
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store' })
    res.end(body)
  }

  private openStream(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
    res.write('retry: 1000\ndata: changed\n\n')
    this.streams.add(res)
    req.on('close', () => this.streams.delete(res))
  }

  private async pair(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const ip = req.socket.remoteAddress ?? '?'
    const locked = this.wrong.get(ip)
    if (locked && locked.count >= MAX_WRONG_PINS) {
      if (this.now() < locked.until) return json(res, 429, { error: 'ใส่ PIN ผิดหลายครั้ง รอ 1 นาที' })
      this.wrong.delete(ip)
    }
    const pin = (await readJson(req))?.['pin']
    if (typeof pin !== 'string' || !same(pin, this.secret.pin)) {
      const count = (this.wrong.get(ip)?.count ?? 0) + 1
      this.wrong.set(ip, { count, until: this.now() + LOCK_MS })
      this.d.logger.log('warn', 'remote.wrong_pin', { count })
      return json(res, 403, { error: 'PIN ไม่ถูกต้อง' })
    }
    this.wrong.delete(ip)
    this.d.logger.log('info', 'remote.paired')
    res.setHeader('Set-Cookie', `${COOKIE}=${this.secret.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`)
    return json(res, 200, { ok: true })
  }

  private authorized(req: IncomingMessage): boolean {
    const pairs = (req.headers.cookie ?? '').split(';').map((x) => x.trim().split('='))
    return same(pairs.find(([k]) => k === COOKIE)?.[1] ?? '', this.secret.token)
  }

  /** Plain addresses only: a website whose name points at this PC (DNS rebinding) or a foreign page is refused. */
  private hostAllowed(req: IncomingMessage): boolean {
    const host = req.headers.host ?? ''
    if (!/^(\d{1,3}(\.\d{1,3}){3}|localhost)(:\d+)?$/.test(host)) return false
    return !req.headers.origin || req.headers.origin === `http://${host}`
  }

  private loadSecret(): { pin: string; token: string } {
    try {
      const s = JSON.parse(readFileSync(this.d.secretFile, 'utf8')) as { pin?: string; token?: string }
      if (/^\d{6}$/.test(s.pin ?? '') && /^[0-9a-f]{64}$/.test(s.token ?? '')) return { pin: s.pin!, token: s.token! }
    } catch {
      // first start
    }
    this.secret = newSecret()
    this.saveSecret()
    return this.secret
  }

  private saveSecret(): void {
    try {
      writeFileSync(this.d.secretFile, JSON.stringify(this.secret))
    } catch (e) {
      this.d.logger.log('warn', 'remote.secret_not_saved', { error: String(e) })
    }
  }
}

const newSecret = () => ({ pin: String(randomInt(0, 1_000_000)).padStart(6, '0'), token: randomBytes(32).toString('hex') })

function same(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function end(res: ServerResponse, status: number): void {
  res.writeHead(status)
  res.end()
}

function json(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

async function sendFile(res: ServerResponse, file: string, cache: string): Promise<void> {
  const bytes = await readFile(file).catch(() => null)
  if (!bytes) return end(res, 404)
  res.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': cache })
  res.end(bytes)
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return null
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length
    if (size > MAX_BODY) return null
    chunks.push(c)
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** This PC's addresses on the local network; virtual adapters (VPN, VM) last. */
function lanAddresses(): string[] {
  const virtual = /virtual|vethernet|vmware|vbox|hyper-v|tailscale|zerotier|vpn|tap|wsl/i
  return Object.entries(networkInterfaces())
    .flatMap(([name, list]) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => ({ name, ip: a.address })))
    .filter((a) => !a.ip.startsWith('169.254.'))
    .sort((a, b) => Number(virtual.test(a.name)) - Number(virtual.test(b.name)))
    .map((a) => a.ip)
}
