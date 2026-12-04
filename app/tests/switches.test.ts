import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig, validateConfig, type BoothConfig } from '../src/main/config'
import { MockRelay } from '../src/main/drivers/relay'
import { createSwitches, SerialRelay, Switches } from '../src/main/drivers/relay/switches'

const logger = { log: () => undefined }
const config = () => structuredClone(loadConfig(join(__dirname, '../config/default.json'), 'none')) as BoothConfig

describe('switches (DEC-029)', () => {
  let server: Server
  let base: string
  let calls: string[]
  let answer: number[]
  const relay = (): BoothConfig['relay'] => ({
    ...config().relay,
    driver: 'http',
    resetOffMs: 1000,
    switches: { '1': { name: 'ไฟ', onUrl: `${base}/a?on`, offUrl: `${base}/a?off` }, '2': { name: 'ไม่มี' }, '3': null }
  })
  beforeEach(async () => {
    calls = []
    answer = []
    server = createServer((q, r) => {
      calls.push(q.url!)
      r.statusCode = answer.shift() ?? 200
      r.end('{}')
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterEach(() => void server.close())

  it('turns a network switch on and off and lists only what is connected', async () => {
    const s = createSwitches(relay(), logger)
    expect(s.info.switches).toEqual([{ channel: 1, name: 'ไฟ', on: null, error: null, resetting: false }])
    expect(await s.command(1, 'on')).toBeNull()
    expect(await s.command(1, 'off')).toBeNull()
    expect(calls).toEqual(['/a?on', '/a?off'])
    expect(s.info.switches[0]!.on).toBe(false)
    await s.set(2, true) // the booth asks for a light this place does not have
    expect(await s.command(9, 'on')).not.toBeNull()
  })

  it('reset = off, wait, on; other buttons wait, a second reset joins the first', async () => {
    const s = createSwitches(relay(), logger)
    const t = Date.now()
    const a = s.command(1, 'reset')
    const b = s.command(1, 'reset')
    expect(s.info.switches[0]!.resetting).toBe(true)
    expect(await s.command(1, 'off')).toContain('รีเซ็ต')
    await Promise.all([a, b])
    expect(calls).toEqual(['/a?off', '/a?on'])
    expect(Date.now() - t).toBeGreaterThan(950)
    expect(s.info.switches[0]).toMatchObject({ on: true, resetting: false })
  })

  it('tries again once, then says what is wrong', async () => {
    const s = createSwitches(relay(), logger)
    answer = [500]
    expect(await s.command(1, 'on')).toBeNull()
    answer = [404, 404]
    expect(await s.command(1, 'off')).toContain('404')
    expect(s.info.switches[0]).toMatchObject({ on: null })
  })

  it('a reset whose "off" got lost still ends with "on"', async () => {
    const s = createSwitches(relay(), logger)
    answer = [500, 500]
    await s.command(1, 'reset')
    expect(calls.at(-1)).toBe('/a?on')
    expect(s.info.switches[0]).toMatchObject({ on: true, resetting: false })
  })

  it('closing the program in the middle of a reset brings the power back at once', async () => {
    const r = { ...relay(), resetOffMs: 60_000 }
    const s = createSwitches(r, logger)
    void s.command(1, 'reset')
    while (!calls.length) await new Promise((x) => setTimeout(x, 10))
    await s.close()
    expect(calls).toEqual(['/a?off', '/a?on'])
    expect(s.busy).toBe(false)
  })

  it('keeps commands in order with the relay board frames underneath', async () => {
    const board = new MockRelay(logger)
    const s = new Switches(board, config().relay, logger)
    await Promise.all([s.set(4, false), s.set(4, true), s.set(4, false)])
    expect(board.state.get(4)).toBe(false)
  })

  it.runIf(process.platform === 'win32')('a missing COM port is an error text, not a crash', async () => {
    await expect(new SerialRelay({ port: 'COM250', baudRate: 9600 }).set(1, true)).rejects.toThrow('COM250')
  }, 15_000)

  it('checks the settings', () => {
    const c = config()
    expect(validateConfig(c)).toEqual([])
    c.relay.driver = 'serial'
    c.relay.serial.port = '3'
    c.relay.switches = { x: { name: 'a' }, '1': { name: 'b', onUrl: 'http://a' }, '2': { name: 'c', onUrl: '1.2.3.4', offUrl: 'http://b' } }
    expect(validateConfig(c)).toHaveLength(4)
  })
})
