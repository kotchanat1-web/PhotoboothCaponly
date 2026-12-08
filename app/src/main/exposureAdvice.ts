// DEC-043: from a test shot, the settings that make the next photo right — the face (or the whole picture when
// no face is found) at a good brightness, with the least noise and the least change of depth of field.

/** sRGB brightness 0–255 aimed at: a face (skin), or the whole picture when there is no face */
export const FACE_TARGET = 140
export const MEAN_TARGET = 118
/** good enough: within a third of a stop */
export const CLOSE_ENOUGH_STOPS = 0.35

const SLOWEST_SHARP = 1 / 125 // people move; slower only when there is no other way
const SLOWEST = 1 / 30

/** how many stops more light the photo needs (sRGB ≈ linear light ^ 1/2.2) */
export function stopsNeeded(measured: number, target: number): number {
  if (measured < 1) return 6
  const s = 2.2 * Math.log2(target / measured)
  return Math.round(Math.max(-6, Math.min(6, s)) * 100) / 100
}

export function shutterSeconds(v: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/.exec(v)
  if (m) return Number(m[1]) / Number(m[2])
  const n = /^\s*(\d+(?:\.\d+)?)\s*(s|"|'')?\s*$/i.exec(v)
  return n ? Number(n[1]) : null
}

/** "100", "Hi 1" (Nikon: steps above 6400), "Lo 0.7" (steps below 100) */
export function isoNumber(v: string): number | null {
  const hi = /^\s*hi\s*(\d+(?:\.\d+)?)/i.exec(v)
  if (hi) return 6400 * 2 ** Number(hi[1])
  const lo = /^\s*lo\s*(\d+(?:\.\d+)?)/i.exec(v)
  if (lo) return 100 / 2 ** Number(lo[1])
  const n = Number.parseFloat(v)
  return n > 0 ? n : null
}

export function fNumber(v: string): number | null {
  const n = Number.parseFloat(v.replace(/^f\/?/i, ''))
  return n > 0 ? n : null
}

type Setting = { value: string; values: string[]; enabled?: boolean }
export type Settings = Partial<Record<'shutterspeed' | 'aperture' | 'iso', Setting>>

export interface Advice {
  /** only what changes */
  change: Record<string, string>
  /** stops of light the advice gives (≈ what was needed when the camera has the values) */
  stops: number
}

/**
 * Pick shutter / F / ISO from what the camera offers. Cost: missing the light (most), noise (ISO), a shutter slower
 * than 1/125 (blur), moving away from the F now set (depth of field). Settings the camera does not let us set stay.
 */
export function advise(s: Settings, stops: number, actual?: { t?: number; f?: number; iso?: number }): Advice | null {
  // what the photo was really shot with (EXIF) counts over what the camera program says is set
  const cur = {
    t: actual?.t ?? (s.shutterspeed ? shutterSeconds(s.shutterspeed.value) : null),
    f: actual?.f ?? (s.aperture ? fNumber(s.aperture.value) : null),
    iso: actual?.iso ?? (s.iso ? isoNumber(s.iso.value) : null)
  }
  if (!cur.t || !cur.f || !cur.iso || !s.shutterspeed || !s.aperture || !s.iso) return null
  const real = { t: cur.t, f: cur.f, iso: cur.iso }
  // one we cannot set stays as the camera really has it (the EXIF value), whatever it reports as set
  const choices = (set: Setting, parse: (v: string) => number | null, real: number): { v: string; n: number }[] => {
    const can = set.enabled !== false && set.values.length > 0
    if (!can) return [{ v: set.value, n: real }]
    return set.values.map((v) => ({ v, n: parse(v) ?? NaN })).filter((x) => Number.isFinite(x.n) && x.n > 0)
  }
  const ts = choices(s.shutterspeed, shutterSeconds, real.t).filter((x) => x.n <= Math.max(SLOWEST, real.t))
  const fs = choices(s.aperture, fNumber, real.f)
  const isos = choices(s.iso, isoNumber, real.iso).filter((x) => x.n <= Math.max(6400, real.iso))
  if (!ts.length || !fs.length || !isos.length) return null

  const want = stops
  let best: { cost: number; t: (typeof ts)[0]; f: (typeof fs)[0]; iso: (typeof isos)[0]; got: number } | null = null
  for (const t of ts)
    for (const f of fs)
      for (const iso of isos) {
        const got = Math.log2(t.n / cur.t) + Math.log2(iso.n / cur.iso) - 2 * Math.log2(f.n / cur.f)
        const cost =
          8 * Math.abs(got - want) +
          0.8 * Math.max(0, Math.log2(iso.n / 100)) +
          (t.n > SLOWEST_SHARP ? 3 * Math.log2(t.n / SLOWEST_SHARP) : 0) +
          0.05 * Math.abs(Math.log2(t.n / cur.t)) +
          1.2 * Math.abs(2 * Math.log2(f.n / cur.f))
        if (!best || cost < best.cost) best = { cost, t, f, iso, got }
      }
  if (!best) return null
  const change: Record<string, string> = {}
  if (best.t.v !== s.shutterspeed!.value) change['shutterspeed'] = best.t.v
  if (best.f.v !== s.aperture!.value) change['aperture'] = best.f.v
  if (best.iso.v !== s.iso!.value) change['iso'] = best.iso.v
  // nothing the camera lets us change gives more / less light: the lights have to change
  if (!Object.keys(change).length) return null
  return { change, stops: Math.round(best.got * 100) / 100 }
}
