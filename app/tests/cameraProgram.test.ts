import { createCanvas } from '@napi-rs/canvas'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BuiltinCamera } from '../src/main/drivers/camera/builtin'
import { CameraProgram, type CameraProgramOptions } from '../src/main/drivers/camera/cameraProgram'
import { MemoryLogger } from '../src/main/logger'
import { BuiltinTether } from '../src/main/studio/builtinTether'

// The real PhotoboothCamera.exe with the real camera library, only the camera itself is simulated (DEC-027).
const exe = join(import.meta.dirname, '../vendor/camera/PhotoboothCamera.exe')
const built = process.platform === 'win32' && existsSync(exe)

let dir: string
let photo: Buffer
let opts: Pick<CameraProgramOptions, 'exe' | 'env' | 'logger' | 'pollMs' | 'restartMs'>
let logger: MemoryLogger
const stop: (() => void)[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'camera ทดสอบ-')) // Thai letters and a space, as in a real event folder
  const c = createCanvas(600, 400)
  const g = c.getContext('2d')
  g.fillStyle = '#c33'
  g.fillRect(0, 0, 300, 400)
  photo = c.toBuffer('image/jpeg')
  writeFileSync(join(dir, 'sim.jpg'), photo)
  logger = new MemoryLogger()
  opts = { exe, env: { PHOTOBOOTH_SIM_CAMERA: join(dir, 'sim.jpg') }, logger, pollMs: 100, restartMs: 100 }
})
afterEach(async () => {
  for (const f of stop.splice(0)) f()
  await vi.waitFor(() => rmSync(dir, { recursive: true, force: true }), { timeout: 8000, interval: 200 })
})

const until = (f: () => unknown) => vi.waitFor(() => expect(f()).toBeTruthy(), { timeout: 15_000, interval: 30 })
const restarts = () => logger.entries.filter((e) => e.event === 'camera.program_started').length - 1

describe('without the program', () => {
  it('says so and keeps looking', async () => {
    const t = new BuiltinTether({ ...opts, exe: join(dir, 'none.exe'), folder: dir })
    stop.push(() => t.stop())
    t.start()
    expect(t.info).toMatchObject({ state: 'not_installed', lost: false })
    expect(await t.shoot()).toContain('not running')
  })
})

describe.skipIf(!built)('Event mode', { timeout: 40_000 }, () => {
  let folder: string
  const event = async (o: Partial<CameraProgramOptions> = {}) => {
    folder = join(dir, 'งานแต่ง')
    mkdirSync(folder)
    const t = new BuiltinTether({ ...opts, folder, ...o })
    stop.push(() => t.stop())
    t.start()
    await until(() => t.info.state === 'ready')
    const sim = (what: string) => (t as unknown as { program: CameraProgram }).program.request('sim', { do: what })
    return { t, sim }
  }
  const photos = () => readdirSync(folder).sort()

  it('saves what the photographer shoots under the name the camera gave it', async () => {
    const { t, sim } = await event()
    expect(t.info.name).toBe('Simulated camera')
    expect(t.info.exposure.shutterspeed).toEqual({ value: '1/60', values: ['1/60', '1/125', '1/250'], enabled: true })
    for (let i = 0; i < 5; i++) await sim('shutter')
    await until(() => photos().length === 5)
    expect(photos()[0]).toBe('SIM_0001.JPG')
    expect(readFileSync(join(folder, 'SIM_0005.JPG')).equals(photo)).toBe(true)
  })

  it('shoots and changes settings from the PC', async () => {
    const { t } = await event()
    expect(await t.shoot()).toBeNull()
    await until(() => photos().length === 1)
    expect(await t.setExposure('iso', '400')).toBeNull()
    expect(t.info.exposure.iso?.value).toBe('400')
    expect(await t.setExposure('iso', '999')).toBe('กล้องไม่มีค่านี้')
  })

  it('never overwrites a photo when the camera starts counting again', async () => {
    const { sim } = await event()
    writeFileSync(join(folder, 'SIM_0001.JPG'), 'first')
    await sim('shutter')
    await until(() => photos().length === 2)
    expect(photos()).toEqual(['SIM_0001.JPG', 'SIM_0001_2.JPG'])
    expect(readFileSync(join(folder, 'SIM_0001.JPG'), 'utf8')).toBe('first')
  })

  it('leaves RAW files on the card', async () => {
    const { sim } = await event()
    await sim('raw')
    await sim('shutter')
    await until(() => photos().length === 1)
    expect(photos()).toEqual(['SIM_0001.JPG'])
  })

  it('fetches a cut-off photo again, and tells staff which one it could not get', async () => {
    const { t, sim } = await event()
    await sim('break2')
    await sim('shutter')
    await until(() => photos().length === 1)
    expect(readFileSync(join(folder, 'SIM_0001.JPG')).equals(photo)).toBe(true)
    expect(t.info.error).toBeNull()
    await sim('break9')
    await sim('shutter')
    await until(() => t.info.error)
    expect(t.info.error).toContain('SIM_0002.JPG')
    expect(photos()).toEqual(['SIM_0001.JPG'])
  })

  it('reports a camera that was unplugged and takes it back', async () => {
    const { t, sim } = await event()
    await sim('unplug')
    await until(() => t.info.lost)
    expect(await t.shoot()).toContain('no camera')
    await sim('plug')
    await until(() => t.info.state === 'ready')
    await sim('shutter')
    await until(() => photos().length === 1) // once, not twice
    expect(t.info.lost).toBe(false)
  })

  it('starts again after a crash', async () => {
    const { t, sim } = await event()
    await sim('crash').catch(() => undefined)
    await until(() => restarts() === 1)
    await until(() => t.info.state === 'ready')
    await sim('shutter')
    await until(() => photos().length === 1)
  })

  it('replaces the program when a photo never ends, and names that photo', async () => {
    const { t, sim } = await event({ transferMaxSec: 1 })
    await sim('hang')
    await sim('shutter')
    await until(() => restarts() === 1)
    await until(() => t.info.state === 'ready')
    expect(t.info.error).toContain('SIM_0001.JPG')
  })

  it('looks for the camera with a new program when none is seen', async () => {
    const { t, sim } = await event({ noCameraRestartMs: 500 })
    await sim('unplug')
    await until(() => restarts() >= 1)
    await until(() => t.info.state === 'ready')
  })
})

describe.skipIf(!built)('booth', { timeout: 40_000 }, () => {
  const booth = async (exposure = { shutterspeed: '', aperture: '', iso: '', whitebalance: '' }, captureTimeoutMs = 5000) => {
    const program = new CameraProgram(opts)
    stop.push(() => program.stop())
    program.start()
    const camera = new BuiltinCamera({ program, exposure, captureTimeoutMs, recoverMs: 10_000 })
    await until(() => camera.problem === null)
    return { program, camera, sim: (what: string) => program.request('sim', { do: what }) }
  }

  it('sets the camera up and saves each shot where the session wants it', async () => {
    const { camera } = await booth({ shutterspeed: '1/125', aperture: '8.0', iso: '', whitebalance: 'Flash' })
    expect(await camera.detect()).toEqual({ ready: true, model: 'Simulated camera', exposure: { shutterspeed: '1/125', aperture: '8.0', iso: '100', whitebalance: 'Flash' } })
    for (const f of ['01.jpg', '02.jpg', '02.jpg']) await camera.capture(join(dir, 'captures', f)) // 02 retaken
    expect(readdirSync(join(dir, 'captures')).sort()).toEqual(['01.jpg', '02.jpg'])
    expect(readFileSync(join(dir, 'captures', '02.jpg')).equals(photo)).toBe(true)
  })

  it('waits for its own program instead of reporting a missing camera', async () => {
    const program = new CameraProgram(opts)
    stop.push(() => program.stop())
    const camera = new BuiltinCamera({ program, exposure: { shutterspeed: '', aperture: '', iso: '', whitebalance: '' }, captureTimeoutMs: 5000 })
    program.start()
    expect(await camera.detect()).toMatchObject({ ready: true })
  })

  it('refuses to open with a setting the camera does not have', async () => {
    const { camera } = await booth({ shutterspeed: '1/9999', aperture: '', iso: '', whitebalance: '' })
    const s = await camera.detect()
    expect(s.ready).toBe(false)
    expect(s.error).toContain('1/60, 1/125, 1/250')
  })

  it('shows live view, also around shots and with a camera that cannot do both', async () => {
    const { camera, sim } = await booth()
    expect((await camera.frame()).equals(photo)).toBe(true)
    await camera.capture(join(dir, 'a.jpg'))
    await sim('refuse')
    await camera.capture(join(dir, 'b.jpg'))
    expect(existsSync(join(dir, 'b.jpg'))).toBe(true)
    await vi.waitFor(async () => expect((await camera.frame()).equals(photo)).toBe(true), { timeout: 5000, interval: 200 })
  })

  it('a hanging shot fails in time and recover() brings the camera back', async () => {
    const { camera, sim } = await booth(undefined, 800)
    await sim('hang')
    await expect(camera.capture(join(dir, 'a.jpg'))).rejects.toThrow('within 800 ms')
    expect(await camera.recover()).toMatchObject({ ready: true })
    await camera.capture(join(dir, 'a.jpg'))
    expect(existsSync(join(dir, 'a.jpg'))).toBe(true)
  })

  it('reports a missing camera', async () => {
    const { camera, sim } = await booth()
    await sim('unplug')
    await until(() => camera.problem !== null)
    expect(await camera.detect()).toMatchObject({ ready: false })
    await expect(camera.capture(join(dir, 'a.jpg'))).rejects.toThrow('no camera')
  })

  it('ends by itself when the booth program is gone', async () => {
    const { program } = await booth()
    const child = (program as unknown as { child: { exitCode: number | null; signalCode: string | null; stdin: { end(): void } } }).child
    program.stop()
    await until(() => child.exitCode !== null || child.signalCode !== null)
  })

  it('does not call a saved photo lost when the program stops later', async () => {
    const { program, camera } = await booth()
    await camera.capture(join(dir, 'a.jpg'))
    program.restart('test')
    expect(logger.entries.filter((e) => e.event === 'camera.photo_failed')).toEqual([])
  })
})
