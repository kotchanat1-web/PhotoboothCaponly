import { EXPOSURE, type CameraInfo, type ExposureKey } from '../../shared/studio'
import { CameraProgram, type CameraProgramOptions } from '../drivers/camera/cameraProgram'

/** Event mode camera over our own camera program (DEC-027). Photos arrive through the event's folder, as with any camera program. */
export class BuiltinTether {
  private readonly program: CameraProgram
  private info_: CameraInfo = { state: 'starting', name: null, exposure: {}, lost: false, error: null }
  /** photos that did not come through; they are still on the SD card */
  private missed: string[] = []
  private wasReady = false

  constructor(private o: Omit<CameraProgramOptions, 'onEvent'> & { folder: string }) {
    this.program = new CameraProgram({
      ...o,
      onEvent: (e) => {
        if (e.event === 'photo_failed') this.missed.push(e.name ?? '?')
        if (e.event === 'photo_failed' || e.event === 'photo') this.refresh()
      }
    })
    this.program.subscribe(() => this.refresh())
  }

  get info(): CameraInfo {
    return this.info_
  }

  start(): void {
    this.program.start()
  }

  stop(): void {
    this.program.stop()
  }

  async setExposure(key: ExposureKey, value: string): Promise<string | null> {
    if (!this.info_.exposure[key]?.values.includes(value)) return 'กล้องไม่มีค่านี้'
    try {
      await this.program.request('set', { key, value })
      this.o.logger.log('info', 'camera.exposure_set', { key, value })
      await this.program.look()
      return null
    } catch (e) {
      return text(e)
    }
  }

  async shoot(): Promise<string | null> {
    try {
      await this.program.request('capture', {}, 15_000)
      return null
    } catch (e) {
      return `ถ่ายไม่ได้: ${text(e)}`
    }
  }

  private refresh(): void {
    const r = this.program.report
    const before = this.info_
    const exposure: CameraInfo['exposure'] = {}
    for (const k of EXPOSURE) if (r?.exposure?.[k] && r.exposure[k].enabled !== false) exposure[k] = r.exposure[k]
    const state: CameraInfo['state'] = r ? (r.name !== null ? 'ready' : r.otherProgram ? 'other_program' : 'no_camera') : this.program.state === 'not_installed' ? 'not_installed' : 'starting'
    if (state === 'ready') this.wasReady = true
    this.info_ = {
      state,
      name: r?.name ?? null,
      exposure,
      lost: state !== 'ready' && this.wasReady,
      error: this.missed.length
        ? `รับรูปจากกล้องไม่ได้ ${this.missed.length} รูป (${this.missed.slice(-3).join(', ')}) รูปยังอยู่ใน SD card ให้ก๊อปลงโฟลเดอร์ของงานเอง`
        : null
    }
    if (state !== before.state) this.o.logger.log(this.info_.lost ? 'error' : 'info', 'camera.state', { state, name: this.info_.name ?? before.name, other: r?.otherProgram ?? undefined })
  }
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e))
