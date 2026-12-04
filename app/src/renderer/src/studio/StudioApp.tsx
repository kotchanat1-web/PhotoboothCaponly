import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  formatQueue,
  parseQueue,
  placePhoto,
  resizeSlots,
  type JobStatus,
  type StudioCommand,
  type StudioJob,
  type StudioState
} from '../../../shared/studio'
import './studio.css'

// Staff screen of the `studio` mode (DEC-020): photos left, the current group right, print queue below it.

const PAGE = 60
const STATUS: Record<JobStatus, string> = {
  composing: 'กำลังประกอบรูป',
  waiting: 'รอพิมพ์',
  printing: 'กำลังพิมพ์',
  printed: 'พิมพ์แล้ว',
  failed: 'มีปัญหา',
  cancelled: 'ยกเลิกแล้ว'
}

const run = (cmd: StudioCommand) => window.booth.studio.command(cmd)

export function StudioApp() {
  const [s, setS] = useState<StudioState | null>(null)
  useEffect(() => {
    const off = window.booth.studio.onState(setS)
    void window.booth.studio.getState().then((first) => setS((cur) => cur ?? first))
    return off
  }, [])
  if (!s) return null
  return (
    <div className="studio">
      <Header s={s} />
      <Alerts s={s} />
      <Workspace s={s} />
    </div>
  )
}

function Header({ s }: { s: StudioState }) {
  const open = s.jobs.filter((j) => ['composing', 'waiting', 'printing'].includes(j.status))
  return (
    <header className="st-head">
      <strong>{s.eventName}</strong>
      <span>รูปทั้งหมด {s.photos.length}</span>
      <span>รอพิมพ์ {open.reduce((n, j) => n + j.copies, 0)} ใบ</span>
      <span className="st-grow" />
      {s.printer.id === 'mock' && <span className="st-tag">โหมดทดสอบ: พิมพ์ลงไฟล์ ยังไม่ออกกระดาษ</span>}
      <button onClick={() => void run({ type: 'pause', paused: !s.printer.paused })}>
        {s.printer.paused ? 'พิมพ์ต่อ' : 'พักการพิมพ์'}
      </button>
    </header>
  )
}

function Alerts({ s }: { s: StudioState }) {
  const list: string[] = []
  if (s.ingest.error) list.push(s.ingest.error)
  if (s.ingest.rawSeen) list.push('พบไฟล์ RAW ในโฟลเดอร์กล้อง โปรแกรมใช้เฉพาะ JPEG ให้ตั้งกล้องเป็น JPEG หรือ RAW+JPEG')
  if (s.ingest.rejected.length) list.push(`เปิดรูปไม่ได้ ${s.ingest.rejected.length} ไฟล์: ${s.ingest.rejected.slice(-3).join(', ')} ให้ถ่ายใหม่`)
  if (!s.printer.ready) list.push(`ปริ้นเตอร์ไม่พร้อม: ${s.printer.error ?? ''} งานยังอยู่ในคิวและจะพิมพ์ต่อเอง`)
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

function Workspace({ s }: { s: StudioState }) {
  const [templateId, setTemplateId] = useState(s.templates[0]!.id)
  const template = s.templates.find((t) => t.id === templateId) ?? s.templates[0]!
  const [slots, setSlots] = useState<(string | null)[]>(() => resizeSlots([], template.shots))
  const [active, setActive] = useState(0)
  const [queue, setQueue] = useState('')
  const [copies, setCopies] = useState(1)
  const [draftId, setDraftId] = useState(() => crypto.randomUUID())
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const queueRef = useRef<HTMLInputElement>(null)

  const pick = (photoId: string) => {
    const next = placePhoto(slots, active, photoId)
    setSlots(next)
    setMessage(null)
    // move on to the next empty slot so a group is picked with plain clicks
    const empty = next.indexOf(null)
    if (next[active] !== null && empty >= 0) setActive(empty)
  }
  const chooseTemplate = (id: string) => {
    const t = s.templates.find((x) => x.id === id)!
    const next = resizeSlots(slots, t.shots)
    setTemplateId(id)
    setSlots(next)
    setActive(Math.max(0, next.indexOf(null)))
  }

  const queueNo = parseQueue(queue, s.queueMax)
  const missing = slots.filter((x) => x === null).length
  const blocked = missing > 0 ? `เลือกรูปอีก ${missing} รูป` : queueNo === null ? `กรอกเลขคิว 1–${s.queueMax}` : null

  const submit = async () => {
    if (blocked || sending) return
    setSending(true)
    const r = await run({ type: 'submit', draftId, queue, templateId: template.id, photoIds: slots as string[], copies }).catch(
      (e: unknown) => ({ ok: false as const, error: String(e) })
    )
    setSending(false)
    if (!r.ok) return setMessage({ ok: false, text: r.error })
    setMessage({ ok: true, text: `ส่งพิมพ์คิว ${formatQueue(queueNo!)} แล้ว ${copies} ใบ` })
    setDraftId(crypto.randomUUID())
    setSlots(resizeSlots([], template.shots))
    setActive(0)
    setQueue('')
    setCopies(1)
    queueRef.current?.focus()
  }

  const usedBy = useMemo(() => {
    const m = new Map<string, Set<number>>()
    for (const j of s.jobs) {
      if (j.status === 'cancelled') continue
      for (const id of j.photoIds) m.set(id, (m.get(id) ?? new Set()).add(j.queue))
    }
    return m
  }, [s.jobs])
  const earlier = queueNo === null ? 0 : s.jobs.filter((j) => j.queue === queueNo && j.status !== 'cancelled').length

  return (
    <div className="st-body">
      <PhotoGrid s={s} slots={slots} usedBy={usedBy} onPick={pick} />
      <aside className="st-side">
        <section className="st-group">
          <div className="st-preview-row">
            <Preview templateId={template.id} slots={slots} />
            <div className="st-controls">
              <label>
                เลขคิว
                <input
                  ref={queueRef}
                  className="st-queue"
                  value={queue}
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="001"
                  onChange={(e) => {
                    setQueue(e.target.value)
                    setMessage(null)
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && void submit()}
                />
              </label>
              <div className="st-slots">
                {slots.map((id, i) => (
                  <button key={i} className={i === active ? 'on' : ''} onClick={() => setActive(i)} title={`ช่องที่ ${i + 1}`}>
                    {id ? <img src={`booth://studio/thumb/${id}.jpg`} alt="" /> : null}
                    <b>{i + 1}</b>
                  </button>
                ))}
              </div>
              <div className="st-copies">
                <span>จำนวนใบ</span>
                <button disabled={copies <= 1} onClick={() => setCopies(copies - 1)} aria-label="ลดจำนวนใบ">
                  −
                </button>
                <b>{copies}</b>
                <button disabled={copies >= s.maxCopies} onClick={() => setCopies(copies + 1)} aria-label="เพิ่มจำนวนใบ">
                  +
                </button>
              </div>
              {/* fixed height: the print button must not move under the pointer */}
              <div className="st-message">
                {message ? (
                  <span className={message.ok ? 'st-ok' : 'st-warn'}>{message.text}</span>
                ) : (
                  earlier > 0 && <span className="st-pick">คิวนี้มีงานแล้ว {earlier} งาน ถ้าพิมพ์จะเพิ่มเป็นอีกงาน</span>
                )}
              </div>
              <button className="st-print" disabled={!!blocked || sending} onClick={() => void submit()}>
                {blocked ?? 'พิมพ์'}
              </button>
            </div>
          </div>
          <div className="st-templates">
            {s.templates.map((t) => (
              <button key={t.id} className={t.id === template.id ? 'on' : ''} onClick={() => chooseTemplate(t.id)}>
                {t.previewUrl && <img src={t.previewUrl} alt="" loading="lazy" />}
                <span>
                  {t.size} · {t.shots} รูป
                </span>
              </button>
            ))}
          </div>
        </section>
        <Jobs s={s} />
      </aside>
    </div>
  )
}

function PhotoGrid(p: { s: StudioState; slots: (string | null)[]; usedBy: Map<string, Set<number>>; onPick: (id: string) => void }) {
  const [unusedOnly, setUnusedOnly] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const list = useMemo(() => {
    const newest = [...p.s.photos].reverse()
    return unusedOnly ? newest.filter((x) => !p.usedBy.has(x.id) || p.slots.includes(x.id)) : newest
  }, [p.s.photos, p.usedBy, p.slots, unusedOnly])
  return (
    <section className="st-photos">
      <div className="st-bar">
        <label>
          <input type="checkbox" checked={unusedOnly} onChange={(e) => setUnusedOnly(e.target.checked)} /> เฉพาะรูปที่ยังไม่ได้ใช้
        </label>
        <span className="st-grow" />
        <span>ใหม่สุดอยู่บนซ้าย</span>
      </div>
      {list.length === 0 && (
        <div className="st-empty">
          {p.s.photos.length === 0 ? 'รอรูปจากกล้อง' : 'ไม่มีรูปที่ยังไม่ได้ใช้'}
          <small>{p.s.inputDir}</small>
        </div>
      )}
      <div className="st-grid">
        {list.slice(0, limit).map((x) => {
          const slot = p.slots.indexOf(x.id)
          const used = p.usedBy.get(x.id)
          return (
            <button key={x.id} className={slot >= 0 ? 'on' : ''} onClick={() => p.onPick(x.id)} title={x.name}>
              <img src={`booth://studio/thumb/${x.id}.jpg`} alt={x.name} loading="lazy" />
              {slot >= 0 && <b>{slot + 1}</b>}
              {used && <span>คิว {[...used].map(formatQueue).join(', ')}</span>}
            </button>
          )
        })}
      </div>
      {list.length > limit && <button onClick={() => setLimit(limit + PAGE)}>ดูรูปเก่ากว่านี้ ({list.length - limit})</button>}
    </section>
  )
}

function Preview({ templateId, slots }: { templateId: string; slots: (string | null)[] }) {
  const [img, setImg] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const key = `${templateId}|${slots.join(',')}`
  useEffect(() => {
    let current = true
    const t = setTimeout(() => {
      void run({ type: 'preview', templateId, photoIds: slots }).then((r) => {
        if (!current) return // a newer choice is already being drawn
        setError(!r.ok)
        if (r.ok && r.image) setImg(r.image)
      })
    }, 80)
    return () => {
      current = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` covers templateId + slots by value
  }, [key])
  return <div className="st-preview">{error ? 'แสดงตัวอย่างไม่ได้' : img && <img src={img} alt="ตัวอย่างรูปที่จะพิมพ์" />}</div>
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
          <JobRow key={j.id} j={j} maxCopies={s.maxCopies} />
        ))}
        {jobs.length === 0 && <div className="st-empty">{find ? 'ไม่พบเลขคิวนี้' : 'ยังไม่มีงานพิมพ์'}</div>}
      </div>
    </section>
  )
}

function JobRow({ j, maxCopies }: { j: StudioJob; maxCopies: number }) {
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const act = useCallback(async (cmd: StudioCommand) => {
    const r = await run(cmd)
    setError(r.ok ? null : r.error)
    return r.ok
  }, [])
  const done = ['printed', 'failed', 'cancelled'].includes(j.status)
  const saveQueue = async () => {
    if (editing !== null && (await act({ type: 'setQueue', jobId: j.id, queue: editing }))) setEditing(null)
  }
  return (
    <div className={`st-job ${j.status}`}>
      {j.composed ? <img src={`booth://studio/jobthumb/${j.id}.jpg`} alt="" loading="lazy" /> : <i />}
      <div className="st-jobinfo">
        {editing === null ? (
          <button className="st-link" onClick={() => setEditing(String(j.queue))} title="แก้เลขคิว">
            คิว {formatQueue(j.queue)}
          </button>
        ) : (
          <span>
            <input autoFocus value={editing} onChange={(e) => setEditing(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void saveQueue()} />
            <button onClick={() => void saveQueue()}>บันทึก</button>
            <button onClick={() => setEditing(null)}>ยกเลิก</button>
          </span>
        )}
        <span>
          {STATUS[j.status]} {j.status === 'printed' ? j.printedCopies : j.copies} ใบ
        </span>
        {(error ?? j.error) && <em>{error ?? j.error}</em>}
      </div>
      {done && (
        <button onClick={() => void act({ type: 'reprint', jobId: j.id, copies: j.status === 'printed' ? 1 : Math.min(j.copies, maxCopies) })}>
          {j.status === 'printed' ? 'พิมพ์เพิ่ม 1 ใบ' : `พิมพ์ ${j.copies} ใบ`}
        </button>
      )}
      {['composing', 'waiting', 'failed'].includes(j.status) && <button onClick={() => void act({ type: 'cancel', jobId: j.id })}>ยกเลิก</button>}
    </div>
  )
}
