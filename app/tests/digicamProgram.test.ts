import { describe, expect, it } from 'vitest'
import { DigicamCamera } from '../src/main/drivers/camera/digicam'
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
