import { useCallback, useEffect, useRef, useState } from 'react'
import type { FrameCommand, FrameState, StudioResult } from '../../../shared/studio'
import { FramePicker, type FrameLink } from './FramePicker'
import './studio.css'

// The iPad page: pair once with the PIN, then only the frame picker (DEC-022).

const REQUEST_MS = 10_000

const request = (path: string, body?: unknown) =>
  fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_MS)
  })

export function FrameApp() {
  const [s, setS] = useState<FrameState | null>(null)
  const [paired, setPaired] = useState<boolean | null>(null)
  const [online, setOnline] = useState(false)
  const busy = useRef(false)
  const again = useRef(false)

  /** One request at a time; changes that arrive meanwhile cause exactly one more. */
  const refresh = useCallback(async () => {
    if (busy.current) {
      again.current = true
      return
    }
    busy.current = true
    try {
      do {
        again.current = false
        const r = await request('/api/state')
        if (r.status === 401) return setPaired(false)
        if (!r.ok) throw new Error(String(r.status))
        setS((await r.json()) as FrameState)
        setPaired(true)
        setOnline(true)
      } while (again.current)
    } catch {
      setOnline(false)
    } finally {
      busy.current = false
    }
  }, [])

  useEffect(() => {
    void refresh()
    // keeps trying by itself: Safari suspends the page when the iPad sleeps, and Wi-Fi comes and goes
    const timer = setInterval(() => void refresh(), online ? 10_000 : 2000)
    const wake = () => document.visibilityState === 'visible' && void refresh()
    document.addEventListener('visibilitychange', wake)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [refresh, online])

  useEffect(() => {
    if (!paired) return
    const es = new EventSource('/api/events')
    es.onmessage = () => void refresh()
    es.onerror = () => void refresh()
    return () => es.close()
  }, [paired, online, refresh])

  if (paired === false) return <Pair onDone={() => void refresh()} />
  if (!s) return <div className="studio fp-empty">กำลังเชื่อมต่อกับคอม</div>

  const link: FrameLink = {
    online,
    thumb: (id) => `/media/thumb/${id}.jpg?e=${s.eventId}`,
    frame: (t) => (t.previewUrl ? `/media/template/${encodeURIComponent(t.id)}.png` : null),
    run: async (cmd: FrameCommand) => {
      const r = await request('/api/command', cmd)
      if (r.status === 401) setPaired(false)
      return (await r.json()) as StudioResult
    }
  }
  return (
    <div className="studio">
      {!online && (
        <div className="st-alerts" role="alert">
          ขาดการเชื่อมต่อกับคอม กำลังต่อใหม่ ตรวจว่า iPad ต่อ Wi-Fi วงเดียวกับคอม
        </div>
      )}
      {/* photo numbers start over in every event: nothing of the last one may stay on the screen */}
      <FramePicker key={s.eventId} s={s} link={link} />
    </div>
  )
}

function Pair({ onDone }: { onDone: () => void }) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const send = async () => {
    setError(null)
    try {
      const r = await request('/api/pair', { pin })
      if (r.ok) return onDone()
      setPin('')
      setError(((await r.json()) as { error: string }).error)
    } catch {
      setError('ติดต่อคอมไม่ได้')
    }
  }
  return (
    <form
      className="studio fp-pair"
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      <label>
        ใส่ PIN ที่แสดงบนจอคอม
        <input autoFocus inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
      </label>
      <button className="fp-print" disabled={pin.length !== 6}>
        เชื่อมต่อ
      </button>
      {error && <p className="st-warn">{error}</p>}
    </form>
  )
}
