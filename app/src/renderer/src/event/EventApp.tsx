import { useEffect, useRef, useState } from 'react'
import type { PhotoEdit } from '../../../shared/edit'
import { CAMERA_SETTINGS, type CameraSettingKey, type CameraSettingsInfo, type EventInfo, type TestShot, type Snapshot, type TemplateInfo } from '../../../shared/types'
import { grabFrame, LiveView, probeWebcam, setCameraConfig } from '../liveview'
import { send, useRemaining } from '../screens/common'
import './event.css'

// DEC-036: an event run from a notebook. The notebook picks the frame, shoots, retakes, cancels; the print comes out
// straight away. A second screen (HDMI) shows the guests the live view; without one the notebook shows it.
// Guests get their files from one QR sign next to the booth: every round is on the event's page — photos only,
// no video or GIF (DEC-037).

window.booth.handleRpc('camera:grab', grabFrame)
window.booth.handleRpc('camera:probe', probeWebcam)

const isGuest = location.hash === '#guest'

export function EventApp() {
  const [s, setS] = useState<Snapshot | null>(null)
  const [info, setInfo] = useState<EventInfo | null>(null)

  useEffect(() => {
    const apply = (snap: Snapshot) => {
      setCameraConfig(snap.liveView)
      setS(snap)
    }
    const off = window.booth.onSnapshot(apply)
    void window.booth.getSnapshot().then(apply)
    return off
  }, [])

  // the rounds list changes as uploads finish: look again now and then
  const state = s?.state
  useEffect(() => {
    if (isGuest) return
    const load = () => void window.booth.event.info().then(setInfo)
    load()
    const id = setInterval(load, 5000)
    return () => clearInterval(id)
  }, [state])

  if (!s) return null
  if (isGuest) return <GuestScreen s={s} />
  if (!info) return null
  return <Operator s={s} info={info} reload={() => void window.booth.event.info().then(setInfo)} />
}

// ------------------------------------------------------------------------------------------------ camera

/** The live view with what goes on top of it: countdown, flash, the shot just taken, the print. */
function CameraPane({ s, guest }: { s: Snapshot; guest: boolean }) {
  // DEC-037: an event gives photos only, so the countdown is not recorded
  const r = useRemaining(s.deadline)
  const sv = s.session
  const last = sv?.captures[sv.shotIndex - 1]
  const printing = s.state === 'Compose' || s.state === 'Print' || s.state === 'ShowQR'
  return (
    <div className="ev-camera">
      <LiveView cfg={s.liveView} guide={guideFor(s)} />
      {sv && sv.shotsTotal > 0 && !printing && (
        <div className="ev-shot">
          รูปที่ {Math.max(1, sv.shotIndex)}/{sv.shotsTotal}
        </div>
      )}
      {s.state === 'Countdown' && <div className="countdown">{r}</div>}
      {s.state === 'Shooting' && <div className="flash" />}
      {s.state === 'Review' && last && <img className="review" src={last} alt="" />}
      {printing && (
        <div className="ev-print">
          {sv?.printUrl ? <img src={sv.printUrl} alt="" /> : <div className="ev-wait">กำลังเตรียมรูป</div>}
          {guest && (
            <p>
              {s.state === 'ShowQR' ? 'รับรูปที่ปริ้นเตอร์ได้เลย' : 'กำลังพิมพ์'}
              <br />
              <span>อยากได้ไฟล์ สแกน QR ที่ป้ายข้างตู้</span>
            </p>
          )}
        </div>
      )}
      {guest && !printing && guestCaption(s) && <p className="ev-caption">{guestCaption(s)}</p>}
    </div>
  )
}

/** DEC-051: while a round is being shot, the part of the live view that goes into this photo's place in the frame */
function guideFor(s: Snapshot): number | undefined {
  const sv = s.session
  if (!sv?.slotAspects || !['Instruction', 'Countdown', 'Shooting'].includes(s.state)) return undefined
  return sv.slotAspects[Math.max(1, sv.shotIndex) - 1]
}

function guestCaption(s: Snapshot): string {
  switch (s.state) {
    case 'Idle':
    case 'CheckDevices':
    case 'SelectTemplate':
      return 'จัดท่าดูในจอได้เลย'
    case 'Instruction':
      return 'พร้อมแล้ว รอช่างภาพกดถ่าย'
    case 'Review':
      return 'รูปนี้โอเคไหม'
    case 'RecoverCamera':
      return 'รอสักครู่'
    default:
      return ''
  }
}

function GuestScreen({ s }: { s: Snapshot }) {
  return (
    <div className="ev-guest">
      <CameraPane s={s} guest />
    </div>
  )
}

// ------------------------------------------------------------------------------------------------ notebook

function Operator({ s, info, reload }: { s: Snapshot; info: EventInfo; reload: () => void }) {
  const primary = primaryAction(s)
  // Space / PageDown (what a presenter clicker sends) = the big button
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if ((e.key === ' ' || e.key === 'PageDown') && primary) {
        e.preventDefault()
        primary.run()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [primary])

  return (
    <div className="ev-operator">
      <EventBar info={info} reload={reload} />
      <div className="ev-body">
        {!info.guestScreen && (
          <div className="ev-left">
            <CameraPane s={s} guest={false} />
          </div>
        )}
        <div className="ev-main">
          <CameraBar s={s} />
          <EditBar info={info} reload={reload} busy={!['Idle', 'ShowQR', 'DeviceError', 'Error'].includes(s.state)} />
          <Controls s={s} primary={primary} />
        </div>
        <Rounds info={info} reload={reload} />
      </div>
    </div>
  )
}

// DEC-046: how every photo of this event is edited — set once, used for every round of the event
function EditBar({ info, reload, busy }: { info: EventInfo; reload: () => void; busy: boolean }) {
  const saved: PhotoEdit = info.edit ?? { look: '', smooth: 0, blemish: false }
  const [e, setE] = useState<PhotoEdit>(saved)
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  // another event / a reload brings its own setting
  const key = `${info.code}:${JSON.stringify(info.edit ?? null)}`
  useEffect(() => setE(saved), [key])
  const save = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const change = (next: PhotoEdit) => {
    const clean = { ...next, ...(next.blemish ? {} : { moles: undefined }) }
    setE(clean)
    clearTimeout(save.current)
    save.current = setTimeout(() => {
      void window.booth.event.setEdit(clean).then((r) => {
        setNote(r)
        reload()
      })
    }, 400)
  }
  // the newest round of this event, or the newest test shot, shows what the setting does
  const source = info.rounds[0]?.id ?? (info.testShot ? 'test' : null)
  const url = (x: PhotoEdit) =>
    source ? `booth://edit/${source}/photo?smooth=${x.smooth}&blemish=${x.blemish}&moles=${x.moles === true}&size=900&crop=face` : null
  const summary = [e.smooth > 0 ? `หน้าใส ${e.smooth}%` : null, e.blemish ? (e.moles ? 'ลบสิว+ไฝ' : 'ลบสิว') : null].filter(Boolean).join(' · ') || 'ไม่แต่ง'
  return (
    <div className="ev-edit">
      <button className="ev-quiet" onClick={() => setOpen(!open)}>
        แต่งรูปทุกรูปของงานนี้: <b>{summary}</b> {open ? '▲' : '▼'}
      </button>
      {open && (
        <div className="ev-editbox">
          <label>
            <span>หน้าใส {e.smooth}%</span>
            <input type="range" min={0} max={100} step={5} value={e.smooth} onChange={(x) => change({ ...e, smooth: Number(x.target.value) })} />
          </label>
          <label>
            <input type="checkbox" checked={e.blemish} onChange={(x) => change({ ...e, blemish: x.target.checked })} />
            <span>ลบสิว</span>
          </label>
          <label className={e.blemish ? '' : 'ev-off'}>
            <input type="checkbox" disabled={!e.blemish} checked={e.blemish && e.moles === true} onChange={(x) => change({ ...e, moles: x.target.checked })} />
            <span>ลบไฝด้วย</span>
          </label>
          <div className="ev-note">
            ใช้กับทุกรอบของงานนี้ตั้งแต่รอบถัดไป{busy ? ' (รอบที่กำลังถ่ายใช้ค่าเดิม)' : ''} · รอบที่ถ่ายไปแล้วไม่เปลี่ยน
          </div>
          {note && <div className="ev-note">{note}</div>}
          {source ? (
            <div className="ev-editpreview">
              <figure>
                <img src={url({ look: '', smooth: 0, blemish: false })!} alt="" />
                <figcaption>ไม่แต่ง</figcaption>
              </figure>
              <figure>
                <img key={JSON.stringify(e)} src={url(e)!} alt="" />
                <figcaption>{summary}</figcaption>
              </figure>
            </div>
          ) : (
            <div className="ev-note">ถ่ายทดสอบแสง 1 รูป (มีคนในรูป) เพื่อดูตัวอย่าง</div>
          )}
        </div>
      )}
    </div>
  )
}

// DEC-039: the DSLR's exposure, set from here. Read again now and then: someone may turn a dial on the camera.
const SETTING_LABEL: Record<CameraSettingKey, string> = { shutterspeed: 'Shutter', aperture: 'F', iso: 'ISO', whitebalance: 'WB' }

function CameraBar({ s }: { s: Snapshot }) {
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

interface Action {
  label: string
  run: () => void
}

function primaryAction(s: Snapshot): Action | null {
  const sv = s.session
  if (s.state === 'Instruction') return { label: `ถ่าย (รูปที่ 1/${sv?.shotsTotal ?? 1})`, run: () => send({ type: 'START_CAPTURE' }) }
  if (s.state === 'Review' && sv) {
    const more = sv.shotIndex < sv.shotsTotal
    return { label: more ? `ใช้รูปนี้ ถ่ายรูปที่ ${sv.shotIndex + 1}` : 'ใช้รูปนี้ แล้วพิมพ์', run: () => send({ type: 'ACCEPT_SHOT' }) }
  }
  return null
}

function Controls({ s, primary }: { s: Snapshot; primary: Action | null }) {
  const r = useRemaining(s.deadline)
  const sv = s.session
  const cancel = (
    <button className="ev-cancel" onClick={() => send({ type: 'CANCEL_SESSION' })}>
      ยกเลิกรอบนี้
    </button>
  )
  switch (s.state) {
    case 'Idle':
    case 'ShowQR':
    case 'SelectTemplate':
    case 'DeviceError':
    case 'Error':
      return <FramePicker s={s} />
    case 'CheckDevices':
      return <Status text="กำลังเช็กกล้องและปริ้นเตอร์" />
    case 'Instruction':
      return (
        <div className="ev-controls">
          <h2>{frameName(s)}</h2>
          <button className="ev-primary" onClick={primary!.run}>
            {primary!.label}
          </button>
          {cancel}
        </div>
      )
    case 'Countdown':
      return (
        <div className="ev-controls">
          <h2>
            รูปที่ {sv?.shotIndex}/{sv?.shotsTotal}
          </h2>
          <div className="ev-count">{r}</div>
          {cancel}
        </div>
      )
    case 'Shooting':
      return <Status text="กำลังถ่าย" />
    case 'RecoverCamera':
      return <Status text="กล้องไม่ตอบ กำลังลองใหม่" />
    case 'Review': {
      const last = sv?.captures[sv.shotIndex - 1]
      return (
        <div className="ev-controls">
          <h2>
            รูปที่ {sv?.shotIndex}/{sv?.shotsTotal}
          </h2>
          {last && <img className="ev-last" src={last} alt="" />}
          <div className="ev-row">
            <button className="ev-retake" onClick={() => send({ type: 'RETAKE' })}>
              ถ่ายใหม่
            </button>
            <button className="ev-primary" onClick={primary!.run}>
              {primary!.label}
            </button>
          </div>
          {cancel}
        </div>
      )
    }
    case 'Compose':
    case 'Print':
      return <Status text="กำลังพิมพ์" />
    default:
      return <Status text="" />
  }
}

function frameName(s: Snapshot): string {
  return s.templates.find((t) => t.id === s.session?.templateId)?.name ?? ''
}

function Status({ text }: { text: string }) {
  return (
    <div className="ev-controls">
      <div className="ev-wait">{text}</div>
    </div>
  )
}

/** Start of every round: the frame. Also while the last print is still on the guest screen. */
function FramePicker({ s }: { s: Snapshot }) {
  const pick = (t: TemplateInfo) => send(s.state === 'SelectTemplate' ? { type: 'SELECT_TEMPLATE', id: t.id } : { type: 'START_WITH_TEMPLATE', id: t.id })
  return (
    <div className="ev-frames-wrap">
      {(s.state === 'Error' || s.state === 'DeviceError') && s.error && <div className="ev-error">{s.error.message}</div>}
      {s.state === 'ShowQR' && <div className="ev-done">พิมพ์รอบที่แล้วเสร็จแล้ว</div>}
      <h2>เลือกกรอบ เพื่อเริ่มรอบใหม่</h2>
      <div className="ev-frames">
        {s.templates.map((t) => (
          <button key={t.id} className="ev-frame" onClick={() => pick(t)}>
            {t.previewUrl ? <img src={t.previewUrl} alt="" /> : <div className="ev-noimg" />}
            <span>
              {t.name} · {t.shots} รูป
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

function EventBar({ info, reload }: { info: EventInfo; reload: () => void }) {
  const [editing, setEditing] = useState<'rename' | 'new' | null>(null)
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const save = async () => {
    if (editing === 'rename') await window.booth.event.rename(name)
    if (editing === 'new') await window.booth.event.newEvent(name)
    setEditing(null)
    setNote(editing === 'new' ? 'เริ่มงานใหม่แล้ว พิมพ์ป้าย QR ใหม่ด้วย' : '')
    reload()
  }
  return (
    <div className="ev-bar">
      {editing ? (
        <>
          <input autoFocus value={name} placeholder="ชื่องาน" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
          <button onClick={() => void save()}>{editing === 'new' ? 'เริ่มงานใหม่' : 'บันทึกชื่อ'}</button>
          <button className="ev-quiet" onClick={() => setEditing(null)}>
            ไม่ทำ
          </button>
          {editing === 'new' && <span className="ev-note">งานใหม่ได้ QR ใหม่ ป้ายเดิมจะไม่มีรูปรอบต่อไป</span>}
        </>
      ) : (
        <>
          <b>{info.name ?? 'งาน'}</b>
          <button
            className="ev-quiet"
            onClick={() => {
              setName(info.name ?? '')
              setEditing('rename')
            }}
          >
            เปลี่ยนชื่อ
          </button>
          <button
            onClick={async () => {
              const err = await window.booth.event.saveSign()
              setNote(err ?? 'บันทึกป้าย QR แล้ว (เปิดโฟลเดอร์ให้แล้ว) พิมพ์แล้วแปะข้างตู้')
            }}
          >
            ป้าย QR
          </button>
          <button
            className="ev-quiet"
            onClick={() => {
              setName('')
              setEditing('new')
            }}
          >
            งานใหม่
          </button>
          {!info.link && <span className="ev-note">ยังไม่ได้ตั้งเว็บรับรูป: ลูกค้าจะยังสแกนรับไฟล์ไม่ได้</span>}
          {note && <span className="ev-note">{note}</span>}
        </>
      )}
    </div>
  )
}

/** The latest rounds; a guest who does not want theirs online → take it off the page (the files are deleted). */
function Rounds({ info, reload }: { info: EventInfo; reload: () => void }) {
  const [sure, setSure] = useState<string | null>(null)
  return (
    <div className="ev-rounds">
      <h3>รอบล่าสุด</h3>
      {!info.rounds.length && <p className="ev-soft">ยังไม่มี</p>}
      {info.rounds.map((r) => (
        <div key={r.id} className={`ev-round${r.hidden ? ' hidden' : ''}`}>
          <img src={`booth://print/${r.id}/${r.print}`} alt="" />
          <div>
            <b>
              {r.id.slice(8, 10)}:{r.id.slice(10, 12)}
            </b>
            <span className="ev-soft">{r.hidden ? 'เอาออกจากเว็บแล้ว' : r.online ? 'ขึ้นเว็บแล้ว' : 'กำลังขึ้นเว็บ'}</span>
            <button
              className="ev-quiet"
              onClick={async () => {
                if (!r.hidden && sure !== r.id) return setSure(r.id)
                setSure(null)
                await window.booth.event.setHidden(r.id, !r.hidden)
                reload()
              }}
            >
              {r.hidden ? 'นำกลับขึ้นเว็บ' : sure === r.id ? 'แน่ใจ? กดอีกครั้ง' : 'เอาออกจากเว็บ'}
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
