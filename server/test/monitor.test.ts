import { beforeEach, describe, expect, it, vi } from 'vitest'
import { boothList, dayRange, problemHistory, saveAlertSettings } from '../src/admin'
import { alertsAllowed, findSilentBooths, receiveStatus, sendAlerts } from '../src/alerts'
import type { AppEnv } from '../src/env'
import worker from '../src/index'
import { BASE, E, KEY_A, KEY_B, addBooth } from './helpers'

// DEC-047: back office — booth health, problem history, LINE alert settings per booth
const A = { id: 'A', name: 'ตู้ A' }
const T0 = Date.parse('2026-12-05T03:00:00Z') // 10:00 Bangkok
const MIN = 60_000
const env: AppEnv = { ...E, LINE_TOKEN: 'test-token', LINE_TO: 'Utest' }
const DAY = dayRange('2026-12-05', '2026-12-05')!
let sent: string[]

beforeEach(async () => {
  vi.restoreAllMocks()
  await E.DB.exec('DELETE FROM audit; DELETE FROM alerts; DELETE FROM booth_problems; DELETE FROM booth_alert_settings; DELETE FROM booth_status; DELETE FROM charges; DELETE FROM booths;')
  await addBooth('A', KEY_A)
  await addBooth('B', KEY_B)
  sent = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const b = (await new Request(input, init).json()) as { messages: { text: string }[] }
    sent.push(b.messages[0]!.text)
    return Response.json({})
  })
})

const admin = (path: string, init: RequestInit = {}) =>
  worker.fetch(new Request(`${BASE}${path}`, { ...init, headers: { Authorization: `Basic ${btoa('owner:unit-test-admin-pass')}`, ...(init.headers as Record<string, string>) } }), E)

describe('days are Bangkok days', () => {
  it('from/to include both days', () => {
    expect(dayRange('2026-12-05', '2026-12-06')).toEqual({ from: '2026-12-04T17:00:00Z', to: '2026-12-06T17:00:00Z' })
    expect(dayRange('2026-12-06', '2026-12-05')).toBeNull()
    expect(dayRange('2026-02-30', '2026-03-01')).toBeNull()
    expect(dayRange('2020-01-01', '2026-01-01')).toBeNull()
  })
})

describe('when staff hear about a booth', () => {
  const s = (o: Partial<{ enabled: number; open_time: string | null; close_time: string | null; muted_until: string | null }>) => ({ enabled: 1, open_time: null, close_time: null, muted_until: null, ...o })
  it('on, off, muted, opening hours (Bangkok), overnight', () => {
    expect(alertsAllowed(null, T0)).toBe(true)
    expect(alertsAllowed(s({ enabled: 0 }), T0)).toBe(false)
    expect(alertsAllowed(s({ muted_until: new Date(T0 + MIN).toISOString() }), T0)).toBe(false)
    expect(alertsAllowed(s({ muted_until: new Date(T0 - MIN).toISOString() }), T0)).toBe(true)
    expect(alertsAllowed(s({ open_time: '06:00', close_time: '22:20' }), T0)).toBe(true)
    expect(alertsAllowed(s({ open_time: '11:00', close_time: '22:20' }), T0)).toBe(false)
    expect(alertsAllowed(s({ open_time: '22:00', close_time: '11:00' }), T0)).toBe(true)
    expect(alertsAllowed(s({ open_time: '22:00', close_time: '09:00' }), T0)).toBe(false)
  })

  it('a muted booth is still recorded but staff are not messaged', async () => {
    expect(await saveAlertSettings(E, 'A', { enabled: true, openTime: '', closeTime: '', muteMinutes: 60 }, T0)).toBeNull()
    await receiveStatus(env, A, { problems: { PRINTER: 'กระดาษหมด' } }, T0 + MIN)
    await sendAlerts(env, T0 + MIN)
    expect(sent).toEqual([])
    const h = await problemHistory(E, DAY, '', T0 + 2 * MIN)
    expect(h.rows).toMatchObject([{ code: 'PRINTER', end: null, minutes: 1 }])
  })

  it('a booth silent outside opening hours is told when the shop opens', async () => {
    await saveAlertSettings(E, 'A', { enabled: true, openTime: '11:00', closeTime: '22:00' }, T0)
    await receiveStatus(env, A, { problems: {} }, T0)
    await findSilentBooths(env, T0 + 10 * MIN)
    await sendAlerts(env, T0 + 10 * MIN)
    expect(sent).toEqual([])
    await findSilentBooths(env, T0 + 61 * MIN) // 11:01
    await sendAlerts(env, T0 + 61 * MIN)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('ขาดการติดต่อ')
    const h = await problemHistory(E, DAY, 'A', T0 + 61 * MIN)
    expect(h.rows).toHaveLength(1) // one OFFLINE row, from when it went quiet
    expect(h.rows[0]).toMatchObject({ code: 'OFFLINE', start: '2026-12-05 10:00:00', end: null })
  })
})

describe('problem history', () => {
  it('a problem has a start and an end; one-off incidents and silence are kept too', async () => {
    await receiveStatus(env, A, { problems: { CAMERA: 'กล้องหลุด' } }, T0)
    await receiveStatus(env, A, { problems: { CAMERA: 'กล้องหลุด' } }, T0 + MIN)
    await receiveStatus(env, A, { problems: {}, incidents: ['ลูกค้าจ่ายแล้วแต่ไม่ได้รูป'] }, T0 + 3 * MIN)
    await findSilentBooths(env, T0 + 10 * MIN)
    await receiveStatus(env, A, { problems: {} }, T0 + 12 * MIN)
    await receiveStatus(env, A, { problems: { CAMERA: 'กล้องหลุด' } }, T0 + 20 * MIN)
    const h = await problemHistory(E, DAY, '', T0 + 25 * MIN)
    expect(h.rows.map((r) => [r.code, r.minutes, r.end !== null])).toEqual([
      ['CAMERA', 5, false],
      ['OFFLINE', 9, true],
      ['INCIDENT', 0, true],
      ['CAMERA', 3, true]
    ])
    expect(h.summary[0]).toMatchObject({ booth: 'Booth A', code: 'CAMERA', count: 2, minutes: 8, open: 1 })
  })
})

describe('booth list', () => {
  it('health, problems and computer numbers', async () => {
    await receiveStatus(env, A, { version: '0.17.0', state: 'Idle', problems: { DISK: 'เหลือ 1 GB' }, metrics: { cpu: 35.26, memFreeMb: 1000, memTotalMb: 8000, diskFreeGb: 1, junk: 5, uptimeMin: -1 } }, T0)
    const list = await boothList(E, T0 + MIN)
    expect(list.map((b) => [b.id, b.health])).toEqual([['A', 'problem'], ['B', 'never']])
    expect(list[0]!.metrics).toEqual({ cpu: 35.3, memFreeMb: 1000, memTotalMb: 8000, diskFreeGb: 1 })
    expect((await boothList(E, T0 + 6 * MIN))[0]!.health).toBe('offline')
    // a report without numbers keeps the last ones
    await receiveStatus(env, A, { problems: {}, closed: true }, T0 + 7 * MIN)
    const after = (await boothList(E, T0 + 60 * MIN))[0]!
    expect(after.health).toBe('closed')
    expect(after.metrics?.['cpu']).toBe(35.3)
  })
})

describe('/admin back office', () => {
  it('lists booths and problems, saves alert settings only from its own page', async () => {
    expect((await admin('/admin/booths', { headers: { Authorization: '' } })).status).toBe(401)
    expect(((await (await admin('/admin/booths')).json()) as unknown[]).length).toBe(2)
    expect((await admin('/admin/problems?from=2026-12-05&to=2026-12-05')).status).toBe(200)
    expect((await admin('/admin/problems?from=x')).status).toBe(400)

    const body = JSON.stringify({ enabled: false, openTime: '06:00', closeTime: '22:20' })
    const ok = { 'Content-Type': 'application/json', 'X-Admin-Request': '1' }
    // a form posted from another site cannot add the header; a fetch from another site is stopped by the Origin
    expect((await admin('/admin/booths/A/alerts', { method: 'POST', body, headers: { 'Content-Type': 'application/json' } })).status).toBe(403)
    expect((await admin('/admin/booths/A/alerts', { method: 'POST', body, headers: { ...ok, Origin: 'https://evil.test' } })).status).toBe(403)
    expect((await admin('/admin/booths/A/alerts', { method: 'POST', body: JSON.stringify({ enabled: true, openTime: '25:00', closeTime: '22:00' }), headers: ok })).status).toBe(400)
    expect((await admin('/admin/booths/A/alerts', { method: 'POST', body: JSON.stringify({ enabled: true, openTime: '06:00' }), headers: ok })).status).toBe(400)
    expect((await admin('/admin/booths/nope/alerts', { method: 'POST', body, headers: ok })).status).toBe(400)
    expect((await admin('/admin/booths/A/alerts', { method: 'POST', body, headers: { ...ok, Origin: BASE } })).status).toBe(200)

    const a = ((await (await admin('/admin/booths')).json()) as { id: string; alerts: Record<string, unknown> }[]).find((b) => b.id === 'A')!
    expect(a.alerts).toMatchObject({ enabled: false, openTime: '06:00', closeTime: '22:20', sendingNow: false })
    const audit = await E.DB.prepare("SELECT event FROM audit WHERE event = 'admin.alert_settings'").all()
    expect(audit.results).toHaveLength(1)
  })

  it('reports take a day range and a booth', async () => {
    expect((await admin('/admin/report?from=2026-12-01&to=2026-12-08&booth=A')).status).toBe(200)
    expect((await admin('/admin/report?month=2026-12')).status).toBe(200)
    expect((await admin('/admin/report?from=2026-12-08&to=2026-12-01')).status).toBe(400)
    const csv = await admin('/admin/report.csv?from=2026-12-01&to=2026-12-08')
    expect(csv.headers.get('Content-Disposition')).toContain('photobooth-sales-2026-12-01_2026-12-08.csv')
  })
})
