import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import worker, { type Env } from '../src/index'

const E = env as unknown as Env
const EVENT = 'abcdef123456'
const PIC = `${'a1'.repeat(12)}.jpg`
const JPEG = new Uint8Array([0xff, 0xd8, 1, 2, 3])

const call = (path: string, init: RequestInit & { key?: string } = {}) =>
  worker.fetch(new Request(`https://g.test${path}`, { ...init, headers: init.key ? { Authorization: `Bearer ${init.key}` } : {} }), E)
const put = (name: string, body: BodyInit, key = 'unit-test-upload-key') => call(`/api/upload/${EVENT}/${name}`, { method: 'PUT', body, key })

beforeEach(async () => {
  for (const o of (await E.PHOTOS.list()).objects) await E.PHOTOS.delete(o.key)
})

describe('guest', () => {
  it('gets the list of the queue (23 = 023) and its pictures', async () => {
    const list = { event: 'งาน', queue: 23, prints: [{ s: PIC, l: PIC }], photos: [] }
    expect((await put(PIC, JPEG)).status).toBe(200)
    expect((await put('q23.json', JSON.stringify(list))).status).toBe(200)
    for (const n of ['23', '023']) expect(await (await call(`/api/${EVENT}/${n}`)).json()).toEqual(list)
    const pic = await call(`/p/${EVENT}/${PIC}`)
    expect(pic.headers.get('Content-Type')).toBe('image/jpeg')
    expect(new Uint8Array(await pic.arrayBuffer())).toEqual(JPEG)
  })
  it('a queue that is not uploaded yet, another event and odd paths give 404', async () => {
    await put('q1.json', '{}')
    for (const p of [`/api/${EVENT}/2`, '/api/zzzzzzzzzzzz/1', `/api/${EVENT}/1.json`, `/p/${EVENT}/q1.json`, `/p/${EVENT}/..%2fq1.json`, '/api/']) {
      expect((await call(p)).status, p).toBe(404)
    }
  })
  it('cannot write', async () => {
    expect((await call(`/api/${EVENT}/1`, { method: 'POST' })).status).toBe(405)
    expect((await put(PIC, JPEG, 'wrong')).status).toBe(401)
    expect((await call(`/api/upload/${EVENT}/${PIC}`, { method: 'PUT', body: JPEG })).status).toBe(401)
    expect((await call(`/api/upload/${EVENT}/q1.json`, { method: 'DELETE', key: 'wrong' })).status).toBe(401)
    expect((await E.PHOTOS.list()).objects).toEqual([])
  })
})

describe('DEC-035: moving pictures', () => {
  const MP4 = new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode('ftypisom'), ...Array.from({ length: 90 }, (_, i) => i)])
  const VID = `${'b2'.repeat(12)}.mp4`
  const ranged = (range: string) => worker.fetch(new Request(`https://g.test/p/${EVENT}/${VID}`, { headers: { Range: range } }), E)
  it('takes an mp4 and plays it in parts, as iPhones ask', async () => {
    expect((await put(VID, MP4)).status).toBe(200)
    const whole = await call(`/p/${EVENT}/${VID}`)
    expect(whole.headers.get('Content-Type')).toBe('video/mp4')
    expect(whole.headers.get('Accept-Ranges')).toBe('bytes')
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(MP4)
    const part = await ranged('bytes=0-1')
    expect(part.status).toBe(206)
    expect(part.headers.get('Content-Range')).toBe(`bytes 0-1/${MP4.length}`)
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(MP4.subarray(0, 2))
    const end = await ranged('bytes=-4')
    expect(end.headers.get('Content-Range')).toBe(`bytes ${MP4.length - 4}-${MP4.length - 1}/${MP4.length}`)
    expect(new Uint8Array(await end.arrayBuffer())).toEqual(MP4.subarray(-4))
    const rest = await ranged('bytes=100-')
    expect(rest.headers.get('Content-Range')).toBe(`bytes 100-${MP4.length - 1}/${MP4.length}`)
  })
  it('refuses a file that is not an mp4', async () => {
    expect((await put(VID, JPEG)).status).toBe(400)
  })
})

describe('event PC', () => {
  it('removes a queue on request of a guest', async () => {
    await put('q1.json', '{}')
    expect((await call(`/api/upload/${EVENT}/q1.json`, { method: 'DELETE', key: 'unit-test-upload-key' })).status).toBe(200)
    expect((await call(`/api/${EVENT}/1`)).status).toBe(404)
  })
  it('refuses files that are not pictures or lists', async () => {
    expect((await put(PIC, 'hello')).status).toBe(400)
    expect((await put('q1.json', '{oops')).status).toBe(400)
    expect((await put('evil.html', 'x')).status).toBe(405)
  })
  it('refuses everything while no upload key is set', async () => {
    const res = await worker.fetch(
      new Request(`https://g.test/api/upload/${EVENT}/q1.json`, { method: 'PUT', body: '{}', headers: { Authorization: 'Bearer ' } }),
      { PHOTOS: E.PHOTOS }
    )
    expect(res.status).toBe(401)
  })
})
