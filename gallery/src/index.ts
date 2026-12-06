// Guests open /<event code>, type their queue number and get that group's photos (DEC-021, DEC-023).
// R2 layout: <event code>/q<number>.json = list of the group's pictures, <event code>/<24 hex>.jpg = picture.
// The event PC is the only writer (UPLOAD_KEY). There is no database: one queue = one small file.
// DEC-035: a booth session also has <24 hex>.mp4 (moving pictures), served in parts (Range) — iPhones ask that way.

export interface Env {
  PHOTOS: R2Bucket
  /** secret shared with the event PC */
  UPLOAD_KEY?: string
}

const EVENT = '[a-z0-9]{12}'
const API_QUEUE = new RegExp(`^/api/(${EVENT})/(\\d{1,6})$`)
const API_FILE = new RegExp(`^/api/upload/(${EVENT})/([0-9a-f]{24}\\.(?:jpg|mp4)|q[1-9]\\d{0,5}\\.json)$`)
const PICTURE = new RegExp(`^/p/(${EVENT})/([0-9a-f]{24}\\.(?:jpg|mp4))$`)
const MAX_JPEG = 25 * 1024 * 1024
const MAX_VIDEO = 60 * 1024 * 1024
// DEC-036: one list holds every round of an event (~700 bytes each)
const MAX_JSON = 2 * 1024 * 1024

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
      const video = p[2]!.endsWith('.mp4')
      const ranged = video && req.headers.has('Range')
      let obj: R2ObjectBody | null
      try {
        obj = await env.PHOTOS.get(`${p[1]}/${p[2]}`, ranged ? { range: req.headers } : undefined)
      } catch {
        return new Response(null, { status: 416 })
      }
      if (!obj) return json({ error: 'not_found' }, 404)
      const headers: Record<string, string> = {
        'Content-Type': video ? 'video/mp4' : 'image/jpeg',
        // a picture never changes under its name; "private" keeps shared caches from holding faces after a removal
        'Cache-Control': 'private, max-age=86400, immutable',
        'Content-Length': String(obj.size),
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex'
      }
      if (video) headers['Accept-Ranges'] = 'bytes'
      const r = ranged ? (obj.range as { offset?: number; length?: number; suffix?: number } | undefined) : undefined
      if (!r) return new Response(req.method === 'HEAD' ? null : obj.body, { headers })
      const length = r.suffix !== undefined ? Math.min(r.suffix, obj.size) : (r.length ?? obj.size - (r.offset ?? 0))
      const offset = r.suffix !== undefined ? obj.size - length : (r.offset ?? 0)
      headers['Content-Length'] = String(length)
      headers['Content-Range'] = `bytes ${offset}-${offset + length - 1}/${obj.size}`
      return new Response(req.method === 'HEAD' ? null : obj.body, { status: 206, headers })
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
  const isVideo = name.endsWith('.mp4')
  const max = isJson ? MAX_JSON : isVideo ? MAX_VIDEO : MAX_JPEG
  if (Number(req.headers.get('Content-Length') ?? 0) > max) return json({ error: 'too_large' }, 413)
  const body = new Uint8Array(await req.arrayBuffer())
  if (body.length > max) return json({ error: 'too_large' }, 413)
  // an mp4 starts with its "ftyp" box
  if (isVideo && new TextDecoder().decode(body.subarray(4, 8)) !== 'ftyp') return json({ error: 'not_a_video' }, 400)
  if (!isJson && !isVideo && !(body[0] === 0xff && body[1] === 0xd8)) return json({ error: 'not_a_jpeg' }, 400)
  if (isJson) {
    try {
      JSON.parse(new TextDecoder().decode(body))
    } catch {
      return json({ error: 'bad_json' }, 400)
    }
  }
  await env.PHOTOS.put(path, body, { httpMetadata: { contentType: isJson ? 'application/json' : isVideo ? 'video/mp4' : 'image/jpeg' } })
  return json({ ok: true })
}

/** Compare hashes, so the time taken says nothing about the key. */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))))
  let diff = 0
  for (let i = 0; i < x!.length; i++) diff |= x![i]! ^ y![i]!
  return diff === 0
}
