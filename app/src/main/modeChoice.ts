import { readFileSync, writeFileSync } from 'node:fs'
import type { BoothMode } from '../shared/types'

// DEC-046: when the program opens it asks which mode to run (kiosk / event / studio), so the owner can open it to
// test any mode. `--mode=event` on the command line skips the question (a booth that starts by itself).

export const MODES: BoothMode[] = ['kiosk', 'event', 'studio', 'newspaper']
export const ENV = 'PHOTOBOOTH_MODE'
/** nobody chose: the mode used last time starts by itself (a booth left alone after a power cut) */
export const AUTO_START_SEC = 15

const isMode = (m: unknown): m is BoothMode => typeof m === 'string' && (MODES as string[]).includes(m)

export function modeFromArgs(argv: string[]): BoothMode | null {
  for (const a of argv) {
    const m = /^--mode=(.+)$/.exec(a)
    if (m && isMode(m[1])) return m[1]
  }
  return null
}

export function modeFromEnv(): BoothMode | undefined {
  const m = process.env[ENV]
  return isMode(m) ? m : undefined
}

export function readLastMode(file: string, fallback: BoothMode = 'kiosk'): BoothMode {
  try {
    const m = (JSON.parse(readFileSync(file, 'utf8')) as { mode?: unknown }).mode
    return isMode(m) ? m : fallback
  } catch {
    return fallback
  }
}

export function saveLastMode(file: string, mode: BoothMode): void {
  try {
    writeFileSync(file, JSON.stringify({ mode }))
  } catch {
    // asked again next time anyway
  }
}

/** the "choose:<mode>" address a button of the chooser page goes to */
export function modeFromUrl(url: string): BoothMode | null {
  const m = /^choose:(?:\/\/)?([a-z]+)/.exec(url)
  return m && isMode(m[1]) ? m[1] : null
}

const LABEL: Record<BoothMode, [string, string]> = {
  kiosk: ['ตู้ (Kiosk)', 'ลูกค้าจ่ายเงิน/คูปอง ถ่ายเอง พิมพ์'],
  event: ['Event', 'คนคุมเลือกกรอบ ถ่าย พิมพ์ทันที รูปขึ้นเว็บงาน'],
  studio: ['Studio', 'รับรูปจากกล้อง จัดคิวพิมพ์'],
  newspaper: ['หนังสือพิมพ์', 'ลูกค้าจ่ายเงิน เลือกแบบ ถ่าย พิมพ์ A3 ทันที']
}

export function chooserHtml(last: BoothMode, autoSec = AUTO_START_SEC): string {
  const buttons = MODES.map(
    (m) =>
      `<button class="${m === last ? 'last' : ''}" onclick="location.href='choose:${m}'"><b>${LABEL[m][0]}</b><span>${LABEL[m][1]}</span>${
        m === last ? '<i>ใช้ครั้งก่อน</i>' : ''
      }</button>`
  ).join('')
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>Photobooth — เลือกโหมด</title><style>
body{margin:0;font-family:"Segoe UI",Tahoma,sans-serif;background:#141414;color:#eee;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;user-select:none}
h1{font-size:26px;margin:0 0 22px}
.row{display:flex;gap:16px}
button{width:190px;min-height:150px;border:2px solid #333;border-radius:14px;background:#222;color:#eee;cursor:pointer;display:flex;flex-direction:column;gap:8px;align-items:center;justify-content:center;padding:16px;font:inherit}
button:hover{border-color:#e76f51}
button.last{border-color:#2a9d8f}
b{font-size:24px}span{font-size:14px;color:#aaa;text-align:center}i{font-size:12px;color:#2a9d8f;font-style:normal}
p{color:#888;margin-top:22px;font-size:14px}
</style></head><body><h1>เลือกโหมดที่จะเปิด</h1><div class="row">${buttons}</div>
<p id="t">ไม่เลือก = เปิดโหมด ${LABEL[last][0]} เองใน <span id="n">${autoSec}</span> วินาที</p>
<script>let n=${autoSec};const go=()=>{location.href='choose:${last}'};const iv=setInterval(()=>{n--;document.getElementById('n').textContent=n;if(n<=0){clearInterval(iv);go()}},1000)</script>
</body></html>`
}
