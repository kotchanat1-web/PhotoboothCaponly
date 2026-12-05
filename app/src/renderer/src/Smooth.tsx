import { useEffect, useRef, useState } from 'react'

/** Smooth skin in percent (DEC-032). Pictures are drawn again when the finger lets go or rests, not for every step. */
export function Smooth({ value, onChange }: { value: number; onChange: (percent: number) => void }) {
  const [shown, setShown] = useState(value)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = useRef({ value, onChange })
  latest.current = { value, onChange }
  useEffect(() => setShown(value), [value])
  useEffect(() => () => clearTimeout(timer.current), [])
  const done = (v: number) => {
    clearTimeout(timer.current)
    if (v !== latest.current.value) latest.current.onChange(v)
  }
  return (
    <label className="smooth">
      <span>หน้าเนียน</span>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={shown}
        aria-valuetext={shown ? `${shown}%` : 'ปิด'}
        onChange={(e) => {
          const v = Number(e.target.value)
          setShown(v)
          clearTimeout(timer.current)
          timer.current = setTimeout(() => done(v), 300)
        }}
        onPointerUp={(e) => done(Number(e.currentTarget.value))}
        onBlur={(e) => done(Number(e.currentTarget.value))}
      />
      <output>{shown ? `${shown}%` : 'ปิด'}</output>
    </label>
  )
}
