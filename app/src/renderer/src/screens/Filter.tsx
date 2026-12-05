import { useEffect, useRef, useState } from 'react'
import type { PhotoEdit } from '../../../shared/edit'
import type { Snapshot } from '../../../shared/types'
import { Smooth } from '../Smooth'
import { t } from '../strings'
import { send, TimeoutBadge } from './common'

const url = (session: string, what: string, e: PhotoEdit) =>
  `booth://edit/${session}/${encodeURIComponent(what)}?look=${encodeURIComponent(e.look)}&smooth=${e.smooth}&blemish=${e.blemish}&moles=${e.moles === true}`

/** IMG-1 / DEC-030: colour look, smooth skin and pimple removal, shown in the chosen frame. */
export function SelectFilter({ s }: { s: Snapshot }) {
  const sv = s.session!
  const tpl = s.templates.find((x) => x.id === sv.templateId)
  // Two quick changes (slider, then a button) must not undo each other while the first is still on its way.
  const want = useRef(s.edit)
  useEffect(() => void (want.current = s.edit), [s.edit])
  const set = (change: Partial<PhotoEdit>) => {
    want.current = { ...want.current, ...change }
    send({ type: 'SET_EDIT', edit: want.current })
  }
  return (
    <div className="screen filter">
      <div className={`tpl-preview tpl-${tpl?.size ?? '4x6'}`}>{sv.templateId && <Steady src={url(sv.sessionId, sv.templateId, s.edit)} />}</div>
      <div className="filter-side">
        <h1>{t.chooseFilter}</h1>
        <div className="filter-looks">
          {[{ id: '', name: t.original }, ...s.looks].map((l) => (
            <button key={l.id} data-look={l.id} aria-pressed={l.id === s.edit.look} className={l.id === s.edit.look ? 'active' : ''} onClick={() => set({ look: l.id })}>
              <img src={url(sv.sessionId, 'photo', { look: l.id, smooth: 0, blemish: false })} alt="" />
              {l.name}
            </button>
          ))}
        </div>
        <div className="filter-row">
          <Smooth value={s.edit.smooth} onChange={(smooth) => set({ smooth })} />
        </div>
        <div className="filter-row">
          <span>{t.blemish}</span>
          {[
            { key: 'off', name: t.off, blemish: false, moles: false },
            { key: 'on', name: t.on, blemish: true, moles: false },
            { key: 'moles', name: t.moles, blemish: true, moles: true }
          ].map(({ key, name, ...o }) => {
            const now = o.blemish === s.edit.blemish && o.moles === (s.edit.moles === true)
            return (
              <button key={key} data-blemish={key} aria-pressed={now} className={now ? 'active' : ''} onClick={() => set(o)}>
                {name}
              </button>
            )
          })}
        </div>
        <button className="big" onClick={() => send({ type: 'ACCEPT_EDIT' })}>
          {t.printNow}
        </button>
      </div>
      <TimeoutBadge deadline={s.deadline} label={t.printIn} />
    </div>
  )
}

/** Keeps the last picture until the next one is ready. */
function Steady({ src }: { src: string }) {
  const [shown, setShown] = useState(src)
  useEffect(() => {
    const img = new Image()
    img.onload = () => setShown(src)
    img.src = src
    return () => {
      img.onload = null
    }
  }, [src])
  return <img src={shown} alt="" />
}
