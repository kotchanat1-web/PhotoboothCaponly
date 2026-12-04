import { useEffect, useState } from 'react'
import { SMOOTH_NAMES, type PhotoEdit } from '../../../shared/edit'
import type { Snapshot } from '../../../shared/types'
import { t } from '../strings'
import { send, TimeoutBadge } from './common'

const url = (session: string, what: string, e: PhotoEdit) =>
  `booth://edit/${session}/${encodeURIComponent(what)}?look=${encodeURIComponent(e.look)}&smooth=${e.smooth}&blemish=${e.blemish}`

/** IMG-1 / DEC-030: colour look, smooth skin and pimple removal, shown in the chosen frame. */
export function SelectFilter({ s }: { s: Snapshot }) {
  const sv = s.session!
  const tpl = s.templates.find((x) => x.id === sv.templateId)
  const set = (change: Partial<PhotoEdit>) => send({ type: 'SET_EDIT', edit: { ...s.edit, ...change } })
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
          <span>{t.smooth}</span>
          {SMOOTH_NAMES.map((name, i) => (
            <button key={name} data-smooth={i} aria-pressed={i === s.edit.smooth} className={i === s.edit.smooth ? 'active' : ''} onClick={() => set({ smooth: i as PhotoEdit['smooth'] })}>
              {name}
            </button>
          ))}
        </div>
        <div className="filter-row">
          <span>{t.blemish}</span>
          {[false, true].map((on) => (
            <button key={String(on)} data-blemish={String(on)} aria-pressed={on === s.edit.blemish} className={on === s.edit.blemish ? 'active' : ''} onClick={() => set({ blemish: on })}>
              {on ? t.on : t.off}
            </button>
          ))}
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
