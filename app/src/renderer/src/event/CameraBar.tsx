import { useEffect, useState } from 'react'
import { CAMERA_SETTINGS, type CameraSettingKey, type CameraSettingsInfo, type TestShot, type Snapshot } from '../../../shared/types'
import './event.css'

// DEC-039/042/043/050: Shutter / F / ISO / WB, test shot and automatic exposure — event notebook and (DEC-055) kiosk settings window

const SETTING_LABEL: Record<CameraSettingKey, string> = { shutterspeed: 'Shutter', aperture: 'F', iso: 'ISO', whitebalance: 'WB' }

export function CameraBar({ s }: { s: Snapshot }) {
  const [cam, setCam] = useState<CameraSettingsInfo | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [test, setTest] = useState<TestShot | 'busy' | null>(null)
  // DEC-050: settings changed since the last test shot → the operator presses "ถ่ายทดสอบแสง" when done (never shot by itself)
  const [changed, setChanged] = useState(false)
  const free = s.state === 'Idle' || s.state === 'ShowQR' || s.state === 'DeviceError' || s.state === 'Error'
  const run = async (job: () => Promise<TestShot | string>) => {
    setTest('busy')
    setNote(null)
    const r = await job()
    if (typeof r === 'string') {
      setNote(r)
      setTest(null)
    } else {
      setTest(r)
      setChanged(false)
    }
    await window.booth.event.camera().then(setCam)
  }
  const testShot = () => run(() => window.booth.event.testShot())
  const autoExposure = () => run(() => window.booth.event.autoExposure())
  // DEC-043: set what the test shot suggested, then shoot again to check it
  const useAdvice = (change: Record<string, string>) => run(() => window.booth.event.applyAdvice(change))
  const shooting = s.state === 'Countdown' || s.state === 'Shooting' || s.state === 'CheckDevices' || s.state === 'RecoverCamera'
  const load = () => void window.booth.event.camera().then(setCam)
  useEffect(() => {
    if (shooting) return
    load()
    const id = setInterval(() => !busy && load(), 5000)
    return () => clearInterval(id)
  }, [shooting, busy])

  if (cam === null) return null // webcam / mock: nothing to set
  const set = async (key: CameraSettingKey, value: string) => {
    setBusy(true)
    const err = await window.booth.event.setCamera(key, value)
    setNote(err)
    // the camera takes a moment to apply it
    await new Promise((r) => setTimeout(r, 400))
    await window.booth.event.camera().then(setCam)
    setBusy(false)
    // DEC-050: no shot by itself (it fired while the operator was still setting); the button asks for one instead
    if (!err) setChanged(true)
  }
  const settings = cam?.settings ?? {}
  const can = (k: CameraSettingKey) => !!settings[k] && settings[k]!.enabled !== false && settings[k]!.values.length > 0
  const locked = cam && !cam.error && (!can('shutterspeed') || !can('aperture'))
  return (
    <div className="ev-camset">
      {CAMERA_SETTINGS.map((k) => {
        const e = settings[k]
        return (
          <label key={k}>
            <span>{SETTING_LABEL[k]}</span>
            <select disabled={!can(k) || busy || shooting} value={e?.value ?? ''} onChange={(ev) => void set(k, ev.target.value)}>
              {e ? (e.values.includes(e.value) ? e.values : [e.value, ...e.values]).map((v) => <option key={v}>{v}</option>) : <option value="">—</option>}
            </select>
          </label>
        )
      })}
      {cam === undefined && <span className="ev-note">กำลังอ่านค่ากล้อง</span>}
      {cam?.error && <span className="ev-note">อ่านค่ากล้องไม่ได้: {cam.error}</span>}
      {cam?.restored && <span className="ev-note">{cam.restored}</span>}
      {locked && (
        <span className="ev-note">
          {cam.mode ? `กล้องอยู่โหมด ${cam.mode} — ` : ''}ปรับ Shutter และ F ได้เมื่อหมุนวงแหวนโหมดบนกล้องเป็น M (S ปรับได้แค่ Shutter, A ปรับได้แค่ F)
        </span>
      )}
      <label className="ev-sim" title="ไลฟ์วิวบนจอปรับแสงและสีให้เหมือนรูปที่ถ่ายล่าสุด; เปลี่ยนค่ากล้องแล้วถ่ายทดสอบให้เอง 1 รูป">
        <input type="checkbox" checked={s.liveView.simulate !== false} onChange={(e) => void window.booth.event.simulate(e.target.checked)} />
        <span>ภาพจำลองแสง{s.liveView.simulate !== false && !s.liveView.look ? ' (รอถ่ายทดสอบ 1 รูป)' : ''}</span>
      </label>
      {changed && test !== 'busy' && <span className="ev-note">ตั้งเสร็จแล้วกด "ถ่ายทดสอบแสง" เพื่อให้ภาพจำลองแสงตรงกับค่าใหม่</span>}
      <button className={changed ? 'ev-test ev-test-now' : 'ev-test'} disabled={!free || busy || test === 'busy'} onClick={() => void testShot()}>
        {test === 'busy' ? 'กำลังถ่ายทดสอบ…' : 'ถ่ายทดสอบแสง'}
      </button>
      <button className="ev-test" disabled={!free || busy || test === 'busy'} onClick={() => void autoExposure()} title="ถ่ายทดสอบแล้วปรับค่ากล้องเอง จนหน้าคนสว่างพอดี (ไม่เกิน 4 รูป)">
        ปรับแสงอัตโนมัติ
      </button>
      {note && <span className="ev-note">{note}</span>}
      {test && test !== 'busy' && (
        <TestShotView
          t={test}
          again={free ? () => void testShot() : undefined}
          apply={free ? (c) => void useAdvice(c) : undefined}
          close={() => setTest(null)}
        />
      )}
    </div>
  )
}

/** DEC-042: the live view of this camera cannot show the real exposure; a real photo can */
function TestShotView({ t, again, apply, close }: { t: TestShot; again?: () => void; apply?: (change: Record<string, string>) => void; close: () => void }) {
  const hints: string[] = []
  const good = Math.abs(t.need) <= 0.35
  if (!good) hints.push(`${t.faceMean !== undefined ? 'หน้าคน' : 'ภาพ'}${t.need > 0 ? 'มืด' : 'สว่าง'}ไป ${Math.abs(t.need).toFixed(1)} stop`)
  if (t.bright >= 2) hints.push(`ขาวจนไม่เห็นรายละเอียด ${t.bright}%`)
  if (t.dark >= 5) hints.push(`ดำจนไม่เห็นรายละเอียด ${t.dark}%`)
  const used = [t.settings.shutterspeed, t.settings.aperture && `F${t.settings.aperture}`, t.settings.iso && `ISO ${t.settings.iso}`, t.settings.whitebalance].filter(Boolean).join(' · ')
  const shot = [t.shot.shutter, t.shot.f && `F${t.shot.f}`, t.shot.iso && `ISO ${t.shot.iso}`].filter(Boolean).join(' · ')
  const change = t.advice && Object.entries(t.advice.change)
  return (
    <div className="ev-testshot">
      <img src={t.url} alt="" />
      <div className="ev-testinfo">
        <div>ตั้งไว้: {used}</div>
        {shot && <div>ถ่ายจริง (จากไฟล์รูป): {shot}</div>}
        {t.mismatch.map((m) => (
          <div key={m} className="ev-note">
            ⚠ {m}
          </div>
        ))}
        <div>
          สว่างเฉลี่ย <b>{t.mean}</b>/255{t.faceMean !== undefined && <> · หน้าคน <b>{t.faceMean}</b>/255</>} · ขาวเกิน {t.bright}% · ดำเกิน {t.dark}%
        </div>
        <div className={hints.length ? 'ev-note' : 'ev-ok'}>{hints.length ? hints.join(' · ') : 'แสงพอดี'}</div>
        {t.tries && <div>ปรับอัตโนมัติ ถ่ายไป {t.tries} รูป{good ? '' : ' — ยังไม่พอดี ลองเพิ่มไฟหรือปรับเอง'}</div>}
        {!good && change && change.length > 0 && (
          <div>
            ค่าแนะนำ: {change.map(([k, v]) => `${SETTING_LABEL[k as CameraSettingKey] ?? k} ${v}`).join(' · ')}
          </div>
        )}
        {!good && t.advice === null && <div className="ev-note">ปรับค่ากล้องต่อไม่ได้แล้ว — เพิ่มหรือลดไฟแทน</div>}
        <div className="ev-row">
          {apply && !good && change && change.length > 0 && <button onClick={() => apply(t.advice!.change)}>ใช้ค่าแนะนำแล้วถ่ายทดสอบ</button>}
          {again && <button onClick={again}>ถ่ายทดสอบอีกครั้ง</button>}
          <button className="ev-quiet" onClick={close}>
            ปิด
          </button>
        </div>
      </div>
    </div>
  )
}
