import { useState, type CSSProperties, type ReactNode } from 'react'
import qrcode from 'qrcode-generator'
import type { Snapshot } from '../../../shared/types'
import type { GraphicsInfo } from '../../../shared/kiosk'
import { t } from '../strings'
import { formatMoney, send, useRemaining } from './common'

// DEC-055: screens drawn on the kiosk's own full-screen pictures (1920×1080, as made for the old booth program).
// The pictures carry the buttons; the program puts invisible buttons over them and writes the changing parts
// (quantity, price, code, QR) into the empty boxes. Places are measured on those pictures.

type Box = [x1: number, y1: number, x2: number, y2: number]

/** a place on the picture, in pixels of 1920×1080 → share of the stage */
const place = ([x1, y1, x2, y2]: Box): CSSProperties => ({
  left: `${(x1 / 1920) * 100}%`,
  top: `${(y1 / 1080) * 100}%`,
  width: `${((x2 - x1) / 1920) * 100}%`,
  height: `${((y2 - y1) / 1080) * 100}%`
})

function Stage({ bg, children, onClick }: { bg: string; children?: ReactNode; onClick?: () => void }) {
  return (
    <div className="gx-wrap" onClick={onClick}>
      <div className="gx-stage">
        <img className="gx-bg" src={bg} alt="" draggable={false} />
        {children}
      </div>
    </div>
  )
}

function Spot({ at, label, onClick, disabled }: { at: Box; label: string; onClick: () => void; disabled?: boolean }) {
  return <button className="gx-spot" style={place(at)} aria-label={label} disabled={disabled} onClick={onClick} />
}

function Text({ at, className = '', children }: { at: Box; className?: string; children: ReactNode }) {
  return (
    <div className={`gx-text ${className}`} style={place(at)}>
      {children}
    </div>
  )
}

function Remaining({ at, deadline, label = t.backToStartIn }: { at: Box; deadline: number | null; label?: string }) {
  const r = useRemaining(deadline)
  if (r === null) return null
  return (
    <Text at={at} className="gx-small">
      {label} {r} {t.sec}
    </Text>
  )
}

const BACK: Box = [210, 810, 804, 918]
const CORNER: Box = [1440, 1010, 1900, 1070]

/** which screens have a picture; the others keep the program's own look (in the same colours) */
export function hasGraphic(s: Snapshot, g: GraphicsInfo | null): boolean {
  if (!g) return false
  const key = ({ Idle: 'home', SelectQty: 'qty', SelectPayment: 'payment', EnterCoupon: 'coupon', WaitPayment: 'scan', ConfirmCancel: 'cancel', ShowQR: 'download' } as const)[
    s.state as 'Idle'
  ]
  return key !== undefined && g[key] !== null
}

export function GraphicScreen({ s, g }: { s: Snapshot; g: GraphicsInfo }) {
  switch (s.state) {
    case 'Idle':
      return <Stage bg={g.home!} onClick={() => send({ type: 'TOUCH' })} />
    case 'SelectQty':
      return <Qty s={s} bg={g.qty!} />
    case 'SelectPayment':
      return <Payment s={s} bg={g.payment!} />
    case 'EnterCoupon':
      return <Coupon s={s} bg={g.coupon!} />
    case 'WaitPayment':
      return <Scan s={s} bg={g.scan!} />
    case 'ConfirmCancel':
      return <Cancel s={s} bg={g.cancel!} />
    case 'ShowQR':
      return <Download s={s} bg={g.download!} />
    default:
      return null
  }
}

function Qty({ s, bg }: { s: Snapshot; bg: string }) {
  const qtys = Object.keys(s.prices)
    .map(Number)
    .sort((a, b) => a - b)
  const [q, setQ] = useState(qtys[0] ?? 1)
  const i = qtys.indexOf(q)
  return (
    <Stage bg={bg}>
      <Spot at={[390, 240, 522, 372]} label="ลดจำนวน" disabled={i <= 0} onClick={() => setQ(qtys[i - 1]!)} />
      <Spot at={[1434, 240, 1566, 372]} label="เพิ่มจำนวน" disabled={i >= qtys.length - 1} onClick={() => setQ(qtys[i + 1]!)} />
      <Text at={[580, 248, 1376, 376]} className="gx-light gx-big">
        {q} {t.sheets}
      </Text>
      <Text at={[808, 465, 1146, 576]} className="gx-light gx-big">
        {s.prices[String(q)]?.toLocaleString('th-TH')}
      </Text>
      <Spot at={[570, 804, 1386, 948]} label="เริ่มชำระเงิน" onClick={() => send({ type: 'SELECT_QTY', qty: q })} />
      <Remaining at={CORNER} deadline={s.deadline} />
    </Stage>
  )
}

function Payment({ s, bg }: { s: Snapshot; bg: string }) {
  const coupon: Box = [1086, 306, 1680, 696]
  return (
    <Stage bg={bg}>
      <Spot at={[240, 306, 825, 696]} label={t.promptpay} onClick={() => send({ type: 'CHOOSE_PROMPTPAY' })} />
      {s.couponEnabled ? (
        <Spot at={coupon} label={t.coupon} onClick={() => send({ type: 'CHOOSE_COUPON' })} />
      ) : (
        <Text at={coupon} className="gx-off">
          ยังไม่เปิดใช้
        </Text>
      )}
      <Remaining at={CORNER} deadline={s.deadline} />
    </Stage>
  )
}

const KEYS: [string, Box][] = (() => {
  const cols = [1188, 1365, 1542]
  const rows = [288, 456, 630, 801]
  const labels = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok']
  return labels.map((k, n) => {
    const x = cols[n % 3]!
    const y = rows[Math.floor(n / 3)]!
    return [k, [x, y, x + 138, y + 135]]
  })
})()

function Coupon({ s, bg }: { s: Snapshot; bg: string }) {
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const press = (k: string) => {
    if (k === 'ok') {
      if (!code) return
      setSent(true)
      send({ type: 'SUBMIT_COUPON', code })
      return
    }
    setSent(false)
    setCode((c) => (k === 'del' ? c.slice(0, -1) : c.length < 20 ? c + k : c))
  }
  return (
    <Stage bg={bg}>
      <Text at={[420, 420, 1080, 550]} className="gx-dark gx-big gx-code">
        {code}
      </Text>
      {sent && s.couponError && (
        <Text at={[300, 580, 1200, 660]} className="gx-light gx-error">
          {s.couponError}
        </Text>
      )}
      {KEYS.map(([k, at]) => (
        <Spot key={k} at={at} label={k === 'del' ? 'ลบ' : k === 'ok' ? 'ตกลง' : k} onClick={() => press(k)} />
      ))}
      <Spot at={BACK} label={t.back} onClick={() => send({ type: 'BACK' })} />
      <Remaining at={CORNER} deadline={s.deadline} />
    </Stage>
  )
}

function Scan({ s, bg }: { s: Snapshot; bg: string }) {
  const p = s.payment!
  const remaining = useRemaining(p.expiresAt)
  return (
    <Stage bg={bg}>
      <div className="gx-qr" style={place([660, 300, 1230, 690])}>
        {p.qrImage ? <img src={p.qrImage} alt="PromptPay QR" /> : <div className="gx-mockqr">{t.mockQr}</div>}
      </div>
      <Text at={[1365, 330, 1836, 420]} className="gx-light gx-big">
        {formatMoney(p.amount, p.currency)}
      </Text>
      <Text at={[1365, 445, 1836, 522]} className="gx-light">
        {p.qty} {t.sheets}
      </Text>
      <Text at={[1365, 545, 1836, 620]} className="gx-light gx-small">
        {t.qrExpiresIn} {remaining} {t.sec}
      </Text>
      <Spot at={BACK} label={t.cancel} onClick={() => send({ type: 'CANCEL_REQUEST' })} />
      {s.devPayment && (
        <button className="gx-dev" onClick={() => send({ type: 'DEV_SIMULATE_PAID' })}>
          {t.devPaid}
        </button>
      )}
    </Stage>
  )
}

function Cancel({ s, bg }: { s: Snapshot; bg: string }) {
  return (
    <Stage bg={bg}>
      <Spot at={[384, 804, 894, 948]} label={t.confirmCancelYes} onClick={() => send({ type: 'CONFIRM_CANCEL' })} />
      <Spot at={[975, 804, 1494, 948]} label={t.confirmCancelNo} onClick={() => send({ type: 'BACK' })} />
      {s.devPayment && (
        <button className="gx-dev" onClick={() => send({ type: 'DEV_SIMULATE_PAID' })}>
          {t.devPaid}
        </button>
      )}
      <Remaining at={CORNER} deadline={s.deadline} label={t.qrExpiresIn} />
    </Stage>
  )
}

function qrPicture(link: string): string {
  const qr = qrcode(0, 'M')
  qr.addData(link)
  qr.make()
  return `data:image/svg+xml;utf8,${encodeURIComponent(qr.createSvgTag(4, 4))}`
}

function Download({ s, bg }: { s: Snapshot; bg: string }) {
  const sv = s.session
  return (
    <Stage bg={bg}>
      <div className="gx-qr" style={place([675, 190, 1260, 540])}>
        {sv?.shareLink ? <img src={qrPicture(sv.shareLink)} alt={t.scanToDownload} /> : sv?.printUrl ? <img src={sv.printUrl} alt="" /> : null}
      </div>
      {sv?.shareLink && sv.printUrl && (
        <div className="gx-print" style={place([210, 120, 560, 640])}>
          <img src={sv.printUrl} alt="" />
        </div>
      )}
      <Spot at={[666, 816, 1260, 936]} label={t.finish} onClick={() => send({ type: 'FINISH' })} />
      <Remaining at={[1370, 330, 1840, 390]} deadline={s.deadline} />
    </Stage>
  )
}
