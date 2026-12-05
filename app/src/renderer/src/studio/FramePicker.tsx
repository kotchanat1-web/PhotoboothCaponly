import { useEffect, useMemo, useState } from 'react'
import {
  autoFill,
  formatQueue,
  nextToServe,
  offeredFrames,
  summarizeQueues,
  type FrameCommand,
  type FrameState,
  type StudioResult
} from '../../../shared/studio'
import type { PhotoEdit } from '../../../shared/edit'
import type { TemplateInfo } from '../../../shared/types'
import { Smooth } from '../Smooth'

// Choose a frame for one group and print (DEC-022). The iPad shows only this; the PC has it as a fallback.

/** How this page reaches the program: directly on the PC, over Wi-Fi on the iPad. */
export interface FrameLink {
  run: (cmd: FrameCommand) => Promise<StudioResult>
  thumb: (photoId: string) => string
  frame: (t: TemplateInfo) => string | null
  online: boolean
}

/** Above this many frames, show the plain sample pictures instead of drawing the group's photos into each one. */
const LIVE_PREVIEWS = 6

export function FramePicker({ s, link }: { s: FrameState; link: FrameLink }) {
  const queues = useMemo(() => summarizeQueues(s).filter((q) => q.queue !== null && q.photoIds.length > 0), [s])
  const [picked, setPicked] = useState<number | null>(null)
  const queue = picked ?? nextToServe(queues) ?? queues.at(-1)?.queue ?? null
  const group = queues.find((q) => q.queue === queue)
  const [done, setDone] = useState<string | null>(null)

  if (!group) {
    return <div className="fp-empty">{s.currentQueue === null ? 'รอช่างภาพเปิดคิวแรกที่คอม' : `รอรูปของคิว ${formatQueue(s.currentQueue)}`}</div>
  }
  return (
    <div className="fp">
      <nav className="fp-queues" aria-label="เลือกคิว">
        {queues.map((q) => (
          <button
            key={q.queue}
            className={q.queue === queue ? 'on' : ''}
            onClick={() => {
              setPicked(q.queue)
              setDone(null)
            }}
          >
            <b>{formatQueue(q.queue!)}</b>
            <span>{q.jobs.length ? 'สั่งพิมพ์แล้ว' : q.queue === s.currentQueue ? 'กำลังถ่าย' : `${q.photoIds.length} รูป`}</span>
          </button>
        ))}
      </nav>
      {done && (
        <div className="fp-done" role="status">
          {done}
        </div>
      )}
      <Group
        key={group.queue}
        s={s}
        link={link}
        queue={group.queue!}
        photoIds={group.photoIds}
        printed={group.jobs.reduce((n, j) => n + Math.max(j.copies, j.printedCopies), 0)}
        onSent={(text) => {
          setDone(text)
          setPicked(null) // move on to the oldest group still waiting
        }}
      />
    </div>
  )
}

function Group(p: { s: FrameState; link: FrameLink; queue: number; photoIds: string[]; printed: number; onSent: (text: string) => void }) {
  const frames = offeredFrames(p.s)
  const [frameId, setFrameId] = useState<string | null>(null)
  const [off, setOff] = useState<string[]>([])
  const [copies, setCopies] = useState(1)
  const [edit, setEdit] = useState<PhotoEdit>({ look: '', smooth: p.s.edit.smooth, blemish: p.s.edit.blemish })
  const [draftId, setDraftId] = useState(newId)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const frame = frames.find((f) => f.id === frameId) ?? null
  const use = p.photoIds.filter((id) => !off.includes(id))
  const slots = frame?.shots ?? Math.max(...frames.map((f) => f.shots))

  const toggle = (id: string) => {
    const next = off.includes(id) ? off.filter((x) => x !== id) : [...off, id]
    if (next.length < p.photoIds.length) setOff(next) // at least one photo stays
  }
  const print = async () => {
    if (!frame || sending || !p.link.online) return
    setSending(true)
    setError(null)
    const r = await p.link
      .run({ type: 'submit', draftId, queue: String(p.queue), templateId: frame.id, photoIds: autoFill(use, frame.shots) as string[], copies, edit })
      .catch(() => ({ ok: false as const, error: 'ส่งไม่ถึงคอม กดพิมพ์อีกครั้งได้ ระบบจะไม่พิมพ์ซ้ำ' }))
    setSending(false)
    if (!r.ok) return setError(r.error)
    setDraftId(newId())
    p.onSent(`คิว ${formatQueue(p.queue)} ส่งพิมพ์แล้ว ${copies} ใบ`)
  }

  return (
    <>
      <div className="fp-frames" style={{ '--n': Math.min(frames.length, 5) } as React.CSSProperties}>
        {frames.map((f) => (
          <button key={f.id} className={f.id === frameId ? 'on' : ''} aria-pressed={f.id === frameId} onClick={() => setFrameId(f.id)}>
            <FrameImage frame={f} photoIds={autoFill(use, f.shots)} live={frames.length <= LIVE_PREVIEWS || f.id === frameId} link={p.link} edit={edit} />
          </button>
        ))}
      </div>
      {p.s.looks.length > 0 && <EditBar s={p.s} edit={edit} onChange={setEdit} />}
      <footer className="fp-bar">
        <div className="fp-photos">
          <span>
            แตะรูปที่ไม่ใช้ออก
            {use.length < slots && <em> กรอบใช้ {slots} รูป มี {use.length} รูป จึงมีรูปซ้ำ</em>}
            {use.length > slots && <em> กรอบใช้ {slots} รูปแรก</em>}
          </span>
          <div>
            {p.photoIds.map((id) => (
              <button key={id} className={off.includes(id) ? 'off' : ''} aria-pressed={!off.includes(id)} aria-label="ใช้รูปนี้" onClick={() => toggle(id)}>
                <img src={p.link.thumb(id)} alt="" />
              </button>
            ))}
          </div>
        </div>
        <div className="fp-copies">
          <button disabled={copies <= 1} onClick={() => setCopies(copies - 1)} aria-label="ลดจำนวนใบ">
            −
          </button>
          <span>
            <b>{copies}</b> ใบ
          </span>
          <button disabled={copies >= p.s.maxCopies} onClick={() => setCopies(copies + 1)} aria-label="เพิ่มจำนวนใบ">
            +
          </button>
        </div>
        <div className="fp-go">
          {(error ?? (p.printed > 0 && `คิวนี้สั่งพิมพ์ไปแล้ว ${p.printed} ใบ`)) && <span>{error ?? `คิวนี้สั่งพิมพ์ไปแล้ว ${p.printed} ใบ`}</span>}
          <button className="fp-print" disabled={!frame || sending || !p.link.online} onClick={() => void print()}>
            {frame ? `พิมพ์คิว ${formatQueue(p.queue)}` : 'เลือกกรอบ'}
          </button>
        </div>
      </footer>
    </>
  )
}

/** Colour look, smooth skin, pimples (DEC-030): applies to all photos of this print, the frames above show it. */
function EditBar({ s, edit, onChange }: { s: FrameState; edit: PhotoEdit; onChange: (e: PhotoEdit) => void }) {
  const looks = [{ id: '', name: 'ภาพเดิม' }, ...s.looks.filter((l) => s.edit.looks.includes(l.id))]
  return (
    <div className="fp-edit">
      {looks.length > 1 && (
        <div role="group" aria-label="ฟิลเตอร์สี">
          {looks.map((l) => (
            <button key={l.id} className={l.id === edit.look ? 'on' : ''} aria-pressed={l.id === edit.look} onClick={() => onChange({ ...edit, look: l.id })}>
              {l.name}
            </button>
          ))}
        </div>
      )}
      <Smooth value={edit.smooth} onChange={(smooth) => onChange({ ...edit, smooth })} />
      <button className={edit.blemish ? 'on' : ''} aria-pressed={edit.blemish} onClick={() => onChange({ ...edit, blemish: !edit.blemish, moles: false })}>
        ลบสิว
      </button>
      {edit.blemish && (
        <button className={edit.moles ? 'on' : ''} aria-pressed={edit.moles === true} onClick={() => onChange({ ...edit, moles: !edit.moles })}>
          ลบไฝด้วย
        </button>
      )}
    </div>
  )
}

/** The frame with this group's photos in it, drawn by the same code as the print. */
function FrameImage(p: { frame: TemplateInfo; photoIds: (string | null)[]; live: boolean; link: FrameLink; edit: PhotoEdit }) {
  const [img, setImg] = useState<string | null>(null)
  const key = `${p.frame.id}|${p.photoIds.join()}|${p.link.online}|${p.edit.look}|${p.edit.smooth}|${p.edit.blemish}|${p.edit.moles === true}`
  useEffect(() => {
    if (!p.live || !p.link.online) return
    let current = true
    p.link
      .run({ type: 'preview', templateId: p.frame.id, photoIds: p.photoIds, edit: p.edit })
      .then((r) => current && r.ok && r.image && setImg(r.image))
      .catch(() => undefined) // keeps the last picture; runs again when the connection is back
    return () => {
      current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` covers the frame, photos, editing and connection by value
  }, [key, p.live])
  const src = (p.live && img) || p.link.frame(p.frame)
  return src ? <img className={p.live && !img ? 'sample' : ''} src={src} alt={p.frame.name} /> : <span>{p.frame.name}</span>
}

/** crypto.randomUUID does not exist on plain http pages, which is what the iPad opens. */
function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}
