import { execFile } from 'node:child_process'
import type { SwitchInfo } from '../../../shared/studio'
import type { BoothConfig } from '../../config'
import type { Logger } from '../../logger'
import { buildRelayFrame, MockRelay, NoRelay, type RelayDriver } from './index'

// DEC-029: lights and power through a relay board (serial) or network switches (HTTP), with on / off / reset.

type RelayConfig = BoothConfig['relay']

/** Smart plugs and network relays that are switched by opening an address, e.g. Shelly or Tasmota. */
export class HttpRelay implements RelayDriver {
  readonly id = 'http'
  constructor(private switches: RelayConfig['switches'], private timeoutMs = 2500) {}

  async set(channel: number, on: boolean): Promise<void> {
    const url = this.switches[channel]?.[on ? 'onUrl' : 'offUrl']
    if (!url) return // this place has no switch for that job
    let res: Response
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(this.timeoutMs) })
    } catch {
      throw new Error('ติดต่อสวิตช์ไม่ได้ ตรวจว่าสวิตช์มีไฟและต่อ Wi-Fi วงเดียวกับคอม')
    }
    await res.body?.cancel()
    if (!res.ok) throw new Error(`สวิตช์ตอบว่าทำไม่ได้ (HTTP ${res.status}) ตรวจที่อยู่ของสวิตช์`)
  }
}

/** The relay board of the old booth. Windows' own .NET talks to the port, so no driver package is needed. */
export class SerialRelay implements RelayDriver {
  readonly id = 'serial'
  private last: Promise<unknown> = Promise.resolve()
  constructor(private o: RelayConfig['serial']) {}

  set(channel: number, on: boolean): Promise<void> {
    // one command at a time: a port can only be open once
    const run = this.last.then(() => this.send(buildRelayFrame(channel, on)))
    this.last = run.catch(() => undefined)
    return run
  }

  private send(frame: Buffer): Promise<void> {
    const script = `$ErrorActionPreference='Stop'
$p = New-Object System.IO.Ports.SerialPort $env:PB_PORT, ([int]$env:PB_BAUD), 'None', 8, 'One'
$p.WriteTimeout = 2000
$p.Open()
try { $b = [Convert]::FromBase64String($env:PB_FRAME); $p.Write($b, 0, $b.Length); Start-Sleep -Milliseconds 50 } finally { $p.Close() }`
    return new Promise((ok, fail) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true, timeout: 10_000, env: { ...process.env, PB_PORT: this.o.port, PB_BAUD: String(this.o.baudRate), PB_FRAME: frame.toString('base64') } },
        (e) => (e ? fail(new Error(`เปิดพอร์ต ${this.o.port} ของบอร์ดรีเลย์ไม่ได้ ตรวจสาย USB และเลขพอร์ต`)) : ok())
      )
    })
  }
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const RETRY_MS = 500

/** All switches of this place: remembers what was asked for, keeps commands in order, and adds reset. */
export class Switches implements RelayDriver {
  private state = new Map<number, { on: boolean | null; error: string | null }>()
  private last = new Map<number, Promise<unknown>>()
  /** channels that are off in the middle of a reset → wake-up call for a program that is closing */
  private resetting = new Map<number, () => void>()
  private closing = false

  constructor(private driver: RelayDriver, private config: RelayConfig, private logger: Logger) {}

  get id(): string {
    return this.driver.id
  }

  get info(): SwitchInfo {
    if (this.id === 'none') return { driver: 'none', switches: [] }
    return {
      driver: this.id as SwitchInfo['driver'],
      switches: this.channels().map(([channel, s]) => ({
        channel,
        name: s.name,
        on: this.state.get(channel)?.on ?? null,
        error: this.state.get(channel)?.error ?? null,
        resetting: this.resetting.has(channel)
      }))
    }
  }

  set(channel: number, on: boolean): Promise<void> {
    return this.inOrder(channel, () => this.send(channel, on))
  }

  /** Off, wait, on again. Whatever goes wrong in between, it tries to leave the power on. */
  reset(channel: number): Promise<void> {
    if (this.resetting.has(channel)) return this.last.get(channel) as Promise<void>
    let wake = () => {}
    const woken = new Promise<void>((r) => (wake = r))
    this.resetting.set(channel, wake)
    return this.inOrder(channel, async () => {
      this.logger.log('info', 'switch.reset', { channel, offMs: this.config.resetOffMs })
      try {
        try {
          if (!this.closing) {
            await this.send(channel, false)
            await Promise.race([pause(this.config.resetOffMs), woken])
          }
        } finally {
          await this.send(channel, true)
        }
      } finally {
        this.resetting.delete(channel)
      }
    })
  }

  /** null = worked, otherwise what staff should read */
  async command(channel: number, action: 'on' | 'off' | 'reset'): Promise<string | null> {
    if (!this.channels().some(([c]) => c === channel)) return 'ไม่พบสวิตช์นี้'
    if (action !== 'reset' && this.resetting.has(channel)) return 'กำลังรีเซ็ตอยู่ รอสักครู่'
    try {
      await (action === 'reset' ? this.reset(channel) : this.set(channel, action === 'on'))
      return null
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  }

  get busy(): boolean {
    return this.resetting.size > 0
  }

  /** The program is closing: nothing may stay off because of an unfinished reset. */
  async close(): Promise<void> {
    this.closing = true
    for (const wake of this.resetting.values()) wake()
    await Promise.allSettled(this.last.values())
  }

  private channels() {
    return Object.entries(this.config.switches)
      .flatMap(([c, s]) => (s ? [[Number(c), s] as const] : []))
      .filter(([, s]) => this.id !== 'http' || (s.onUrl && s.offUrl))
  }

  private inOrder(channel: number, job: () => Promise<void>): Promise<void> {
    const run = (this.last.get(channel) ?? Promise.resolve()).catch(() => undefined).then(job)
    run.catch(() => undefined) // the caller handles it; the copy kept here must not count as unhandled
    this.last.set(channel, run)
    return run
  }

  private async send(channel: number, on: boolean): Promise<void> {
    try {
      // Wi-Fi switches miss a command now and then
      await this.driver.set(channel, on).catch(() => pause(RETRY_MS).then(() => this.driver.set(channel, on)))
      this.state.set(channel, { on, error: null })
      this.logger.log('info', 'switch.set', { channel, on })
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      this.state.set(channel, { on: null, error }) // it may or may not have switched
      this.logger.log('error', 'switch.failed', { channel, on, error })
      throw e
    }
  }
}

export function createSwitches(c: RelayConfig, logger: Logger): Switches {
  const driver = c.driver === 'http' ? new HttpRelay(c.switches) : c.driver === 'serial' ? new SerialRelay(c.serial) : c.driver === 'none' ? new NoRelay() : new MockRelay(logger)
  return new Switches(driver, c, logger)
}
