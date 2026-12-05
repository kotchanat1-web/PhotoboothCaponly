import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bangkok, monthRange } from '../src/admin'
import worker, { fillFees } from '../src/index'
import { BASE, E, KEY_A, addBooth, chargeEvent, createCharge, installFakeOmise, omiseIdOf, signedWebhook, type FakeOmise } from './helpers'

let omise: FakeOmise
beforeEach(async () => {
  vi.restoreAllMocks()
  omise = installFakeOmise()
  await E.DB.exec('DELETE FROM audit; DELETE FROM charges; DELETE FROM booths;')
  await addBooth('A', KEY_A)
})

const get = (path: string, password: string | null = 'unit-test-admin-pass') =>
  worker.fetch(new Request(`${BASE}${path}`, { headers: password === null ? {} : { Authorization: `Basic ${btoa(`owner:${password}`)}` } }), E)

/** A paid charge, as Omise reports it after "Mark as paid". */
async function paid(fees: { fee?: number; fee_vat?: number; net?: number } = { fee: 215, fee_vat: 15, net: 12770 }, session = '20261205100000') {
  const { body } = await createCharge(1, 130, session)
  const oid = await omiseIdOf(body.chargeId)
  omise.pay(oid, fees)
  await signedWebhook(chargeEvent(oid))
  return body.chargeId
}

describe('DEC-034: monthly sales report', () => {
  it('month boundaries are Bangkok time', () => {
    expect(monthRange('2026-12')).toEqual({ from: '2026-11-30T17:00:00Z', to: '2026-12-31T17:00:00Z' })
    expect(monthRange('2026-13')).toBeNull()
    expect(bangkok('2026-11-30T17:30:00Z')).toEqual({ date: '2026-12-01', time: '00:30:00' })
  })

  it('needs the password', async () => {
    expect((await get('/admin', null)).status).toBe(401)
    expect((await get('/admin', 'wrong')).headers.get('WWW-Authenticate')).toContain('Basic')
    expect((await get('/admin')).status).toBe(200)
  })

  it('adds up what customers paid, what Omise kept and what reaches the bank', async () => {
    await paid()
    await paid({ fee: 413, fee_vat: 29, net: 24558 }, '20261205100100')
    const month = bangkok(new Date().toISOString()).date.slice(0, 7)
    const r = (await (await get(`/admin/report?month=${month}`)).json()) as { total: Record<string, number>; rows: unknown[]; booths: { name: string }[] }
    expect(r.total).toMatchObject({ count: 2, amount: 26000, fee: 628, vat: 44, net: 37328, feeMissing: 0 })
    expect(r.booths[0]!.name).toBe('Booth A')
    const bytes = new Uint8Array(await (await get(`/admin/report.csv?month=${month}`)).arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]) // BOM: Excel reads Thai correctly
    const csv = new TextDecoder().decode(bytes)
    expect(csv).toContain('130.00,2.15,0.15,127.70')
    expect(csv).toContain('รวม,,,2 รายการ,2,260.00,6.28,0.44,373.28')
    // another month is empty
    expect(((await (await get('/admin/report?month=2020-01')).json()) as { total: { count: number } }).total.count).toBe(0)
  })

  it('a fee Omise did not have yet is filled in by the cron', async () => {
    const id = await paid({})
    const before = await E.DB.prepare('SELECT fee_satang FROM charges WHERE id = ?').bind(id).first<{ fee_satang: number | null }>()
    expect(before!.fee_satang).toBeNull()
    omise.pay(await omiseIdOf(id), { fee: 215, fee_vat: 15, net: 12770 })
    expect(await fillFees(E)).toBe(1)
    const after = await E.DB.prepare('SELECT fee_satang, net_satang FROM charges WHERE id = ?').bind(id).first()
    expect(after).toEqual({ fee_satang: 215, net_satang: 12770 })
  })
})
