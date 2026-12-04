import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { EventSummary, EventSwitch, StudioState } from '../../../shared/studio'

// DEC-031: make a new event, go back to an old one, change the name of this one.

const day = (iso: string) => new Date(iso).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' })

export function Events({ s }: { s: StudioState }) {
  const [list, setList] = useState<EventSummary[]>([])
  const [name, setName] = useState('')
  const [same, setSame] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [ask, setAsk] = useState<{ text: string; go: () => void } | null>(null)
  const [leaving, setLeaving] = useState(false)
  const load = useCallback(() => void window.booth.studio.events().then(setList), [])
  useEffect(load, [load, s.eventName])

  const leave = (call: (sure: boolean) => Promise<EventSwitch>) => {
    const go = async (sure: boolean) => {
      setError(null)
      setAsk(null)
      const r = await call(sure).catch((e: unknown): EventSwitch => ({ ok: false, error: String(e) }))
      if (r.ok) setLeaving(true)
      else if ('ask' in r) setAsk({ text: r.ask, go: () => void go(true) })
      else setError(r.error)
    }
    void go(false)
  }
  const create = (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return setError('ใส่ชื่องานก่อน')
    leave((sure) => window.booth.studio.createEvent(name, same, sure))
  }
  if (leaving) return <div className="fp-empty">กำลังเปิดงาน โปรแกรมจะปิดแล้วเปิดใหม่เอง</div>
  const current = list.find((e) => e.current)
  return (
    <div className="st-setup">
      <section>
        <form className="st-newevent" onSubmit={create}>
          <h2>สร้างงานใหม่</h2>
          <label>
            ชื่องาน
            <input value={name} maxLength={80} placeholder="เช่น งานแต่งมายด์ & ต้น" onChange={(e) => setName(e.target.value)} />
          </label>
          <p>แขกเห็นชื่อนี้บนเว็บรับรูปและป้าย QR</p>
          <label className="st-check">
            <input type="checkbox" checked={same} onChange={(e) => setSame(e.target.checked)} />
            ใช้กรอบและการแต่งรูปเหมือนงานที่เปิดอยู่
          </label>
          <button className="fp-print">สร้างและเปิดงานนี้</button>
          <p>เลขคิวเริ่มที่ 001 และได้ QR รับรูปใหม่ ต้องทำป้าย QR ใหม่ที่หน้าตั้งค่า</p>
        </form>
        {error && (
          <p className="st-warn" role="alert">
            {error}
          </p>
        )}
        {ask && (
          <div className="st-ask" role="alertdialog" aria-label="ยืนยันการเปลี่ยนงาน">
            <p>{ask.text}</p>
            <button autoFocus onClick={() => setAsk(null)}>
              อยู่งานนี้ต่อ
            </button>{' '}
            <button onClick={ask.go}>เปลี่ยนงานเลย</button>
          </div>
        )}
      </section>
      <section>
        <h2>งานที่เปิดอยู่</h2>
        {current && <Current key={current.id + current.name} e={current} s={s} />}
        <h2 className="st-gap">งานอื่น</h2>
        {list.length < 2 && <p>ยังไม่มีงานอื่น</p>}
        {list
          .filter((e) => !e.current)
          .map((e) => (
            <div key={e.id} className="st-event">
              <div>
                <strong>{e.name}</strong>
                <span>
                  {day(e.createdAt)} · {e.queues} คิว · {e.photos} รูป · พิมพ์ {e.prints} ใบ
                </span>
              </div>
              <button aria-label={`เปิดงาน ${e.name}`} onClick={() => leave((sure) => window.booth.studio.openEvent(e.id, sure))}>
                เปิดงานนี้
              </button>
            </div>
          ))}
      </section>
    </div>
  )
}

function Current({ e, s }: { e: EventSummary; s: StudioState }) {
  const [name, setName] = useState(e.name)
  const [error, setError] = useState<string | null>(null)
  const changed = name.trim() !== e.name && name.trim() !== ''
  return (
    <>
      <form
        className="st-rename"
        onSubmit={(ev) => {
          ev.preventDefault()
          if (changed) void window.booth.studio.renameEvent(name).then(setError)
        }}
      >
        <input aria-label="ชื่องานที่เปิดอยู่" value={name} maxLength={80} onChange={(ev) => setName(ev.target.value)} />
        {changed && <button>บันทึกชื่อ</button>}
      </form>
      {error && <p className="st-warn">{error}</p>}
      <p>
        {day(e.createdAt)} · {s.lastQueue} คิว · {s.photos.length} รูป · พิมพ์ {s.jobs.reduce((n, j) => n + j.printedCopies, 0)} ใบ
      </p>
      <p className="st-link">รูปจากกล้องเก็บที่ {s.inputDir}</p>
      <button onClick={() => void window.booth.studio.showEventFolder()}>เปิดโฟลเดอร์รูป</button>
    </>
  )
}
