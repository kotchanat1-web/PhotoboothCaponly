// Guests open /<event code>, type their queue number and get that group's photos (DEC-021, DEC-023).
// R2 layout: <event code>/q<number>.json = list of the group's pictures, <event code>/<24 hex>.jpg = picture.
// The event PC is the only writer (UPLOAD_KEY). There is no database: one queue = one small file.

export interface Env {
  PHOTOS: R2Bucket
  /** secret shared with the event PC */
  UPLOAD_KEY?: string
}

const EVENT = '[a-z0-9]{12}'
const API_QUEUE = new RegExp(`^/api/(${EVENT})/(\\d{1,6})$`)
const API_FILE = new RegExp(`^/api/upload/(${EVENT})/([0-9a-f]{24}\\.jpg|q[1-9]\\d{0,5}\\.json)$`)
const PICTURE = new RegExp(`^/p/(${EVENT})/([0-9a-f]{24}\\.jpg)$`)
const MAX_JPEG = 25 * 1024 * 1024
const MAX_JSON = 64 * 1024

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url)

    const file = API_FILE.exec(pathname)
    if (file) return upload(req, env, file[1]!, file[2]!)

    if (req.method !== 'GET' && req.method !== 'HEAD') return json({ error: 'method_not_allowed' }, 405)

    const q = API_QUEUE.exec(pathname)
    if (q) {
      const list = await env.PHOTOS.get(`${q[1]}/q${Number(q[2])}.json`)
      // "not uploaded yet" and "no such queue" look the same to a guest on purpose
      if (!list) return json({ error: 'not_ready' }, 404)
      return new Response(list.body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })
    }

    const p = PICTURE.exec(pathname)
    if (p) {
      const obj = await env.PHOTOS.get(`${p[1]}/${p[2]}`)
      if (!obj) return json({ error: 'not_found' }, 404)
      return new Response(obj.body, {
        headers: {
          'Content-Type': 'image/jpeg',
          // a picture never changes under its name; "private" keeps shared caches from holding faces after a removal
          'Cache-Control': 'private, max-age=86400, immutable',
          'Content-Length': String(obj.size),
          'X-Content-Type-Options': 'nosniff',
          'X-Robots-Tag': 'noindex'
        }
      })
    }
    return json({ error: 'not_found' }, 404)
  }
} satisfies ExportedHandler<Env>

async function upload(req: Request, env: Env, event: string, name: string): Promise<Response> {
  const key = /^Bearer (.+)$/.exec(req.headers.get('Authorization') ?? '')?.[1] ?? ''
  if (!env.UPLOAD_KEY || !(await sameSecret(key, env.UPLOAD_KEY))) return json({ error: 'unauthorized' }, 401)

  const path = `${event}/${name}`
  if (req.method === 'DELETE') {
    await env.PHOTOS.delete(path)
    return json({ ok: true })
  }
  if (req.method !== 'PUT') return json({ error: 'method_not_allowed' }, 405)

  const isJson = name.endsWith('.json')
  if (Number(req.headers.get('Content-Length') ?? 0) > (isJson ? MAX_JSON : MAX_JPEG)) return json({ error: 'too_large' }, 413)
  const body = new Uint8Array(await req.arrayBuffer())
  if (body.length > (isJson ? MAX_JSON : MAX_JPEG)) return json({ error: 'too_large' }, 413)
  if (!isJson && !(body[0] === 0xff && body[1] === 0xd8)) return json({ error: 'not_a_jpeg' }, 400)
  if (isJson) {
    try {
      JSON.parse(new TextDecoder().decode(body))
    } catch {
      return json({ error: 'bad_json' }, 400)
    }
  }
  await env.PHOTOS.put(path, body, { httpMetadata: { contentType: isJson ? 'application/json' : 'image/jpeg' } })
  return json({ ok: true })
}

/** Compare hashes, so the time taken says nothing about the key. */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))))
  let diff = 0
  for (let i = 0; i < x!.length; i++) diff |= x![i]! ^ y![i]!
  return diff === 0
}
