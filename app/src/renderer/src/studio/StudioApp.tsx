import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  EXPOSURE,
  formatQueue,
  parseQueue,
  summarizeQueues,
  type CameraInfo,
  type PrinterInfo,
  type ExposureKey,
  type JobStatus,
  type QueueSummary,
  type RemoteInfo,
  type ShareInfo,
  type StudioCommand,
  type StudioJob,
  type StudioState,
  type SwitchAction,
  type SwitchInfo
} from '../../../shared/studio'
import { Smooth } from '../Smooth'
import { Events } from './Events'
import { FramePicker, type FrameLink } from './FramePicker'
import './studio.css'

// The PC screen (DEC-020, DEC-022): the photographer opens queues and sees photos arrive, staff watch the print queue.
// Choosing the frame normally happens on the iPad; the same page is available here if the iPad is out of action.

const STATUS: Record<JobStatus, string> = {
  composing: 'กำลังประกอบรูป',
  waiting: 'รอพิมพ์',
  printing: 'กำลังพิมพ์',
  printed: 'พิมพ์แล้ว',
  failed: 'มีปัญหา',
  cancelled: 'ยกเลิกแล้ว'
}

const run = (cmd: StudioCommand) => window.booth.studio.command(cmd)
const LINK: FrameLink = { run, online: true, thumb: (id) => `booth://studio/thumb/${id}.jpg`, frame: (t) => t.previewUrl }

type View = 'shoot' | 'frame' | 'events' | 'setup'

function useCamera(): { camera: CameraInfo | null; reload: () => void } {
  const [camera, setCamera] = useState<CameraInfo | null>(null)
  const reload = useCallback(() => void window.booth.studio.camera().then(setCamera), [])
  useEffect(() => {
    reload()
    const t = setInterval(reload, 2000)
    return () => clearInterval(t)
  }, [reload])
  return { camera, reload }
}

function useShare(): { share: ShareInfo | null; reload: () => void } {
  const [share, setShare] = useState<ShareInfo | null>(null)
  const reload = useCallback(() => void window.booth.studio.share().then(setShare), [])
  useEffect(() => {
    reload()
    const t = setInterval(reload, 3000)
    return () => clearInterval(t)
  }, [reload])
  return { share, reload }
}

export function StudioApp() {
  const [s, setS] = useState<StudioState | null>(null)
  const [view, setView] = useState<View>('shoot')
  const { share, reload } = useShare()
  const { camera, reload: reloadCamera } = useCamera()
  useEffect(() => {
    const off = window.booth.studio.onState(setS)
    void window.booth.studio.getState().then((first) => setS((cur) => cur ?? first))
    return off
  }, [])
  if (!s) return null
  const open = s.jobs.filter((j) => ['composing', 'waiting', 'printing'].includes(j.status))
  const tab = (v: View, label: string) => (
    <button className={view === v ? 'on' : ''} aria-pressed={view === v} onClick={() => setView(v)}>
      {label}
    </button>
  )
  return (
    <div className="studio">
      <header className="st-head">
        <strong>{s.eventName}</strong>
        {tab('shoot', 'ถ่ายรูป')}
        {tab('frame', 'เลือกกรอบบนคอม')}
        {tab('events', 'งาน')}
        {tab('setup', 'ตั้งค่า')}
        <span className="st-grow" />
        {s.printer.id === 'mock' && <span className="st-pick">โหมดทดสอบ: พิมพ์ลงไฟล์ ยังไม่ออกกระดาษ</span>}
        {share?.link && share.pending > 0 && <span>รอขึ้นเว็บ {share.pending} คิว</span>}
        <span>รอพิมพ์ {open.reduce((n, j) => n + j.copies, 0)} ใบ</span>
        <button onClick={() => void run({ type: 'pause', paused: !s.printer.paused })}>{s.printer.paused ? 'พิมพ์ต่อ' : 'พักการพิมพ์'}</button>
      </header>
      <Alerts s={s} share={share} camera={camera} />
      {view === 'shoot' && (
        <div className="st-body">
          <div className="st-left">
            {camera && camera.state !== 'off' && <Camera c={camera} reload={reloadCamera} />}
            <Shoot s={s} share={share} reload={reload} />
          </div>
          <Jobs s={s} />
        </div>
      )}
      {view === 'frame' && <FramePicker s={s} link={LINK} />}
      {view === 'events' && <Events s={s} />}
      {view === 'setup' && <Setup s={s} share={share} />}
    </div>
  )
}

function Alerts({ s, share, camera }: { s: StudioState; share: ShareInfo | null; camera: CameraInfo | null }) {
  const list: string[] = []
  const loose = s.photos.filter((p) => p.queue === null).length
  if (camera?.lost) list.push('กล้องหลุด ตรวจสาย USB และแบตเตอรี่ รูปที่ถ่ายระหว่างนี้ยังอยู่ใน SD card')
  if (camera?.error) list.push(camera.error)
  if (s.ingest.error) list.push(s.ingest.error)
  if (s.ingest.rawSeen) list.push('พบไฟล์ RAW ในโฟลเดอร์กล้อง โปรแกรมใช้เฉพาะ JPEG ให้ตั้งกล้องเป็น JPEG หรือ RAW+JPEG')
  if (s.ingest.rejected.length) list.push(`เปิดรูปไม่ได้ ${s.ingest.rejected.length} ไฟล์: ${s.ingest.rejected.slice(-3).join(', ')} ให้ถ่ายใหม่`)
  if (loose) list.push(`มี ${loose} รูปที่ถ่ายก่อนเปิดคิวแรก เลือก "ไม่มีคิว" แล้วย้ายไปคิวที่ถูก หรือลบถ้าเป็นรูปทดสอบ`)
  if (!s.printer.ready) list.push(`ปริ้นเตอร์ไม่พร้อม: ${s.printer.error ?? ''} งานยังอยู่ในคิวและจะพิมพ์ต่อเอง`)
  if (share?.error) list.push(`${share.error} รูปค้างอยู่ ${share.pending} คิว จะส่งขึ้นเว็บเองเมื่อต่อได้ การถ่ายและพิมพ์ยังทำได้ปกติ`)
  if (s.printer.paused) list.push('พักการพิมพ์อยู่')
  if (s.disk.low) list.push(`พื้นที่ดิสก์เหลือ ${s.disk.freeGb} GB`)
  if (!list.length) return null
  return (
    <div className="st-alerts" role="alert">
      {list.map((m) => (
        <div key={m}>{m}</div>
      ))}
    </div>
  )
}

const CAMERA_TEXT: Record<CameraInfo['state'], string> = {
  off: '',
  not_installed: 'ไม่พบตัวคุมกล้อง ติดตั้ง Photobooth ใหม่ หรือใช้โปรแกรมกล้องอื่นที่เซฟรูปลงโฟลเดอร์ของงาน',
  starting: 'กำลังเปิดโปรแกรมกล้อง',
  no_camera: 'ยังไม่พบกล้อง เสียบสาย USB แล้วเปิดกล้อง',
  ready: '',
  stuck: 'โปรแกรมกล้องไม่ตอบ ปิด digiCamControl แล้วโปรแกรมนี้จะเปิดให้ใหม่',
  other_program: 'มีโปรแกรมกล้องอื่นเปิดอยู่และอาจแย่งกล้อง (digiCamControl, EOS Utility หรือ NX Tether) ปิดโปรแกรมนั้นก่อน'
}
const EXPOSURE_LABEL: Record<ExposureKey, string> = { shutterspeed: 'Shutter', aperture: 'F', iso: 'ISO' }

function Camera({ c, reload }: { c: CameraInfo; reload: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = async (job: Promise<string | null>) => {
    setBusy(true)
    setError(await job.catch(String))
    setBusy(false)
    reload()
  }
  return (
    <div className="st-camera">
      <span className={c.state === 'ready' ? 'st-ok' : 'st-pick'}>{c.state === 'ready' ? c.name : CAMERA_TEXT[c.state]}</span>
      {c.state === 'ready' && (
        <>
          {EXPOSURE.map((k) => {
            const e = c.exposure[k]
            return (
              e && (
                <label key={k}>
                  {EXPOSURE_LABEL[k]}
                  <select disabled={busy} value={e.value} onChange={(ev) => void act(window.booth.studio.setExposure(k, ev.target.value))}>
                    {(e.values.includes(e.value) ? e.values : [e.value, ...e.values]).map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              )
            )
          })}
          <button disabled={busy} onClick={() => void act(window.booth.studio.shoot())}>
            ถ่ายจากคอม 1 รูป
          </button>
        </>
      )}
      {error && <span className="st-warn">{error}</span>}
    </div>
  )
}

function Shoot({ s, share, reload }: { s: StudioState; share: ShareInfo | null; reload: () => void }) {
  const queues = useMemo(() => summarizeQueues(s), [s])
  /** undefined = follow the current queue */
  const [shown, setShown] = useState<number | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const viewing = shown === undefined ? s.currentQueue : shown
  const group = queues.find((q) => q.queue === viewing)

  const next = async () => {
    const r = await run({ type: 'nextQueue', from: s.currentQueue })
    setError(r.ok ? null : r.error)
    setShown(undefined)
  }
  return (
    <section className="st-shoot">
      <div className="st-now">
        <div>
          <span>{s.currentQueue === null ? 'ยังไม่ได้เปิดคิว' : 'กำลังถ่ายคิว'}</span>
          <b>{s.currentQueue === null ? '–' : formatQueue(s.currentQueue)}</b>
        </div>
        <div className="st-count">
          <b>{queues.find((q) => q.queue === s.currentQueue && q.queue !== null)?.photoIds.length ?? 0}</b>
          <span>รูปเข้าแล้ว</span>
        </div>
        <button className="fp-print" onClick={() => void next()}>
          {s.currentQueue === null ? 'เปิดคิวแรก' : `คิวถัดไป ${formatQueue(s.lastQueue + 1)}`}
        </button>
      </div>
      {error && <p className="st-warn">{error}</p>}
      <nav className="fp-queues" aria-label="ดูรูปของคิว">
        {[...queues].reverse().map((q) => (
          <button key={q.queue ?? 'none'} className={q.queue === viewing ? 'on' : ''} onClick={() => setShown(q.queue === s.currentQueue ? undefined : q.queue)}>
            <b>{q.queue === null ? 'ไม่มีคิว' : formatQueue(q.queue)}</b>
            <span>{q.jobs.length ? 'สั่งพิมพ์แล้ว' : `${q.photoIds.length} รูป`}</span>
          </button>
        ))}
      </nav>
      {group && <QueuePhotos key={group.queue ?? 'none'} s={s} group={group} share={share} reload={reload} />}
    </section>
  )
}

function QueuePhotos({ s, group, share, reload }: { s: StudioState; group: QueueSummary; share: ShareInfo | null; reload: () => void }) {
  const hidden = group.queue !== null && !!share?.hidden.includes(group.queue)
  const [picked, setPicked] = useState<string[]>([])
  const [target, setTarget] = useState('')
  const [error, setError] = useState<string | null>(null)
  const move = async () => {
    const q = parseQueue(target, s.lastQueue)
    if (q === null) return setError(`เลขคิวต้องเป็น 1–${s.lastQueue}`)
    const r = await run({ type: 'movePhotos', photoIds: picked, queue: q })
    setError(r.ok ? null : r.error)
    if (r.ok) {
      setPicked([])
      setTarget('')
    }
  }
  return (
    <>
      <div className="st-bar">
        {picked.length === 0 ? (
          <span>คลิกรูปเพื่อย้ายคิวหรือลบ</span>
        ) : (
          <>
            <span>ย้าย {picked.length} รูปไปคิว</span>
            <input autoFocus value={target} inputMode="numeric" onChange={(e) => setTarget(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void move()} />
            <button onClick={() => void move()}>ย้าย</button>
            <button
              onClick={() =>
                void run({ type: 'deletePhotos', photoIds: picked }).then((r) => {
                  setError(r.ok ? null : r.error)
                  if (r.ok) setPicked([])
                })
              }
            >
              ลบ {picked.length} รูป
            </button>
            <button onClick={() => setPicked([])}>ยกเลิก</button>
          </>
        )}
        {error && <span className="st-warn">{error}</span>}
        <span className="st-grow" />
        {share?.link && group.queue !== null && group.jobs.length > 0 && (
          <button onClick={() => void window.booth.studio.setHidden(group.queue!, !hidden).then(reload)}>
            {hidden ? 'ไม่อยู่บนเว็บ · นำกลับขึ้นเว็บ' : 'ลบคิวนี้ออกจากเว็บ'}
          </button>
        )}
        {group.queue !== null && group.queue !== s.currentQueue && (
          <button onClick={() => void run({ type: 'openQueue', queue: group.queue! })}>ถ่ายเพิ่มในคิว {formatQueue(group.queue)}</button>
        )}
      </div>
      <div className="st-grid">
        {group.photoIds.length === 0 && <div className="fp-empty">รอรูปจากกล้อง</div>}
        {group.photoIds.map((id) => (
          <button key={id} className={picked.includes(id) ? 'on' : ''} aria-pressed={picked.includes(id)} onClick={() => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])}>
            <img src={LINK.thumb(id)} alt="" loading="lazy" />
          </button>
        ))}
      </div>
    </>
  )
}

function Printer() {
  const [p, setP] = useState<PrinterInfo | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => void window.booth.studio.printer().then(setP), [])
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
    <>
      <h2 className="st-gap">ปริ้นเตอร์</h2>
      <select
        aria-label="ปริ้นเตอร์"
        disabled={busy !== null}
        value={p.name ?? ''}
        onChange={(e) => {
          setError(null)
          void window.booth.studio.choosePrinter(e.target.value || null).then(setP)
        }}
      >
        <option value="">ยังไม่เลือก (พิมพ์ลงไฟล์เพื่อทดสอบ)</option>
        {names.map((n) => (
          <option key={n}>{n}</option>
        ))}
      </select>
      {p.name &&
        (['4x6', '2x6'] as const).map((size) => {
          const f = p.forms[size]
          return (
            <div key={size} className="st-paper">
              <strong>{size === '4x6' ? 'รูป 4×6' : 'รูป 2×6 (ตัดครึ่งแผ่น)'}</strong>
              <p className={f?.ok ? '' : 'st-pick'}>
                {!f
                  ? size === '4x6'
                    ? 'ยังไม่ได้ตั้ง กดตั้งค่าแล้วเลือกกระดาษ 4×6 แบบไม่มีขอบ'
                    : 'ยังไม่ได้ตั้ง กดตั้งค่าแล้วเลือกกระดาษ 4×6 และเปิดตัดครึ่ง (2inch cut)'
                  : f.ok
                    ? `กระดาษ ${f.paper}`
                    : `กระดาษ ${f.paper} (${f.width}×${f.height} นิ้ว) ไม่ใช่ 4×6 รูปจะออกขนาดจริงอยู่กลางแผ่น`}
              </p>
              <button disabled={busy !== null} onClick={() => void act(`auto${size}`, window.booth.studio.autoPrinter(size))}>
                {busy === `auto${size}` ? 'กำลังตั้ง' : size === '2x6' ? 'ตั้งอัตโนมัติ (ตัดครึ่ง)' : 'ตั้งอัตโนมัติ'}
              </button>{' '}
              <button disabled={busy !== null} onClick={() => void act(`setup${size}`, window.booth.studio.setupPrinter(size))}>
                {busy === `setup${size}` ? 'เปิดหน้าตั้งค่าอยู่' : 'ตั้งค่า'}
              </button>{' '}
              <button disabled={busy !== null} onClick={() => void act(`test${size}`, window.booth.studio.testPrint(size))}>
                {busy === `test${size}` ? 'กำลังพิมพ์' : 'พิมพ์ทดสอบ 1 แผ่น'}
              </button>
            </div>
          )
        })}
      {(error ?? p.error) && <p className="st-warn">{error ?? p.error}</p>}
    </>
  )
}

/** Lights and power (DEC-029). */
function Power() {
  const [p, setP] = useState<SwitchInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => void window.booth.studio.switches().then(setP), [])
  useEffect(() => {
    load()
    const t = setInterval(load, 2000)
    return () => clearInterval(t)
  }, [load])
  if (!p?.switches.length) return null
  const act = (channel: number, action: SwitchAction) => {
    setError(null)
    void window.booth.studio.setSwitch(channel, action).then(setError, (e) => setError(String(e))).finally(load)
    load()
  }
  return (
    <>
      <h2 className="st-gap">สวิตช์ไฟ</h2>
      {p.driver === 'mock' && <p className="st-pick">โหมดจำลอง ยังไม่ได้ต่อสวิตช์จริง ดู docs/POWER-SETUP.md</p>}
      {p.switches.map((w) => (
        <div key={w.channel} className="st-switch">
          <strong>{w.name}</strong>
          <span>{w.resetting ? 'กำลังรีเซ็ต' : w.error ? 'ไม่แน่ใจ' : w.on === null ? 'ยังไม่ได้สั่ง' : w.on ? 'สั่งเปิดแล้ว' : 'สั่งปิดแล้ว'}</span>
          <button disabled={w.resetting} onClick={() => act(w.channel, 'on')} aria-label={`เปิด ${w.name}`}>
            เปิด
          </button>
          <button disabled={w.resetting} onClick={() => act(w.channel, 'off')} aria-label={`ปิด ${w.name}`}>
            ปิด
          </button>
          <button disabled={w.resetting} onClick={() => act(w.channel, 'reset')} aria-label={`รีเซ็ต ${w.name}`}>
            รีเซ็ต
          </button>
        </div>
      ))}
      {error && <p className="st-warn">{error}</p>}
    </>
  )
}

/** Which looks the iPad offers and how every group starts (DEC-030). */
function EventEditing({ s }: { s: StudioState }) {
  const e = s.edit
  const want = useRef(e) // quick changes in a row must not undo each other
  useEffect(() => void (want.current = e), [e])
  if (!s.looks.length) return null
  const set = (change: Partial<StudioState['edit']>) => {
    want.current = { ...want.current, ...change }
    void run({ type: 'setEdit', edit: want.current })
  }
  return (
    <>
      <h2>แต่งรูป</h2>
      <p>ฟิลเตอร์ที่ให้เลือกบน iPad ทุกคิวเริ่มจากภาพเดิม</p>
      <div className="st-looks">
        {s.looks.map((l) => {
          const on = e.looks.includes(l.id)
          return (
            <button key={l.id} className={on ? 'on' : ''} aria-pressed={on} onClick={() => set({ looks: on ? e.looks.filter((x) => x !== l.id) : [...e.looks, l.id] })}>
              {l.name}
            </button>
          )
        })}
      </div>
      <p>ค่าเริ่มต้นของทุกคิว เปลี่ยนทีละคิวได้บน iPad</p>
      <div className="st-looks">
        <Smooth value={e.smooth} onChange={(smooth) => set({ smooth })} />
        <button className={e.blemish ? 'on' : ''} aria-pressed={e.blemish} onClick={() => set({ blemish: !e.blemish })}>
          ลบสิว
        </button>
      </div>
    </>
  )
}

function Setup({ s, share }: { s: StudioState; share: ShareInfo | null }) {
  const [remote, setRemote] = useState<RemoteInfo | null>(null)
  const load = useCallback(() => void window.booth.studio.remote().then(setRemote), [])
  useEffect(() => {
    load()
    const t = setInterval(load, 3000)
    return () => clearInterval(t)
  }, [load])
  const toggle = (id: string) => void run({ type: 'setFrames', frames: s.frames.includes(id) ? s.frames.filter((x) => x !== id) : [...s.frames, id] })
  const shots = new Set(s.frames.map((id) => s.templates.find((t) => t.id === id)?.shots))
  return (
    <div className="st-setup">
      <section>
        <h2>ต่อ iPad</h2>
        {remote?.error ? (
          <p className="st-warn">{remote.error}</p>
        ) : (
          remote && (
            <>
              <p>ให้ iPad ต่อ Wi-Fi วงเดียวกับคอมนี้ แล้วเปิดที่อยู่นี้ใน Safari</p>
              {remote.urls.length ? remote.urls.map((u) => <code key={u}>{u}</code>) : <p className="st-warn">คอมยังไม่ได้ต่อ Wi-Fi หรือสาย LAN</p>}
              <p>
                PIN <code>{remote.pin}</code>
              </p>
              <p>ต่ออยู่ {remote.devices} เครื่อง</p>
              <button onClick={() => void window.booth.studio.resetPairing().then(load)}>เปลี่ยน PIN และตัดทุกเครื่อง</button>
            </>
          )
        )}
        <h2 className="st-gap">เว็บรับรูปของแขก</h2>
        {share?.link ? (
          <>
            <p>แขกทุกคนใช้ QR เดียวกัน แล้วใส่เลขคิว รูปขึ้นเว็บหลังสั่งพิมพ์</p>
            <button onClick={() => void window.booth.studio.saveSign()}>สร้างป้าย QR ขนาด 4×6</button>
            <p className="st-link">{share.link}</p>
          </>
        ) : (
          <p className="st-pick">ยังไม่ได้ตั้งค่า รูปจะไม่ขึ้นเว็บ ดู docs/GALLERY-SETUP.md</p>
        )}
        <Printer />
        <Power />
      </section>
      <section>
        <EventEditing s={s} />
        <h2 className="st-gap">กรอบของงานนี้</h2>
        <p>{s.frames.length ? `เลือกไว้ ${s.frames.length} แบบ iPad จะแสดงตามลำดับที่เลือก` : 'ยังไม่ได้เลือก iPad จะแสดงทุกแบบ แนะนำ 3–5 แบบ'}</p>
        {shots.size > 1 && <p className="st-pick">กรอบที่เลือกใช้จำนวนรูปไม่เท่ากัน แขกจะเห็นรูปไม่ครบหรือซ้ำในบางกรอบ</p>}
        <div className="st-framelist">
          {s.templates.map((t) => {
            const n = s.frames.indexOf(t.id)
            return (
              <button key={t.id} className={n >= 0 ? 'on' : ''} aria-pressed={n >= 0} onClick={() => toggle(t.id)}>
                {t.previewUrl && <img src={t.previewUrl} alt="" loading="lazy" />}
                <span>
                  {n >= 0 && <b>{n + 1}</b>} {t.size} · {t.shots} รูป
                </span>
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
}

function Jobs({ s }: { s: StudioState }) {
  const [find, setFind] = useState('')
  const q = parseQueue(find, s.queueMax)
  const jobs = useMemo(() => {
    // problems first, then what is still to print, then the newest finished ones
    const rank = (j: StudioJob) => (j.status === 'failed' ? 0 : ['composing', 'waiting', 'printing'].includes(j.status) ? 1 : 2)
    return s.jobs
      .filter((j) => q === null || j.queue === q)
      .map((j, i) => ({ j, i }))
      .sort((a, b) => rank(a.j) - rank(b.j) || (rank(a.j) === 1 ? a.i - b.i : b.i - a.i))
      .slice(0, 40)
      .map((x) => x.j)
  }, [s.jobs, q])
  return (
    <section className="st-jobs">
      <div className="st-bar">
        <strong>คิวพิมพ์</strong>
        <span className="st-grow" />
        <input value={find} placeholder="ค้นเลขคิว" inputMode="numeric" onChange={(e) => setFind(e.target.value)} />
      </div>
      <div className="st-joblist">
        {jobs.map((j) => (
          <JobRow key={j.id} j={j} maxCopies={s.maxCopies} stuck={!s.printer.ready} />
        ))}
        {jobs.length === 0 && <div className="fp-empty">{find ? 'ไม่พบเลขคิวนี้' : 'ยังไม่มีงานพิมพ์'}</div>}
      </div>
    </section>
  )
}

function JobRow({ j, maxCopies, stuck }: { j: StudioJob; maxCopies: number; stuck: boolean }) {
  const [error, setError] = useState<string | null>(null)
  const act = (cmd: StudioCommand) => void run(cmd).then((r) => setError(r.ok ? null : r.error))
  const done = ['printed', 'failed', 'cancelled'].includes(j.status)
  return (
    <div className={`st-job ${j.status}`}>
      {j.composed ? <img src={`booth://studio/jobthumb/${j.id}.jpg`} alt="" loading="lazy" /> : <i />}
      <div className="st-jobinfo">
        <strong>คิว {formatQueue(j.queue)}</strong>
        <span>
          {STATUS[j.status]} {j.status === 'printed' ? j.printedCopies : j.copies} ใบ
        </span>
        {(error ?? j.error) && <em>{error ?? j.error}</em>}
      </div>
      {done && (
        <button onClick={() => act({ type: 'reprint', jobId: j.id, copies: j.status === 'printed' ? 1 : Math.min(j.copies, maxCopies) })}>
          {j.status === 'printed' ? 'พิมพ์เพิ่ม 1 ใบ' : `พิมพ์ ${j.copies} ใบ`}
        </button>
      )}
      {(['composing', 'waiting', 'failed'].includes(j.status) || (j.status === 'printing' && stuck)) && <button onClick={() => act({ type: 'cancel', jobId: j.id })}>ยกเลิก</button>}
    </div>
  )
}
