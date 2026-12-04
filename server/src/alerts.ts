// Booth status reports and messages to staff on LINE (ADM-4, DEC-026).
import type { AppEnv } from './env'

/** booths report every minute; this many silent minutes = power, internet or program is gone */
const OFFLINE_MS = 5 * 60_000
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

export async function queueAlert(env: AppEnv, boothId: string, text: string, now = Date.now()): Promise<void> {
  await env.DB.prepare('INSERT INTO alerts (at, booth_id, text) VALUES (?, ?, ?)').bind(new Date(now).toISOString(), boothId, text).run()
}

/** One report from a booth. Staff only hear about changes. Returns false when the body makes no sense. */
export async function receiveStatus(env: AppEnv, booth: { id: string; name: string }, body: unknown, now = Date.now()): Promise<boolean> {
  const b = body as { version?: unknown; state?: unknown; problems?: unknown; incidents?: unknown; closed?: unknown } | null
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
    `INSERT INTO booth_status (booth_id, last_seen, version, state, problems, closed, offline_since) VALUES (?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT (booth_id) DO UPDATE SET last_seen = excluded.last_seen, version = excluded.version, state = excluded.state,
       problems = excluded.problems, closed = excluded.closed, offline_since = NULL`
  )
    .bind(booth.id, new Date(now).toISOString(), clean(b.version ?? '', 40), clean(b.state ?? '', 40), JSON.stringify(problems), closed ? 1 : 0)
    .run()

  if (row?.offline_since) await queueAlert(env, booth.id, `🟢 ${booth.name}: กลับมาออนไลน์แล้ว`, now)
  for (const [code, message] of Object.entries(problems)) if (!(code in before)) await queueAlert(env, booth.id, `🔴 ${booth.name}: ${message}`, now)
  const fixed = Object.keys(before).filter((code) => !(code in problems))
  if (fixed.length && !closed) await queueAlert(env, booth.id, `🟢 ${booth.name}: แก้แล้ว: ${fixed.map((c) => before[c]).join(', ')}`, now)
  for (const text of ((b.incidents as unknown[] | undefined) ?? []).slice(0, MAX_ITEMS)) await queueAlert(env, booth.id, `⚠️ ${booth.name}: ${clean(text, 300)}`, now)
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
