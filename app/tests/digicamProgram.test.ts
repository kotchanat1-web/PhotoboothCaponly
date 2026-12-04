import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { dccFetch, DigicamCamera } from '../src/main/drivers/camera/digicam'
import { DigicamProgram } from '../src/main/drivers/camera/digicamProgram'
import { MemoryLogger } from '../src/main/logger'

/** digiCamControl seen from outside: is it open, does it answer, does it see a camera */
function rig() {
  const w = { now: 0, open: false, hung: false, camera: true, starts: 0, kills: 0 }
  const logger = new MemoryLogger()
  const program = new DigicamProgram({
    exe: process.execPath, // any file that exists
    settings: [],
    logger,
    restartWhenStuck: true,
    now: () => w.now,
    isRunning: async () => w.open,
    launch: () => { w.starts++; w.open = true; w.hung = false },
    kill: async () => { w.kills++; w.open = false }
  })
  const cam = new DigicamCamera({
    baseUrl: 'http://x', captureTimeoutMs: 1000, exposure: { shutterspeed: '', aperture: '', iso: '', whitebalance: '' },
    program, logger, now: () => w.now, sleep: async (ms) => void (w.now += ms),
    fetch: (async () => {
      if (!w.open || w.hung) throw new Error('refused')
      return new Response(w.camera ? '1/125' : 'no camera')
    }) as unknown as typeof fetch
  })
  const look = async (sec: number) => { for (let i = 0; i < sec; i += 5) { await cam.check(); w.now += 5000 } }
  return { w, cam, look }
}

describe('an unattended booth looks after digiCamControl (DEC-026)', () => {
  it('opens it, and opens it again when it was closed', async () => {
    const { w, cam, look } = rig()
    await look(10)
    expect([w.starts, cam.problem]).toEqual([1, null])
    w.now += 60_000
    w.open = false
    await look(10)
    expect([w.starts, w.kills, cam.problem]).toEqual([2, 0, null])
  })

  it('a hung program is closed and reopened after 40 s, not earlier', async () => {
    const { w, cam, look } = rig()
    await look(60)
    w.hung = true
    await look(40)
    expect(w.kills).toBe(0)
    await look(10)
    expect([w.kills, w.starts, cam.problem]).toEqual([1, 2, null])
  })

  it('an absent camera does not make it restart all the time', async () => {
    const { w, cam, look } = rig()
    w.camera = false
    await look(600)
    expect(cam.problem).toContain('ไม่เห็นกล้อง')
    expect(w.kills).toBe(2)
  })

  it('recover() restarts at once and waits for the camera', async () => {
    const { w, cam, look } = rig()
    await look(10)
    w.hung = true
    expect((await cam.recover()).ready).toBe(true)
    expect(w.kills).toBe(1)
    w.camera = false
    const t = w.now
    expect((await cam.recover()).ready).toBe(false)
    expect(w.now - t).toBeLessThan(50_000)
  })
})

describe('digiCamControl answers as it really sends them (ISS-009)', () => {
  async function serve(chunks: string[]) {
    const srv = createServer((s) => {
      s.on('error', () => undefined)
      s.once('data', () => chunks.forEach((c, i) => setTimeout(() => s.write(c), i * 20))) // connection stays open
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/?slc=get`, close: () => srv.close() }
  }

  it('Content-Length twice, body in pieces', async () => {
    const s = await serve(['HTTP/1.1 200 Okey dokie\r\nContent-Length: 5\r\nConnection: Keep-Alive\r\nContent-Length: 5\r\n\r\n1/', '125'])
    const r = await dccFetch(s.url)
    expect([r.status, await r.text()]).toEqual([200, '1/125'])
    s.close()
  })

  it('silence ends with the timeout of the caller', async () => {
    const s = await serve([])
    await expect(dccFetch(s.url, { signal: AbortSignal.timeout(100) })).rejects.toThrow('does not answer')
    s.close()
  })
})
