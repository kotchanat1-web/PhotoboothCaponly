import { useCallback, useEffect, useState } from 'react'
import { GRAPHIC_KEYS, GRAPHIC_NAMES, type GraphicsInfo, type KioskSettings, type PortInfo, type RecentPrint } from '../../../shared/kiosk'
import type { PrinterInfo, SwitchAction, SwitchInfo } from '../../../shared/studio'
import type { Snapshot } from '../../../shared/types'
import { CameraBar } from '../event/CameraBar'
import { LiveView } from '../liveview'
import './settings.css'

// DEC-055: the kiosk's settings window (right click → ตั้งค่า / พิมพ์รูปซ้ำ), tabs like the old booth program.

const TABS = [
  ['general', 'ทั่วไป'],
  ['graphics', 'ภาพหน้าจอ'],
  ['printer', 'ปริ้นเตอร์'],
  ['board', 'แผงควบคุมไฟ'],
  ['reprint', 'พิมพ์รูปซ้ำ']
] as const
type Tab = (typeof TABS)[number][0]

const api = () => window.booth.settings

export function SettingsApp() {
  const first = location.hash.replace(/^#settings\/?/, '') as Tab
  const [tab, setTab] = useState<Tab>(TABS.some(([k]) => k === first) ? first : 'general')
  useEffect(() => api().onTab((t) => setTab(t as Tab)), [])
  return (
    <div className="se">
      <nav className="se-tabs">
        {TABS.map(([k, name]) => (
          <button key={k} className={k === tab ? 'on' : ''} onClick={() => setTab(k)}>
            {name}
          </button>
        ))}
      </nav>
      <main className="se-body">
        {(tab === 'general' || tab === 'board') && <Saved tab={tab} />}
        {tab === 'graphics' && <Graphics />}
        {tab === 'printer' && <Printer />}
        {tab === 'reprint' && <Reprint />}
      </main>
    </div>
  )
}

/** General and Control Board: written to local.json, used after a restart */
function Saved({ tab }: { tab: 'general' | 'board' }) {
  const [s, setS] = useState<KioskSettings | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => void api().get().then(setS), [])
  if (!s) return null
  const change = (next: KioskSettings) => {
    setS(next)
    setDirty(true)
    setMsg(null)
  }
  const save = async () => {
    const error = await api().save(s)
    if (error) return setMsg({ ok: false, text: error })
    setDirty(false)
    setSaved(true)
    setMsg({ ok: true, text: 'บันทึกแล้ว จะใช้ค่าใหม่เมื่อเริ่มโปรแกรมใหม่' })
  }
  const restart = async () => {
    const error = await api().restart()
    if (error) setMsg({ ok: false, text: error })
  }
  return (
    <>
      {tab === 'general' ? <General s={s} change={change} /> : <Board s={s} change={change} />}
      <div className="se-actions">
        <button className="primary" disabled={!dirty} onClick={() => void save()}>
          บันทึก
        </button>
        <button disabled={!saved || dirty} onClick={() => void restart()}>
          เริ่มโปรแกรมใหม่
        </button>
        {msg && <span className={msg.ok ? 'se-ok' : 'se-warn'}>{msg.text}</span>}
      </div>
    </>
  )
}

function Num({ label, value, onChange, min = 0, max = 9999, unit }: { label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; unit?: string }) {
  return (
    <label className="se-field">
      <span>{label}</span>
      <input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {unit && <em>{unit}</em>}
    </label>
  )
}

/** "Camera Settings" of the old program: the camera's own values, used at once (DEC-055) */
function LiveCamera() {
  const [s, setS] = useState<Snapshot | null>(null)
  const [preview, setPreview] = useState(false)
  useEffect(() => {
    const load = () => void window.booth.getSnapshot().then(setS)
    load()
    const t = setInterval(load, 1500)
    return () => clearInterval(t)
  }, [])
  if (!s) return null
  return (
    <div className="se-camera">
      <CameraBar s={s} />
      <button className="se-preview-btn" onClick={() => setPreview(!preview)}>
        {preview ? 'ปิดภาพกล้อง' : 'เปิดภาพกล้อง (Preview)'}
      </button>
      {preview && (
        <div className="se-preview">
          <LiveView cfg={s.liveView} />
        </div>
      )}
      <p className="se-hint">ค่ากล้องเปลี่ยนทันที ไม่ต้องกดบันทึก (โปรแกรมจำไว้ใช้ครั้งหน้า) ถ่ายทดสอบได้เมื่อไม่มีลูกค้าใช้ตู้</p>
    </div>
  )
}

/** DEC-057: kept natural on purpose — 100 is still meant to pass for the person's own face */
const BEAUTY: ['slim' | 'eyes' | 'makeup' | 'tone', string, string][] = [
  ['slim', 'หน้าเรียว', 'กรามและแก้มเรียวลง'],
  ['eyes', 'ตาโต', 'ขยายตาเล็กน้อย'],
  ['makeup', 'แต่งหน้า', 'ลิปและบลัชสีอ่อน'],
  ['tone', 'ผิวสีสุขภาพดี', 'ผิวหน้าอมชมพู มีชีวิตชีวา']
]

function General({ s, change }: { s: KioskSettings; change: (s: KioskSettings) => void }) {
  const qtys = Object.keys(s.prices).sort((a, b) => Number(a) - Number(b))
  return (
    <>
      <fieldset>
        <legend>ราคา</legend>
        {qtys.map((q) => (
          <Num key={q} label={`${q} ใบ`} unit="บาท" min={1} max={100000} value={s.prices[q]!} onChange={(n) => change({ ...s, prices: { ...s.prices, [q]: n } })} />
        ))}
      </fieldset>
      <fieldset>
        <legend>กล้อง</legend>
        <LiveCamera />
        <label className="se-field">
          <span>การวางกล้อง</span>
          <select value={s.cameraRotation} onChange={(e) => change({ ...s, cameraRotation: Number(e.target.value) as 0 | 90 | 180 | 270 })}>
            <option value={0}>แนวนอน (ปกติ)</option>
            <option value={270}>แนวตั้ง (หมุนภาพไปทางซ้าย)</option>
            <option value={90}>แนวตั้ง (หมุนภาพไปทางขวา)</option>
            <option value={180}>กลับหัว</option>
          </select>
          <em>กล้องตั้งแนวตั้ง: เลือกแบบที่ภาพกล้อง (Preview) ตั้งตรง แล้วกดบันทึก</em>
        </label>
        <Num label="นับถอยหลัง" unit="วินาที" min={1} max={30} value={s.countdownSec} onChange={(n) => change({ ...s, countdownSec: n })} />
        <Num label="ดูรูป (Preview)" unit="วินาที" min={1} max={60} value={s.reviewSec} onChange={(n) => change({ ...s, reviewSec: n })} />
        <Num label="ถ่ายใหม่ได้ (Retake)" unit="ครั้งต่อรูป" min={0} max={10} value={s.maxRetakes} onChange={(n) => change({ ...s, maxRetakes: n })} />
        <label className="se-field">
          <span>สร้างวิดีโอ</span>
          <input type="checkbox" checked={s.motion} onChange={(e) => change({ ...s, motion: e.target.checked })} />
          <em>วิดีโอในกรอบ + ภาพเคลื่อนไหว ให้ลูกค้าโหลดจาก QR</em>
        </label>
      </fieldset>
      <fieldset>
        <legend>แต่งรูป (ใช้กับทุกรูปที่ถ่าย)</legend>
        <label className="se-field">
          <span>หน้าใส</span>
          <input type="range" min={0} max={100} step={5} value={s.edit.smooth} onChange={(e) => change({ ...s, edit: { ...s.edit, smooth: Number(e.target.value) } })} />
          <em>{s.edit.smooth === 0 ? 'ปิด' : `${s.edit.smooth}%`}</em>
        </label>
        <label className="se-field">
          <span>ลบสิว</span>
          <input type="checkbox" checked={s.edit.blemish} onChange={(e) => change({ ...s, edit: { ...s.edit, blemish: e.target.checked } })} />
          <em>ลบสิวบนใบหน้าอัตโนมัติ</em>
        </label>
        {BEAUTY.map(([k, label, hint]) => (
          <label className="se-field" key={k}>
            <span>{label}</span>
            <input type="range" min={0} max={100} step={5} value={s.edit[k]} onChange={(e) => change({ ...s, edit: { ...s.edit, [k]: Number(e.target.value) } })} />
            <em>
              {s.edit[k] === 0 ? 'ปิด' : `${s.edit[k]}%`} — {hint}
            </em>
          </label>
        ))}
        <label className="se-field">
          <span>ให้ลูกค้าปรับเอง</span>
          <input type="checkbox" checked={s.edit.customerChooses} onChange={(e) => change({ ...s, edit: { ...s.edit, customerChooses: e.target.checked } })} />
          <em>{s.edit.customerChooses ? 'มีหน้าให้ลูกค้าเลือกฟิลเตอร์/หน้าใส/ลบสิว เริ่มจากค่าด้านบน (หน้าเรียว ตาโต แต่งหน้า ผิว ใช้ค่าร้านเสมอ)' : 'ไม่ถาม ใช้ค่าด้านบนกับทุกรูป'}</em>
        </label>
        <p className="se-hint">กดบันทึกแล้วใช้ได้ทันทีตั้งแต่รอบถัดไป ไม่ต้องเริ่มโปรแกรมใหม่</p>
      </fieldset>
      <fieldset>
        <legend>หน้าจอ</legend>
        <label className="se-field">
          <span>เต็มจอ (Full screen)</span>
          <input type="checkbox" checked={s.screen.fullscreen} onChange={(e) => change({ ...s, screen: { ...s.screen, fullscreen: e.target.checked } })} />
          <em>หน้าตู้เต็มจอ ไม่มีแถบหน้าต่าง</em>
        </label>
        <label className="se-field">
          <span>อยู่ข้างหน้าเสมอ</span>
          <input type="checkbox" checked={s.screen.alwaysOnTop} onChange={(e) => change({ ...s, screen: { ...s.screen, alwaysOnTop: e.target.checked } })} />
          <em>หน้าตู้อยู่หน้าโปรแกรมอื่นตลอด</em>
        </label>
        <p className="se-hint">กดบันทึกแล้วเปลี่ยนทันที</p>
      </fieldset>
      <fieldset>
        <legend>ชำระเงิน</legend>
        <Num label="QR หมดอายุใน" unit="วินาที" min={30} max={900} value={s.qrExpirySec} onChange={(n) => change({ ...s, qrExpirySec: n })} />
      </fieldset>
    </>
  )
}

function Board({ s, change }: { s: KioskSettings; change: (s: KioskSettings) => void }) {
  const [ports, setPorts] = useState<PortInfo[] | null>(null)
  useEffect(() => void api().ports().then(setPorts), [])
  const r = s.relay
  const set = (x: Partial<KioskSettings['relay']>) => change({ ...s, relay: { ...r, ...x } })
  const portNames = ports && !ports.some((p) => p.port === r.port) && r.port ? [{ port: r.port, name: `${r.port} (ไม่พบตอนนี้)` }, ...ports] : (ports ?? [])
  return (
    <>
      <fieldset>
        <legend>แผงควบคุมไฟ</legend>
        <label className="se-field">
          <span>ใช้งาน</span>
          <select value={r.driver} onChange={(e) => set({ driver: e.target.value as KioskSettings['relay']['driver'] })}>
            <option value="serial">บอร์ดรีเลย์ (พอร์ต COM)</option>
            <option value="mock">จำลอง (ยังไม่ได้ต่อ)</option>
            <option value="none">ไม่ใช้</option>
            {r.driver === 'http' && <option value="http">สวิตช์เครือข่าย (ตั้งใน local.json)</option>}
          </select>
        </label>
        {r.driver === 'serial' && (
          <label className="se-field">
            <span>Port</span>
            <select value={r.port} onChange={(e) => set({ port: e.target.value })}>
              {portNames.length === 0 && <option value={r.port}>{ports ? 'ไม่พบพอร์ต COM ตรวจสาย USB' : 'กำลังหา…'}</option>}
              {portNames.map((p) => (
                <option key={p.port} value={p.port}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </fieldset>
      <fieldset>
        <legend>ต่ออะไรไว้ช่องไหน (0 = ไม่ได้ต่อ)</legend>
        <label className="se-field">
          <span>ไฟถ่ายรูป</span>
          <input
            type="text"
            value={r.shootLights.join(', ')}
            placeholder="เช่น 1, 2, 3, 4, 5"
            onChange={(e) =>
              set({
                shootLights: e.target.value
                  .split(/[ ,]+/)
                  .map(Number)
                  .filter((n) => Number.isInteger(n) && n > 0)
              })
            }
          />
          <em>เปิดเมื่อจ่ายเงิน ปิดเมื่อถ่ายเสร็จ</em>
        </label>
        <Num label="ปริ้นเตอร์" max={255} value={r.printerPower} onChange={(n) => set({ printerPower: n })} unit="เปิดตอนเปิดโปรแกรม" />
        <Num label="ไฟเลี้ยงกล้อง" max={255} value={r.cameraPower} onChange={(n) => set({ cameraPower: n })} />
        <Num label="รีเซ็ตกล้องทุก" max={1000} value={r.everyRounds} onChange={(n) => set({ everyRounds: n })} unit="รอบ (0 = เฉพาะตอนหากล้องไม่เจอ)" />
        <Num label="ไฟตู้" max={255} value={r.cabinetLight} onChange={(n) => set({ cabinetLight: n })} unit="เปิดตอนเปิดโปรแกรม" />
      </fieldset>
      <Switches />
    </>
  )
}

/** live on / off of what the running program knows (settings above apply after a restart) */
function Switches() {
  const [p, setP] = useState<SwitchInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => void api().switches().then(setP), [])
  useEffect(() => {
    load()
    const t = setInterval(load, 2000)
    return () => clearInterval(t)
  }, [load])
  if (!p?.switches.length) return null
  const act = (channel: number, action: SwitchAction) => {
    setError(null)
    void api()
      .setSwitch(channel, action)
      .then(setError, (e) => setError(String(e)))
      .finally(load)
  }
  return (
    <fieldset>
      <legend>สถานะ Channel {p.driver === 'mock' ? '(จำลอง)' : ''}</legend>
      <table className="se-table">
        <tbody>
          {p.switches.map((w) => (
            <tr key={w.channel}>
              <td>Channel {w.channel}</td>
              <td>{w.name}</td>
              <td className={w.on ? 'se-ok' : 'se-dim'}>{w.resetting ? 'กำลังรีเซ็ต' : w.error ? 'ไม่แน่ใจ' : w.on === null ? '-' : w.on ? 'On' : 'Off'}</td>
              <td>
                <button disabled={w.resetting} onClick={() => act(w.channel, 'on')}>
                  On
                </button>{' '}
                <button disabled={w.resetting} onClick={() => act(w.channel, 'off')}>
                  Off
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {error && <p className="se-warn">{error}</p>}
    </fieldset>
  )
}

function Graphics() {
  const [g, setG] = useState<GraphicsInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => void api().graphics().then(setG), [])
  useEffect(load, [load])
  const run = async (job: Promise<string | null | void>) => {
    setError((await job) ?? null)
    load()
  }
  if (!g) return null
  return (
    <>
      <p className="se-hint">ภาพเต็มจอ 1920×1080 ต่อหน้า แบบเดียวกับโปรแกรมเดิม ปุ่มอยู่ในภาพ เปลี่ยนแล้วจอตู้เปลี่ยนทันที หน้าที่ไม่มีภาพใช้หน้าตาของโปรแกรม</p>
      <div className="se-actions">
        <button className="primary" onClick={() => void run(api().pickFolder())}>
          เลือกทั้งโฟลเดอร์ (1.png – 7.png)
        </button>
      </div>
      {error && <p className="se-warn">{error}</p>}
      <div className="se-graphics">
        {GRAPHIC_KEYS.map((k, i) => (
          <div key={k} className="se-graphic">
            <div className="se-thumb">{g[k] ? <img src={g[k]!} alt="" /> : <span>ไม่มีภาพ</span>}</div>
            <strong>
              {i + 1}. {GRAPHIC_NAMES[k]}
            </strong>
            <div>
              <button onClick={() => void run(api().pickGraphic(k))}>เลือก</button>{' '}
              <button disabled={!g[k]} onClick={() => void run(api().clearGraphic(k))}>
                เอาออก
              </button>
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

function Printer() {
  const [p, setP] = useState<PrinterInfo | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => void api().printer().then(setP), [])
  useEffect(load, [load])
  const act = async (what: string, job: Promise<string | null>) => {
    setBusy(what)
    setError(await job.catch(String))
    setBusy(null)
    load()
  }
  if (!p) return null
  const names = p.name && !p.printers.includes(p.name) ? [p.name, ...p.printers] : p.printers
  return (
    <fieldset>
      <legend>Printer</legend>
      <label className="se-field">
        <span>ปริ้นเตอร์</span>
        <select
          disabled={busy !== null}
          value={p.name ?? ''}
          onChange={(e) => {
            setError(null)
            setBusy('choose')
            void api()
              .choosePrinter(e.target.value || null)
              .then(setP)
              .finally(() => setBusy(null))
          }}
        >
          <option value="">ยังไม่เลือก</option>
          {names.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      {p.name &&
        (['4x6', '2x6', 'a3'] as const).map((size) => {
          const f = p.forms[size]
          const want = size === 'a3' ? 'A3' : '4×6'
          return (
            <div key={size} className="se-paper">
              <strong>{size === '4x6' ? 'รูป 4×6' : size === '2x6' ? 'รูป 2×6 (ตัดครึ่งแผ่น)' : 'หนังสือพิมพ์ A3 (ไม่มีขอบ)'}</strong>
              <span className={f?.ok ? '' : 'se-warn'}>{!f ? 'ยังไม่ได้ตั้งกระดาษ' : f.ok ? `กระดาษ ${f.paper}` : `กระดาษ ${f.paper} ไม่ใช่ ${want}`}</span>
              {size !== 'a3' && (
                <button disabled={busy !== null} onClick={() => void act(`auto${size}`, api().autoPrinter(size))}>
                  {busy === `auto${size}` ? 'กำลังตั้ง' : size === '2x6' ? 'ตั้งอัตโนมัติ (ตัดครึ่ง)' : 'ตั้งอัตโนมัติ'}
                </button>
              )}
              <button disabled={busy !== null} onClick={() => void act(`setup${size}`, api().setupPrinter(size))}>
                {busy === `setup${size}` ? 'เปิดหน้าตั้งค่าอยู่' : size === 'a3' ? 'ตั้งค่า' : 'ตั้งเองในไดรเวอร์'}
              </button>
              <button disabled={busy !== null} onClick={() => void act(`test${size}`, api().testPrint(size))}>
                {busy === `test${size}` ? 'กำลังพิมพ์' : 'พิมพ์ทดสอบ'}
              </button>
            </div>
          )
        })}
      {(error ?? p.error) && <p className="se-warn">{error ?? p.error}</p>}
    </fieldset>
  )
}

function Reprint() {
  const [list, setList] = useState<RecentPrint[] | null>(null)
  const [pick, setPick] = useState<RecentPrint | null>(null)
  const [copies, setCopies] = useState(1)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => void api().prints().then(setList), [])
  if (!list) return null
  if (list.length === 0) return <p className="se-hint">ยังไม่มีรูปที่พิมพ์</p>
  const print = async () => {
    if (!pick) return
    setBusy(true)
    setMsg(null)
    const error = await api().reprint(pick.sessionId, pick.file, copies)
    setBusy(false)
    setMsg(error ? { ok: false, text: error } : { ok: true, text: `ส่งพิมพ์ ${copies} แผ่นแล้ว` })
  }
  return (
    <>
      <div className="se-actions">
        <Num label="จำนวน" unit="แผ่น" min={1} max={10} value={copies} onChange={setCopies} />
        <button className="primary" disabled={!pick || busy} onClick={() => void print()}>
          {busy ? 'กำลังพิมพ์' : 'พิมพ์'}
        </button>
        {msg && <span className={msg.ok ? 'se-ok' : 'se-warn'}>{msg.text}</span>}
      </div>
      <div className="se-prints">
        {list.map((p) => (
          <button key={p.sessionId + p.file} className={pick === p ? 'se-print on' : 'se-print'} onClick={() => setPick(p)}>
            <img src={`booth://print/${p.sessionId}/${p.file}`} alt="" loading="lazy" />
            <span>{new Date(p.at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' })}</span>
          </button>
        ))}
      </div>
    </>
  )
}
