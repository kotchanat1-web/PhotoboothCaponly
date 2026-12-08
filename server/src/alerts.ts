// Booth status reports and messages to staff on LINE (ADM-4, DEC-026).
import type { AppEnv } from './env'

/** booths report every minute; this many silent minutes = power, internet or program is gone */
export const OFFLINE_MS = 5 * 60_000
/** older unsent messages are history, not news (e.g. LINE was set up later) */
const STALE_MS = 60 * 60_000
const MAX_ITEMS = 20

type Problems = Record<string, string>
interface StatusRow {
  booth_id: string
  last_seen: string
  problems: string
  closed: number
  offline_since: string | null
}

/** Control characters out, length capped: the text ends up in a chat message. */
const clean = (v: unknown, max: number) =>
  String(v)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .slice(0, max)

export interface AlertSettings {
  enabled: number
  open_time: string | null
  close_time: string | null
  muted_until: string | null
}

const BANGKOK_MS = 7 * 3600_000
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** DEC-047: staff only hear about a booth while its alerts are on, not muted and inside its opening hours. */
export function alertsAllowed(s: AlertSettings | null, now = Date.now()): boolean {
  if (!s) return true
  if (!s.enabled) return false
  if (s.muted_until && Date.parse(s.muted_until) > now) return false
  if (!s.open_time || !s.close_time || s.open_time === s.close_time) return true
  const d = new Date(now + BANGKOK_MS)
  const m = d.getUTCHours() * 60 + d.getUTCMinutes()
  const open = minutesOf(s.open_time)
  const close = minutesOf(s.close_time)
  return open < close ? m >= open && m < close : m >= open || m < close
}

export async function alertSettings(env: AppEnv, boothId: string): Promise<AlertSettings | null> {
  return env.DB.prepare('SELECT enabled, open_time, close_time, muted_until FROM booth_alert_settings WHERE booth_id = ?').bind(boothId).first<AlertSettings>()
}

/** Returns whether the message was queued (false = this booth's alerts are off right now). */
export async function queueAlert(env: AppEnv, boothId: string, text: string, now = Date.now()): Promise<boolean> {
  if (!alertsAllowed(await alertSettings(env, boothId), now)) return false
  await env.DB.prepare('INSERT INTO alerts (at, booth_id, text) VALUES (?, ?, ?)').bind(new Date(now).toISOString(), boothId, text).run()
  return true
}

/** History of problems (DEC-047): open a row when a problem appears, close it when it is gone. */
async function problemStarted(env: AppEnv, boothId: string, code: string, message: string, now: number): Promise<void> {
  const open = await env.DB.prepare('SELECT id FROM booth_problems WHERE booth_id = ? AND code = ? AND ended_at IS NULL').bind(boothId, code).first()
  if (open) return
  await env.DB.prepare('INSERT INTO booth_problems (booth_id, code, message, started_at) VALUES (?, ?, ?, ?)').bind(boothId, code, message, new Date(now).toISOString()).run()
}

async function problemsEnded(env: AppEnv, boothId: string, keep: string[], now: number): Promise<void> {
  const { results } = await env.DB.prepare('SELECT id, code FROM booth_problems WHERE booth_id = ? AND ended_at IS NULL').bind(boothId).all<{ id: number; code: string }>()
  for (const r of results) {
    if (keep.includes(r.code)) continue
    await env.DB.prepare('UPDATE booth_problems SET ended_at = ? WHERE id = ?').bind(new Date(now).toISOString(), r.id).run()
  }
}

/** Numbers about the booth's computer; anything odd is dropped rather than trusted. */
function metricsOf(v: unknown): string | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const out: Record<string, number> = {}
  for (const key of ['cpu', 'memFreeMb', 'memTotalMb', 'diskFreeGb', 'uptimeMin']) {
    const n = (v as Record<string, unknown>)[key]
    if (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 1e9) out[key] = Math.round(n * 10) / 10
  }
  return Object.keys(out).length ? JSON.stringify(out) : null
}

/** One report from a booth. Staff only hear about changes. Returns false when the body makes no sense. */
export async function receiveStatus(env: AppEnv, booth: { id: string; name: string }, body: unknown, now = Date.now()): Promise<boolean> {
  const b = body as { version?: unknown; state?: unknown; problems?: unknown; incidents?: unknown; closed?: unknown; metrics?: unknown } | null
  if (!b || typeof b.problems !== 'object' || b.problems === null || Array.isArray(b.problems)) return false
  if (b.incidents !== undefined && !Array.isArray(b.incidents)) return false
  const problems: Problems = {}
  for (const [code, message] of Object.entries(b.problems).slice(0, MAX_ITEMS)) {
    if (/^[A-Z_]{1,40}$/.test(code)) problems[code] = clean(message, 200)
  }
  const closed = b.closed === true

  const row = await env.DB.prepare('SELECT * FROM booth_status WHERE booth_id = ?').bind(booth.id).first<StatusRow>()
  const before = row ? (JSON.parse(row.problems) as Problems) : {}
  await env.DB.prepare(
    `INSERT INTO booth_status (booth_id, last_seen, version, state, problems, closed, offline_since, metrics) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
     ON CONFLICT (booth_id) DO UPDATE SET last_seen = excluded.last_seen, version = excluded.version, state = excluded.state,
       problems = excluded.problems, closed = excluded.closed, offline_since = NULL, metrics = COALESCE(excluded.metrics, booth_status.metrics)`
  )
    .bind(booth.id, new Date(now).toISOString(), clean(b.version ?? '', 40), clean(b.state ?? '', 40), JSON.stringify(problems), closed ? 1 : 0, metricsOf(b.metrics))
    .run()

  await problemsEnded(env, booth.id, Object.keys(problems), now)
  for (const [code, message] of Object.entries(problems)) await problemStarted(env, booth.id, code, message, now)

  if (row?.offline_since) await queueAlert(env, booth.id, `🟢 ${booth.name}: กลับมาออนไลน์แล้ว`, now)
  for (const [code, message] of Object.entries(problems)) if (!(code in before)) await queueAlert(env, booth.id, `🔴 ${booth.name}: ${message}`, now)
  const fixed = Object.keys(before).filter((code) => !(code in problems))
  if (fixed.length && !closed) await queueAlert(env, booth.id, `🟢 ${booth.name}: แก้แล้ว: ${fixed.map((c) => before[c]).join(', ')}`, now)
  for (const text of ((b.incidents as unknown[] | undefined) ?? []).slice(0, MAX_ITEMS)) {
    const t = clean(text, 300)
    const at = new Date(now).toISOString()
    await env.DB.prepare("INSERT INTO booth_problems (booth_id, code, message, started_at, ended_at) VALUES (?, 'INCIDENT', ?, ?, ?)").bind(booth.id, t, at, at).run()
    await queueAlert(env, booth.id, `⚠️ ${booth.name}: ${t}`, now)
  }
  return true
}

/** Cron: a booth that lost power or internet cannot tell us itself. */
export async function findSilentBooths(env: AppEnv, now = Date.now()): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT s.booth_id, s.last_seen, b.name FROM booth_status s JOIN booths b ON b.id = s.booth_id
     WHERE b.active = 1 AND s.closed = 0 AND s.offline_since IS NULL AND s.last_seen < ?`
  )
    .bind(new Date(now - OFFLINE_MS).toISOString())
    .all<{ booth_id: string; last_seen: string; name: string }>()
  for (const r of results) {
    await problemStarted(env, r.booth_id, 'OFFLINE', 'ขาดการติดต่อ', Date.parse(r.last_seen))
    // outside opening hours or muted: silence is noted in the history, staff are told once alerts are on again
    if (!alertsAllowed(await alertSettings(env, r.booth_id), now)) continue
    // guarded: the booth may have reported, or another run may have told staff, in the meantime
    const u = await env.DB.prepare('UPDATE booth_status SET offline_since = ? WHERE booth_id = ? AND offline_since IS NULL AND last_seen = ?')
      .bind(new Date(now).toISOString(), r.booth_id, r.last_seen)
      .run()
    if (!u.meta.changes) continue
    const at = new Date(r.last_seen).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' })
    await queueAlert(env, r.booth_id, `🔴 ${r.name}: ขาดการติดต่อตั้งแต่ ${at} น. ตรวจไฟ อินเทอร์เน็ต และโปรแกรม`, now)
  }
}

/** Sends everything waiting as one LINE message (the free plan counts messages). */
export async function sendAlerts(env: AppEnv, now = Date.now()): Promise<void> {
  if (!env.LINE_TOKEN || !env.LINE_TO) return
  const sentAt = new Date(now).toISOString()
  // taken first, given back on failure: two runs at once must not send the same text twice
  const { results } = await env.DB.prepare('UPDATE alerts SET sent_at = ? WHERE sent_at IS NULL AND at > ? RETURNING id, text')
    .bind(sentAt, new Date(now - STALE_MS).toISOString())
    .all<{ id: number; text: string }>()
  if (!results.length) return
  const ids = results.map((r) => r.id)
  let error: string | null = null
  try {
    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.LINE_TOKEN}` },
      body: JSON.stringify({ to: env.LINE_TO, messages: [{ type: 'text', text: results.sort((a, b) => a.id - b.id).map((r) => r.text).join('\n').slice(0, 4900) }] }),
      signal: AbortSignal.timeout(10_000)
    })
    if (!res.ok) error = `HTTP ${res.status} ${(await res.text()).slice(0, 200)}`
  } catch (e) {
    error = String(e)
  }
  if (error === null) return
  await env.DB.batch([
    ...ids.map((id) => env.DB.prepare('UPDATE alerts SET sent_at = NULL WHERE id = ?').bind(id)),
    env.DB.prepare('INSERT INTO audit (at, event, detail) VALUES (?, ?, ?)').bind(sentAt, 'alert.send_failed', error)
  ])
}
