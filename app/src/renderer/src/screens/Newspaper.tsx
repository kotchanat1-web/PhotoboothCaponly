import { useEffect, useRef, type ReactNode } from 'react'
import qrcode from 'qrcode-generator'
import type { Snapshot, TemplateInfo } from '../../../shared/types'
import { LiveView } from '../liveview'
import { useCountdownClip } from './Capture'
import { t } from '../strings'
import { formatMoney, send, TimeoutBadge, useRemaining } from './common'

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

/**
 * The page with the live view in its photo places; `photos[i]` = a photo already taken for place i, shown there
 * instead (the customer sees the page as it will be printed). The camera is read in the first place still open.
 */
export function LivePage({ s, tp, photos = [], developing = -1 }: { s: Snapshot; tp: TemplateInfo; photos?: (string | null | undefined)[]; developing?: number }) {
  const live = (tp.slots ?? []).findIndex((_, i) => !photos[i])
  return (
    <div className={`np-page ${tp.mono ? 'np-mono' : ''}`}>
      {(tp.slots ?? []).map((slot, i) => (
        <div key={`${tp.id}-${i}`} className={`np-slot ${i === live ? 'np-slot-first' : ''}`} style={slotStyle(slot)}>
          {photos[i] ? null : i === live ? <LiveView cfg={s.liveView} /> : <MirrorSlot mirror={s.liveView.mirror} />}
          {/* CHG-068: from the shutter until the photo is here (about 2 s on a DSLR) the live view stands still,
              small and stretched: cover it, and let the photo fade in over it */}
          {i === developing && (
            <div className="np-develop">
              <span>{t.developing}</span>
            </div>
          )}
          {photos[i] && <img className="np-shot" src={photos[i]!} alt="" onLoad={(e) => e.currentTarget.classList.add('ready')} />}
        </div>
      ))}
      {tp.previewUrl ? <img className="np-paper" src={tp.previewUrl} alt="" /> : <div className="np-paper slot">{tp.name}</div>}
    </div>
  )
}

/** Countdown → Shooting → Review on the chosen page itself, not on a full-screen live view. */
export function NewspaperCapture({ s }: { s: Snapshot }) {
  const sv = s.session!
  const r = useRemaining(s.deadline)
  const tp = s.templates.find((x) => x.id === sv.templateId) ?? s.templates[0]!
  useCountdownClip(s) // CHG-069: the countdown is recorded for the moving page
  // places before this shot show their photos; this one shows its photo once taken (Review)
  const photos = (tp.slots ?? []).map((_, i) => (i < sv.shotIndex - 1 || (i === sv.shotIndex - 1 && s.state === 'Review') ? sv.captures[i] : null))
  return (
    <div className="np-capture">
      <div className="np-top">
        {sv.shotsTotal > 1 && (
          <div className="np-counter">
            {t.shot} {sv.shotIndex}/{sv.shotsTotal}
          </div>
        )}
      </div>
      <div className="np-stage">
        <LivePage s={s} tp={tp} photos={photos} developing={s.state === 'Shooting' || s.state === 'Review' ? sv.shotIndex - 1 : -1} />
        {s.state === 'Countdown' && <div className="countdown">{r}</div>}
        {s.state === 'Shooting' && <div className="flash" />}
      </div>
      <div className="np-actions">
        {s.state === 'Review' ? (
          <>
            {sv.retakesLeft > 0 && (
              <button className="big secondary" onClick={() => send({ type: 'RETAKE' })}>
                {t.retake} ({t.retakesLeft} {sv.retakesLeft})
              </button>
            )}
            <button className="big" onClick={() => send({ type: 'ACCEPT_SHOT' })}>
              {sv.shotIndex < sv.shotsTotal ? t.useThisPhoto : t.printThisPage} ({r})
            </button>
          </>
        ) : (
          <h2>{t.smile}</h2>
        )}
      </div>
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

// DEC-061: the newspaper booth's own look. The screens that are not the page itself (start, pay, done, errors)
// are printed on newsprint under a masthead; the page screens sit on a dark desk so the page stands out.

/** states where the chosen page fills the screen: no masthead there */
const PAGE_STATES = new Set(['SelectTemplate', 'Countdown', 'Shooting', 'Review', 'Print'])

const todayTh = () => new Date().toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

function Masthead({ s }: { s: Snapshot }) {
  const one = s.prices['1']
  const name = s.boothName || t.npMasthead
  return (
    <header className="np-mast">
      <div className="np-mast-line">
        <span>{todayTh()}</span>
        <span>{t.npEdition}</span>
        <span>{one !== undefined ? `${t.npPrice} ${formatMoney(one, s.currency)}` : ''}</span>
      </div>
      <div className="np-mast-name" style={{ ['--len' as string]: name.length }}>
        {name}
      </div>
      <div className="np-mast-sub">{t.npTagline}</div>
    </header>
  )
}

/** every newspaper-mode screen goes through here; `children` is the screen the kiosk would show */
export function NewspaperShell({ s, children }: { s: Snapshot; children: ReactNode }) {
  if (PAGE_STATES.has(s.state)) return <>{children}</>
  const body = s.state === 'Idle' ? <NewspaperIdle s={s} /> : s.state === 'ShowQR' ? <NewspaperDone s={s} /> : s.state === 'Compose' ? <NewspaperComposing /> : children
  return (
    <div className="np-sheet">
      <Masthead s={s} />
      <div className="np-body">{body}</div>
    </div>
  )
}

/** the start screen: a front page that invites the customer in */
function NewspaperIdle({ s }: { s: Snapshot }) {
  const samples = s.templates.filter((x) => x.previewUrl).slice(0, 3)
  const one = s.prices['1']
  return (
    <div className="np-front" onClick={() => send({ type: 'TOUCH' })}>
      <div className="np-ticker">
        <b>{t.npBreaking}</b>
        <div className="np-ticker-run">
          <span>{t.npTicker}</span>
          <span>{t.npTicker}</span>
        </div>
      </div>
      <h1 className="np-headline">{t.npHeadline}</h1>
      <p className="np-deck">{t.npDeck}</p>
      <div className="np-fan">
        {samples.map((tp, i) => (
          <img key={tp.id} src={tp.previewUrl!} alt="" style={{ ['--i' as string]: i - (samples.length - 1) / 2 }} />
        ))}
      </div>
      <div className="np-steps">
        {t.npSteps.map(([head, text], i) => (
          <article key={i}>
            <h3>
              <span>{i + 1}</span> {head}
            </h3>
            <p>{text}</p>
          </article>
        ))}
      </div>
      <div className="np-cta">
        <span>{t.touchToStart}</span>
        {one !== undefined && <small>A3 · {formatMoney(one, s.currency)}</small>}
      </div>
    </div>
  )
}

function NewspaperComposing() {
  return (
    <div className="screen np-composing">
      <h1>{t.npComposing}</h1>
      <div className="np-press" />
      <h2>{t.pleaseWait}</h2>
    </div>
  )
}

function qrImage(link: string): string {
  const qr = qrcode(0, 'M')
  qr.addData(link)
  qr.make()
  return `data:image/svg+xml;utf8,${encodeURIComponent(qr.createSvgTag(4, 4))}`
}

/** done: the printed page, and the QR as a coupon to cut out */
function NewspaperDone({ s }: { s: Snapshot }) {
  const sv = s.session
  return (
    <div className="screen np-done">
      <h1 className="np-headline">{t.npDone}</h1>
      <div className="np-done-row">
        {sv?.printUrl && <img className="np-done-page" src={sv.printUrl} alt="" />}
        <div className="np-done-side">
          {sv?.shareLink && (
            <div className="np-coupon">
              <div className="np-coupon-head">✂ {t.npCoupon}</div>
              <img className="np-coupon-qr" src={qrImage(sv.shareLink)} alt={t.scanToDownload} />
              <p>{t.scanToDownload}</p>
            </div>
          )}
          <div className="np-done-act">
            <h2>{t.newspaperPickup}</h2>
            <button className="big" onClick={() => send({ type: 'FINISH' })}>
              {t.finish}
            </button>
          </div>
        </div>
      </div>
      <TimeoutBadge deadline={s.deadline} />
    </div>
  )
}
