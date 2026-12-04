import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MemoryLogger } from '../src/main/logger'
import { exifTime, ShotClock } from '../src/main/studio/ingest'
import { switchOn } from '../src/main/drivers/camera/digicamProgram'
import { parseReply, Tether, type TetherDeps } from '../src/main/studio/tether'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const f of cleanup.splice(0)) f()
})

let n = 0
/** digiCamControl's side of the pipe: one line in, one answer, connection closed (PipeServerT.cs). */
function fakeDcc() {
  const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\dcc-test-${process.pid}-${++n}` : join(tmpdir(), `dcc-${process.pid}-${++n}.sock`)
  const lists: Record<string, string[]> = { shutterspeed: ['1/60', '1/125', '1/250'], aperture: ['4.0', '5.6', '8.0'], iso: ['100', '400'] }
  const d = {
    pipe,
    cameras: ['SN1'] as string[],
    session: { 'session.folder': 'C:\\Users\\x\\Pictures\\Session1', 'session.downloadonlyjpg': 'False', 'session.downloadthumbonly': 'False', 'session.deletefileaftertransfer': 'True', 'session.asksavepath': 'False' } as Record<string, string>,
    values: { shutterspeed: '1/60', aperture: '4.0', iso: '100' } as Record<string, string>,
    transfer: 'Save to camera only',
    seen: [] as string[],
    captures: 0,
    server: null as Server | null,
    reply(line: string): string {
      const noCamera = ':;response:error;message:no camera is connected'
      if (line === ':;command:capture;') return d.cameras.length ? (d.captures++, ':;response:ok;') : noCamera
      const cmd = /^:;command:dcc;param:(.*)$/.exec(line)?.[1]
      if (!cmd) return ':;response:error;message:wrong query'
      if (!d.cameras.length) return noCamera
      d.seen.push(cmd)
      const ok = (v: unknown) => `:;response:${JSON.stringify(v)};`
      const [verb, what = '', ...rest] = cmd.split(' ')
      const value = rest.join(' ')
      if (verb === 'list') {
        if (what === 'cameras') return ok(d.cameras)
        if (what === 'session') return ok(Object.entries(d.session).map(([k, v]) => `${k}=${v}`))
        return ok(lists[what])
      }
      if (verb === 'get') return ok(what === 'transfer' ? d.transfer : what === 'property.devicename' ? 'Nikon D750' : d.values[what])
      if (what === 'transfer') d.transfer = value.replace(/_/g, ' ').replace('Save to', 'Save to')
      else if (what in d.session) d.session[what] = value
      else if (!lists[what]?.includes(value)) return `:;response:error;message:Wrong value ${value} for property ${what}`
      else d.values[what] = value
      return ok(null)
    },
    async open() {
      d.server = createServer((s) => {
        s.setEncoding('utf8')
        s.once('data', (line: string) => s.end(`${d.reply(line.trim())}\r\n`))
        s.on('error', () => undefined)
      })
      await new Promise<void>((r) => d.server!.listen(pipe, r))
    },
    async close() {
      await new Promise((r) => (d.server ? d.server.close(r) : r(null)))
      d.server = null
    }
  }
  cleanup.push(() => void d.close())
  return d
}

function tether(d: ReturnType<typeof fakeDcc>, over: Partial<TetherDeps> = {}) {
  let launches = 0
  const t = new Tether({ exe: process.execPath, folder: 'D:/Event Photos/งาน', logger: new MemoryLogger(), pipe: d.pipe, isRunning: async () => d.server !== null, launch: () => void launches++, ...over })
  cleanup.unshift(() => t.stop())
  return { t, launches: () => launches }
}

describe('camera through digiCamControl (DEC-024)', () => {
  it('a connected camera: name, exposure, and photos are sent to this event’s folder as JPEG, kept on the card', async () => {
    const d = fakeDcc()
    await d.open()
    const { t } = tether(d)
    await t.check()
    expect(t.info).toMatchObject({ state: 'ready', name: 'Nikon D750', lost: false, error: null, exposure: { shutterspeed: { value: '1/60' }, aperture: { values: ['4.0', '5.6', '8.0'] } } })
    expect(d.session).toMatchObject({ 'session.folder': 'D:\\Event Photos\\งาน', 'session.downloadonlyjpg': 'True', 'session.deletefileaftertransfer': 'False' })
    expect(d.transfer).toBe('Save to PC and camera')
  })

  it('settings that are already right are left alone', async () => {
    const d = fakeDcc()
    await d.open()
    const { t } = tether(d)
    await t.check()
    d.seen.length = 0
    await t.check()
    for (let i = 0; i < 6; i++) await t.check()
    expect(d.seen.filter((c) => c.startsWith('set'))).toEqual([])
  })

  it('somebody changes the folder in digiCamControl → it is put back', async () => {
    const d = fakeDcc()
    await d.open()
    const { t } = tether(d)
    await t.check()
    d.session['session.folder'] = 'C:\\elsewhere'
    for (let i = 0; i < 5; i++) await t.check()
    expect(d.session['session.folder']).toBe('D:\\Event Photos\\งาน')
  })

  it('no camera yet is not "lost"; unplugging one is, until it is back', async () => {
    const d = fakeDcc()
    d.cameras = []
    await d.open()
    const { t } = tether(d)
    await t.check()
    expect(t.info).toMatchObject({ state: 'no_camera', lost: false })
    d.cameras = ['SN1']
    await t.check()
    d.cameras = []
    await t.check()
    expect(t.info).toMatchObject({ state: 'no_camera', lost: true, name: null })
    d.cameras = ['SN1']
    await t.check()
    expect(t.info).toMatchObject({ state: 'ready', lost: false, name: 'Nikon D750' })
  })

  it('exposure: only values the camera offers, and the screen shows what the camera reports back', async () => {
    const d = fakeDcc()
    await d.open()
    const { t } = tether(d)
    await t.check()
    expect(await t.setExposure('shutterspeed', '1/125')).toBeNull()
    expect(t.info.exposure.shutterspeed?.value).toBe('1/125')
    expect(await t.setExposure('iso', '999999')).toBe('กล้องไม่มีค่านี้')
    expect(d.values['iso']).toBe('100')
  })

  it('shoot from the PC', async () => {
    const d = fakeDcc()
    await d.open()
    const { t } = tether(d)
    expect(await t.shoot()).toBeNull()
    d.cameras = []
    expect(await t.shoot()).toBe('no camera is connected')
    expect(d.captures).toBe(1)
  })

  it('digiCamControl is not running → started once, and again only after it had time to come up', async () => {
    const d = fakeDcc()
    let now = 1_000_000
    const { t, launches } = tether(d, { now: () => now })
    await t.check()
    await t.check()
    expect(t.info.state).toBe('starting')
    expect(launches()).toBe(1)
    now += 41_000
    await t.check()
    expect(launches()).toBe(2)
    await d.open()
    await t.check()
    expect(t.info.state).toBe('ready')
  })

  it('open but silent → "stuck" after a while, never started twice', async () => {
    const d = fakeDcc()
    let now = 1_000_000
    const { t, launches } = tether(d, { now: () => now, isRunning: async () => true })
    await t.check()
    expect(t.info.state).toBe('starting')
    now += 41_000
    await t.check()
    expect(t.info.state).toBe('stuck')
    expect(launches()).toBe(0)
  })

  it('somebody closes it during the event → back within one look after it is gone', async () => {
    const d = fakeDcc()
    await d.open()
    let running = true
    const { t, launches } = tether(d, { isRunning: async () => running })
    await t.check()
    await d.close() // no longer answers, the program is still shutting down
    await t.check()
    expect(launches()).toBe(0)
    running = false
    await t.check()
    expect(launches()).toBe(1)
    expect(t.info).toMatchObject({ state: 'starting', lost: true })
  })

  it('not installed / handled by another program', async () => {
    const d = fakeDcc()
    const { t } = tether(d, { exe: 'Z:/nope.exe', isRunning: async () => false })
    await t.check()
    expect(t.info.state).toBe('not_installed')
    expect(tether(d, { exe: '' }).t.info.state).toBe('off')
  })

  it('refuses a folder name that would break the command', async () => {
    const d = fakeDcc()
    await d.open()
    const { t } = tether(d, { folder: 'D:/a;b' })
    await t.check()
    expect(t.info.error).toContain(';')
  })

  it('reads answers and errors', () => {
    expect(parseReply(':;response:["C:\\\\a;b"];\r\n')).toEqual(['C:\\a;b'])
    expect(parseReply(':;response:null;')).toBeNull()
    expect(() => parseReply(':;response:error;message:no camera is connected')).toThrow('no camera is connected')
    expect(() => parseReply('garbage')).toThrow('unexpected answer')
  })

  it('start minimised changes only that one setting', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dcc-'))
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
    const f = join(dir, 'settings.json')
    writeFileSync(f, '\uFEFF{\r\n  "MinimizeToTrayIcon": false,\r\n  "StartMinimized": false\r\n}')
    switchOn(f, ['StartMinimized'], new MemoryLogger())
    expect(readFileSync(f, 'utf8')).toBe('\uFEFF{\r\n  "MinimizeToTrayIcon": false,\r\n  "StartMinimized": true\r\n}')
  })

  it('starts minimised the very first time on a new PC', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dcc-'))
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
    const f = join(dir, 'digiCamControl', 'settings.json')
    switchOn(f, ['StartMinimized'], new MemoryLogger())
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ StartMinimized: true })
  })
})

describe('when was the shutter pressed', () => {
  /** JPEG with EXIF DateTimeOriginal, both byte orders */
  function withExif(date: string, le: boolean): Buffer {
    const t = Buffer.alloc(80)
    const w16 = (v: number, o: number) => (le ? t.writeUInt16LE(v, o) : t.writeUInt16BE(v, o))
    const w32 = (v: number, o: number) => (le ? t.writeUInt32LE(v, o) : t.writeUInt32BE(v, o))
    t.write(le ? 'II' : 'MM', 0, 'latin1')
    w16(42, 2); w32(8, 4)
    w16(1, 8); w16(0x8769, 10); w16(4, 12); w32(1, 14); w32(26, 18)
    w16(1, 26); w16(0x9003, 28); w16(2, 30); w32(20, 32); w32(44, 36)
    t.write(`${date}\0`, 44, 'latin1')
    const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t])
    const head = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 0])
    head.writeUInt16BE(body.length + 2, 4)
    return Buffer.concat([head, body, Buffer.from([0xff, 0xd9])])
  }

  it('reads the capture time, and answers null instead of failing when there is none', () => {
    const t = new Date(2026, 11, 20, 18, 5, 9).getTime()
    expect(exifTime(withExif('2026:12:20 18:05:09', true))).toBe(t)
    expect(exifTime(withExif('2026:12:20 18:05:09', false))).toBe(t)
    expect(exifTime(withExif('    :  :     :  :  ', true))).toBeNull()
    expect(exifTime(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull()
    expect(exifTime(withExif('2026:12:20 18:05:09', true).subarray(0, 40))).toBeNull()
  })

  it('a burst that takes 15 s to transfer keeps its real times, even with a camera clock that is 3 hours off', () => {
    const c = new ShotClock()
    const off = -3 * 3600_000
    expect(c.shotAt(102_000, 100_000 + off)).toBe(102_000) // first photo: 2 s transfer
    // five shots one second apart from 200 s on, each 3 s on the cable
    const shots = [0, 1, 2, 3, 4].map((i) => c.shotAt(203_000 + i * 3000, 200_000 + i * 1000 + off))
    expect(shots).toEqual([202_000, 203_000, 204_000, 205_000, 206_000])
  })

  it('relearns when the camera clock is set during the event, and never lies later than the arrival', () => {
    const c = new ShotClock()
    c.shotAt(102_000, 100_000)
    expect(c.shotAt(302_000, 300_000 + 7200_000)).toBe(302_000)
    expect(c.shotAt(402_000, null)).toBe(402_000)
  })
})
