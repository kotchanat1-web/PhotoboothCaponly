import { readFileSync, writeFileSync } from 'node:fs'
import { CAMERA_SETTINGS, type CameraSettingKey, type CameraSettings } from '../shared/types'

/** aperture first: the camera stops the live view for it (DEC-043), the others follow */
const ORDER: CameraSettingKey[] = ['aperture', 'shutterspeed', 'iso', 'whitebalance']
/** a value read this many times in a row is the camera's real value, not a moment right after a shot */
const STEADY_READS = 3

/**
 * DEC-048: the DSLR settings of last time (Shutter / F / ISO / WB), kept in a file and set again when the program starts.
 * Remembers what the operator set from the program, and what was set on the camera body once the camera keeps reporting it.
 */
export class CameraMemory {
  saved: Partial<Record<CameraSettingKey, string>> = {}
  /** body changes are only learned after the start-up restore, or the old values would be overwritten before they are used */
  private learning = false
  private reads: Partial<Record<CameraSettingKey, { value: string; times: number }>> = {}

  constructor(private file: string) {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8')) as { values?: Record<string, unknown> }
      for (const k of CAMERA_SETTINGS) if (typeof j.values?.[k] === 'string' && j.values[k]) this.saved[k] = j.values[k] as string
    } catch {
      // first start
    }
  }

  remember(key: string, value: string): void {
    if (!CAMERA_SETTINGS.includes(key as CameraSettingKey) || !value || this.saved[key as CameraSettingKey] === value) return
    this.saved[key as CameraSettingKey] = value
    try {
      writeFileSync(this.file, JSON.stringify({ values: this.saved, savedAt: new Date().toISOString() }))
    } catch {
      // kept in memory; the next change writes again
    }
  }

  /** every time the program reads the camera: a value that stays put was set on the body */
  observe(current: CameraSettings): void {
    if (!this.learning) return
    for (const k of CAMERA_SETTINGS) {
      const e = current[k]
      if (!e?.value || !e.values.includes(e.value)) {
        delete this.reads[k]
        continue
      }
      const r = this.reads[k]
      this.reads[k] = r && r.value === e.value ? { value: e.value, times: r.times + 1 } : { value: e.value, times: 1 }
      if (this.reads[k]!.times >= STEADY_READS) this.remember(k, e.value)
    }
  }

  /** what has to change on the camera now: saved values it offers, can set, and does not have already */
  plan(current: CameraSettings): [CameraSettingKey, string][] {
    const out: [CameraSettingKey, string][] = []
    for (const k of ORDER) {
      const e = current[k]
      const want = this.saved[k] && e?.values.find((v) => same(v, this.saved[k]!))
      if (!want || !e || e.enabled === false || same(e.value, want)) continue
      out.push([k, want])
    }
    return out
  }

  startLearning(): void {
    this.learning = true
  }
}

/** "8" and "8.0" (F), "f/8" are the same setting; text otherwise */
function same(a: string, b: string): boolean {
  if (a === b) return true
  const n = (v: string) => (/^(f\/)?\d+(\.\d+)?$/i.test(v.trim()) ? Number(v.trim().replace(/^f\//i, '')) : NaN)
  return !Number.isNaN(n(a)) && n(a) === n(b)
}

export const SETTING_NAME: Record<CameraSettingKey, string> = { shutterspeed: 'Shutter', aperture: 'F', iso: 'ISO', whitebalance: 'WB' }
