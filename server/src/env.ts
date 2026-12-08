import type { BoothHub } from './hub'

/** Bindings + vars (wrangler.jsonc) + secrets (wrangler secret put / .dev.vars). */
export interface AppEnv {
  DB: D1Database
  BOOTH_HUB: DurableObjectNamespace<BoothHub>
  OMISE_API_BASE: string
  /** how long a PromptPay QR stays payable (Omise expires_at) */
  QR_EXPIRY_SEC: string
  /** after expiry, keep checking Omise this long for a late payment before giving up */
  LATE_GRACE_SEC: string
  /** secret — Omise secret key (skey_test_… / skey_…) */
  OMISE_SECRET_KEY?: string
  /** secret — Omise webhook signing secret (Base64) */
  OMISE_WEBHOOK_SECRET?: string
  /** DEC-052: who makes NEW PromptPay charges: "omise" (default) or "ksher"; old charges stay with their own provider */
  PAYMENT_PROVIDER?: string
  /** DEC-052: Ksher API base, e.g. https://api.mch.ksher.net/KsherPay */
  KSHER_API_BASE?: string
  /** DEC-052: Ksher MDR in percent (e.g. "0.4") — Ksher answers carry no fee, the report estimates from this */
  KSHER_MDR_PERCENT?: string
  /** secret — Ksher merchant number "mch<number>" */
  KSHER_APPID?: string
  /** secret — Ksher merchant private key (PEM, from merchant.ksher.net) */
  KSHER_PRIVATE_KEY?: string
  /** secret — LINE Messaging API channel access token (DEC-026); without it nothing is sent */
  LINE_TOKEN?: string
  /** secret — LINE user id or group id that gets the messages */
  LINE_TO?: string
  /** secret — password of the sales report /admin (DEC-034); without it the report is closed */
  ADMIN_PASSWORD?: string
}
