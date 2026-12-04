import { readdir, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'

/** When the camera took the picture, by the camera's own clock (EXIF DateTimeOriginal); null if the file does not say. */
export function exifTime(jpeg: Buffer): number | null {
  try {
    let p = 2
    while (p + 4 <= jpeg.length && jpeg[p] === 0xff) {
      const size = jpeg.readUInt16BE(p + 2)
      if (jpeg[p + 1] === 0xe1 && jpeg.toString('latin1', p + 4, p + 10) === 'Exif\0\0') return fromTiff(jpeg.subarray(p + 10, p + 2 + size))
      if (jpeg[p + 1] === 0xda) return null // picture data starts, no EXIF before it
      p += 2 + size
    }
  } catch {
    // damaged EXIF is as good as none
  }
  return null
}

function fromTiff(t: Buffer): number | null {
  const le = t.toString('latin1', 0, 2) === 'II'
  const u16 = (o: number) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o))
  const u32 = (o: number) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o))
  const find = (ifd: number, tag: number): number | null => {
    for (let i = 0, n = u16(ifd); i < n; i++) if (u16(ifd + 2 + i * 12) === tag) return ifd + 2 + i * 12
    return null
  }
  const exif = find(u32(4), 0x8769)
  if (exif === null) return null
  const ifd = u32(exif + 8)
  const taken = find(ifd, 0x9003)
  if (taken === null) return null
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(t.toString('latin1', u32(taken + 8), u32(taken + 8) + 19))
  if (!m) return null
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number]
  return new Date(y, mo - 1, d, h, mi, s).getTime()
}

/**
 * Works out on the PC's clock when a photo was taken. Transferring a burst takes many seconds, so the last photos
 * show up long after the shutter. The camera's clock may be wrong, but it is wrong by the same amount every time:
 * the smallest "arrived minus taken" of recent photos is that difference plus the shortest transfer.
 */
export class ShotClock {
  private gaps: number[] = []

  shotAt(arrived: number, taken: number | null): number {
    if (taken === null) return arrived
    const gap = arrived - taken
    // the camera's clock was set in the meantime → start learning again
    if (this.gaps.length && Math.abs(gap - Math.min(...this.gaps)) > MAX_TRANSFER_MS) this.gaps = []
    this.gaps.push(gap)
    if (this.gaps.length > 40) this.gaps.shift()
    return Math.min(arrived, taken + Math.min(...this.gaps))
  }
}
const MAX_TRANSFER_MS = 120_000

export interface FoundFile {
  path: string
  /** identity of this exact file content: relative path + size + mtime (a camera may reuse IMG_0001.JPG) */
  key: string
  /** when this file was first noticed (even half-written) — decides which queue the photo belongs to */
  firstSeen: number
}

export interface ScanResult {
  /** JPEGs whose size did not change since the previous scan → safe to read */
  ready: FoundFile[]
  /** every JPEG seen, finished or not */
  all: FoundFile[]
  rawSeen: boolean
}

const JPEG = /\.jpe?g$/i
const RAW = /\.(cr2|cr3|nef|arw|raf|dng)$/i
/** EOS Utility saves into a folder per date, so look below the chosen folder too */
const MAX_DEPTH = 2

/**
 * Finds new camera files by polling. Polling instead of fs.watch: watch events get lost on network/USB drives
 * and during bursts, and a half-written file must not be read anyway.
 */
export class FolderScanner {
  private lastScan = Infinity
  private previous = new Map<string, { key: string; firstSeen: number; stable: boolean }>()

  constructor(
    private dir: string,
    private now: () => number = Date.now
  ) {}

  async scan(): Promise<ScanResult> {
    const all: FoundFile[] = []
    const ready: FoundFile[] = []
    let rawSeen = false
    const current: typeof this.previous = new Map()
    const now = this.now()

    const walk = async (dir: string, depth: number): Promise<void> => {
      // the top folder must be readable (throws → "camera folder not found"); a vanished sub-folder is ignored
      const entries = await readdir(dir, { withFileTypes: true }).catch((e: unknown) => {
        if (depth === 0) throw e
        return []
      })
      for (const e of entries) {
        const p = join(dir, e.name)
        if (e.isDirectory()) {
          if (depth < MAX_DEPTH) await walk(p, depth + 1)
          continue
        }
        if (RAW.test(e.name)) rawSeen = true
        if (!JPEG.test(e.name)) continue
        const st = await stat(p).catch(() => null)
        if (!st) continue
        const key = `${relative(this.dir, p)}|${st.size}|${Math.floor(st.mtimeMs)}`
        const before = this.previous.get(p)
        // created since the last look → use the exact moment, so a shot just before "next queue" stays in its queue
        const appeared = st.birthtimeMs > this.lastScan && st.birthtimeMs <= now ? st.birthtimeMs : now
        // a finished file whose content changed later is a new photo under a reused name
        const firstSeen = before && (before.key === key || !before.stable) ? before.firstSeen : appeared
        const stable = st.size > 0 && before?.key === key
        const f = { path: p, key, firstSeen }
        all.push(f)
        current.set(p, { key, firstSeen, stable })
        if (stable) ready.push(f)
      }
    }
    await walk(this.dir, 0)
    this.previous = current
    this.lastScan = now
    // camera names count up, so name order = shooting order
    const byPath = (a: FoundFile, b: FoundFile) => a.path.localeCompare(b.path, 'en', { numeric: true })
    return { ready: ready.sort(byPath), all: all.sort(byPath), rawSeen }
  }
}
