// Photobooth payment verification server (DEC-018, DEC-019).
// The booth never decides that money arrived: only this server does, after checking the charge with Omise.
import { admin } from './admin'
import { findSilentBooths, queueAlert, receiveStatus, sendAlerts } from './alerts'
import type { AppEnv } from './env'
import { Ksher, mchOrderNo } from './ksher'
import { Omise, OmiseApiError, type OmiseCharge } from './omise'
import {
  isFinal,
  judgeCharge,
  judgeKsher,
  estimateFees,
  satangFromBaht,
  sha256Hex,
  constantTimeEqual,
  verifyOmiseSignature,
  type ChargeRow,
  type Judgement
} from './verify'

export { BoothHub } from './hub'

const CURRENCY = 'THB'
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/
/** booth GET /v1/charges/:id refreshes from Omise at most this often (webhook is the fast path) */
const REFRESH_MIN_MS = 5000

type Booth = { id: string; name: string }

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })
const fail = (status: number, code: string, message?: string) => json({ error: code, message: message ?? code }, status)

const nowIso = () => new Date().toISOString()

function omise(env: AppEnv): Omise | null {
  return env.OMISE_SECRET_KEY ? new Omise(env.OMISE_API_BASE, env.OMISE_SECRET_KEY) : null
}

/** DEC-052: who makes NEW charges. Existing charges are always checked with the provider that made them. */
function provider(env: AppEnv): 'omise' | 'ksher' {
  return (env.PAYMENT_PROVIDER ?? 'omise').trim().toLowerCase() === 'ksher' ? 'ksher' : 'omise'
}

/** DEC-052: null when Ksher is not set up; `problem` says why (missing secret, unreadable key). */
function ksher(env: AppEnv): { client: Ksher | null; problem: string | null } {
  if (!env.KSHER_APPID || !env.KSHER_PRIVATE_KEY) return { client: null, problem: 'KSHER_APPID / KSHER_PRIVATE_KEY not set' }
  if (!env.KSHER_API_BASE) return { client: null, problem: 'KSHER_API_BASE not set' }
  try {
    return { client: new Ksher(env.KSHER_API_BASE, env.KSHER_APPID, env.KSHER_PRIVATE_KEY), problem: null }
  } catch (e) {
    return { client: null, problem: `KSHER_PRIVATE_KEY unreadable: ${String(e)}` }
  }
}

async function audit(env: AppEnv, event: string, p: { boothId?: string | null; chargeId?: string | null; detail?: unknown } = {}): Promise<void> {
  const detail = p.detail === undefined ? null : typeof p.detail === 'string' ? p.detail : JSON.stringify(p.detail)
  await env.DB.prepare('INSERT INTO audit (at, booth_id, charge_id, event, detail) VALUES (?, ?, ?, ?, ?)')
    .bind(nowIso(), p.boothId ?? null, p.chargeId ?? null, event, detail)
    .run()
}

/** ADM-7: Authorization: Bearer <boothId>.<key> — only the SHA-256 of the key is stored. */
async function authBooth(req: Request, env: AppEnv): Promise<Booth | null> {
  const m = /^Bearer ([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{16,128})$/.exec(req.headers.get('Authorization') ?? '')
  if (!m) return null
  const row = await env.DB.prepare('SELECT id, name, key_hash, active FROM booths WHERE id = ?').bind(m[1]).first<{ id: string; name: string; key_hash: string; active: number }>()
  if (!row || row.active !== 1) return null
  return constantTimeEqual(await sha256Hex(m[2]!), row.key_hash) ? { id: row.id, name: row.name } : null
}

async function getCharge(env: AppEnv, id: string): Promise<ChargeRow | null> {
  return env.DB.prepare('SELECT * FROM charges WHERE id = ?').bind(id).first<ChargeRow>()
}

async function notifyBooth(env: AppEnv, boothId: string, chargeId: string, status: string): Promise<void> {
  try {
    await env.BOOTH_HUB.get(env.BOOTH_HUB.idFromName(boothId)).notify({ type: 'charge', chargeId, status })
  } catch {
    // push is best effort — the booth also polls GET /v1/charges/:id
  }
}

type Fees = { fee: number; vat: number; net: number }
/** What the provider says about one charge; null = could not ask this time (audited, tried again later). */
type Asked = { j: Judgement; fees: Fees | null; detail: Record<string, unknown> } | null

async function askOmise(env: AppEnv, row: ChargeRow, why: string, fetched?: OmiseCharge): Promise<Asked> {
  const client = omise(env)
  if (!row.omise_charge_id || !client) return null
  let oc: OmiseCharge
  try {
    oc = fetched ?? (await client.getCharge(row.omise_charge_id))
  } catch (e) {
    await audit(env, 'omise.fetch_failed', { boothId: row.booth_id, chargeId: row.id, detail: { why, error: String(e) } })
    return null
  }
  const j = judgeCharge(row, oc)
  return { j, fees: j.status === 'successful' ? feesOf(oc) : null, detail: { omise: oc.id, omiseStatus: oc.status, amount: oc.amount } }
}

/** DEC-052: order_query is the only source of truth for a Ksher charge (the notify body is never trusted). */
async function askKsher(env: AppEnv, row: ChargeRow, why: string): Promise<Asked> {
  const { client } = ksher(env)
  if (!client) return null
  let o
  try {
    o = await client.query(mchOrderNo(row.id))
  } catch (e) {
    await audit(env, 'ksher.fetch_failed', { boothId: row.booth_id, chargeId: row.id, detail: { why, error: String(e) } })
    return null
  }
  if (o.ksher_order_no && !row.provider_ref) await env.DB.prepare('UPDATE charges SET provider_ref = ? WHERE id = ?').bind(o.ksher_order_no, row.id).run()
  const j = judgeKsher(row, o, client.merchant)
  const fees = j.status === 'successful' ? estimateFees(row.amount_satang, Number(env.KSHER_MDR_PERCENT ?? '0.5')) : null
  return { j, fees, detail: { ksher: o.ksher_order_no ?? null, ksherResult: o.result ?? null, amount: o.total_fee ?? null } }
}

/**
 * Ask the provider that made the charge and apply the money rules (judgeCharge / judgeKsher). Never moves a final status.
 * Returns the row as stored afterwards.
 */
async function refreshFromProvider(env: AppEnv, row: ChargeRow, why: string, fetched?: OmiseCharge): Promise<ChargeRow> {
  if (isFinal(row.status)) return row
  const asked = (row.provider ?? 'omise') === 'ksher' ? await askKsher(env, row, why) : await askOmise(env, row, why, fetched)
  if (!asked) return row
  const { j, fees } = asked
  const checked = nowIso()
  if (j.status === 'pending') {
    await env.DB.prepare('UPDATE charges SET last_checked_at = ? WHERE id = ?').bind(checked, row.id).run()
    return { ...row, last_checked_at: checked }
  }
  const failure = j.status === 'successful' ? null : j.reason
  const paidAt = j.status === 'successful' ? j.paidAt : null
  // guarded update: only a non-final row can change (two webhooks racing → one wins, same result)
  const res = await env.DB.prepare(
    `UPDATE charges SET status = ?, failure = ?, paid_at = ?, last_checked_at = ?, fee_satang = ?, fee_vat_satang = ?, net_satang = ?
     WHERE id = ? AND status IN ('creating', 'pending')`
  )
    .bind(j.status, failure, paidAt, checked, fees?.fee ?? null, fees?.vat ?? null, fees?.net ?? null, row.id)
    .run()
  if (res.meta.changes === 0) return (await getCharge(env, row.id)) ?? row
  await audit(env, `charge.${j.status}`, { boothId: row.booth_id, chargeId: row.id, detail: { why, ...asked.detail, failure } })
  if (j.status === 'successful' && row.cancel_requested_at) {
    // PromptPay cannot be refunded through Omise or Ksher's API → staff must compensate (listed by /v1/charges/unclaimed)
    await audit(env, 'charge.paid_after_cancel', { boothId: row.booth_id, chargeId: row.id, detail: { cancelRequestedAt: row.cancel_requested_at } })
    const b = await env.DB.prepare('SELECT name FROM booths WHERE id = ?').bind(row.booth_id).first<{ name: string }>()
    await queueAlert(env, row.booth_id, `⚠️ ${b?.name ?? row.booth_id}: เงินเข้าหลังลูกค้ายกเลิก ${row.amount_satang / 100} บาท ต้องชดเชย (${row.id})`)
  }
  await notifyBooth(env, row.booth_id, row.id, j.status)
  return { ...row, status: j.status, failure, paid_at: paidAt, last_checked_at: checked }
}

/** Omise's own numbers for a paid charge; null until Omise has them (the cron asks again). */
function feesOf(oc: OmiseCharge): { fee: number; vat: number; net: number } | null {
  const ok = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0
  return ok(oc.fee) && ok(oc.fee_vat) && ok(oc.net) ? { fee: oc.fee, vat: oc.fee_vat, net: oc.net } : null
}

/** Cron: paid charges whose fee is not known yet (Omise had not settled it, or paid before DEC-034). */
export async function fillFees(env: AppEnv, limit = 20): Promise<number> {
  const client = omise(env)
  if (!client) return 0
  const { results } = await env.DB.prepare(
    `SELECT id, omise_charge_id FROM charges WHERE status = 'successful' AND fee_satang IS NULL AND omise_charge_id IS NOT NULL AND provider = 'omise' ORDER BY paid_at DESC LIMIT ?`
  )
    .bind(limit)
    .all<{ id: string; omise_charge_id: string }>()
  let filled = 0
  for (const r of results) {
    try {
      const f = feesOf(await client.getCharge(r.omise_charge_id))
      if (!f) continue
      await env.DB.prepare('UPDATE charges SET fee_satang = ?, fee_vat_satang = ?, net_satang = ? WHERE id = ?').bind(f.fee, f.vat, f.net, r.id).run()
      filled++
    } catch {
      return filled // Omise unreachable: next minute
    }
  }
  return filled
}

function publicCharge(r: ChargeRow) {
  return {
    chargeId: r.id,
    sessionId: r.session_id,
    qty: r.qty,
    amount: r.amount_satang / 100,
    currency: r.currency,
    status: r.status,
    paid: r.status === 'successful',
    expiresAt: r.expires_at ? Date.parse(r.expires_at) : null,
    paidAt: r.paid_at,
    cancelRequested: r.cancel_requested_at !== null,
    claimed: r.claimed_at !== null
  }
}

// ------------------------------------------------------------------------------------------------ routes

/** Pre-payment check (BR-01 extension, DEC-019): database + Omise key + Omise reachable. */
async function health(env: AppEnv, booth: Booth): Promise<Response> {
  const problems: string[] = []
  try {
    await env.DB.prepare('SELECT 1').first()
  } catch (e) {
    problems.push(`database: ${String(e)}`)
  }
  if (provider(env) === 'ksher') {
    // DEC-052: Ksher has no "who am I" call — only the set-up is checked here; a dead Ksher shows when the QR is made
    const { problem } = ksher(env)
    if (problem) problems.push(problem)
  } else {
    const client = omise(env)
    if (!client) problems.push('OMISE_SECRET_KEY not set')
    else {
      try {
        await client.ping()
      } catch (e) {
        problems.push(`omise: ${String(e)}`)
      }
    }
    if (!env.OMISE_WEBHOOK_SECRET) problems.push('OMISE_WEBHOOK_SECRET not set')
  }
  return json({ ok: problems.length === 0, booth: booth.id, problems, time: nowIso() }, problems.length ? 503 : 200)
}

async function createCharge(req: Request, env: AppEnv, booth: Booth): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { sessionId?: unknown; qty?: unknown; amount?: unknown } | null
  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
  const qty = typeof body?.qty === 'number' ? body.qty : NaN
  const boothAmount = typeof body?.amount === 'number' ? body.amount : NaN
  if (!SAFE_ID.test(sessionId)) return fail(400, 'invalid_session_id')
  if (!Number.isInteger(qty) || qty < 1) return fail(400, 'invalid_qty')

  // DEC-019: the server price decides; the booth's amount is only cross-checked
  const price = await env.DB.prepare('SELECT amount_satang FROM prices WHERE qty = ?').bind(qty).first<{ amount_satang: number }>()
  if (!price) return fail(400, 'invalid_qty', `no price for qty ${qty}`)
  if (satangFromBaht(boothAmount) !== price.amount_satang) {
    await audit(env, 'charge.price_mismatch', { boothId: booth.id, detail: { sessionId, qty, boothAmount, serverSatang: price.amount_satang } })
    return json({ error: 'price_mismatch', message: 'booth price differs from server price', serverAmount: price.amount_satang / 100 }, 409)
  }
  const via = provider(env)
  const client = via === 'omise' ? omise(env) : null
  const k = via === 'ksher' ? ksher(env).client : null
  if (via === 'omise' && !client) return fail(503, 'omise_not_configured')
  if (via === 'ksher' && !k) return fail(503, 'ksher_not_configured')

  const id = `ch_${crypto.randomUUID().replace(/-/g, '')}`
  const created = new Date()
  const expiresAt = new Date(created.getTime() + Number(env.QR_EXPIRY_SEC) * 1000)
  await env.DB.prepare(
    `INSERT INTO charges (id, booth_id, session_id, qty, amount_satang, currency, status, created_at, expires_at, provider)
     VALUES (?, ?, ?, ?, ?, ?, 'creating', ?, ?, ?)`
  )
    .bind(id, booth.id, sessionId, qty, price.amount_satang, CURRENCY, created.toISOString(), expiresAt.toISOString(), via)
    .run()

  if (k) {
    // DEC-052: Ksher PromptPay — QR comes back in the same answer; Ksher calls /webhooks/ksher when paid
    let made: { ksherOrderNo: string; qrImage: string }
    try {
      made = await k.createPromptPay({
        mchOrderNo: mchOrderNo(id),
        amountSatang: price.amount_satang,
        expireSec: Number(env.QR_EXPIRY_SEC),
        notifyUrl: `${new URL(req.url).origin}/webhooks/ksher`,
        product: `photobooth ${booth.id}`,
        deviceId: booth.id
      })
    } catch (e) {
      await env.DB.prepare(`UPDATE charges SET status = 'error', failure = ? WHERE id = ?`).bind(String(e), id).run()
      await audit(env, 'charge.create_failed', { boothId: booth.id, chargeId: id, detail: String(e) })
      return fail(502, 'ksher_create_failed', String(e))
    }
    await env.DB.prepare(`UPDATE charges SET provider_ref = ?, status = 'pending' WHERE id = ?`).bind(made.ksherOrderNo || null, id).run()
    await audit(env, 'charge.created', { boothId: booth.id, chargeId: id, detail: { ksher: made.ksherOrderNo, sessionId, qty, amountSatang: price.amount_satang } })
    return json({ ...publicCharge({ ...(await getCharge(env, id))! }), qrImage: made.qrImage }, 201)
  }

  let oc: OmiseCharge
  let qrImage: string
  try {
    oc = await client!.createPromptPayCharge({
      amountSatang: price.amount_satang,
      currency: CURRENCY,
      refId: id,
      expiresAt,
      description: `photobooth ${booth.id} session ${sessionId}`,
      metadata: { charge_id: id, booth_id: booth.id, session_id: sessionId }
    })
    const uri = oc.source?.scannable_code?.image?.download_uri
    if (!uri) throw new OmiseApiError(502, 'no_qr', 'charge has no scannable_code image')
    // store the Omise id before anything else can fail, so the charge can always be reconciled
    await env.DB.prepare(`UPDATE charges SET omise_charge_id = ?, status = 'pending' WHERE id = ?`).bind(oc.id, id).run()
    qrImage = await client!.qrDataUrl(uri)
  } catch (e) {
    const known = await getCharge(env, id)
    if (!known?.omise_charge_id) await env.DB.prepare(`UPDATE charges SET status = 'error', failure = ? WHERE id = ?`).bind(String(e), id).run()
    await audit(env, 'charge.create_failed', { boothId: booth.id, chargeId: id, detail: String(e) })
    return fail(502, 'omise_create_failed', String(e))
  }
  await audit(env, 'charge.created', { boothId: booth.id, chargeId: id, detail: { omise: oc.id, sessionId, qty, amountSatang: price.amount_satang } })
  return json({ ...publicCharge({ ...(await getCharge(env, id))! }), qrImage }, 201)
}

async function ownCharge(env: AppEnv, booth: Booth, id: string): Promise<ChargeRow | Response> {
  if (!SAFE_ID.test(id)) return fail(400, 'invalid_charge_id')
  const row = await getCharge(env, id)
  // another booth's charge looks exactly like a missing one
  if (!row || row.booth_id !== booth.id) return fail(404, 'not_found')
  return row
}

async function chargeStatus(env: AppEnv, booth: Booth, id: string): Promise<Response> {
  let row = await ownCharge(env, booth, id)
  if (row instanceof Response) return row
  const last = row.last_checked_at ? Date.parse(row.last_checked_at) : 0
  if (!isFinal(row.status) && Date.now() - last >= REFRESH_MIN_MS) row = await refreshFromProvider(env, row, 'booth_poll')
  return json(publicCharge(row))
}

/** PromptPay cannot be cancelled at Omise: we only remember the booth gave up, and keep watching for late money. */
async function cancelCharge(env: AppEnv, booth: Booth, id: string): Promise<Response> {
  const row = await ownCharge(env, booth, id)
  if (row instanceof Response) return row
  if (!row.cancel_requested_at) {
    await env.DB.prepare('UPDATE charges SET cancel_requested_at = ? WHERE id = ? AND cancel_requested_at IS NULL').bind(nowIso(), id).run()
    await audit(env, 'charge.cancel_requested', { boothId: booth.id, chargeId: id, detail: { status: row.status } })
  }
  return json(publicCharge((await getCharge(env, id))!))
}

/** The booth started the service for this payment (BR-02): it no longer needs compensation. */
async function claimCharge(env: AppEnv, booth: Booth, id: string): Promise<Response> {
  const row = await ownCharge(env, booth, id)
  if (row instanceof Response) return row
  if (row.status !== 'successful') return fail(409, 'not_paid', `status is ${row.status}`)
  if (!row.claimed_at) {
    await env.DB.prepare('UPDATE charges SET claimed_at = ? WHERE id = ? AND claimed_at IS NULL').bind(nowIso(), id).run()
    await audit(env, 'charge.claimed', { boothId: booth.id, chargeId: id })
  }
  return json(publicCharge((await getCharge(env, id))!))
}

/** PAY-7 / BR-02: verified payments this booth never used (crash, paid after cancel) → staff compensates. */
async function unclaimed(env: AppEnv, booth: Booth): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM charges WHERE booth_id = ? AND status = 'successful' AND claimed_at IS NULL ORDER BY created_at`
  )
    .bind(booth.id)
    .all<ChargeRow>()
  return json({ charges: results.map(publicCharge) })
}

async function prices(env: AppEnv): Promise<Response> {
  const { results } = await env.DB.prepare('SELECT qty, amount_satang FROM prices ORDER BY qty').all<{ qty: number; amount_satang: number }>()
  return json({ currency: CURRENCY, prices: Object.fromEntries(results.map((r) => [String(r.qty), r.amount_satang / 100])) })
}

/** Omise → us. Signature first, then re-fetch the charge from Omise (docs recommend an independent GET). */
async function webhook(req: Request, env: AppEnv): Promise<Response> {
  const raw = await req.text()
  if (!env.OMISE_WEBHOOK_SECRET) {
    await audit(env, 'webhook.rejected', { detail: 'OMISE_WEBHOOK_SECRET not set' })
    return fail(503, 'webhook_secret_not_set')
  }
  const ok = await verifyOmiseSignature({
    rawBody: raw,
    signature: req.headers.get('Omise-Signature'),
    timestamp: req.headers.get('Omise-Signature-Timestamp'),
    secretBase64: env.OMISE_WEBHOOK_SECRET,
    nowSec: Math.floor(Date.now() / 1000)
  })
  if (!ok) {
    await audit(env, 'webhook.bad_signature', { detail: raw.slice(0, 300) })
    return fail(401, 'bad_signature')
  }
  const ev = JSON.parse(raw) as { key?: string; data?: { object?: string; id?: string } }
  const omiseId = ev.data?.object === 'charge' ? ev.data.id : undefined
  if (!ev.key?.startsWith('charge.') || !omiseId) return json({ ignored: ev.key ?? 'unknown' })
  const row = await env.DB.prepare('SELECT * FROM charges WHERE omise_charge_id = ?').bind(omiseId).first<ChargeRow>()
  if (!row) {
    await audit(env, 'webhook.unknown_charge', { detail: { key: ev.key, omiseId } })
    return json({ ignored: 'unknown charge' })
  }
  // the webhook body itself is NOT trusted for the amount/status — refreshFromProvider fetches the charge again
  const after = await refreshFromProvider(env, row, `webhook ${ev.key}`)
  return json({ chargeId: after.id, status: after.status })
}

/**
 * DEC-052: Ksher → us after a payment (text/plain JSON). Only our order number is taken from it; the result comes
 * from order_query. Ksher retries until it gets {"result":"SUCCESS","msg":"OK"} — we say that once the charge is
 * settled on our side (or is not ours), otherwise FAIL so it calls again (the cron checks too).
 */
async function webhookKsher(req: Request, env: AppEnv): Promise<Response> {
  const done = () => json({ result: 'SUCCESS', msg: 'OK' })
  const raw = await req.text()
  type Notify = { data?: { mch_order_no?: unknown } } | null
  let body: Notify
  try {
    body = JSON.parse(raw) as Notify
  } catch {
    await audit(env, 'webhook.ksher_bad_body', { detail: raw.slice(0, 300) })
    return json({ result: 'FAIL', msg: 'bad body' }, 400)
  }
  const no = body?.data?.mch_order_no
  const row = typeof no === 'string' && /^[0-9a-f]{32}$/.test(no) ? await getCharge(env, `ch_${no}`) : null
  if (!row || row.provider !== 'ksher') {
    await audit(env, 'webhook.unknown_charge', { detail: { ksher: String(no) } })
    return done()
  }
  const after = await refreshFromProvider(env, row, 'webhook ksher')
  return isFinal(after.status) ? done() : json({ result: 'FAIL', msg: 'not confirmed yet' })
}

/** Cron: catch webhooks that never arrived; give up on charges long past expiry. */
export async function reconcile(env: AppEnv): Promise<{ checked: number; expired: number }> {
  const grace = (Number(env.QR_EXPIRY_SEC) + Number(env.LATE_GRACE_SEC)) * 1000
  const { results } = await env.DB.prepare(`SELECT * FROM charges WHERE status = 'pending' ORDER BY created_at LIMIT 50`).all<ChargeRow>()
  let checked = 0
  let expired = 0
  for (const row of results) {
    const after = await refreshFromProvider(env, row, 'cron')
    checked++
    if (after.status === 'pending' && Date.now() - Date.parse(row.created_at) > grace) {
      const r = await env.DB.prepare(`UPDATE charges SET status = 'expired', failure = 'no result from the payment provider within grace' WHERE id = ? AND status = 'pending'`)
        .bind(row.id)
        .run()
      if (r.meta.changes) {
        expired++
        await audit(env, 'charge.expired', { boothId: row.booth_id, chargeId: row.id, detail: 'still pending after expiry + grace' })
        await notifyBooth(env, row.booth_id, row.id, 'expired')
      }
    }
  }
  return { checked, expired }
}

export default {
  async fetch(req: Request, env: AppEnv): Promise<Response> {
    const url = new URL(req.url)
    const path = url.pathname
    try {
      if (req.method === 'POST' && path === '/webhooks/omise') return await webhook(req, env)
      if (req.method === 'POST' && path === '/webhooks/ksher') return await webhookKsher(req, env)
      if (path === '/admin' || path.startsWith('/admin/')) return await admin(req, env, path)

      if (!path.startsWith('/v1/')) return fail(404, 'not_found')
      const booth = await authBooth(req, env)
      if (!booth) return fail(401, 'unauthorized')

      if (path === '/v1/ws') {
        if (req.headers.get('Upgrade') !== 'websocket') return fail(426, 'expected_websocket')
        return env.BOOTH_HUB.get(env.BOOTH_HUB.idFromName(booth.id)).fetch(req)
      }
      if (req.method === 'GET' && path === '/v1/health') return await health(env, booth)
      if (req.method === 'POST' && path === '/v1/status') {
        if (!(await receiveStatus(env, booth, await req.json().catch(() => null)))) return fail(400, 'invalid_status')
        await sendAlerts(env)
        return json({ ok: true })
      }
      if (req.method === 'GET' && path === '/v1/prices') return await prices(env)
      if (req.method === 'POST' && path === '/v1/charges') return await createCharge(req, env, booth)
      if (req.method === 'GET' && path === '/v1/charges/unclaimed') return await unclaimed(env, booth)
      const m = /^\/v1\/charges\/([^/]+)(\/cancel|\/claim)?$/.exec(path)
      if (m) {
        const id = decodeURIComponent(m[1]!)
        if (req.method === 'GET' && !m[2]) return await chargeStatus(env, booth, id)
        if (req.method === 'POST' && m[2] === '/cancel') return await cancelCharge(env, booth, id)
        if (req.method === 'POST' && m[2] === '/claim') return await claimCharge(env, booth, id)
      }
      return fail(404, 'not_found')
    } catch (e) {
      try {
        await audit(env, 'server.error', { detail: { path, error: String(e) } })
      } catch {
        // database down too
      }
      return fail(500, 'server_error')
    }
  },

  async scheduled(_c: ScheduledController, env: AppEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        // money first; a failure there must not silence the alarms
        try {
          await reconcile(env)
          await fillFees(env)
        } finally {
          await findSilentBooths(env)
          await sendAlerts(env)
        }
      })()
    )
  }
} satisfies ExportedHandler<AppEnv>
