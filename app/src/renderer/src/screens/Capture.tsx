import type { Snapshot } from '../../../shared/types'
import { useEffect } from 'react'
import { LiveView, startClip } from '../liveview'
import { t } from '../strings'
import { send, useRemaining } from './common'

export function Instruction({ s }: { s: Snapshot }) {
  const r = useRemaining(s.deadline)
  return (
    <div className="screen" onClick={() => send({ type: 'START_CAPTURE' })}>
      <h1 className="huge">{t.ready}</h1>
      <h2>{t.smile}</h2>
      <button className="big">
        {t.start} ({r})
      </button>
    </div>
  )
}

/** DEC-035: the countdown is recorded for the moving pictures; it ends when the shutter goes (a retake records again) */
export function useCountdownClip(s: Snapshot): void {
  const counting = s.state === 'Countdown'
  const shot = s.session?.shotIndex ?? 0
  useEffect(() => {
    if (!counting) return
    const stop = startClip()
    return () => {
      void stop().then((clip) => clip && window.booth.saveClip(shot, clip))
    }
  }, [counting, shot])
}

/** Countdown → Shooting → Review share one live view so the camera stream is not restarted between states. */
export function CaptureStage({ s }: { s: Snapshot }) {
  const sv = s.session!
  const r = useRemaining(s.deadline)
  const last = sv.captures[sv.shotIndex - 1]
  useCountdownClip(s)
  return (
    <div className="capture">
      {/* DEC-051: the aiming guide is for aiming only; CHG-064: off while the photo just taken is shown */}
      <LiveView cfg={s.liveView} guide={s.state === 'Review' ? undefined : sv.slotAspects?.[Math.max(1, sv.shotIndex) - 1]} />
      <div className="shot-counter">
        {t.shot} {sv.shotIndex}/{sv.shotsTotal}
      </div>
      {s.state === 'Countdown' && <div className="countdown">{r}</div>}
      {s.state === 'Shooting' && <div className="flash" />}
      {s.state === 'Review' && last && <img className="review" src={last} alt="" />}
      {s.state === 'Review' && (
        <div className="review-actions">
          {sv.retakesLeft > 0 && (
            <button className="big secondary" onClick={() => send({ type: 'RETAKE' })}>
              {t.retake} ({t.retakesLeft} {sv.retakesLeft})
            </button>
          )}
          <button className="big" onClick={() => send({ type: 'ACCEPT_SHOT' })}>
            {sv.shotIndex < sv.shotsTotal ? t.useThisPhoto : t.useThisPhotoLast} ({r})
          </button>
        </div>
      )}
    </div>
  )
}
