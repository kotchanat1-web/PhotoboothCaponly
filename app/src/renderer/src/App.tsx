import { useEffect, useState } from 'react'
import type { Snapshot } from '../../shared/types'
import type { GraphicsInfo } from '../../shared/kiosk'
import { GraphicScreen, hasGraphic } from './screens/Graphic'
import { closeWebcam, grabFrame, probeWebcam, setCameraConfig } from './liveview'
import { CaptureStage, Instruction } from './screens/Capture'
import { send } from './screens/common'
import { ConfirmCancel, CreatingCharge, EnterCoupon, SelectPayment, SelectQty, WaitPayment } from './screens/Payment'
import { CheckDevices, Composing, DeviceError, ErrorScreen, Idle, Printing, RecoverCamera, ShowQR } from './screens/Status'
import { SelectFilter } from './screens/Filter'
import { SelectTemplate } from './screens/Template'
import { NewspaperCapture, NewspaperShell, PrintingNewspaper, SelectNewspaper } from './screens/Newspaper'

window.booth.handleRpc('camera:grab', grabFrame)
window.booth.handleRpc('camera:probe', probeWebcam)

export function App() {
  const [s, setS] = useState<Snapshot | null>(null)
  const [g, setG] = useState<GraphicsInfo | null>(null)

  // DEC-055: the kiosk's own pictures; they change at once when staff pick new ones
  useEffect(() => {
    void window.booth.kiosk.graphics().then(setG, () => setG(null)) // only a kiosk has them
    return window.booth.kiosk.onGraphics(setG)
  }, [])

  // DEC-055: staff menu with a right click of the mouse; a long press on the touch screen must not open it
  useEffect(() => {
    let lastPointer = 'mouse'
    const down = (e: PointerEvent) => (lastPointer = e.pointerType)
    const menu = (e: MouseEvent) => {
      e.preventDefault()
      if (lastPointer === 'mouse') window.booth.kiosk.menu()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('contextmenu', menu)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('contextmenu', menu)
    }
  }, [])

  useEffect(() => {
    const apply = (snap: Snapshot) => {
      setCameraConfig(snap.liveView)
      if (snap.state === 'Idle') closeWebcam() // don't keep the camera streaming between customers
      setS(snap)
    }
    const off = window.booth.onSnapshot(apply)
    void window.booth.getSnapshot().then(apply)
    return off
  }, [])

  if (!s) return null
  // DEC-061: the newspaper booth has its own look; the kiosk's pictures are 16:9 for the kiosk's screens
  if (s.mode === 'newspaper') {
    return (
      <div className="app theme-np" data-state={s.state} onPointerDown={() => send({ type: 'ACTIVITY' })}>
        <div className="np-frame">
          <NewspaperShell s={s}>{render(s)}</NewspaperShell>
        </div>
      </div>
    )
  }
  const themed = g !== null && Object.values(g).some((x) => x !== null)

  return (
    <div className={themed ? 'app theme-gx' : 'app'} data-state={s.state} onPointerDown={() => send({ type: 'ACTIVITY' })}>
      {g && hasGraphic(s, g) ? <GraphicScreen s={s} g={g} /> : render(s)}
    </div>
  )
}

function render(s: Snapshot) {
  switch (s.state) {
    case 'Idle':
      return <Idle s={s} />
    case 'CheckDevices':
      return <CheckDevices />
    case 'DeviceError':
      return <DeviceError s={s} />
    case 'SelectPayment':
      return <SelectPayment s={s} />
    case 'SelectQty':
      return <SelectQty s={s} />
    case 'EnterCoupon':
      return <EnterCoupon s={s} />
    case 'CreatingCharge':
      return <CreatingCharge />
    case 'WaitPayment':
      return <WaitPayment s={s} />
    case 'ConfirmCancel':
      return <ConfirmCancel s={s} />
    case 'SelectTemplate':
      return s.mode === 'newspaper' ? <SelectNewspaper s={s} /> : <SelectTemplate s={s} />
    case 'Instruction':
      return <Instruction s={s} />
    case 'Countdown':
    case 'Shooting':
    case 'Review':
      return s.mode === 'newspaper' ? <NewspaperCapture s={s} /> : <CaptureStage s={s} />
    case 'SelectFilter':
      return <SelectFilter s={s} />
    case 'RecoverCamera':
      return <RecoverCamera />
    case 'Compose':
      return <Composing />
    case 'Print':
      return s.mode === 'newspaper' ? <PrintingNewspaper s={s} /> : <Printing s={s} />
    case 'ShowQR':
      return <ShowQR s={s} />
    case 'Error':
      return <ErrorScreen s={s} />
  }
}
