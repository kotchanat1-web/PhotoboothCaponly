// DEC-034: sales for the owner — what customers paid, what Omise kept, what reaches the bank.
// DEC-047: back office — every booth's health, its problem history, LINE alert settings per booth.
// One password (secret ADMIN_PASSWORD), asked by the browser itself (HTTP Basic). Times are Bangkok time.
import { OFFLINE_MS, alertsAllowed, type AlertSettings } from './alerts'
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
  provider: string | null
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

/** "2026-12-01".."2026-12-08" (Bangkok days, both included) → instants; at most about a year. */
export function dayRange(from: string, to: string): { from: string; to: string } | null {
  const day = (v: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
    if (!m) return null
    const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    return new Date(t).toISOString().slice(0, 10) === v ? t : null
  }
  const a = day(from)
  const b = day(to)
  if (a === null || b === null || b < a || b - a > 400 * 86400_000) return null
  const iso = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z')
  return { from: iso(a - BANGKOK_MS), to: iso(b + 86400_000 - BANGKOK_MS) }
}

/** Bangkok date and time of a UTC ISO instant. */
export function bangkok(iso: string): { date: string; time: string } {
  const t = new Date(Date.parse(iso) + BANGKOK_MS).toISOString()
  return { date: t.slice(0, 10), time: t.slice(11, 19) }
}

export async function report(env: AppEnv, range: { from: string; to: string }, booth = '') {
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.booth_id, b.name AS booth_name, c.session_id, c.qty, c.amount_satang, c.fee_satang, c.fee_vat_satang, c.net_satang,
            COALESCE(c.provider_ref, c.omise_charge_id) AS omise_charge_id, c.provider, c.paid_at, c.cancel_requested_at, c.claimed_at
     FROM charges c LEFT JOIN booths b ON b.id = c.booth_id
     WHERE c.status = 'successful' AND c.paid_at >= ? AND c.paid_at < ? AND (? = '' OR c.booth_id = ?)
     ORDER BY c.paid_at`
  )
    .bind(range.from, range.to, booth, booth)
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
      // DEC-052: Ksher answers carry no fee → estimated from KSHER_MDR_PERCENT
      feeEstimated: r.provider === 'ksher',
      // paid after the customer cancelled and never used by the booth → staff owe the customer
      refundDue: r.cancel_requested_at !== null && r.claimed_at === null
    }
  })
  // per day and booth, for "สรุปรายวัน แยกตามเครื่อง"
  const dayBooth = new Map<string, ReturnType<typeof sum> & { date: string; name: string }>()
  for (const r of rows) {
    const k = `${r.date}|${r.booth}`
    if (!dayBooth.has(k)) dayBooth.set(k, { ...sum(), date: r.date, name: r.booth })
    const s = dayBooth.get(k)!
    s.count++
    s.prints += r.qty
    s.amount += r.amount
    if (r.fee === null) s.feeMissing++
    s.fee += r.fee ?? 0
    s.vat += r.vat ?? 0
    s.net += r.net ?? 0
  }
  return {
    from: range.from,
    to: range.to,
    total,
    days: [...days].map(([date, s]) => ({ date, ...s })),
    dayBooths: [...dayBooth.values()],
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
    ['วันที่', 'เวลา', 'ตู้', 'รอบ', 'จำนวนรูป', 'ยอดจ่าย (บาท)', 'ค่าธรรมเนียม (บาท)', 'VAT ค่าธรรมเนียม (บาท)', 'ยอดสุทธิ (บาท)', 'เลขรายการผู้รับเงิน', 'หมายเหตุ'],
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
      [x.fee === null ? 'ค่าธรรมเนียมยังไม่มาจาก Omise' : '', x.feeEstimated ? 'ค่าธรรมเนียม Ksher เป็นค่าประมาณจากเรท' : '', x.refundDue ? 'ลูกค้ายกเลิกแล้วเงินเข้า ต้องคืนเงิน' : ''].filter(Boolean).join('; ')
    ]),
    [],
    ['รวม', '', '', `${r.total.count} รายการ`, r.total.prints, baht(r.total.amount), baht(r.total.fee), baht(r.total.vat), baht(r.total.net), '', '']
  ]
  return '﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n'
}

interface BoothRow {
  id: string
  name: string
  active: number
  last_seen: string | null
  version: string | null
  state: string | null
  problems: string | null
  closed: number | null
  offline_since: string | null
  metrics: string | null
  enabled: number | null
  open_time: string | null
  close_time: string | null
  muted_until: string | null
  updated_at: string | null
}

export type Health = 'ok' | 'problem' | 'offline' | 'closed' | 'never'

/** Every booth as staff need to see it right now (DEC-047). */
export async function boothList(env: AppEnv, now = Date.now()) {
  const { results } = await env.DB.prepare(
    `SELECT b.id, b.name, b.active, s.last_seen, s.version, s.state, s.problems, s.closed, s.offline_since, s.metrics,
            a.enabled, a.open_time, a.close_time, a.muted_until, a.updated_at
     FROM booths b LEFT JOIN booth_status s ON s.booth_id = b.id LEFT JOIN booth_alert_settings a ON a.booth_id = b.id
     ORDER BY b.name`
  ).all<BoothRow>()
  return results.map((r) => {
    const problems = r.problems ? (JSON.parse(r.problems) as Record<string, string>) : {}
    const health: Health = !r.last_seen
      ? 'never'
      : r.closed
        ? 'closed'
        : now - Date.parse(r.last_seen) > OFFLINE_MS
          ? 'offline'
          : Object.keys(problems).length
            ? 'problem'
            : 'ok'
    const settings: AlertSettings | null = r.enabled === null ? null : { enabled: r.enabled, open_time: r.open_time, close_time: r.close_time, muted_until: r.muted_until }
    return {
      id: r.id,
      name: r.name,
      active: r.active === 1,
      health,
      lastSeen: r.last_seen,
      version: r.version,
      state: r.state,
      problems,
      metrics: r.metrics ? (JSON.parse(r.metrics) as Record<string, number>) : null,
      alerts: {
        enabled: settings ? settings.enabled === 1 : true,
        openTime: r.open_time,
        closeTime: r.close_time,
        mutedUntil: r.muted_until && Date.parse(r.muted_until) > now ? r.muted_until : null,
        updatedAt: r.updated_at,
        sendingNow: alertsAllowed(settings, now)
      }
    }
  })
}

/** Problems that started in the range or are still there, with how long each lasted, and which booth fails most. */
export async function problemHistory(env: AppEnv, range: { from: string; to: string }, booth = '', now = Date.now()) {
  const { results } = await env.DB.prepare(
    `SELECT p.booth_id, b.name, p.code, p.message, p.started_at, p.ended_at FROM booth_problems p LEFT JOIN booths b ON b.id = p.booth_id
     WHERE ((p.started_at >= ? AND p.started_at < ?) OR p.ended_at IS NULL) AND (? = '' OR p.booth_id = ?)
     ORDER BY p.started_at DESC LIMIT 1000`
  )
    .bind(range.from, range.to, booth, booth)
    .all<{ booth_id: string; name: string | null; code: string; message: string; started_at: string; ended_at: string | null }>()
  const summary = new Map<string, { booth: string; code: string; count: number; minutes: number; open: number }>()
  const rows = results.map((r) => {
    const minutes = Math.max(0, Math.round(((r.ended_at ? Date.parse(r.ended_at) : now) - Date.parse(r.started_at)) / 60_000))
    const booth = r.name ?? r.booth_id
    const k = `${booth}|${r.code}`
    if (!summary.has(k)) summary.set(k, { booth, code: r.code, count: 0, minutes: 0, open: 0 })
    const s = summary.get(k)!
    s.count++
    s.minutes += minutes
    if (!r.ended_at) s.open++
    const start = bangkok(r.started_at)
    const end = r.ended_at ? bangkok(r.ended_at) : null
    return { booth, code: r.code, message: r.message, start: `${start.date} ${start.time}`, end: end ? `${end.date} ${end.time}` : null, minutes }
  })
  return { rows, summary: [...summary.values()].sort((a, b) => b.count - a.count || b.minutes - a.minutes) }
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

/** Staff turn a booth's LINE alerts on/off, set its opening hours, or mute it for a while. Returns an error text or null. */
export async function saveAlertSettings(env: AppEnv, boothId: string, body: unknown, now = Date.now()): Promise<string | null> {
  const b = body as { enabled?: unknown; openTime?: unknown; closeTime?: unknown; muteMinutes?: unknown } | null
  if (!b || typeof b !== 'object') return 'bad body'
  if (typeof b.enabled !== 'boolean') return 'enabled must be true or false'
  const time = (v: unknown) => (v === '' || v === null || v === undefined ? null : typeof v === 'string' && HHMM.test(v) ? v : undefined)
  const open = time(b.openTime)
  const close = time(b.closeTime)
  if (open === undefined || close === undefined) return 'times look like 06:00'
  if ((open === null) !== (close === null)) return 'set both opening and closing time, or neither'
  const booth = await env.DB.prepare('SELECT id FROM booths WHERE id = ?').bind(boothId).first()
  if (!booth) return 'no such booth'
  const before = await env.DB.prepare('SELECT muted_until FROM booth_alert_settings WHERE booth_id = ?').bind(boothId).first<{ muted_until: string | null }>()
  let muted = before?.muted_until ?? null
  if (b.muteMinutes !== undefined) {
    if (typeof b.muteMinutes !== 'number' || !Number.isInteger(b.muteMinutes) || b.muteMinutes < 0 || b.muteMinutes > 7 * 24 * 60) return 'muteMinutes is 0..10080'
    muted = b.muteMinutes === 0 ? null : new Date(now + b.muteMinutes * 60_000).toISOString()
  }
  const at = new Date(now).toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO booth_alert_settings (booth_id, enabled, open_time, close_time, muted_until, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (booth_id) DO UPDATE SET enabled = excluded.enabled, open_time = excluded.open_time, close_time = excluded.close_time,
         muted_until = excluded.muted_until, updated_at = excluded.updated_at`
    ).bind(boothId, b.enabled ? 1 : 0, open, close, muted, at),
    env.DB.prepare('INSERT INTO audit (at, booth_id, event, detail) VALUES (?, ?, ?, ?)').bind(
      at,
      boothId,
      'admin.alert_settings',
      JSON.stringify({ enabled: b.enabled, open, close, mutedUntil: muted })
    )
  ])
  return null
}

/** The range a report asks for: ?from=&to= (Bangkok days) or the older ?month=. */
function rangeOf(url: URL) {
  const month = url.searchParams.get('month')
  if (month) return monthRange(month)
  return dayRange(url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? '')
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

const jsonOut = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' } })

export async function admin(req: Request, env: AppEnv, path: string): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'POST') return new Response('method not allowed', { status: 405, headers: HEADERS })
  if (!env.ADMIN_PASSWORD) return new Response('ยังไม่ได้ตั้งรหัสผ่านรายงาน (ADMIN_PASSWORD)', { status: 503, headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } })
  if (!(await allowed(req, env))) {
    return new Response('ต้องใส่รหัสผ่าน', {
      status: 401,
      headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'WWW-Authenticate': 'Basic realm="photobooth report", charset="UTF-8"' }
    })
  }
  const url = new URL(req.url)
  if (req.method === 'POST') {
    // the browser re-sends the password by itself, so a page on another site must not be able to post here:
    // a custom header and JSON force a CORS preflight, which this server never answers
    const origin = req.headers.get('Origin')
    if (req.headers.get('X-Admin-Request') !== '1' || !(req.headers.get('Content-Type') ?? '').startsWith('application/json') || (origin && origin !== url.origin)) {
      return new Response('forbidden', { status: 403, headers: HEADERS })
    }
    const m = /^\/admin\/booths\/([^/]+)\/alerts$/.exec(path)
    if (!m) return new Response('not found', { status: 404, headers: HEADERS })
    const error = await saveAlertSettings(env, decodeURIComponent(m[1]!), await req.json().catch(() => null))
    return error ? jsonOut({ error }, 400) : jsonOut({ ok: true })
  }
  if (path === '/admin/booths') return jsonOut(await boothList(env))
  if (path === '/admin/problems') {
    const range = rangeOf(url)
    if (!range) return new Response('from/to must look like 2026-12-08', { status: 400, headers: HEADERS })
    return jsonOut(await problemHistory(env, range, url.searchParams.get('booth') ?? ''))
  }
  if (path === '/admin' || path === '/admin/') {
    return new Response(REPORT_PAGE, {
      headers: { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'" }
    })
  }
  if (path === '/admin/report' || path === '/admin/report.csv') {
    const range = rangeOf(url)
    if (!range) return new Response('from/to must look like 2026-12-08 (or month=2026-12)', { status: 400, headers: HEADERS })
    const r = await report(env, range, url.searchParams.get('booth') ?? '')
    if (path.endsWith('.csv')) {
      const name = url.searchParams.get('month') ?? `${bangkok(range.from).date}_${bangkok(new Date(Date.parse(range.to) - 1).toISOString()).date}`
      return new Response(toCsv(r), {
        headers: { ...HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="photobooth-sales-${name}.csv"` }
      })
    }
    return jsonOut(r)
  }
  return new Response('not found', { status: 404, headers: HEADERS })
}
