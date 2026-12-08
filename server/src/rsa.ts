// DEC-052: RSA PKCS#1 v1.5 signatures with MD5 ("RSA-MD5"), which Ksher requires and WebCrypto does not offer.
// Pure TypeScript (BigInt), so it runs in a Worker without nodejs_compat. Only the private-key operation
// we need (sign) and its check (verify, used by tests and the fake Ksher).

export interface RsaPrivateKey {
  n: bigint
  e: bigint
  d: bigint
  p: bigint
  q: bigint
  dp: bigint
  dq: bigint
  qi: bigint
  /** modulus length in bytes */
  k: number
}

// ------------------------------------------------------------------------------------------- MD5 (RFC 1321)

const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21]
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0)

export function md5(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8
  const padded = new Uint8Array(((data.length + 8) >> 6) * 64 + 64)
  padded.set(data)
  padded[data.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, bitLen >>> 0, true)
  view.setUint32(padded.length - 4, Math.floor(bitLen / 2 ** 32), true)
  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476
  const M = new Uint32Array(16)
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = view.getUint32(off + i * 4, true)
    let A = a0
    let B = b0
    let C = c0
    let D = d0
    for (let i = 0; i < 64; i++) {
      let F: number
      let g: number
      if (i < 16) {
        F = (B & C) | (~B & D)
        g = i
      } else if (i < 32) {
        F = (D & B) | (~D & C)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        F = B ^ C ^ D
        g = (3 * i + 5) % 16
      } else {
        F = C ^ (B | ~D)
        g = (7 * i) % 16
      }
      F = (F + A + K[i]! + M[g]!) >>> 0
      A = D
      D = C
      C = B
      B = (B + ((F << S[i]!) | (F >>> (32 - S[i]!)))) >>> 0
    }
    a0 = (a0 + A) >>> 0
    b0 = (b0 + B) >>> 0
    c0 = (c0 + C) >>> 0
    d0 = (d0 + D) >>> 0
  }
  const out = new Uint8Array(16)
  const ov = new DataView(out.buffer)
  ;[a0, b0, c0, d0].forEach((w, i) => ov.setUint32(i * 4, w, true))
  return out
}

// ------------------------------------------------------------------------------------------- key parsing (DER)

function der(bytes: Uint8Array, pos: number): { tag: number; start: number; end: number } {
  const tag = bytes[pos]!
  let len = bytes[pos + 1]!
  let start = pos + 2
  if (len & 0x80) {
    const n = len & 0x7f
    len = 0
    for (let i = 0; i < n; i++) len = len * 256 + bytes[start + i]!
    start += n
  }
  if (start + len > bytes.length) throw new Error('bad key: truncated')
  return { tag, start, end: start + len }
}

function bigFrom(bytes: Uint8Array): bigint {
  let v = 0n
  for (const b of bytes) v = (v << 8n) | BigInt(b)
  return v
}

/** RSAPrivateKey (PKCS#1) SEQUENCE: version, n, e, d, p, q, dp, dq, qi */
function fromPkcs1(bytes: Uint8Array, at = 0): RsaPrivateKey {
  const seq = der(bytes, at)
  if (seq.tag !== 0x30) throw new Error('bad key: not a sequence')
  const ints: bigint[] = []
  let p = seq.start
  while (p < seq.end && ints.length < 9) {
    const t = der(bytes, p)
    if (t.tag !== 0x02) throw new Error('bad key: expected integer')
    ints.push(bigFrom(bytes.subarray(t.start, t.end)))
    p = t.end
  }
  if (ints.length < 9) throw new Error('bad key: too few numbers')
  const [, n, e, d, pp, q, dp, dq, qi] = ints as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint]
  return { n, e, d, p: pp, q, dp, dq, qi, k: Math.ceil(n.toString(16).length / 2) }
}

/** PEM "RSA PRIVATE KEY" (PKCS#1) or "PRIVATE KEY" (PKCS#8). Line breaks may be real or written as \n. */
export function parsePrivateKey(pem: string): RsaPrivateKey {
  const text = pem.replace(/\\n/g, '\n')
  const m = /-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]+?)-----END (RSA )?PRIVATE KEY-----/.exec(text)
  if (!m) throw new Error('bad key: no PEM private key')
  const bytes = Uint8Array.from(atob(m[2]!.replace(/\s+/g, '')), (c) => c.charCodeAt(0))
  if (m[1]) return fromPkcs1(bytes)
  // PrivateKeyInfo: SEQUENCE { INTEGER 0, SEQUENCE { OID, NULL }, OCTET STRING { RSAPrivateKey } }
  const outer = der(bytes, 0)
  const version = der(bytes, outer.start)
  const algo = der(bytes, version.end)
  const octets = der(bytes, algo.end)
  if (octets.tag !== 0x04) throw new Error('bad key: PKCS#8 without key bytes')
  return fromPkcs1(bytes, octets.start)
}

// ------------------------------------------------------------------------------------------- PKCS#1 v1.5

const DIGEST_INFO = {
  md5: [0x30, 0x20, 0x30, 0x0c, 0x06, 0x08, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x02, 0x05, 0x05, 0x00, 0x04, 0x10],
  sha256: [0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20]
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let r = 1n
  let b = base % mod
  let e = exp
  while (e > 0n) {
    if (e & 1n) r = (r * b) % mod
    b = (b * b) % mod
    e >>= 1n
  }
  return r
}

function encoded(k: number, hash: keyof typeof DIGEST_INFO, digest: Uint8Array): bigint {
  const t = [...DIGEST_INFO[hash], ...digest]
  if (k < t.length + 11) throw new Error('key too short')
  const em = new Uint8Array(k)
  em[1] = 0x01
  em.fill(0xff, 2, k - t.length - 1)
  em.set(t, k - t.length)
  return bigFrom(em)
}

function hexOf(v: bigint, k: number): string {
  return v.toString(16).padStart(k * 2, '0')
}

/** RSASSA-PKCS1-v1_5 signature of an already computed digest, as lowercase hex of the full modulus length. */
export function signDigest(key: RsaPrivateKey, hash: keyof typeof DIGEST_INFO, digest: Uint8Array): string {
  const m = encoded(key.k, hash, digest)
  // CRT: much faster than m^d mod n
  const m1 = modPow(m, key.dp, key.p)
  const m2 = modPow(m, key.dq, key.q)
  let h = (key.qi * (m1 - m2)) % key.p
  if (h < 0n) h += key.p
  return hexOf(m2 + h * key.q, key.k)
}

/** "RSA-MD5" over the UTF-8 text, hex — what Ksher calls the sign. */
export function signMd5(key: RsaPrivateKey, text: string): string {
  return signDigest(key, 'md5', md5(new TextEncoder().encode(text)))
}

/** Check an "RSA-MD5" hex signature with the public numbers (n, e). */
export function verifyMd5(pub: { n: bigint; e: bigint; k: number }, text: string, signatureHex: string): boolean {
  if (!/^[0-9a-f]+$/i.test(signatureHex)) return false
  const s = BigInt(`0x${signatureHex}`)
  if (s >= pub.n) return false
  return modPow(s, pub.e, pub.n) === encoded(pub.k, 'md5', md5(new TextEncoder().encode(text)))
}
