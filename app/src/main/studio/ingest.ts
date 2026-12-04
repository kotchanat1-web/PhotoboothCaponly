import { readdir, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'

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
