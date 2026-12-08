import { statfs } from 'node:fs/promises'
import os from 'node:os'

/** Below this the photos and logs may stop being saved (DEC-047). */
export const LOW_DISK_GB = 2

const busy = () => os.cpus().reduce((a, c) => ({ idle: a.idle + c.times.idle, all: a.all + c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq }), { idle: 0, all: 0 })

/** CPU use since the last call, free memory and free disk where the booth keeps its files — for the back office. */
export class MachineStats {
  private last = busy()

  constructor(private dir: string) {}

  async read(): Promise<Record<string, number>> {
    const now = busy()
    const all = now.all - this.last.all
    const cpu = all > 0 ? Math.round((1 - (now.idle - this.last.idle) / all) * 100) : 0
    this.last = now
    const out: Record<string, number> = {
      cpu,
      memFreeMb: Math.round(os.freemem() / 1048576),
      memTotalMb: Math.round(os.totalmem() / 1048576),
      uptimeMin: Math.round(os.uptime() / 60)
    }
    const disk = await this.diskFreeGb()
    if (disk !== null) out['diskFreeGb'] = disk
    return out
  }

  async diskFreeGb(): Promise<number | null> {
    try {
      const s = await statfs(this.dir)
      return Math.round(((s.bavail * s.bsize) / 1073741824) * 10) / 10
    } catch {
      return null
    }
  }

  /** null = fine */
  async diskProblem(): Promise<string | null> {
    const free = await this.diskFreeGb()
    return free !== null && free < LOW_DISK_GB ? `พื้นที่ดิสก์เหลือ ${free} GB ลบรูปเก่าหรือย้ายไฟล์ออก` : null
  }
}
