import { useEffect, useRef } from 'react'
import type { Snapshot, TemplateInfo } from '../../../shared/types'
import { LiveView } from '../liveview'
import { t } from '../strings'
import { send, TimeoutBadge } from './common'

// DEC-058: the newspaper booth. The customer picks a page while the live view already sits in its photo places,
// and after the photos the printed page slides slowly down off the screen while the printer prints it.

const slotStyle = (s: NonNullable<TemplateInfo['slots']>[number]) => ({
  left: `${s.x * 100}%`,
  top: `${s.y * 100}%`,
  width: `${s.w * 100}%`,
  height: `${s.h * 100}%`
})

/** The other photo places show the same live view: copied from the first one, so the camera is read once. */
function MirrorSlot({ mirror }: { mirror: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let raf = 0
    const loop = () => {
      const src = document.querySelector<HTMLCanvasElement>('.np-slot-first canvas.liveview')
      const dst = ref.current
      if (src && dst && src.width > 0) {
        if (dst.width !== src.width || dst.height !== src.height) {
          dst.width = src.width
          dst.height = src.height
        }
        dst.getContext('2d')!.drawImage(src, 0, 0)
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])
  return <canvas ref={ref} className="liveview" style={{ transform: mirror ? 'scaleX(-1)' : undefined }} />
}

/** The page with the live view in its photo places. */
export function LivePage({ s, tp }: { s: Snapshot; tp: TemplateInfo }) {
  return (
    <div className={`np-page ${tp.mono ? 'np-mono' : ''}`}>
      {(tp.slots ?? []).map((slot, i) => (
        <div key={`${tp.id}-${i}`} className={`np-slot ${i === 0 ? 'np-slot-first' : ''}`} style={slotStyle(slot)}>
          {i === 0 ? <LiveView cfg={s.liveView} /> : <MirrorSlot mirror={s.liveView.mirror} />}
        </div>
      ))}
      {tp.previewUrl ? <img className="np-paper" src={tp.previewUrl} alt="" /> : <div className="np-paper slot">{tp.name}</div>}
    </div>
  )
}

export function SelectNewspaper({ s }: { s: Snapshot }) {
  const selected = s.templates.find((x) => x.id === s.selectedTemplateId) ?? s.templates[0]!
  return (
    <div className="np-choose">
      <LivePage s={s} tp={selected} />
      <div className="np-side">
        <h1>{t.chooseNewspaper}</h1>
        <div className="np-thumbs">
          {s.templates.map((tp) => (
            <button key={tp.id} data-id={tp.id} className={`np-thumb ${tp.id === selected.id ? 'active' : ''}`} onClick={() => send({ type: 'HIGHLIGHT_TEMPLATE', id: tp.id })}>
              {tp.previewUrl ? <img src={tp.previewUrl} alt="" loading="lazy" /> : null}
              <span>
                {tp.name} · {tp.shots} {t.shots}
              </span>
            </button>
          ))}
        </div>
        <button className="big" onClick={() => send({ type: 'SELECT_TEMPLATE', id: selected.id })}>
          {t.start}
        </button>
        <TimeoutBadge deadline={s.deadline} label={t.autoStartIn} />
      </div>
    </div>
  )
}

/** The page comes out: it slides down off the screen, slowly, like paper leaving the printer. */
export function PrintingNewspaper({ s }: { s: Snapshot }) {
  const sv = s.session
  return (
    <div className="np-printing">
      <div className="np-msg">
        <h1>
          {t.printingNewspaper} {sv && sv.copies > 1 ? `${sv.copies} ${t.sheets}` : ''}
        </h1>
        <h2>{t.newspaperPickup}</h2>
      </div>
      {sv?.printUrl && <img className="np-out" src={sv.printUrl} alt="" style={{ animationDuration: `${s.slideSec ?? 20}s` }} />}
    </div>
  )
}
