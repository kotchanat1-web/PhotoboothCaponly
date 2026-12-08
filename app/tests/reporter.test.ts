import { describe, expect, it } from 'vitest'
import { MemoryLogger } from '../src/main/logger'
import { Reporter, WatchedLogger } from '../src/main/reporter'

function rig() {
  const r = {
    bodies: [] as { problems: object; incidents: string[]; closed: boolean }[],
    status: 200,
    camera: null as string | null,
    logger: new MemoryLogger(),
    reporter: null as unknown as Reporter
  }
  r.reporter = new Reporter({
    baseUrl: 'https://s.test/',
    boothId: 'b1',
    boothKey: 'k',
    version: '1',
    state: () => 'Idle',
    checks: { CAMERA: async () => r.camera, PRINTER: async () => null },
    logger: r.logger,
    fetch: (async (url: string, init: RequestInit) => {
      expect(url).toBe('https://s.test/v1/status')
      expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer b1.k')
      if (r.status === 200) r.bodies.push(JSON.parse(init.body as string))
      return new Response('{}', { status: r.status })
    }) as unknown as typeof fetch
  })
  return r
}

describe('status reports (DEC-026)', () => {
  it('a problem counts when it is still there at the next look', async () => {
    const r = rig()
    r.camera = 'หลุด'
    await r.reporter.report()
    await r.reporter.report()
    r.camera = null
    await r.reporter.report()
    expect(r.bodies.map((b) => b.problems)).toEqual([{}, { CAMERA: 'หลุด' }, {}])
  })

  it('an incident is kept until the server has it, and sent once', async () => {
    const r = rig()
    r.status = 500
    r.reporter.incident('A')
    await r.reporter.report()
    r.status = 200
    r.reporter.incident('B')
    await r.reporter.report()
    expect(r.bodies.flatMap((b) => b.incidents)).toEqual(['A', 'B'])
    expect(r.logger.entries.map((e) => e.event)).toEqual(['report.server', 'report.server'])
  })

  it('says goodbye when closed', async () => {
    const r = rig()
    await r.reporter.close()
    expect(r.bodies).toMatchObject([{ closed: true, problems: {} }])
  })

  it('only failed sessions that were paid are incidents', () => {
    const log = new WatchedLogger(new MemoryLogger())
    const seen: string[] = []
    log.onPaidFailure = (t) => seen.push(t)
    log.log('error', 'session.error', { paid: false, code: 'X', session: 'S1' })
    log.log('error', 'session.error', { paid: true, code: 'PRINT_FAILED', session: 'S2' })
    expect(seen).toEqual(['ลูกค้าจ่ายแล้วแต่ไม่ได้รูป (PRINT_FAILED) session S2'])
  })
})

describe('machine numbers for the back office (DEC-047)', () => {
  it('are sent with each report when there are some', async () => {
    const bodies: { metrics?: Record<string, number> }[] = []
    const reporter = new Reporter({
      baseUrl: 'https://s.test',
      boothId: 'b1',
      boothKey: 'k',
      version: '1',
      state: () => 'Idle',
      checks: {},
      metrics: async () => ({ cpu: 12, memFreeMb: 2048 }),
      logger: new MemoryLogger(),
      fetch: (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(init.body as string))
        return new Response('{}')
      }) as unknown as typeof fetch
    })
    await reporter.report()
    expect(bodies[0]!.metrics).toEqual({ cpu: 12, memFreeMb: 2048 })
  })
})
