// DEC-052: Ksher as a second PromptPay provider. Ksher is faked; the RSA key is made fresh in each run (never a real key).
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppEnv } from '../src/env'
import worker, { reconcile } from '../src/index'
import { bangkokStamp, paidAtIso, signText } from '../src/ksher'
import { md5, parsePrivateKey, signDigest, signMd5, verifyMd5, type RsaPrivateKey } from '../src/rsa'
import { estimateFees, judgeKsher, type ChargeRow } from '../src/verify'
import { BASE, E, KEY_A, addBooth, auditEvents } from './helpers'

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
const pemOf = (der: ArrayBuffer, label: string) => {
  const b64 = btoa(String.fromCharCode(...new Uint8Array(der)))
  return `-----BEGIN ${label}-----\n${b64.replace(/(.{64})/g, '$1\n')}\n-----END ${label}-----`
}

let keyPair: CryptoKeyPair
let pkcs8Pem = ''
let key: RsaPrivateKey
beforeAll(async () => {
  keyPair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair
  pkcs8Pem = pemOf((await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)) as ArrayBuffer, 'PRIVATE KEY')
  key = parsePrivateKey(pkcs8Pem)
})

describe('MD5 (RFC 1321 test suite)', () => {
  it('known answers', () => {
    const t = (s: string) => hex(md5(new TextEncoder().encode(s)))
    expect(t('')).toBe('d41d8cd98f00b204e9800998ecf8427e')
    expect(t('abc')).toBe('900150983cd24fb0d6963f7d28e17f72')
    expect(t('message digest')).toBe('f96b697d7cb7938d525a2f31aaf161d0')
    expect(t('abcdefghijklmnopqrstuvwxyz')).toBe('c3fcd3d76192e4007dfb496cca67e13b')
    expect(t('12345678901234567890123456789012345678901234567890123456789012345678901234567890')).toBe('57edf4a22be3c955ac49da2e2107b67a')
  })
})

describe('RSA PKCS#1 v1.5 (checked against WebCrypto)', () => {
  it('a SHA-256 signature made by our code verifies with WebCrypto → padding, CRT and key parsing are right', async () => {
    const msg = new TextEncoder().encode('appid=mch30000nonce_str=abc')
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', msg))
    const sigHex = signDigest(key, 'sha256', digest)
    expect(sigHex).toHaveLength(512)
    const sig = Uint8Array.from(sigHex.match(/../g)!.map((h) => parseInt(h, 16)))
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', keyPair.publicKey, sig, msg)).toBe(true)
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', keyPair.publicKey, sig, new TextEncoder().encode('appid=mch30001'))).toBe(false)
  })

  it('reads the same key as PKCS#1 "RSA PRIVATE KEY" and with \\n written out (as a pasted secret may be)', () => {
    const der = Uint8Array.from(atob(pkcs8Pem.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0))
    // the RSAPrivateKey is the OCTET STRING at the end of the PKCS#8 wrapper
    const inner = der.subarray(der.length - findInner(der))
    const k1 = parsePrivateKey(pemOf(inner.slice().buffer, 'RSA PRIVATE KEY'))
    expect(k1.n).toBe(key.n)
    const k2 = parsePrivateKey(pkcs8Pem.replace(/\n/g, '\\n'))
    expect(k2.d).toBe(key.d)
  })

  it('RSA-MD5 sign → verify; any change in the text fails', () => {
    const text = signText({ total_fee: '13000', appid: 'mch1', channel: 'promptpay' })
    const s = signMd5(key, text)
    expect(verifyMd5(key, text, s)).toBe(true)
    expect(verifyMd5(key, text.replace('13000', '13001'), s)).toBe(false)
  })
})

/** length of the RSAPrivateKey inside a PKCS#8 DER (last element: 04 82 hi lo <key>) */
function findInner(der: Uint8Array): number {
  for (let i = der.length - 4; i > 0; i--) {
    if (der[i] === 0x04 && der[i + 1] === 0x82 && (der[i + 2]! << 8) + der[i + 3]! === der.length - i - 4) return der.length - i - 4
  }
  throw new Error('no inner key')
}

describe('Ksher helpers (from the Ksher docs)', () => {
  it('sign text = sorted name=value, no separators, without sign (signature_algo example)', () => {
    expect(
      signText({ time_stamp: '202208311556', appid: 'mch30000', total_fee: '2000', channel_list: 'card,truemoney', sign: 'x', fee_type: 'THB' })
    ).toBe('appid=mch30000channel_list=card,truemoneyfee_type=THBtime_stamp=202208311556total_fee=2000')
  })
  it('time stamps are Bangkok time', () => {
    expect(bangkokStamp(new Date('2026-12-08T17:30:05Z'))).toBe('20261209003005')
    expect(paidAtIso('2026-12-09 00:30:05')).toBe('2026-12-08T17:30:05.000Z')
    expect(paidAtIso('20261209003005')).toBe('2026-12-08T17:30:05.000Z')
    expect(paidAtIso('nonsense')).toBeNull()
  })
  it('fee estimate: 0.5 % of 130 บาท = 0.65 + VAT 0.05', () => {
    expect(estimateFees(13000, 0.5)).toEqual({ fee: 65, vat: 5, net: 12930 })
    expect(estimateFees(13000, NaN)).toBeNull()
  })
})

const row: ChargeRow = {
  id: 'ch_0123456789abcdef0123456789abcdef', booth_id: 'A', session_id: 's1', qty: 1, amount_satang: 13000, currency: 'THB', omise_charge_id: null,
  status: 'pending', failure: null, created_at: '', expires_at: null, paid_at: null, cancel_requested_at: null, claimed_at: null, last_checked_at: null, provider: 'ksher'
}
const ok = { result: 'SUCCESS', appid: 'mch1', mch_order_no: '0123456789abcdef0123456789abcdef', total_fee: 13000, fee_type: 'THB', time_end: '2026-12-09 00:30:05' }

describe('judgeKsher — paid only when everything matches (BR-07)', () => {
  it('SUCCESS for our order, merchant, amount, THB → paid at time_end', () => {
    expect(judgeKsher(row, ok, 'mch1')).toEqual({ status: 'successful', paidAt: '2026-12-08T17:30:05.000Z' })
    expect(judgeKsher(row, { ...ok, total_fee: '13000' }, 'mch1').status).toBe('successful')
  })
  it('anything different is a mismatch, never paid', () => {
    expect(judgeKsher(row, { ...ok, mch_order_no: 'ffff' }, 'mch1').status).toBe('mismatch')
    expect(judgeKsher(row, { ...ok, appid: 'mch2' }, 'mch1').status).toBe('mismatch')
    expect(judgeKsher(row, { ...ok, total_fee: 1300 }, 'mch1').status).toBe('mismatch')
    expect(judgeKsher(row, { ...ok, fee_type: 'USD' }, 'mch1').status).toBe('mismatch')
    expect(judgeKsher(row, { result: 'REFUND' }, 'mch1').status).toBe('mismatch')
  })
  it('not final at Ksher stays pending; CLOSED is expired', () => {
    for (const r of ['NOTPAY', 'USERPAYING', 'PAYERROR', 'PENDING', 'NOTSURE', 'FAIL', undefined]) expect(judgeKsher(row, { result: r }, 'mch1').status).toBe('pending')
    expect(judgeKsher(row, { result: 'CLOSED' }, 'mch1').status).toBe('expired')
  })
})

// ------------------------------------------------------------------------------------------ server with a fake Ksher

class FakeKsher {
  orders = new Map<string, Record<string, unknown>>()
  forms: Record<string, string>[] = []
  badSign = 0
  down = false
  constructor(private pub: { n: bigint; e: bigint; k: number }) {}

  async handle(req: Request): Promise<Response> {
    if (this.down) return new Response('down', { status: 503 })
    const f = Object.fromEntries(new URLSearchParams(await req.text()))
    this.forms.push(f)
    if (!verifyMd5(this.pub, signText(f), f['sign'] ?? '')) {
      this.badSign++
      return Response.json({ code: 1, msg: 'sign error' })
    }
    const api = new URL(req.url).pathname.split('/').pop()
    if (api === 'native_pay') {
      const o = { result: 'NOTPAY', appid: f['appid'], mch_order_no: f['mch_order_no'], ksher_order_no: `900${this.orders.size + 1}`, total_fee: Number(f['total_fee']), fee_type: f['fee_type'] }
      this.orders.set(f['mch_order_no']!, o)
      return Response.json({ code: 0, data: { ...o, result: 'SUCCESS', imgdat: 'data:image/png;base64,iVBORw0KGgo=' } })
    }
    if (api === 'order_query') {
      const o = this.orders.get(f['mch_order_no']!)
      return Response.json({ code: 0, data: o ?? { result: 'FAIL', err_code: 'ORDERNOTEXIST' } })
    }
    return Response.json({ code: 1, msg: 'unknown api' })
  }

  pay(mch: string, over: Record<string, unknown> = {}) {
    Object.assign(this.orders.get(mch)!, { result: 'SUCCESS', time_end: '2026-12-09 00:30:05' }, over)
  }
}

let fake: FakeKsher
let KE: AppEnv
beforeEach(async () => {
  vi.restoreAllMocks()
  fake = new FakeKsher(key)
  const real = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init)
    if (new URL(req.url).origin === 'https://ksher.test') return fake.handle(req)
    return real(req)
  })
  KE = { ...E, PAYMENT_PROVIDER: 'ksher', KSHER_API_BASE: 'https://ksher.test/KsherPay', KSHER_APPID: 'mch99999', KSHER_PRIVATE_KEY: pkcs8Pem, KSHER_MDR_PERCENT: '0.5' }
  await E.DB.exec('DELETE FROM audit; DELETE FROM charges; DELETE FROM booths;')
  await addBooth('A', KEY_A)
})

const callK = (method: string, path: string, body?: unknown, env: AppEnv = KE) =>
  worker.fetch(
    new Request(`${BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer A.${KEY_A}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    }),
    env
  )
const notify = (mch: string, over: Record<string, unknown> = {}) =>
  worker.fetch(
    new Request(`${BASE}/webhooks/ksher`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ code: 0, msg: 'ok', data: { result: 'SUCCESS', mch_order_no: mch, total_fee: 13000, ...over }, sign: 'not-checked' })
    }),
    KE
  )
async function create() {
  const res = await callK('POST', '/v1/charges', { sessionId: '20261208120000', qty: 1, amount: 130 })
  const body = (await res.json()) as { chargeId: string; status: string; qrImage: string }
  return { res, body, mch: body.chargeId?.replace(/^ch_/, '') }
}

describe('Ksher end to end (DEC-052)', () => {
  it('create: signed native_pay with our order number, amount, expiry and notify URL; QR comes back; row is Ksher', async () => {
    const { res, body, mch } = await create()
    expect(res.status).toBe(201)
    expect(body.status).toBe('pending')
    expect(body.qrImage).toBe('data:image/png;base64,iVBORw0KGgo=')
    const f = fake.forms[0]!
    expect(fake.badSign).toBe(0)
    expect(f).toMatchObject({ appid: 'mch99999', channel: 'promptpay', mch_order_no: mch, total_fee: '13000', fee_type: 'THB', expire_time: E.QR_EXPIRY_SEC, device_id: 'A' })
    expect(f['notify_url']).toBe(`${BASE}/webhooks/ksher`)
    expect(mch).toMatch(/^[0-9a-f]{32}$/)
    const r = await E.DB.prepare('SELECT provider, provider_ref FROM charges WHERE id = ?').bind(body.chargeId).first<{ provider: string; provider_ref: string }>()
    expect(r).toEqual({ provider: 'ksher', provider_ref: '9001' })
  })

  it('notify before the money arrived → still pending, FAIL so Ksher calls again; the notify body is never trusted', async () => {
    const { body, mch } = await create()
    const res = await notify(mch!)
    expect(await res.json()).toEqual({ result: 'FAIL', msg: 'not confirmed yet' })
    const s = (await (await callK('GET', `/v1/charges/${body.chargeId}`)).json()) as { status: string }
    expect(s.status).toBe('pending')
  })

  it('paid → notify → order_query confirms → booth sees paid, fee estimated, Ksher gets SUCCESS', async () => {
    const { body, mch } = await create()
    fake.pay(mch!)
    const res = await notify(mch!)
    expect(await res.json()).toEqual({ result: 'SUCCESS', msg: 'OK' })
    const s = (await (await callK('GET', `/v1/charges/${body.chargeId}`)).json()) as { status: string; paid: boolean; paidAt: string }
    expect(s).toMatchObject({ status: 'successful', paid: true, paidAt: '2026-12-08T17:30:05.000Z' })
    const r = await E.DB.prepare('SELECT fee_satang, fee_vat_satang, net_satang FROM charges WHERE id = ?').bind(body.chargeId).first()
    expect(r).toEqual({ fee_satang: 65, fee_vat_satang: 5, net_satang: 12930 })
    expect(await auditEvents(body.chargeId)).toEqual(['charge.created', 'charge.successful'])
    expect((await callK('POST', `/v1/charges/${body.chargeId}/claim`)).status).toBe(200)
  })

  it('Ksher says a different amount → mismatch, never paid', async () => {
    const { body, mch } = await create()
    fake.pay(mch!, { total_fee: 100 })
    await notify(mch!)
    const s = (await (await callK('GET', `/v1/charges/${body.chargeId}`)).json()) as { status: string; paid: boolean }
    expect(s).toMatchObject({ status: 'mismatch', paid: false })
  })

  it('notify lost → the cron finds the payment at Ksher', async () => {
    const { body, mch } = await create()
    fake.pay(mch!)
    const out = await reconcile(KE)
    expect(out.checked).toBe(1)
    const s = (await (await callK('GET', `/v1/charges/${body.chargeId}`)).json()) as { status: string }
    expect(s.status).toBe('successful')
  })

  it('unknown or malformed notify → ignored (SUCCESS so Ksher stops), bad JSON → 400', async () => {
    expect(await (await notify('ffffffffffffffffffffffffffffffff')).json()).toEqual({ result: 'SUCCESS', msg: 'OK' })
    expect(await (await notify('../../x')).json()).toEqual({ result: 'SUCCESS', msg: 'OK' })
    const bad = await worker.fetch(new Request(`${BASE}/webhooks/ksher`, { method: 'POST', body: 'not json' }), KE)
    expect(bad.status).toBe(400)
  })

  it('Ksher refuses (wrong key) → 502 and the row is kept as "error"', async () => {
    const other = (await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 1024, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify']
    )) as CryptoKeyPair
    const wrong = pemOf((await crypto.subtle.exportKey('pkcs8', other.privateKey)) as ArrayBuffer, 'PRIVATE KEY')
    const res = await callK('POST', '/v1/charges', { sessionId: '20261208120001', qty: 1, amount: 130 }, { ...KE, KSHER_PRIVATE_KEY: wrong })
    expect(res.status).toBe(502)
    expect(fake.badSign).toBe(1)
    const r = await E.DB.prepare(`SELECT status FROM charges WHERE session_id = '20261208120001'`).first<{ status: string }>()
    expect(r?.status).toBe('error')
  })

  it('health: ok when set up; names what is missing; Ksher not set up → no charge made', async () => {
    expect((await callK('GET', '/v1/health')).status).toBe(200)
    const none = { ...KE, KSHER_PRIVATE_KEY: undefined }
    const h = (await (await callK('GET', '/v1/health', undefined, none)).json()) as { ok: boolean; problems: string[] }
    expect(h.ok).toBe(false)
    expect(h.problems.join()).toContain('KSHER_APPID / KSHER_PRIVATE_KEY not set')
    const broken = (await (await callK('GET', '/v1/health', undefined, { ...KE, KSHER_PRIVATE_KEY: 'garbage' })).json()) as { problems: string[] }
    expect(broken.problems.join()).toContain('KSHER_PRIVATE_KEY unreadable')
    expect((await callK('POST', '/v1/charges', { sessionId: '20261208120002', qty: 1, amount: 130 }, none)).status).toBe(503)
  })
})
