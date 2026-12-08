import { readFileSync } from 'node:fs'

// DEC-043: what the camera really shot with, from the photo itself (EXIF) — not what the camera program says.

export interface ShotExif {
  /** seconds */
  exposureTime?: number
  fNumber?: number
  iso?: number
  /** EXIF WhiteBalance: 0 auto, 1 manual */
  whiteBalance?: number
  model?: string
}

/** Reads the few EXIF fields we need from a JPEG; {} when there are none. */
export function readExif(file: string | Buffer): ShotExif {
  const b = typeof file === 'string' ? readFileSync(file) : file
  if (b.readUInt16BE(0) !== 0xffd8) return {}
  let p = 2
  while (p + 4 < b.length) {
    if (b[p] !== 0xff) return {}
    const marker = b[p + 1]!
    const len = b.readUInt16BE(p + 2)
    if (marker === 0xe1 && b.toString('latin1', p + 4, p + 10) === 'Exif\0\0') return tiff(b, p + 10)
    if (marker === 0xda) return {}
    p += 2 + len
  }
  return {}
}

function tiff(b: Buffer, t: number): ShotExif {
  const le = b.toString('latin1', t, t + 2) === 'II'
  const u16 = (o: number) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o))
  const u32 = (o: number) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o))
  const out: ShotExif = {}
  const value = (entry: number): number | string | undefined => {
    const type = u16(entry + 2)
    const count = u32(entry + 4)
    const at = entry + 8
    if (type === 3) return u16(at)
    if (type === 4) return u32(at)
    if (type === 5) {
      const o = t + u32(at)
      return u32(o + 4) ? u32(o) / u32(o + 4) : undefined
    }
    if (type === 2) {
      const o = count > 4 ? t + u32(at) : at
      return b.toString('latin1', o, o + count).replace(/\0.*$/, '').trim()
    }
    return undefined
  }
  const ifd = (o: number, f: (tag: number, entry: number) => void) => {
    const n = u16(o)
    for (let i = 0; i < n; i++) f(u16(o + 2 + i * 12), o + 2 + i * 12)
  }
  let exifIfd = 0
  ifd(t + u32(t + 4), (tag, e) => {
    if (tag === 0x8769) exifIfd = t + u32(e + 8)
    if (tag === 0x0110) out.model = value(e) as string
  })
  if (exifIfd) {
    ifd(exifIfd, (tag, e) => {
      if (tag === 0x829a) out.exposureTime = value(e) as number
      if (tag === 0x829d) out.fNumber = value(e) as number
      if (tag === 0x8827) out.iso = value(e) as number
      if (tag === 0xa403) out.whiteBalance = value(e) as number
    })
  }
  return out
}

/** "1/250", "0.5" → as a person reads it */
export function shutterText(s: number): string {
  if (s >= 0.3) return `${Math.round(s * 10) / 10}"`
  return `1/${Math.round(1 / s)}`
}
