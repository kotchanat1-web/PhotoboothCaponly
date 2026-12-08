import type { CameraProgram } from './cameraProgram'
import { EXPOSURE_KEYS, keepChoice, type DigicamExposure } from './digicam'
import type { CameraDriver, CameraStatus } from './index'

export interface BuiltinOptions {
  program: CameraProgram
  /** "" = leave the camera as it is (CAM-1) */
  exposure: DigicamExposure
  captureTimeoutMs: number
  recoverMs?: number
}

const STARTING_MS = 15_000

/** Booth camera over our own camera program (DEC-027); same job as DigicamCamera without digiCamControl. */
export class BuiltinCamera implements CameraDriver {
  readonly id = 'builtin'
  /** the screen fetches frames from booth://liveview either way */
  readonly liveViewSource = 'digicam' as const

  constructor(private o: BuiltinOptions) {}

  /** for the status report to staff (ADM-4); null = ready */
  get problem(): string | null {
    const p = this.o.program
    if (p.state === 'not_installed') return 'ไม่พบตัวคุมกล้องในโปรแกรม ให้ติดตั้ง Photobooth ใหม่'
    if (!p.report) return 'กำลังเปิดตัวคุมกล้อง'
    if (p.report.name !== null) return null
    return p.report.otherProgram ? `${p.report.otherProgram} เปิดอยู่และอาจแย่งกล้อง ให้ปิดก่อน` : 'ไม่เห็นกล้อง ตรวจไฟและสาย USB ของกล้อง'
  }

  async detect(): Promise<CameraStatus> {
    const p = this.o.program
    // the booth answers "not ready" by cutting the camera's power, so do not say it while the program is only starting
    for (const until = Date.now() + STARTING_MS; p.state === 'starting' && Date.now() < until; ) await new Promise((r) => setTimeout(r, 200))
    const r = await p.look()
    if (!r || r.name === null) return { ready: false, error: this.problem ?? 'no camera' }
    for (const key of EXPOSURE_KEYS) {
      const value = this.o.exposure[key]?.trim()
      if (!value || r.exposure?.[key]?.value === value) continue
      try {
        await p.request('set', { key, value })
      } catch (e) {
        return { ready: false, error: `set ${key} "${value}" failed: ${e instanceof Error ? e.message : String(e)}` }
      }
    }
    const exposure = Object.fromEntries(EXPOSURE_KEYS.map((k) => [k, this.o.exposure[k]?.trim() || (r.exposure?.[k]?.value ?? '?')]))
    return { ready: true, model: r.name, exposure }
  }

  async capture(destPath: string): Promise<void> {
    // the program gives up first and says why; its own silence is the exception
    await this.o.program.request('capture', { file: destPath, timeoutMs: this.o.captureTimeoutMs }, this.o.captureTimeoutMs + 8000)
  }

  async frame(): Promise<Buffer> {
    return Buffer.from(await this.o.program.request<string>('frame', {}, 3000), 'base64')
  }

  /** DEC-041: focus in live view on this point (parts 0..1 of the picture), or where the camera's focus area is */
  async focus(point?: { x: number; y: number }): Promise<void> {
    await this.o.program.request('focus', point ?? {}, 6000)
  }

  async settings(): Promise<{ values: Record<string, { value: string; values: string[]; enabled?: boolean }>; mode?: string }> {
    const r = await this.o.program.look()
    return { values: r?.exposure ?? {}, mode: r?.mode }
  }

  async setSetting(key: string, value: string): Promise<void> {
    await this.o.program.request('set', { key, value })
    keepChoice(this.o, key, value)
  }

  /** DEC-050: a vendor setting by PTP code (hex dump); with a value, written first as one byte */
  async prop(code: number, value?: number): Promise<{ desc: string | null; value: string | null; descError: number; valueError: number }> {
    return this.o.program.request('prop', value === undefined ? { code } : { code, value }, 6000)
  }

  /** A paid customer is waiting: a new camera program, then wait for the camera. */
  async recover(): Promise<CameraStatus> {
    this.o.program.restart('shot failed')
    const until = Date.now() + (this.o.recoverMs ?? 40_000)
    for (;;) {
      await new Promise((r) => setTimeout(r, 500))
      if (this.o.program.report?.name || Date.now() >= until) return this.detect()
    }
  }
}
