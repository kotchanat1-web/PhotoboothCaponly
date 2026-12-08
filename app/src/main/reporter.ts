import type { Logger, LogLevel } from './logger'

export const REPORT_MS = 60_000
const REQUEST_MS = 10_000
const MAX_INCIDENTS = 20

export interface ReporterOptions {
  baseUrl: string
  boothId: string
  boothKey: string
  version: string
  state: () => string
  /** one entry per device; null = fine. Codes end up in the server's database: A-Z and _ only */
  checks: Record<string, () => Promise<string | null>>
  /** DEC-047: numbers about this computer for the back office (CPU %, free memory, free disk) */
  metrics?: () => Promise<Record<string, number>>
  logger: Logger
  fetch?: typeof fetch
}

/**
 * Tells the server every minute how this booth is doing (ADM-4, DEC-026). The server messages staff, so it also
 * notices a booth without power or internet. Never throws and never holds up a customer.
 */
export class Reporter {
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  private failing = new Set<string>()
  private problems: Record<string, string> = {}
  /** one request at a time, so an incident is not sent twice */
  private line: Promise<void> = Promise.resolve()
  private incidents: string[] = []
  private reachable = true
  private metrics: Record<string, number> | null = null

  constructor(private d: ReporterOptions) {}

  start(): void {
    const loop = async () => {
      await this.report()
      if (!this.stopped) this.timer = setTimeout(() => void loop(), REPORT_MS)
    }
    void loop()
  }

  /** Something staff must act on even if it is over, e.g. a paid session that failed. */
  incident(text: string): void {
    this.incidents = [...this.incidents, text].slice(-MAX_INCIDENTS)
    if (!this.stopped) void this.send()
  }

  async report(): Promise<void> {
    const problems: Record<string, string> = {}
    await Promise.all(
      Object.entries(this.d.checks).map(async ([code, check]) => {
        const p = await check().catch((e: unknown) => String(e))
        // told only when it is still there a minute later: a program restart is not worth a message
        if (p === null) this.failing.delete(code)
        else if (this.failing.has(code)) problems[code] = p
        else this.failing.add(code)
      })
    )
    this.problems = problems
    this.metrics = (await this.d.metrics?.().catch(() => null)) ?? null
    await this.send()
  }

  private send(closed = false): Promise<void> {
    this.line = this.line.then(() => this.post(closed))
    return this.line
  }

  private async post(closed: boolean): Promise<void> {
    const incidents = this.incidents
    try {
      const res = await (this.d.fetch ?? fetch)(`${this.d.baseUrl.replace(/\/+$/, '')}/v1/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.d.boothId}.${this.d.boothKey}` },
        body: JSON.stringify({ version: this.d.version, state: this.d.state(), incidents, problems: this.problems, closed, ...(this.metrics ? { metrics: this.metrics } : {}) }),
        signal: AbortSignal.timeout(closed ? 2000 : REQUEST_MS)
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      this.incidents = this.incidents.filter((i) => !incidents.includes(i))
      this.reached(true)
    } catch (e) {
      this.reached(false, e instanceof Error ? e.message : String(e))
    }
  }

  private reached(ok: boolean, error?: string): void {
    if (ok !== this.reachable) this.d.logger.log(ok ? 'info' : 'warn', 'report.server', { ok, error })
    this.reachable = ok
  }

  /** The program is being closed on purpose: silence from now on is normal. */
  async close(): Promise<void> {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.problems = {}
    await Promise.race([this.send(true), new Promise((r) => setTimeout(r, 3000))])
  }
}

/** Watches the log for paid sessions that went wrong (BR-02), so the state machine does not need to know about reporting. */
export class WatchedLogger implements Logger {
  onPaidFailure: ((text: string) => void) | null = null
  constructor(private inner: Logger) {}

  log(level: LogLevel, event: string, data?: Record<string, unknown>): void {
    this.inner.log(level, event, data)
    if (event === 'session.error' && data?.['paid'] === true) {
      this.onPaidFailure?.(`ลูกค้าจ่ายแล้วแต่ไม่ได้รูป (${String(data['code'])}) session ${String(data['session'])}`)
    }
  }
}
