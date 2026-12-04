import { beforeEach, describe, expect, it, vi } from 'vitest'
import { findSilentBooths, receiveStatus, sendAlerts } from '../src/alerts'
import type { AppEnv } from '../src/env'
import { E, KEY_A, addBooth, call } from './helpers'

const A = { id: 'A', name: 'ตู้ A' }
const T0 = Date.parse('2026-12-05T10:00:00Z')
const MIN = 60_000
const env: AppEnv = { ...E, LINE_TOKEN: 'test-token', LINE_TO: 'Utest' }
let sent: string[]
let lineDown: boolean

beforeEach(async () => {
  vi.restoreAllMocks()
  await E.DB.exec('DELETE FROM audit; DELETE FROM charges; DELETE FROM alerts; DELETE FROM booth_status; DELETE FROM booths;')
  await addBooth('A', KEY_A)
  sent = []
  lineDown = false
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const req = new Request(input, init)
    expect(req.url).toBe('https://api.line.me/v2/bot/message/push')
    expect(req.headers.get('Authorization')).toBe('Bearer test-token')
    if (lineDown) return new Response('down', { status: 500 })
    const b = (await req.json()) as { to: string; messages: { text: string }[] }
    expect(b.to).toBe('Utest')
    sent.push(b.messages[0]!.text)
    return Response.json({})
  })
})

describe('messages to staff', () => {
  it('only changes are told: problem, still there, fixed', async () => {
    await receiveStatus(env, A, { problems: {} }, T0)
    await sendAlerts(env, T0)
    expect(sent).toEqual([])
    await receiveStatus(env, A, { problems: { CAMERA: 'กล้องไม่พร้อม' } }, T0 + MIN)
    await sendAlerts(env, T0 + MIN)
    await receiveStatus(env, A, { problems: { CAMERA: 'กล้องไม่พร้อม' } }, T0 + 2 * MIN)
    await sendAlerts(env, T0 + 2 * MIN)
    await receiveStatus(env, A, { problems: {} }, T0 + 3 * MIN)
    await sendAlerts(env, T0 + 3 * MIN)
    expect(sent).toEqual(['🔴 ตู้ A: กล้องไม่พร้อม', '🟢 ตู้ A: แก้แล้ว: กล้องไม่พร้อม'])
  })

  it('a silent booth is reported once, and again when it is back', async () => {
    await receiveStatus(env, A, { problems: {} }, T0)
    await findSilentBooths(env, T0 + 4 * MIN)
    await sendAlerts(env, T0 + 4 * MIN)
    expect(sent).toEqual([])
    for (const m of [6, 7]) {
      await findSilentBooths(env, T0 + m * MIN)
      await sendAlerts(env, T0 + m * MIN)
    }
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('17:00') // Bangkok time
    await receiveStatus(env, A, { problems: {} }, T0 + 8 * MIN)
    await sendAlerts(env, T0 + 8 * MIN)
    expect(sent[1]).toBe('🟢 ตู้ A: กลับมาออนไลน์แล้ว')
  })

  it('closing the program on purpose is not an alarm', async () => {
    await receiveStatus(env, A, { problems: {}, closed: true }, T0)
    await findSilentBooths(env, T0 + 60 * MIN)
    await sendAlerts(env, T0 + 60 * MIN)
    expect(sent).toEqual([])
  })

  it('a message waits while LINE is down and is sent once afterwards, together with newer ones', async () => {
    lineDown = true
    await receiveStatus(env, A, { problems: {}, incidents: ['ลูกค้าจ่ายแล้วแต่ถ่ายไม่สำเร็จ session S1'] }, T0)
    await sendAlerts(env, T0)
    lineDown = false
    await receiveStatus(env, A, { problems: { PRINTER: 'กระดาษหมด' } }, T0 + MIN)
    await Promise.all([sendAlerts(env, T0 + MIN), sendAlerts(env, T0 + MIN)])
    expect(sent).toEqual(['⚠️ ตู้ A: ลูกค้าจ่ายแล้วแต่ถ่ายไม่สำเร็จ session S1\n🔴 ตู้ A: กระดาษหมด'])
  })

  it('nothing is lost or sent while LINE is not set up', async () => {
    await receiveStatus(E, A, { problems: { CAMERA: 'x' } }, T0)
    await sendAlerts(E, T0)
    expect(sent).toEqual([])
    await sendAlerts(env, T0 + 2 * 60 * MIN) // set up two hours later: old news stays quiet
    expect(sent).toEqual([])
  })
})

describe('POST /v1/status', () => {
  it('needs a booth key and a sane body', async () => {
    expect((await call('POST', '/v1/status', { booth: null, body: { problems: {} } })).status).toBe(401)
    for (const body of [{}, { problems: [] }, { problems: {}, incidents: 'x' }, 'x']) expect((await call('POST', '/v1/status', { body })).status).toBe(400)
    expect((await call('POST', '/v1/status', { body: { version: '1', state: 'Idle', problems: { 'bad code': 'x', OK_CODE: 'a\nb' } } })).status).toBe(200)
    const row = await E.DB.prepare('SELECT version, state, problems FROM booth_status').first()
    expect(row).toEqual({ version: '1', state: 'Idle', problems: '{"OK_CODE":"a b"}' })
  })
})
