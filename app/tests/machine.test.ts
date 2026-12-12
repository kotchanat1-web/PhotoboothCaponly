import { afterEach, describe, expect, it, vi } from 'vitest'
import { basename, join } from 'node:path'
import { fakeTemplate, setup, tick } from './helpers'

afterEach(() => {
  vi.useRealTimers()
})

async function toWaitPayment(ctx: ReturnType<typeof setup>, qty = 1) {
  await ctx.m.start()
  ctx.m.dispatch({ type: 'TOUCH' })
  await tick()
  ctx.m.dispatch({ type: 'CHOOSE_PROMPTPAY' })
  ctx.m.dispatch({ type: 'SELECT_QTY', qty })
  await tick()
}

async function shootAll(ctx: ReturnType<typeof setup>, shots: number) {
  const { countdownSec } = ctx.config.capture
  const review = ctx.config.timeoutsSec.review
  ctx.m.dispatch({ type: 'START_CAPTURE' })
  for (let i = 0; i < shots; i++) {
    await tick(countdownSec * 1000) // Countdown → Shooting → (capture resolves) → Review
    await tick(review * 1000) // Review → next shot / Compose
  }
  await tick() // Compose → Print → ShowQR (stubs resolve immediately)
}

describe('kiosk mode — happy path', () => {
  it('goes Idle → pay → template → capture N shots → Compose → Print → ShowQR → Idle', async () => {
    const ctx = setup({ mode: 'kiosk' })
    await toWaitPayment(ctx, 2)
    expect(ctx.m.snapshot.state).toBe('WaitPayment')
    expect(ctx.m.snapshot.payment?.amount).toBe(250)

    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    expect(ctx.m.snapshot.state).toBe('SelectTemplate')
    expect(ctx.relay.state.get(3)).toBe(true) // CH3 paid light

    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't3' })
    expect(ctx.m.snapshot.state).toBe('Instruction')
    await shootAll(ctx, 3)
    expect(ctx.m.snapshot.state).toBe('ShowQR')
    expect(ctx.camera.captured.map((p) => basename(p))).toEqual(['01.jpg', '02.jpg', '03.jpg'])
    expect(ctx.m.snapshot.session?.captures).toEqual([
      'booth://capture/S1/01.jpg',
      'booth://capture/S1/02.jpg',
      'booth://capture/S1/03.jpg'
    ])
    // compose got the 3 captures in order and wrote the 2x6 print file
    expect(ctx.composer.calls).toEqual([
      {
        id: 't3',
        photos: ['01.jpg', '02.jpg', '03.jpg'].map((f) => join('/tmp/S1/captures', f)),
        out: join('/tmp/S1', 'S1-print2x6.jpg')
      }
    ])
    // PRN-4: printed the paid quantity (2)
    expect(ctx.printer.jobs).toEqual([{ file: join('/tmp/S1', 'S1-print2x6.jpg'), copies: 2 }])
    expect(ctx.m.snapshot.session?.printUrl).toBe('booth://print/S1/S1-print2x6.jpg')
    expect(ctx.store.records[0]!.print).toEqual({ file: 'S1-print2x6.jpg', copies: 2, status: 'printed' })
    expect(ctx.states).toEqual(expect.arrayContaining(['Compose', 'Print', 'ShowQR']))

    ctx.m.dispatch({ type: 'FINISH' })
    await tick()
    expect(ctx.m.snapshot.state).toBe('Idle')
    expect(ctx.store.records[0]!.status).toBe('completed')
    expect(ctx.store.records[0]!.payment?.status).toBe('paid')
    expect(ctx.relay.state.get(2)).toBe(false)
    expect(ctx.relay.state.get(3)).toBe(false)
  })

  it('uses the configured price table (1→130 … 4→500)', async () => {
    for (const [qty, price] of [[1, 130], [2, 250], [3, 375], [4, 500]] as const) {
      const ctx = setup()
      await toWaitPayment(ctx, qty)
      expect(ctx.m.snapshot.payment?.amount).toBe(price)
      vi.useRealTimers()
    }
  })

  it('ignores a quantity that has no price', async () => {
    const ctx = setup()
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    ctx.m.dispatch({ type: 'CHOOSE_PROMPTPAY' })
    ctx.m.dispatch({ type: 'SELECT_QTY', qty: 9 })
    await tick()
    expect(ctx.m.snapshot.state).toBe('SelectQty')
  })
})

describe('event mode', () => {
  it('skips payment and goes straight to template selection', async () => {
    const ctx = setup({ mode: 'event' })
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    expect(ctx.m.snapshot.state).toBe('SelectTemplate')
    expect(ctx.states).not.toContain('SelectPayment')
    expect(ctx.store.records[0]!.payment).toBeNull()
  })

  it('DEC-036: the template screen waits for the operator, who can cancel', async () => {
    const ctx = setup({ mode: 'event' })
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    await tick(ctx.config.timeoutsSec.selectTemplate * 1000)
    expect(ctx.m.snapshot.state).toBe('SelectTemplate')
    ctx.m.dispatch({ type: 'CANCEL_SESSION' })
    expect(ctx.m.snapshot.state).toBe('Idle')
    expect(ctx.camera.captured).toHaveLength(0)
  })
})

describe('DEC-041: focus before the shot', () => {
  it('the camera is told to focus about 2 s before the shot; a failed focus does not hold the shot up', async () => {
    const ctx = setup({ mode: 'event' })
    const at: number[] = []
    let t0 = 0
    ctx.camera.prepare = async () => {
      at.push(Date.now() - t0)
      throw new Error('no focus')
    }
    await ctx.m.start()
    ctx.m.dispatch({ type: 'START_WITH_TEMPLATE', id: 't3' })
    await tick()
    t0 = Date.now()
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(ctx.config.capture.countdownSec * 1000)
    expect(at).toEqual([Math.max(0, ctx.config.capture.countdownSec * 1000 - 2000)])
    expect(ctx.m.snapshot.state).toBe('Review')
    expect(ctx.camera.captured).toHaveLength(1)
  })

  it('a round cancelled during the countdown does not focus', async () => {
    const ctx = setup({ mode: 'event' })
    let n = 0
    ctx.camera.prepare = async () => void n++
    await ctx.m.start()
    ctx.m.dispatch({ type: 'START_WITH_TEMPLATE', id: 't3' })
    await tick()
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(100)
    ctx.m.dispatch({ type: 'CANCEL_SESSION' })
    await tick(10_000)
    expect(n).toBe(0)
  })
})

describe('DEC-036: event run from the notebook', () => {
  async function round(ctx: ReturnType<typeof setup>, id = 't3') {
    ctx.m.dispatch({ type: 'START_WITH_TEMPLATE', id })
    await tick()
  }

  it('picking a frame starts the round; the operator shoots, nothing moves on by itself', async () => {
    const ctx = setup({ mode: 'event' })
    await ctx.m.start()
    await round(ctx)
    expect(ctx.m.snapshot.state).toBe('Instruction')
    expect(ctx.m.snapshot.session?.templateId).toBe('t3')
    await tick(600_000)
    expect(ctx.m.snapshot.state).toBe('Instruction') // no timeout: waits for the operator
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(ctx.config.capture.countdownSec * 1000)
    expect(ctx.m.snapshot.state).toBe('Review')
    await tick(600_000)
    expect(ctx.m.snapshot.state).toBe('Review')
    for (let i = 0; i < 5; i++) {
      ctx.m.dispatch({ type: 'RETAKE' }) // as often as needed
      await tick(ctx.config.capture.countdownSec * 1000)
    }
    expect(ctx.m.snapshot.state).toBe('Review')
    for (let shot = 1; shot <= 3; shot++) {
      ctx.m.dispatch({ type: 'ACCEPT_SHOT' })
      await tick(ctx.config.capture.countdownSec * 1000)
    }
    await tick()
    // printed straight away with the event's settings, no filter step
    expect(ctx.states).not.toContain('SelectFilter')
    expect(ctx.printer.jobs).toHaveLength(1)
    expect(ctx.m.snapshot.state).toBe('ShowQR')
    await tick(ctx.config.event.doneSec * 1000)
    expect(ctx.m.snapshot.state).toBe('Idle')
  })

  it('the next round can start while the last print is still on screen', async () => {
    const ctx = setup({ mode: 'event', edit: { boothStep: true } })
    await ctx.m.start()
    await round(ctx, 't4')
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    for (let shot = 1; shot <= 4; shot++) {
      await tick(ctx.config.capture.countdownSec * 1000)
      ctx.m.dispatch({ type: 'ACCEPT_SHOT' })
    }
    await tick()
    expect(ctx.m.snapshot.state).toBe('ShowQR')
    await round(ctx, 't3')
    expect(ctx.m.snapshot.state).toBe('Instruction')
    expect(ctx.store.records).toHaveLength(2)
    expect(ctx.store.records[0]!.status).toBe('completed')
  })

  it('cancel stops the round before the shutter; the photos taken are kept on disk only', async () => {
    const ctx = setup({ mode: 'event' })
    await ctx.m.start()
    await round(ctx)
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(1000)
    ctx.m.dispatch({ type: 'CANCEL_SESSION' }) // during the countdown
    await tick(ctx.config.capture.countdownSec * 1000)
    expect(ctx.m.snapshot.state).toBe('Idle')
    expect(ctx.camera.captured).toHaveLength(0)
    expect(ctx.store.records[0]!.status).toBe('cancelled')
    expect(ctx.printer.jobs).toHaveLength(0)
  })

  it('a kiosk ignores the operator events', async () => {
    const ctx = setup()
    await ctx.m.start()
    await round(ctx)
    expect(ctx.m.snapshot.state).toBe('Idle')
  })
})

describe('devices are checked before payment (CAM-8 / BR-01 draft)', () => {
  it('camera not ready → power-cycle CH4 → still not ready → DeviceError, no payment screen', async () => {
    const ctx = setup()
    ctx.camera.detectResults = [
      { ready: false, error: 'not found' },
      { ready: false, error: 'not found' },
      { ready: false, error: 'not found' }
    ]
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    const pc = ctx.config.camera.powerCycle
    await tick((pc.offMs + pc.bootMs) * pc.maxAttempts)
    expect(ctx.m.snapshot.state).toBe('DeviceError')
    expect(ctx.m.snapshot.error?.code).toBe('CAMERA_NOT_READY')
    expect(ctx.states).not.toContain('SelectPayment')
    expect(ctx.store.records).toHaveLength(0)
    const cycles = ctx.logger.entries.filter((e) => e.event === 'camera.power_cycle')
    expect(cycles).toHaveLength(pc.maxAttempts)

    await tick(ctx.config.timeoutsSec.deviceError * 1000)
    expect(ctx.m.snapshot.state).toBe('Idle')
  })

  it('camera recovers after one power-cycle → continues to payment', async () => {
    const ctx = setup()
    ctx.camera.detectResults = [{ ready: false, error: 'not found' }, { ready: true, model: 'stub' }]
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    const pc = ctx.config.camera.powerCycle
    await tick(pc.offMs + pc.bootMs)
    expect(ctx.m.snapshot.state).toBe('SelectPayment')
  })

  it('printer not ready → DeviceError, no payment screen', async () => {
    const ctx = setup()
    ctx.printer.ready = false
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    expect(ctx.m.snapshot.state).toBe('DeviceError')
    expect(ctx.m.snapshot.error?.code).toBe('PRINTER_NOT_READY')
    expect(ctx.states).not.toContain('SelectPayment')
  })
})

describe('timeouts (UI-3)', () => {
  it('SelectPayment timeout → Idle and session cancelled', async () => {
    const ctx = setup()
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    await tick(ctx.config.timeoutsSec.selectPayment * 1000)
    expect(ctx.m.snapshot.state).toBe('Idle')
    expect(ctx.store.records[0]!.status).toBe('cancelled')
  })

  it('activity resets the SelectQty timeout', async () => {
    const ctx = setup()
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    ctx.m.dispatch({ type: 'CHOOSE_PROMPTPAY' })
    const t = ctx.config.timeoutsSec.selectQty * 1000
    await tick(t - 1000)
    ctx.m.dispatch({ type: 'ACTIVITY' })
    await tick(t - 1000)
    expect(ctx.m.snapshot.state).toBe('SelectQty')
    await tick(1000)
    expect(ctx.m.snapshot.state).toBe('Idle')
  })

  it('QR expiry → charge cancelled → Idle', async () => {
    const ctx = setup()
    await toWaitPayment(ctx)
    await tick(ctx.config.payment.qrExpirySec * 1000)
    expect(ctx.m.snapshot.state).toBe('Idle')
    expect(ctx.store.records[0]!.payment?.status).toBe('expired')
  })

  it('after payment, template timeout auto-picks instead of dropping the customer (BR-02 draft)', async () => {
    const ctx = setup()
    await toWaitPayment(ctx)
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    ctx.m.dispatch({ type: 'HIGHLIGHT_TEMPLATE', id: 't1' })
    await tick(ctx.config.timeoutsSec.selectTemplate * 1000)
    expect(ctx.m.snapshot.state).toBe('Instruction')
    expect(ctx.store.records[0]!.templateId).toBe('t1')
    await tick(ctx.config.timeoutsSec.instruction * 1000)
    expect(ctx.m.snapshot.state).toBe('Countdown')
  })
})

describe('cancel payment (PAY-3)', () => {
  it('asks for confirmation; "no" returns to the same QR', async () => {
    const ctx = setup()
    await toWaitPayment(ctx)
    const chargeId = ctx.m.snapshot.payment!.chargeId
    ctx.m.dispatch({ type: 'CANCEL_REQUEST' })
    expect(ctx.m.snapshot.state).toBe('ConfirmCancel')
    ctx.m.dispatch({ type: 'BACK' })
    expect(ctx.m.snapshot.state).toBe('WaitPayment')
    expect(ctx.m.snapshot.payment!.chargeId).toBe(chargeId)
  })

  it('confirm → charge cancelled → Idle', async () => {
    const ctx = setup()
    await toWaitPayment(ctx)
    ctx.m.dispatch({ type: 'CANCEL_REQUEST' })
    ctx.m.dispatch({ type: 'CONFIRM_CANCEL' })
    await tick()
    expect(ctx.m.snapshot.state).toBe('Idle')
    expect(ctx.store.records[0]!.payment?.status).toBe('cancelled')
  })

  it('confirmation dialog times out back to the QR', async () => {
    const ctx = setup()
    await toWaitPayment(ctx)
    ctx.m.dispatch({ type: 'CANCEL_REQUEST' })
    await tick(ctx.config.timeoutsSec.confirmCancel * 1000)
    expect(ctx.m.snapshot.state).toBe('WaitPayment')
  })

  it('payment that arrives while the confirmation is open still counts', async () => {
    const ctx = setup()
    await toWaitPayment(ctx)
    ctx.m.dispatch({ type: 'CANCEL_REQUEST' })
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    expect(ctx.m.snapshot.state).toBe('SelectTemplate')
  })

  it('payment that arrives after cancel is recorded as orphan (PAY-7)', async () => {
    const ctx = setup()
    await toWaitPayment(ctx)
    const chargeId = ctx.m.snapshot.payment!.chargeId
    ctx.m.dispatch({ type: 'CANCEL_REQUEST' })
    ctx.m.dispatch({ type: 'CONFIRM_CANCEL' })
    await tick()
    ctx.payment.simulatePaid(chargeId)
    await tick()
    expect(ctx.m.snapshot.state).toBe('Idle')
    expect(ctx.store.orphans).toEqual([chargeId])
  })
})

describe('capture failures', () => {
  it('retries once, then succeeds', async () => {
    const ctx = setup({ mode: 'event' })
    let calls = 0
    ctx.camera.captureImpl = async () => {
      if (++calls === 1) throw new Error('busy')
    }
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't1' })
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(ctx.config.capture.countdownSec * 1000) // first attempt fails → Countdown again
    await tick(ctx.config.capture.countdownSec * 1000) // second attempt ok
    expect(ctx.m.snapshot.state).toBe('Review')
  })

  it('the camera dies after the first check → no QR is made (BR-01, DEC-026)', async () => {
    const ctx = setup()
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    ctx.m.dispatch({ type: 'CHOOSE_PROMPTPAY' })
    ctx.camera.detectResults = [{ ready: false, error: 'gone' }]
    ctx.m.dispatch({ type: 'SELECT_QTY', qty: 1 })
    await tick()
    expect(ctx.m.snapshot.error).toMatchObject({ code: 'CAMERA_NOT_READY', paid: false })
    expect(ctx.store.records[0]!.payment).toBeNull()
  })

  it('a paid customer: shot fails, camera gone → repaired, then the countdown starts again (DEC-026)', async () => {
    const ctx = setup({ capture: { retries: 2 } })
    let shots = 0
    ctx.camera.captureImpl = async () => {
      if (++shots === 1) throw new Error('camera disconnected')
    }
    await toWaitPayment(ctx)
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    let recovers = 0
    Object.assign(ctx.camera, { recover: async () => (recovers++, { ready: true }) })
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't1' })
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    ctx.camera.detectResults = [{ ready: false, error: 'gone' }]
    await tick(ctx.config.capture.countdownSec * 1000)
    expect(recovers).toBe(1)
    expect(ctx.states).toContain('RecoverCamera')
    expect(ctx.m.snapshot.state).toBe('Countdown')
    await tick(ctx.config.capture.countdownSec * 1000)
    expect(ctx.m.snapshot.state).toBe('Review')
  })

  it('fails after retries on a PAID session → Error marked paid, session status error', async () => {
    const ctx = setup()
    ctx.camera.captureImpl = async () => {
      throw new Error('camera disconnected')
    }
    await toWaitPayment(ctx)
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't1' })
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(ctx.config.capture.countdownSec * 1000 * (ctx.config.capture.retries + 1))
    expect(ctx.m.snapshot.state).toBe('Error')
    expect(ctx.m.snapshot.error).toMatchObject({ code: 'CAPTURE_FAILED', paid: true })
    expect(ctx.store.records[0]!.status).toBe('error')
    expect(ctx.store.records[0]!.payment?.status).toBe('paid')
  })

  it('a capture that hangs times out', async () => {
    const ctx = setup({ mode: 'event', capture: { retries: 0 } })
    ctx.camera.captureImpl = () => new Promise(() => {})
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't1' })
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(ctx.config.capture.countdownSec * 1000)
    expect(ctx.m.snapshot.state).toBe('Shooting')
    await tick(ctx.config.timeoutsSec.shooting * 1000)
    expect(ctx.m.snapshot.state).toBe('Error')
  })
})

describe('UI events in the wrong state are ignored', () => {
  it('SELECT_QTY on Idle does nothing', async () => {
    const ctx = setup()
    await ctx.m.start()
    ctx.m.dispatch({ type: 'SELECT_QTY', qty: 1 })
    ctx.m.dispatch({ type: 'DEV_SIMULATE_PAID' })
    await tick()
    expect(ctx.m.snapshot.state).toBe('Idle')
    expect(ctx.store.records).toHaveLength(0)
  })

  it('unknown template id is ignored', async () => {
    const ctx = setup({ mode: 'event' })
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 'nope' })
    expect(ctx.m.snapshot.state).toBe('SelectTemplate')
  })
})

describe('templates offered to customers', () => {
  it('hidden (seasonal) templates are not offered and cannot be selected', async () => {
    const ctx = setup({ mode: 'event' })
    expect(ctx.m.snapshot.templates.map((t) => t.id)).toEqual(['t4', 't3', 't1'])
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: '.hidden' })
    expect(ctx.m.snapshot.state).toBe('SelectTemplate')
  })
})

describe('compose + print (IMG-3, PRN-4, PRN-8)', () => {
  async function toCompose(ctx: ReturnType<typeof setup>) {
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't1' })
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(ctx.config.capture.countdownSec * 1000)
    ctx.m.dispatch({ type: 'ACCEPT_SHOT' }) // DEC-036: in event mode the operator accepts each shot
  }

  it('event mode prints event.printCopies copies', async () => {
    const ctx = setup({ mode: 'event', event: { printCopies: 2 } })
    await toCompose(ctx)
    await tick()
    expect(ctx.m.snapshot.state).toBe('ShowQR')
    expect(ctx.printer.jobs[0]!.copies).toBe(2)
  })

  it('compose failure → Error (paid), nothing printed', async () => {
    const ctx = setup({ mode: 'event' })
    ctx.composer.impl = async () => {
      throw new Error('disk full')
    }
    await toCompose(ctx)
    await tick()
    expect(ctx.m.snapshot.state).toBe('Error')
    expect(ctx.m.snapshot.error).toMatchObject({ code: 'COMPOSE_FAILED', paid: true })
    expect(ctx.printer.jobs).toHaveLength(0)
  })

  it('print failure on a PAID kiosk session → Error, print job kept as failed for reprint (PRN-8)', async () => {
    const ctx = setup()
    ctx.printer.printImpl = async () => {
      throw new Error('paper jam')
    }
    await toWaitPayment(ctx, 3)
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't1' })
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(ctx.config.capture.countdownSec * 1000)
    await tick(ctx.config.timeoutsSec.review * 1000)
    await tick()
    expect(ctx.m.snapshot.state).toBe('Error')
    expect(ctx.m.snapshot.error).toMatchObject({ code: 'PRINT_FAILED', paid: true })
    expect(ctx.store.records[0]!.print).toEqual({ file: 'S1-print4x6.jpg', copies: 3, status: 'failed' })
    expect(ctx.store.records[0]!.status).toBe('error')
  })

  it('a print that hangs times out → Error, job marked failed', async () => {
    const ctx = setup({ mode: 'event' })
    ctx.printer.printImpl = () => new Promise(() => {})
    await toCompose(ctx)
    await tick()
    expect(ctx.m.snapshot.state).toBe('Print')
    await tick(ctx.config.timeoutsSec.print * 1000)
    expect(ctx.m.snapshot.state).toBe('Error')
    expect(ctx.store.records[0]!.print?.status).toBe('failed')
  })
})

describe('retake (CAM-5)', () => {
  /** kiosk, paid, template t3 (3 shots), first shot taken → Review */
  async function toFirstReview(override: unknown = {}) {
    const ctx = setup(override)
    await toWaitPayment(ctx, 1)
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't3' })
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(ctx.config.capture.countdownSec * 1000)
    expect(ctx.m.snapshot.state).toBe('Review')
    return ctx
  }

  it('RETAKE moves the old shot to captures_canceled and shoots the same slot again', async () => {
    const ctx = await toFirstReview()
    expect(ctx.m.snapshot.session?.retakesLeft).toBe(1)
    ctx.m.dispatch({ type: 'RETAKE' })
    expect(ctx.m.snapshot.state).toBe('Countdown')
    expect(ctx.m.snapshot.session?.shotIndex).toBe(1)
    expect(ctx.m.snapshot.session?.retakesLeft).toBe(0)
    expect(ctx.store.canceled).toEqual(['01-r1.jpg'])
    await tick(ctx.config.capture.countdownSec * 1000)
    expect(ctx.m.snapshot.state).toBe('Review')
    expect(ctx.camera.captured.map((p) => basename(p))).toEqual(['01.jpg', '01.jpg'])
    // cache-busting query so the UI shows the new photo, not the cached old one
    expect(ctx.m.snapshot.session?.captures[0]).toBe('booth://capture/S1/01.jpg?r=1')
    expect(ctx.store.records[0]!.captures).toEqual(['01.jpg'])
    expect(ctx.store.records[0]!.events.some((e) => e.event === 'capture.retake')).toBe(true)
  })

  it('no more retakes than capture.maxRetakes per shot; the limit resets on the next shot', async () => {
    const ctx = await toFirstReview()
    ctx.m.dispatch({ type: 'RETAKE' })
    await tick(ctx.config.capture.countdownSec * 1000)
    ctx.m.dispatch({ type: 'RETAKE' }) // limit 1 reached → ignored
    expect(ctx.m.snapshot.state).toBe('Review')
    expect(ctx.store.canceled).toEqual(['01-r1.jpg'])
    ctx.m.dispatch({ type: 'ACCEPT_SHOT' })
    expect(ctx.m.snapshot.state).toBe('Countdown')
    expect(ctx.m.snapshot.session?.shotIndex).toBe(2)
    expect(ctx.m.snapshot.session?.retakesLeft).toBe(1)
  })

  it('maxRetakes 0 disables retake', async () => {
    const ctx = await toFirstReview({ capture: { maxRetakes: 0 } })
    expect(ctx.m.snapshot.session?.retakesLeft).toBe(0)
    ctx.m.dispatch({ type: 'RETAKE' })
    expect(ctx.m.snapshot.state).toBe('Review')
    expect(ctx.store.canceled).toEqual([])
  })

  it('Review timeout keeps the photo and moves on (BR-02: never back to Idle)', async () => {
    const ctx = await toFirstReview()
    await tick(ctx.config.timeoutsSec.review * 1000)
    expect(ctx.m.snapshot.state).toBe('Countdown')
    expect(ctx.m.snapshot.session?.shotIndex).toBe(2)
    expect(ctx.store.canceled).toEqual([])
  })

  it('ACCEPT_SHOT on the last shot goes to Compose with the retaken photo', async () => {
    const ctx = await toFirstReview()
    ctx.m.dispatch({ type: 'ACCEPT_SHOT' })
    await tick(ctx.config.capture.countdownSec * 1000)
    ctx.m.dispatch({ type: 'ACCEPT_SHOT' })
    await tick(ctx.config.capture.countdownSec * 1000)
    ctx.m.dispatch({ type: 'RETAKE' })
    await tick(ctx.config.capture.countdownSec * 1000)
    ctx.m.dispatch({ type: 'ACCEPT_SHOT' })
    await tick()
    expect(ctx.m.snapshot.state).toBe('ShowQR')
    expect(ctx.composer.calls[0]!.photos.map((p) => basename(p))).toEqual(['01.jpg', '02.jpg', '03.jpg'])
    expect(ctx.store.canceled).toEqual(['03-r1.jpg'])
  })
})

describe('DEC-045 coupon codes (kiosk)', () => {
  async function toCoupon(ctx: ReturnType<typeof setup>) {
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    ctx.m.dispatch({ type: 'CHOOSE_COUPON' })
    await tick()
  }

  it('no codes set → no coupon button, choosing it does nothing', async () => {
    const ctx = setup({ mode: 'kiosk' })
    await toCoupon(ctx)
    expect(ctx.m.snapshot.couponEnabled).toBe(false)
    expect(ctx.m.snapshot.state).toBe('SelectPayment')
  })

  it('wrong code → says so and stays; right code → paid, free, qty of the coupon, no QR', async () => {
    const ctx = setup({ mode: 'kiosk', coupons: { '5555': {}, ABC9: { qty: 2 } } })
    await toCoupon(ctx)
    expect(ctx.m.snapshot.state).toBe('EnterCoupon')
    ctx.m.dispatch({ type: 'SUBMIT_COUPON', code: '1234' })
    await tick()
    expect(ctx.m.snapshot.state).toBe('EnterCoupon')
    expect(ctx.m.snapshot.couponError).toBe('รหัสไม่ถูกต้อง')
    ctx.m.dispatch({ type: 'SUBMIT_COUPON', code: ' 5555 ' })
    await tick()
    expect(ctx.m.snapshot.state).toBe('SelectTemplate')
    expect(ctx.m.snapshot.payment).toBeNull()
    expect(ctx.relay.state.get(3)).toBe(true) // CH3 paid light
    expect(ctx.store.records.at(-1)!.payment).toMatchObject({ provider: 'coupon', amount: 0, qty: 1, status: 'paid' })
    // the code itself is never logged
    expect(JSON.stringify(ctx.logger.entries.filter((e) => e.event !== 'relay.set'))).not.toContain('5555')
  })

  it('a coupon for 2 sheets prints 2', async () => {
    const ctx = setup({ mode: 'kiosk', coupons: { ABC9: { qty: 2 } } })
    await toCoupon(ctx)
    ctx.m.dispatch({ type: 'SUBMIT_COUPON', code: 'ABC9' })
    await tick()
    expect(ctx.m.snapshot.state).toBe('SelectTemplate')
    expect(ctx.store.records.at(-1)!.payment).toMatchObject({ amount: 0, qty: 2 })
  })

  it('back → payment choice; no code typed for a while → session ends', async () => {
    const ctx = setup({ mode: 'kiosk', coupons: { '5555': {} } })
    await toCoupon(ctx)
    ctx.m.dispatch({ type: 'BACK' })
    expect(ctx.m.snapshot.state).toBe('SelectPayment')
    ctx.m.dispatch({ type: 'CHOOSE_COUPON' })
    await tick(ctx.config.timeoutsSec.selectPayment * 1000 + 10)
    expect(ctx.m.snapshot.state).toBe('Idle')
  })
})

describe('DEC-046 every photo of an event edited the same way', () => {
  const E = { look: '', smooth: 60, blemish: true, moles: true }
  const withEventEdit = (ctx: ReturnType<typeof setup>, get: () => typeof E | undefined) => {
    ;(ctx.m as unknown as { d: { eventEdit?: () => typeof E | undefined } }).d.eventEdit = get
  }

  it('a round takes the event setting; a change shows at once when no round runs', async () => {
    const ctx = setup({ mode: 'event' })
    let now: typeof E | undefined
    withEventEdit(ctx, () => now)
    await ctx.m.start()
    expect(ctx.m.snapshot.edit.smooth).toBe(ctx.config.edit.smooth)
    now = E
    ctx.m.eventEditChanged()
    expect(ctx.m.snapshot.edit).toEqual(E)
    ctx.m.dispatch({ type: 'START_WITH_TEMPLATE', id: 't3' })
    await tick()
    expect(ctx.m.snapshot.edit).toEqual(E)
    // changed during the round: this round keeps what it started with
    now = { ...E, smooth: 10 }
    ctx.m.eventEditChanged()
    expect(ctx.m.snapshot.edit.smooth).toBe(60)
  })

  it('kiosk ignores it (the customer chooses)', async () => {
    const ctx = setup({ mode: 'kiosk' })
    withEventEdit(ctx, () => E)
    await ctx.m.start()
    ctx.m.eventEditChanged()
    expect(ctx.m.snapshot.edit.smooth).toBe(ctx.config.edit.smooth)
  })
})

describe('DEC-051: the live view shows what goes into the frame', () => {
  it('a round carries the width ÷ height of each photo place', async () => {
    const ctx = setup({ mode: 'event' })
    await ctx.m.start()
    ctx.m.dispatch({ type: 'START_WITH_TEMPLATE', id: 't3' })
    await tick()
    expect(ctx.m.snapshot.session?.slotAspects).toEqual([1, 1, 1])
  })
})

describe('DEC-054 — photo lights, printer power, routine camera reset', () => {
  const relayOf = (relay: { set: (c: number, on: boolean) => Promise<void> }) => {
    const log: string[] = []
    const set = relay.set.bind(relay)
    relay.set = async (c, on) => {
      log.push(`${c}${on ? '+' : '-'}`)
      await set(c, on)
    }
    return log
  }

  it('lights are off while waiting, on from payment through retakes, off once the last photo is accepted', async () => {
    const ctx = setup({ mode: 'kiosk', relay: { channels: { shootLights: [5, 6] } }, capture: { maxRetakes: 1 } })
    const log = relayOf(ctx.relay)
    await toWaitPayment(ctx)
    expect(ctx.relay.state.get(5)).toBe(false) // switched off at start, in case they were left on
    expect(ctx.relay.state.get(6)).toBe(false)
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick(1000)
    expect(ctx.m.snapshot.state).toBe('SelectTemplate')
    expect([ctx.relay.state.get(5), ctx.relay.state.get(6)]).toEqual([true, true])

    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't1' })
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(ctx.config.capture.countdownSec * 1000)
    expect(ctx.m.snapshot.state).toBe('Review')
    ctx.m.dispatch({ type: 'RETAKE' })
    await tick(ctx.config.capture.countdownSec * 1000)
    expect(ctx.m.snapshot.state).toBe('Review')
    expect(ctx.relay.state.get(5)).toBe(true) // still on for the retake
    ctx.m.dispatch({ type: 'ACCEPT_SHOT' })
    await tick(1000)
    expect(ctx.m.snapshot.state).not.toBe('Review')
    expect([ctx.relay.state.get(5), ctx.relay.state.get(6)]).toEqual([false, false])
    // each switched once per change: off at start, on at payment, off after the photos
    expect(log.filter((l) => l.startsWith('5'))).toEqual(['5-', '5+', '5-'])
  })

  it('lights go off when a paid round ends in an error', async () => {
    const ctx = setup({ mode: 'kiosk', relay: { channels: { shootLights: [5] } }, capture: { retries: 0 } })
    await toWaitPayment(ctx)
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    ctx.camera.captureImpl = async () => {
      throw new Error('busy')
    }
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't1' })
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(ctx.config.capture.countdownSec * 1000)
    expect(ctx.m.snapshot.state).toBe('Error')
    expect(ctx.relay.state.get(5)).toBe(false)
  })

  it('lightsOff() switches them off when the program closes', async () => {
    const ctx = setup({ mode: 'kiosk', relay: { channels: { shootLights: [5] } } })
    await toWaitPayment(ctx)
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    expect(ctx.relay.state.get(5)).toBe(true)
    await ctx.m.lightsOff()
    expect(ctx.relay.state.get(5)).toBe(false)
  })

  it('switches the printer on at start and waits for it before taking money', async () => {
    const ctx = setup({ mode: 'kiosk', relay: { channels: { printerPower: 7 }, printerBootSec: 30 } })
    ctx.printer.ready = false
    await ctx.m.start()
    expect(ctx.relay.state.get(7)).toBe(true)
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick(4000)
    expect(ctx.m.snapshot.state).toBe('CheckDevices')
    ctx.printer.ready = true
    await tick(2000)
    expect(ctx.m.snapshot.state).toBe('SelectPayment')
  })

  it('a printer that never comes up still ends in DeviceError after printerBootSec', async () => {
    const ctx = setup({ mode: 'kiosk', relay: { channels: { printerPower: 7 }, printerBootSec: 10 } })
    ctx.printer.ready = false
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick(12_000)
    expect(ctx.m.snapshot.state).toBe('DeviceError')
  })

  it('power-cycles the camera after every N rounds, and the next customer waits for it', async () => {
    const ctx = setup({ mode: 'kiosk', camera: { powerCycle: { everyRounds: 1, offMs: 3000, bootMs: 8000 } } })
    const log = relayOf(ctx.relay)
    await toWaitPayment(ctx)
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't1' })
    await shootAll(ctx, 1)
    ctx.m.dispatch({ type: 'FINISH' })
    await tick()
    expect(ctx.m.snapshot.state).toBe('Idle')
    expect(ctx.relay.state.get(4)).toBe(false)
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick(3000)
    expect(ctx.relay.state.get(4)).toBe(true)
    expect(ctx.m.snapshot.state).toBe('CheckDevices') // camera still booting
    await tick(8000)
    expect(ctx.m.snapshot.state).toBe('SelectPayment')
    expect(log.filter((l) => l.startsWith('4'))).toEqual(['4-', '4+'])
  })

  it('does not reset the camera when everyRounds is 0 (default)', async () => {
    const ctx = setup({ mode: 'kiosk' })
    const log = relayOf(ctx.relay)
    await toWaitPayment(ctx)
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't1' })
    await shootAll(ctx, 1)
    ctx.m.dispatch({ type: 'FINISH' })
    await tick(20_000)
    expect(log.filter((l) => l.startsWith('4'))).toEqual([])
  })
})

describe('newspaper mode (DEC-058)', () => {
  const pages = [
    fakeTemplate('front', 1, { size: 'a3', width: 3508, height: 4961, photos: [{ kind: 'photo', photoNumber: 1, x: 351, y: 702, w: 2806, h: 1754, rotation: 0, opacity: 1, z: 0 }] }),
    fakeTemplate('three', 3, { size: 'a3', width: 3508, height: 4961 })
  ]

  it('pays at the newspaper price, starts the countdown from the page choice, prints A3, no filter step', async () => {
    const ctx = setup({ mode: 'newspaper', edit: { boothStep: true } }, pages)
    expect(ctx.m.snapshot.prices).toEqual({ '1': 130, '2': 260, '3': 390 })
    expect(ctx.m.snapshot.templates[0]!.slots![0]).toEqual({ x: 351 / 3508, y: 702 / 4961, w: 2806 / 3508, h: 1754 / 4961 })
    await toWaitPayment(ctx, 2)
    expect(ctx.m.snapshot.payment?.amount).toBe(260)
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    expect(ctx.m.snapshot.state).toBe('SelectTemplate')

    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 'front' })
    expect(ctx.m.snapshot.state).toBe('Countdown') // the live view was on screen already: no "ready?" page
    await tick(ctx.config.capture.countdownSec * 1000)
    expect(ctx.m.snapshot.state).toBe('Review')
    expect(ctx.m.snapshot.session?.retakesLeft).toBe(1)
    ctx.m.dispatch({ type: 'ACCEPT_SHOT' })
    await tick()
    expect(ctx.states).not.toContain('SelectFilter')
    expect(ctx.states).not.toContain('Instruction')
    expect(ctx.composer.calls[0]!.out).toBe(join('/tmp/S1', 'S1-printa3.jpg'))
    expect(ctx.printer.sizes).toEqual(['a3'])
    expect(ctx.printer.jobs).toEqual([{ file: join('/tmp/S1', 'S1-printa3.jpg'), copies: 2 }])
    // the printer took the job at once, but the page is still sliding off the screen
    expect(ctx.m.snapshot.state).toBe('Print')
    expect(ctx.m.snapshot.slideSec).toBe(20)
    await tick(19_000)
    expect(ctx.m.snapshot.state).toBe('Print')
    await tick(1_000)
    expect(ctx.m.snapshot.state).toBe('ShowQR')
  })

  it('does not take money when the payment system is down (BR-01, like a kiosk)', async () => {
    const ctx = setup({ mode: 'newspaper' }, pages)
    ctx.payment.health = async () => ({ ready: false, error: 'down' })
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    expect(ctx.m.snapshot.state).toBe('DeviceError')
    expect(ctx.m.snapshot.error?.code).toBe('PAYMENT_NOT_READY')
  })

  it('a page with three photos shoots three times; a paid customer who walks away still gets the highlighted page', async () => {
    const ctx = setup({ mode: 'newspaper' }, pages)
    await toWaitPayment(ctx)
    ctx.payment.simulatePaid(ctx.m.snapshot.payment!.chargeId)
    await tick()
    ctx.m.dispatch({ type: 'HIGHLIGHT_TEMPLATE', id: 'three' })
    await tick(ctx.config.timeoutsSec.selectTemplate * 1000)
    expect(ctx.m.snapshot.state).toBe('Countdown')
    for (let i = 0; i < 3; i++) {
      await tick(ctx.config.capture.countdownSec * 1000)
      await tick(ctx.config.timeoutsSec.review * 1000)
    }
    await tick()
    expect(ctx.camera.captured.length).toBe(3)
    expect(ctx.printer.sizes).toEqual(['a3'])
  })
})
