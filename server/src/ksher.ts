// DEC-052: minimal Ksher client — only what a PromptPay booth needs (native_pay + order_query).
// Read from api.ksher.net/KsherAPI/dev (2026-12-08): native_pay, order_query, notify_url, signature_algo.
//  - POST application/x-www-form-urlencoded to https://api.mch.ksher.net/KsherPay/<api>
//  - sign = hex RSA-MD5 over the parameters sorted by name, joined as name=value with nothing between, without "sign"
//  - amounts in satang ("total_fee"), mch_order_no ≤ 32 characters
//  - the notify body is not trusted: the server asks order_query again (like the Omise webhook)
import { parsePrivateKey, signMd5, type RsaPrivateKey } from './rsa'

export interface KsherOrder {
  result?: string
  appid?: string
  mch_order_no?: string
  ksher_order_no?: string
  total_fee?: number | string
  fee_type?: string
  time_end?: string
  channel?: string
  err_code?: string
  err_msg?: string
}

interface KsherResponse {
  code?: number
  msg?: string
  status_code?: number | string
  status_msg?: string
  data?: KsherOrder & { imgdat?: string; code_url?: string }
}

export class KsherApiError extends Error {
  constructor(
    readonly api: string,
    readonly code: string,
    message: string
  ) {
    super(`Ksher ${api} ${code}: ${message}`)
  }
}

const REQUEST_MS = 10_000

/** The text Ksher signs: sorted by parameter name (ASCII), "name=value" joined with nothing, "sign" left out. */
export function signText(params: Record<string, string>): string {
  return Object.keys(params)
    .filter((k) => k !== 'sign')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('')
}

/** Our charge id "ch_<32 hex>" → Ksher's mch_order_no (String(32)). */
export function mchOrderNo(chargeId: string): string {
  return chargeId.replace(/^ch_/, '')
}

/** yyyyMMddHHmmss in Bangkok time (Ksher examples use local time). */
export function bangkokStamp(d: Date): string {
  const t = new Date(d.getTime() + 7 * 3600_000).toISOString()
  return t.slice(0, 19).replace(/[-T:]/g, '')
}

/** Ksher time_end ("2014-10-30 13:35:25" or "20141030133525", Bangkok) → ISO; null when unreadable. */
export function paidAtIso(timeEnd: string | undefined): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})[ T]?(\d{2}):?(\d{2}):?(\d{2})$/.exec((timeEnd ?? '').trim())
  if (!m) return null
  const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+07:00`)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

export class Ksher {
  private key: RsaPrivateKey

  constructor(
    private base: string,
    private appid: string,
    privateKeyPem: string,
    private fetchFn: typeof fetch = (...a) => fetch(...a),
    private nonce: () => string = () => crypto.randomUUID().replace(/-/g, '')
  ) {
    this.key = parsePrivateKey(privateKeyPem)
  }

  get merchant(): string {
    return this.appid
  }

  private async call(api: string, extra: Record<string, string>): Promise<KsherResponse> {
    const params: Record<string, string> = { appid: this.appid, nonce_str: this.nonce(), time_stamp: bangkokStamp(new Date()), ...extra }
    params['sign'] = signMd5(this.key, signText(params))
    const res = await this.fetchFn(`${this.base.replace(/\/+$/, '')}/${api}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(REQUEST_MS)
    })
    const body = (await res.json().catch(() => null)) as KsherResponse | null
    if (!res.ok || !body) throw new KsherApiError(api, `http_${res.status}`, 'no JSON body')
    // code 0 only means the call went through; data.result says what happened
    if (body.code !== 0) throw new KsherApiError(api, String(body.code ?? 'unknown'), body.msg ?? body.status_msg ?? 'call failed')
    return body
  }

  /** PromptPay QR for one charge. Returns Ksher's order number and the QR as a data: URL. */
  async createPromptPay(p: {
    mchOrderNo: string
    amountSatang: number
    expireSec: number
    notifyUrl: string
    product: string
    deviceId: string
  }): Promise<{ ksherOrderNo: string; qrImage: string }> {
    const body = await this.call('native_pay', {
      channel: 'promptpay',
      mch_order_no: p.mchOrderNo,
      total_fee: String(p.amountSatang),
      fee_type: 'THB',
      notify_url: p.notifyUrl,
      img_type: 'png',
      product: p.product,
      device_id: p.deviceId,
      expire_time: String(p.expireSec)
    })
    const d = body.data
    if (d?.result !== 'SUCCESS') throw new KsherApiError('native_pay', d?.err_code ?? d?.result ?? 'no_result', d?.err_msg ?? 'not created')
    if (!d.imgdat) throw new KsherApiError('native_pay', 'no_qr', 'no imgdat in the answer')
    const qrImage = d.imgdat.startsWith('data:') ? d.imgdat : `data:image/png;base64,${d.imgdat}`
    return { ksherOrderNo: d.ksher_order_no ?? '', qrImage }
  }

  /** The order as Ksher has it now (result SUCCESS / NOTPAY / CLOSED / ...). */
  async query(mchOrderNoValue: string): Promise<KsherOrder> {
    const body = await this.call('order_query', { mch_order_no: mchOrderNoValue, channel: 'promptpay' })
    return body.data ?? {}
  }
}
