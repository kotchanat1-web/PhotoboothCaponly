// DEC-034: monthly sales for the owner — what customers paid, what Omise kept, what reaches the bank.
// One password (secret ADMIN_PASSWORD), asked by the browser itself (HTTP Basic). Times are Bangkok time.
import type { AppEnv } from './env'
import { constantTimeEqual, sha256Hex } from './verify'
import { REPORT_PAGE } from './adminPage'

interface Row {
  id: string
  booth_id: string
  booth_name: string | null
  session_id: string
  qty: number
  amount_satang: number
  fee_satang: number | null
  fee_vat_satang: number | null
  net_satang: number | null
  omise_charge_id: string | null
  paid_at: string
  cancel_requested_at: string | null
  claimed_at: string | null
}

const BANGKOK_MS = 7 * 3600_000

/** "2026-12" → the month's first and next month's first instant, as UTC ISO strings. */
export function monthRange(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const iso = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z')
  return { from: iso(Date.UTC(y, mo - 1, 1) - BANGKOK_MS), to: iso(Date.UTC(y, mo, 1) - BANGKOK_MS) }
}

/** Bangkok date and time of a UTC ISO instant. */
export function bangkok(iso: string): { date: string; time: string } {
  const t = new Date(Date.parse(iso) + BANGKOK_MS).toISOString()
  return { date: t.slice(0, 10), time: t.slice(11, 19) }
}

export async function report(env: AppEnv, month: string) {
  const range = monthRange(month)
  if (!range) return null
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.booth_id, b.name AS booth_name, c.session_id, c.qty, c.amount_satang, c.fee_satang, c.fee_vat_satang, c.net_satang,
            c.omise_charge_id, c.paid_at, c.cancel_requested_at, c.claimed_at
     FROM charges c LEFT JOIN booths b ON b.id = c.booth_id
     WHERE c.status = 'successful' AND c.paid_at >= ? AND c.paid_at < ?
     ORDER BY c.paid_at`
  )
    .bind(range.from, range.to)
    .all<Row>()
  const sum = () => ({ count: 0, prints: 0, amount: 0, fee: 0, vat: 0, net: 0, feeMissing: 0 })
  const total = sum()
  const days = new Map<string, ReturnType<typeof sum>>()
  const booths = new Map<string, ReturnType<typeof sum> & { name: string }>()
  const rows = results.map((r) => {
    const at = bangkok(r.paid_at)
    const add = (s: ReturnType<typeof sum>) => {
      s.count++
      s.prints += r.qty
      s.amount += r.amount_satang
      if (r.fee_satang === null) s.feeMissing++
      s.fee += r.fee_satang ?? 0
      s.vat += r.fee_vat_satang ?? 0
      s.net += r.net_satang ?? 0
    }
    add(total)
    if (!days.has(at.date)) days.set(at.date, sum())
    add(days.get(at.date)!)
    if (!booths.has(r.booth_id)) booths.set(r.booth_id, { ...sum(), name: r.booth_name ?? r.booth_id })
    add(booths.get(r.booth_id)!)
    return {
      date: at.date,
      time: at.time,
      booth: r.booth_name ?? r.booth_id,
      session: r.session_id,
      qty: r.qty,
      amount: r.amount_satang,
      fee: r.fee_satang,
      vat: r.fee_vat_satang,
      net: r.net_satang,
      omise: r.omise_charge_id,
      // paid after the customer cancelled and never used by the booth → staff owe the customer
      refundDue: r.cancel_requested_at !== null && r.claimed_at === null
    }
  })
  return {
    month,
    total,
    days: [...days].map(([date, s]) => ({ date, ...s })),
    booths: [...booths].map(([id, s]) => ({ id, ...s })),
    rows
  }
}

const baht = (satang: number | null) => (satang === null ? '' : (satang / 100).toFixed(2))

/** CSV that Excel opens with Thai intact (UTF-8 + BOM, CRLF). */
export function toCsv(r: NonNullable<Awaited<ReturnType<typeof report>>>): string {
  const cell = (v: string | number) => {
    const s = String(v)
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [
    ['วันที่', 'เวลา', 'ตู้', 'รอบ', 'จำนวนรูป', 'ยอดจ่าย (บาท)', 'ค่าธรรมเนียม (บาท)', 'VAT ค่าธรรมเนียม (บาท)', 'ยอดสุทธิ (บาท)', 'เลขรายการ Omise', 'หมายเหตุ'],
    ...r.rows.map((x) => [
      x.date,
      x.time,
      x.booth,
      x.session,
      x.qty,
      baht(x.amount),
      baht(x.fee),
      baht(x.vat),
      baht(x.net),
      x.omise ?? '',
      [x.fee === null ? 'ค่าธรรมเนียมยังไม่มาจาก Omise' : '', x.refundDue ? 'ลูกค้ายกเลิกแล้วเงินเข้า ต้องคืนเงิน' : ''].filter(Boolean).join('; ')
    ]),
    [],
    ['รวม', '', '', `${r.total.count} รายการ`, r.total.prints, baht(r.total.amount), baht(r.total.fee), baht(r.total.vat), baht(r.total.net), '', '']
  ]
  return '﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n'
}

async function allowed(req: Request, env: AppEnv): Promise<boolean> {
  if (!env.ADMIN_PASSWORD) return false
  const m = /^Basic (.+)$/.exec(req.headers.get('Authorization') ?? '')
  if (!m) return false
  let given = ''
  try {
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(m[1]!), (c) => c.charCodeAt(0)))
    given = decoded.slice(decoded.indexOf(':') + 1) // any user name
  } catch {
    return false
  }
  return constantTimeEqual(await sha256Hex(given), await sha256Hex(env.ADMIN_PASSWORD))
}

const HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' }

export async function admin(req: Request, env: AppEnv, path: string): Promise<Response> {
  if (req.method !== 'GET') return new Response('method not allowed', { status: 405, headers: HEADERS })
  if (!env.ADMIN_PASSWORD) return new Response('ยังไม่ได้ตั้งรหัสผ่านรายงาน (ADMIN_PASSWORD)', { status: 503, headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } })
  if (!(await allowed(req, env))) {
    return new Response('ต้องใส่รหัสผ่าน', {
      status: 401,
      headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'WWW-Authenticate': 'Basic realm="photobooth report", charset="UTF-8"' }
    })
  }
  const url = new URL(req.url)
  if (path === '/admin' || path === '/admin/') {
    return new Response(REPORT_PAGE, {
      headers: { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'" }
    })
  }
  if (path === '/admin/report' || path === '/admin/report.csv') {
    const month = url.searchParams.get('month') ?? ''
    const r = await report(env, month)
    if (!r) return new Response('month must look like 2026-12', { status: 400, headers: HEADERS })
    if (path.endsWith('.csv')) {
      return new Response(toCsv(r), {
        headers: { ...HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="photobooth-sales-${month}.csv"` }
      })
    }
    return new Response(JSON.stringify(r), { headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' } })
  }
  return new Response('not found', { status: 404, headers: HEADERS })
}
