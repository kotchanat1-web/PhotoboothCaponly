import { join } from 'node:path'
import type { BoothConfig } from './config'
import type { CameraDriver, CameraStatus } from './drivers/camera'
import type { PaymentProvider } from './drivers/payment'
import type { PrinterDriver, PrinterStatus } from './drivers/printer'
import type { RelayDriver } from './drivers/relay'
import type { Logger } from './logger'
import { priceFor } from './pricing'
import { parseEdit, type LookInfo, type PhotoEdit } from '../shared/edit'
import { upscaleFactor } from '../shared/camera'
import type { SessionRecord, SessionStore } from './session'
import type { TemplateDef } from './templates'
import type { ErrorView, LiveLook, PaymentView, Snapshot, StateName, TemplateInfo, UiEvent } from '../shared/types'

export interface MachineDeps {
  config: BoothConfig
  camera: CameraDriver
  printer: PrinterDriver
  payment: PaymentProvider
  relay: RelayDriver
  store: SessionStore
  logger: Logger
  /** templates loaded from paths.templatesDir; only `visible` ones are offered to customers */
  templates: TemplateDef[]
  /** colour looks offered to customers (DEC-030) */
  looks?: LookInfo[]
  /** IMG-3: compose captured photos into the template → JPEG at outPath */
  compose: (t: TemplateDef, photoPaths: string[], outPath: string, edit: PhotoEdit) => Promise<void>
  /** DEC-034: puts the session's print and photos online; returns the customer's link (null = off) */
  share?: { start(sessionDir: string, print: string, photos: string[], edit: PhotoEdit, template: string): string | null }
  /** URLs the UI uses to show files */
  urls: {
    capture: (sessionId: string, fileName: string) => string
    print: (sessionId: string, fileName: string) => string
    preview: (templateId: string) => string
  }
  /** DEC-046: event mode — the editing set for the event */
  eventEdit?: () => PhotoEdit | undefined
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

const PRE_PAYMENT: StateName[] = ['SelectPayment', 'SelectQty', 'EnterCoupon']
/** DEC-054: the photo lights burn from payment (template choice) until the last photo is accepted */
const LIGHT_STATES: StateName[] = ['SelectTemplate', 'Instruction', 'Countdown', 'Shooting', 'RecoverCamera', 'Review']
/** DEC-054: lights switched on one after the other, so they do not all draw their starting current at once */
const LIGHT_STAGGER_MS = 150
const PRINTER_POLL_MS = 2000
/** DEC-041: how long before the shot the camera is told to focus */
const FOCUS_LEAD_MS = 2000

/**
 * Booth session state machine (PRD v1.3 section 5).
 *
 * Rules enforced here:
 *  - CAM-8 / BR-01 (draft): camera + printer are checked BEFORE any payment screen.
 *  - BR-02 (draft): after payment, timeouts move the session forward, never back to Idle.
 *  - PAY-3: cancelling a pending payment asks for confirmation; a payment that
 *    arrives during the confirmation still counts.
 *  - Every async step checks `epoch` so results that arrive after the state
 *    changed are ignored (old system crashed on this — PRD archive 6.6).
 */
export class BoothMachine {
  private snap: Snapshot
  private record: SessionRecord | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private epoch = 0
  private shotAttempt = 0
  /** CAM-5: customer retakes used on the current shot */
  private retakesUsed = 0
  private listeners: ((s: Snapshot) => void)[] = []
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly offered: TemplateDef[]
  /** frame size reported by the camera at the last device check (webcam/mock) */
  private cameraSize: { w: number; h: number } | null = null
  /** DEC-036: event mode starts with the operator's frame; it is used once the devices are ready */
  private pendingTemplate: string | null = null
  /** DEC-054: what the photo lights were last told (null = nothing yet → the first state switches them) */
  private lightsOn: boolean | null = null
  private lightsJob: Promise<void> = Promise.resolve()
  /** DEC-054: rounds with photos since the camera was last powered off and on */
  private roundsSinceCycle = 0
  private cameraCycle: Promise<void> | null = null
  /** DEC-054: until when a printer that was just switched on may still be starting */
  private printerReadyBy = 0

  constructor(private d: MachineDeps) {
    this.now = d.now ?? Date.now
    this.sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    const c = d.config
    this.offered = d.templates.filter((t) => t.visible)
    if (this.offered.length === 0) throw new Error('no visible templates to offer')
    const templates: TemplateInfo[] = this.offered.map((t) => ({
      id: t.id,
      name: t.name,
      size: t.size,
      shots: t.photos.length,
      previewUrl: t.previewPath ? d.urls.preview(t.id) : null,
      ...(t.size === 'a3' ? { mono: t.mono === true, slots: t.photos.map((p) => ({ x: p.x / t.width, y: p.y / t.height, w: p.w / t.width, h: p.h / t.height })) } : {})
    }))
    this.snap = {
      state: 'Idle',
      mode: c.mode,
      deadline: null,
      prices: this.prices,
      currency: c.currency,
      templates,
      selectedTemplateId: templates[0]!.id,
      session: null,
      edit: this.startEdit,
      looks: d.looks ?? [],
      payment: null,
      error: null,
      liveView: {
        source: d.camera.liveViewSource,
        mirror: c.capture.mirrorLiveView,
        rotation: c.camera.rotation as 0 | 90 | 180 | 270,
        webcam: { ...c.camera.webcam }
      },
      devPayment: d.payment.id === 'mock',
      couponEnabled: Object.keys(c.coupons ?? {}).length > 0,
      couponError: null,
      ...(c.mode === 'newspaper' ? { slideSec: c.newspaper.slideSec, boothName: c.boothName } : {})
    }
    d.payment.onPaid((chargeId) => this.onPaid(chargeId))
  }

  /** DEC-058: a newspaper booth takes money like a kiosk, with its own price per A3 sheet */
  private get paidMode(): boolean {
    return this.d.config.mode === 'kiosk' || this.d.config.mode === 'newspaper'
  }

  private get prices(): Record<string, number> {
    return this.d.config.mode === 'newspaper' ? this.d.config.newspaper.prices : this.d.config.prices
  }

  private get startEdit(): PhotoEdit {
    // DEC-046: an event edits all its photos the same way, as the operator set it for the event
    const ev = this.d.config.mode === 'event' ? this.d.eventEdit?.() : undefined
    return ev ? { ...ev } : { look: '', smooth: this.d.config.edit.smooth, blemish: this.d.config.edit.blemish }
  }

  /** DEC-046: the event's editing changed — rounds not started yet take it */
  eventEditChanged(): void {
    if (this.record) return
    this.snap = { ...this.snap, edit: this.startEdit }
    this.emit()
  }

  /** CHG-071: the camera's mounting changed in the settings — the live view turns at once */
  cameraRotationChanged(rotation: 0 | 90 | 180 | 270): void {
    this.snap = { ...this.snap, liveView: { ...this.snap.liveView, rotation } }
    this.emit()
  }

  get snapshot(): Snapshot {
    return this.snap
  }

  subscribe(fn: (s: Snapshot) => void): () => void {
    this.listeners.push(fn)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn)
    }
  }

  async start(): Promise<void> {
    void this.relay('cabinetLight', true) // lights never hold up the booth, a switch may be out of reach
    const printer = this.d.config.relay.channels.printerPower
    if (printer) {
      this.printerReadyBy = this.now() + this.d.config.relay.printerBootSec * 1000
      void this.setChannel(printer, true, 'printerPower')
    }
    this.enter('Idle')
    void this.reportUnclaimedPayments()
  }

  /** PAY-7 / BR-02: verified payments this booth never used (crash, paid after cancel) → staff must compensate. */
  private async reportUnclaimedPayments(): Promise<void> {
    if (!this.d.payment.unclaimed) return
    try {
      const list = await this.d.payment.unclaimed()
      if (list.length > 0) this.d.logger.log('error', 'payment.unclaimed', { count: list.length, charges: list })
    } catch (e) {
      this.d.logger.log('warn', 'payment.unclaimed_check_failed', { error: String(e) })
    }
  }

  /** DEC-035: where the countdown clips of the session on screen go; null between customers */
  get sessionDir(): string | null {
    return this.record ? this.d.store.sessionDir(this.record) : null
  }

  dispatch(ev: UiEvent): void {
    const s = this.snap.state
    // ACTIVITY fires on every tap — not logged (PRD NFR Logging: reduce noise, ISS-003)
    if (ev.type !== 'ACTIVITY') this.d.logger.log('debug', 'ui.event', { state: s, ui: ev.type })

    if (ev.type === 'ACTIVITY') {
      if (PRE_PAYMENT.includes(s) || s === 'SelectTemplate' || s === 'SelectFilter') this.armTimer(s)
      return
    }

    if (this.d.config.mode === 'event' && this.operatorEvent(s, ev)) return

    switch (s) {
      case 'Idle':
        if (ev.type === 'TOUCH') this.enter('CheckDevices')
        break
      case 'SelectPayment':
        if (ev.type === 'CHOOSE_PROMPTPAY') this.enter('SelectQty')
        else if (ev.type === 'CHOOSE_COUPON' && this.snap.couponEnabled) {
          this.snap = { ...this.snap, couponError: null }
          this.enter('EnterCoupon')
        } else if (ev.type === 'BACK') this.endSession('cancelled', 'customer left at payment selection')
        break
      case 'EnterCoupon':
        if (ev.type === 'SUBMIT_COUPON') void this.useCoupon(ev.code)
        else if (ev.type === 'BACK') this.enter('SelectPayment')
        break
      case 'SelectQty':
        if (ev.type === 'SELECT_QTY') void this.createCharge(ev.qty)
        else if (ev.type === 'BACK') this.enter('SelectPayment')
        break
      case 'WaitPayment':
        if (ev.type === 'CANCEL_REQUEST') this.enter('ConfirmCancel', { keepDeadline: true })
        else if (ev.type === 'DEV_SIMULATE_PAID') this.devSimulatePaid()
        break
      case 'ConfirmCancel':
        if (ev.type === 'CONFIRM_CANCEL') void this.cancelPayment('cancelled')
        else if (ev.type === 'BACK') this.enter('WaitPayment', { keepDeadline: true })
        else if (ev.type === 'DEV_SIMULATE_PAID') this.devSimulatePaid()
        break
      case 'SelectTemplate':
        if (ev.type === 'HIGHLIGHT_TEMPLATE' && this.templateExists(ev.id)) {
          this.snap = { ...this.snap, selectedTemplateId: ev.id }
          this.armTimer(s)
          this.emit()
        } else if (ev.type === 'SELECT_TEMPLATE' && this.templateExists(ev.id)) {
          this.chooseTemplate(ev.id, 'customer')
        }
        break
      case 'Instruction':
        if (ev.type === 'START_CAPTURE') this.beginShot(1)
        break
      case 'Review':
        if (ev.type === 'ACCEPT_SHOT') this.acceptShot()
        else if (ev.type === 'RETAKE') this.retakeShot()
        break
      case 'SelectFilter':
        if (ev.type === 'SET_EDIT') {
          const edit = parseEdit(ev.edit, this.snap.looks)
          if (!edit) break
          this.snap = { ...this.snap, edit }
          this.armTimer(s)
          this.emit()
        } else if (ev.type === 'ACCEPT_EDIT') this.enter('Compose')
        break
      case 'ShowQR':
        if (ev.type === 'FINISH') this.endSession('completed', 'customer finished')
        break
      default:
        // states driven by timers/async work ignore UI events
        break
    }
  }

  /**
   * DEC-036: the event operator (notebook) picks a frame to start a round — also while the last print is on the
   * guest screen — and may cancel a round before the shutter or between shots. Returns true when handled.
   */
  private operatorEvent(s: StateName, ev: UiEvent): boolean {
    if (ev.type === 'START_WITH_TEMPLATE') {
      if (!this.templateExists(ev.id) || !(s === 'Idle' || s === 'ShowQR' || s === 'DeviceError' || s === 'Error')) return true
      if (s !== 'Idle') this.endSession(s === 'ShowQR' ? 'completed' : 'cancelled', 'operator started the next round')
      this.pendingTemplate = ev.id
      this.snap = { ...this.snap, edit: this.startEdit }
      this.enter('CheckDevices')
      return true
    }
    if (ev.type === 'CANCEL_SESSION') {
      if (['SelectTemplate', 'Instruction', 'Countdown', 'Review', 'SelectFilter', 'DeviceError', 'Error'].includes(s)) this.endSession('cancelled', 'operator cancelled')
      return true
    }
    return false
  }

  // ---------------------------------------------------------------- states

  private enter(state: StateName, opts: { keepDeadline?: boolean } = {}): void {
    this.clearTimer()
    this.epoch++
    const prevDeadline = this.snap.deadline
    this.snap = { ...this.snap, state }
    this.d.logger.log('info', 'state.enter', { state, session: this.record?.sessionId })
    if (opts.keepDeadline && prevDeadline !== null) this.armTimerAt(state, prevDeadline)
    else this.armTimer(state)
    this.emit()
    this.updateLights(state)

    const epoch = this.epoch
    if (state === 'Idle') void this.onIdle()
    if (state === 'CheckDevices') void this.checkDevices(epoch)
    if (state === 'Shooting') void this.shoot(epoch)
    if (state === 'Countdown') this.focusBeforeShot(epoch)
    if (state === 'RecoverCamera') void this.recoverCamera(epoch)
    if (state === 'Compose') void this.compose(epoch)
    if (state === 'Print') void this.print(epoch)
  }

  /** DEC-041: about 2 s before the shot, let the camera focus (on the face); never holds the shot up */
  private focusBeforeShot(epoch: number): void {
    const prepare = this.d.camera.prepare
    if (!prepare) return
    const ms = Math.max(0, this.d.config.capture.countdownSec * 1000 - FOCUS_LEAD_MS)
    setTimeout(() => {
      if (epoch !== this.epoch || this.snap.state !== 'Countdown') return
      prepare.call(this.d.camera).catch((e: unknown) => this.d.logger.log('warn', 'camera.focus_failed', { error: e instanceof Error ? e.message : String(e) }))
    }, ms)
  }

  private async onIdle(): Promise<void> {
    this.record = null
    this.snap = { ...this.snap, session: null, edit: this.startEdit, payment: null, error: null, selectedTemplateId: this.offered[0]!.id }
    this.emit()
    void this.relay('paid', false)
    void this.relay('sessionActive', false)
    const every = this.d.config.camera.powerCycle.everyRounds
    if (every > 0 && this.roundsSinceCycle >= every && !this.cameraCycle) {
      this.roundsSinceCycle = 0
      this.cameraCycle = this.cycleCamera().finally(() => (this.cameraCycle = null))
    }
  }

  /** DEC-054: a fresh start for the camera while nobody is using the booth; the next round waits for it */
  private async cycleCamera(): Promise<void> {
    const pc = this.d.config.camera.powerCycle
    this.d.logger.log('info', 'camera.routine_power_cycle', { everyRounds: pc.everyRounds })
    await this.relay('cameraPower', false)
    await this.sleep(pc.offMs)
    await this.relay('cameraPower', true)
    await this.sleep(pc.bootMs)
  }

  /** DEC-054: photo lights follow the state; commands go out in order, so a quick on → off ends off */
  private updateLights(state: StateName): void {
    const want = LIGHT_STATES.includes(state)
    if (want === this.lightsOn) return
    this.lightsOn = want
    this.lightsJob = this.lightsJob.then(() => this.switchLights(want))
  }

  private async switchLights(on: boolean): Promise<void> {
    const channels = this.d.config.relay.channels.shootLights
    for (const [i, ch] of channels.entries()) {
      if (on && i > 0) await this.sleep(LIGHT_STAGGER_MS)
      await this.setChannel(ch, on, 'shootLights')
    }
  }

  /** DEC-054: the program is closing — photo lights off (the printer and camera keep their power) */
  async lightsOff(): Promise<void> {
    this.lightsOn = false
    this.lightsJob = this.lightsJob.then(() => this.switchLights(false))
    await this.lightsJob
  }

  private async checkDevices(epoch: number): Promise<void> {
    if (this.cameraCycle) await this.cameraCycle
    if (epoch !== this.epoch) return
    const cam = await this.detectCameraWithRecovery(epoch)
    if (epoch !== this.epoch) return
    if (!cam.ready) return this.deviceError('CAMERA_NOT_READY', `กล้องไม่พร้อม: ${cam.error ?? 'unknown'}`)

    let printer = await this.printerStatus()
    // DEC-054: a printer switched on with the program needs a while before Windows sees it
    while (!printer.ready && this.now() < this.printerReadyBy && epoch === this.epoch) {
      await this.sleep(PRINTER_POLL_MS)
      printer = await this.printerStatus()
    }
    if (epoch !== this.epoch) return
    if (!printer.ready) return this.deviceError('PRINTER_NOT_READY', `ปริ้นเตอร์ไม่พร้อม: ${printer.error ?? 'unknown'}`)

    // DEC-019 (BR-01 extension): never show a payment screen if the payment server / gateway cannot confirm payments
    if (this.paidMode) {
      let pay
      try {
        pay = await this.d.payment.health()
      } catch (e) {
        pay = { ready: false, error: String(e) }
      }
      if (epoch !== this.epoch) return
      if (!pay.ready) return this.deviceError('PAYMENT_NOT_READY', `ระบบชำระเงินไม่พร้อม: ${pay.error ?? 'unknown'}`)
    }

    this.cameraSize = cam.width && cam.height ? { w: cam.width, h: cam.height } : null
    this.d.logger.log('info', 'camera.ready', { model: cam.model, width: cam.width, height: cam.height, devices: cam.devices, exposure: cam.exposure })

    const rec = this.d.store.create(this.d.config.mode, new Date(this.now()))
    this.record = rec
    this.note('session.start', `camera=${cam.model ?? '?'} printer=${printer.model ?? '?'}`)
    this.snap = { ...this.snap, session: { sessionId: rec.sessionId, templateId: null, shotsTotal: 0, shotIndex: 0, captures: [], printUrl: null, copies: 0, retakesLeft: 0, shareLink: null } }
    void this.relay('sessionActive', true)

    const picked = this.pendingTemplate
    this.pendingTemplate = null
    if (this.paidMode) this.enter('SelectPayment')
    else if (picked && this.templateExists(picked)) this.chooseTemplate(picked, 'operator')
    else this.enter('SelectTemplate') // MODE-3: event mode skips payment
  }

  /** CAM-7: if the camera is missing, power-cycle it via relay CH4 and retry. */
  private async detectCameraWithRecovery(epoch: number): Promise<CameraStatus> {
    const pc = this.d.config.camera.powerCycle
    let status = await this.safeDetect()
    let attempt = 0
    while (!status.ready && pc.enabled && attempt < pc.maxAttempts && epoch === this.epoch) {
      attempt++
      this.d.logger.log('warn', 'camera.power_cycle', { attempt, error: status.error })
      await this.relay('cameraPower', false)
      await this.sleep(pc.offMs)
      await this.relay('cameraPower', true)
      await this.sleep(pc.bootMs)
      status = await this.safeDetect()
    }
    return status
  }

  private async printerStatus(): Promise<PrinterStatus> {
    try {
      return await this.d.printer.status()
    } catch (e) {
      return { ready: false, error: String(e) }
    }
  }

  private async safeDetect(): Promise<CameraStatus> {
    try {
      return await this.d.camera.detect()
    } catch (e) {
      return { ready: false, error: String(e) }
    }
  }

  private deviceError(code: string, message: string): void {
    this.d.logger.log('error', 'device.not_ready', { code, message })
    this.snap = { ...this.snap, error: { code, message, paid: false } }
    this.enter('DeviceError')
  }

  /** DEC-045: a free coupon code from local.json; right → paid (amount 0), wrong → say so and stay */
  private async useCoupon(code: string): Promise<void> {
    const key = String(code).trim()
    const cp = Object.prototype.hasOwnProperty.call(this.d.config.coupons ?? {}, key) ? this.d.config.coupons[key] : undefined
    if (!cp) {
      this.d.logger.log('info', 'payment.coupon_wrong', { length: key.length })
      this.snap = { ...this.snap, couponError: 'รหัสไม่ถูกต้อง' }
      this.emit()
      return
    }
    const rec = this.record
    if (!rec) return this.fail('NO_SESSION', 'ไม่มี session', false)
    const epoch = this.epoch
    // BR-01: as before a QR — the camera and printer must be ready before the session counts as paid
    const notReady = await this.devicesProblem()
    if (epoch !== this.epoch || this.snap.state !== 'EnterCoupon') return
    if (notReady) return this.fail(notReady.code, notReady.message, false)
    const qty = cp.qty ?? 1
    rec.payment = { provider: 'coupon', chargeId: `coupon-${rec.sessionId}`, qty, amount: 0, status: 'paid' }
    rec.status = 'paid'
    // the code itself is not logged
    this.note('payment.coupon', `qty=${qty}`)
    void this.relay('paid', true)
    this.snap = { ...this.snap, couponError: null }
    this.enter('SelectTemplate')
  }

  private async createCharge(qty: number): Promise<void> {
    let amount: number
    try {
      amount = priceFor(qty, this.prices)
    } catch (e) {
      this.d.logger.log('warn', 'payment.invalid_qty', { qty })
      return
    }
    this.enter('CreatingCharge')
    const epoch = this.epoch
    const rec = this.record
    if (!rec) return this.fail('NO_SESSION', 'ไม่มี session', false)
    // BR-01: the check at the first touch may be minutes old — look once more before money can move (DEC-026)
    const notReady = await this.devicesProblem()
    if (epoch !== this.epoch) return
    if (notReady) return this.fail(notReady.code, notReady.message, false)
    try {
      const charge = await this.d.payment.createCharge({
        amount,
        currency: this.d.config.currency,
        qty,
        reference: rec.sessionId,
        expiresInSec: this.d.config.payment.qrExpirySec
      })
      if (epoch !== this.epoch) {
        // state moved on (e.g. timeout) while the QR was being created — don't leave a live charge behind
        await this.d.payment.cancelCharge(charge.chargeId)
        return
      }
      rec.payment = { provider: this.d.payment.id, chargeId: charge.chargeId, qty, amount, status: 'pending' }
      this.note('payment.created', `${charge.chargeId} qty=${qty} amount=${amount}`)
      const view: PaymentView = {
        provider: this.d.payment.id,
        chargeId: charge.chargeId,
        qty,
        amount,
        currency: this.d.config.currency,
        qrPayload: charge.qrPayload,
        qrImage: charge.qrImage,
        expiresAt: charge.expiresAt
      }
      this.snap = { ...this.snap, payment: view, deadline: charge.expiresAt }
      this.enter('WaitPayment', { keepDeadline: true })
    } catch (e) {
      if (epoch !== this.epoch) return
      this.fail('PAYMENT_CREATE_FAILED', `สร้าง QR ไม่สำเร็จ: ${String(e)}`, false)
    }
  }

  private async devicesProblem(): Promise<{ code: string; message: string } | null> {
    const cam = await this.safeDetect()
    if (!cam.ready) return { code: 'CAMERA_NOT_READY', message: `กล้องไม่พร้อม: ${cam.error ?? 'unknown'}` }
    try {
      const p = await this.d.printer.status()
      return p.ready ? null : { code: 'PRINTER_NOT_READY', message: `ปริ้นเตอร์ไม่พร้อม: ${p.error ?? 'unknown'}` }
    } catch (e) {
      return { code: 'PRINTER_NOT_READY', message: `ปริ้นเตอร์ไม่พร้อม: ${String(e)}` }
    }
  }

  private onPaid(chargeId: string): void {
    const p = this.record?.payment
    const s = this.snap.state
    const waiting = s === 'WaitPayment' || s === 'ConfirmCancel'
    if (!p || p.chargeId !== chargeId || p.status !== 'pending' || !waiting) {
      // PAY-7: money arrived but the booth is not waiting for it → keep evidence for compensation
      this.d.logger.log('error', 'payment.orphan', { chargeId, state: s })
      this.d.store.recordOrphanPayment(chargeId, new Date(this.now()))
      return
    }
    p.status = 'paid'
    this.record!.status = 'paid'
    this.note('payment.paid', chargeId)
    // tell the payment server this payment is being used, so it is not listed for compensation
    void this.d.payment.claim?.(chargeId)
    void this.relay('paid', true)
    this.enter('SelectTemplate')
  }

  private devSimulatePaid(): void {
    const id = this.snap.payment?.chargeId
    const provider = this.d.payment as PaymentProvider & { simulatePaid?: (id: string) => void }
    if (id && provider.simulatePaid) provider.simulatePaid(id)
  }

  private async cancelPayment(reason: 'cancelled' | 'expired'): Promise<void> {
    const p = this.record?.payment
    if (p && p.status === 'pending') {
      p.status = reason
      try {
        await this.d.payment.cancelCharge(p.chargeId)
      } catch (e) {
        this.d.logger.log('error', 'payment.cancel_failed', { chargeId: p.chargeId, error: String(e) })
      }
    }
    this.endSession('cancelled', `payment ${reason}`)
  }

  /** DEC-036: the event operator retakes as often as needed */
  private get maxRetakes(): number {
    return this.d.config.mode === 'event' ? 99 : this.d.config.capture.maxRetakes
  }

  private templateExists(id: string): boolean {
    return this.offered.some((t) => t.id === id)
  }

  private chooseTemplate(id: string, by: 'customer' | 'timeout' | 'operator'): void {
    const t = this.offered.find((x) => x.id === id)
    if (!t || !this.record) return
    this.record.templateId = t.id
    this.note('template.selected', `${t.id} by=${by}`)
    this.checkResolution(t)
    this.snap = {
      ...this.snap,
      selectedTemplateId: t.id,
      session: { ...this.snap.session!, templateId: t.id, shotsTotal: t.photos.length, shotIndex: 0, captures: [], slotAspects: t.photos.map((p) => p.w / p.h) }
    }
    // DEC-058: the newspaper customer chose while watching the live view — the countdown starts at once
    if (this.d.config.mode === 'newspaper') this.beginShot(1)
    else this.enter('Instruction')
  }

  /** Warn (not block) when the camera frame is too small for the template's slots — prints would be soft. */
  private checkResolution(t: TemplateDef): void {
    if (!this.cameraSize) return
    const worst = Math.max(...t.photos.map((p) => upscaleFactor(this.cameraSize!.w, this.cameraSize!.h, p.w, p.h)))
    if (worst > 1) {
      const detail = `${this.cameraSize.w}x${this.cameraSize.h} needs x${worst.toFixed(2)} upscale for ${t.id}`
      this.d.logger.log('warn', 'capture.low_resolution', { template: t.id, width: this.cameraSize.w, height: this.cameraSize.h, upscale: +worst.toFixed(2) })
      this.note('capture.low_resolution', detail)
    }
  }

  private beginShot(index: number): void {
    this.shotAttempt = 0
    this.retakesUsed = 0
    this.snap = { ...this.snap, session: { ...this.snap.session!, shotIndex: index, retakesLeft: this.maxRetakes } }
    this.enter('Countdown')
  }

  /** Review → next shot, or SelectFilter after the last one (customer tap or Review timeout). */
  private acceptShot(): void {
    const sv = this.snap.session!
    if (sv.shotIndex < sv.shotsTotal) this.beginShot(sv.shotIndex + 1)
    else this.finishCapture()
  }

  /** CAM-5: customer rejects the shot → old file kept in captures_canceled/, shoot the same slot again. */
  private retakeShot(): void {
    const rec = this.record
    const sv = this.snap.session
    if (!rec || !sv || this.retakesUsed >= this.maxRetakes) return
    const idx = sv.shotIndex - 1
    const fileName = rec.captures[idx]
    if (!fileName) return
    this.retakesUsed++
    try {
      const moved = this.d.store.cancelCapture(rec, fileName, this.retakesUsed)
      this.note('capture.retake', `${fileName} -> captures_canceled/${moved}`)
    } catch (e) {
      // keep going: the new shot overwrites the file; only the backup copy is lost
      this.d.logger.log('warn', 'capture.retake_backup_failed', { file: fileName, error: String(e) })
    }
    this.d.logger.log('info', 'capture.retake', { shot: sv.shotIndex, retake: this.retakesUsed })
    const captures = [...sv.captures]
    captures[idx] = ''
    this.shotAttempt = 0
    this.snap = { ...this.snap, session: { ...sv, captures, retakesLeft: this.maxRetakes - this.retakesUsed } }
    this.enter('Countdown')
  }

  private async shoot(epoch: number): Promise<void> {
    const rec = this.record
    const sv = this.snap.session
    if (!rec || !sv) return this.fail('NO_SESSION', 'ไม่มี session', this.isPaid())
    const fileName = `${String(sv.shotIndex).padStart(2, '0')}.jpg`
    try {
      await this.d.camera.capture(join(this.d.store.captureDir(rec), fileName))
      if (epoch !== this.epoch) return
      rec.captures[sv.shotIndex - 1] = fileName
      this.note('capture.ok', fileName)
      const captures = [...sv.captures]
      // after a retake the file name is the same → add ?r=N so the UI does not show the cached old photo
      const url = this.d.urls.capture(rec.sessionId, fileName)
      captures[sv.shotIndex - 1] = this.retakesUsed > 0 ? `${url}?r=${this.retakesUsed}` : url
      this.snap = { ...this.snap, session: { ...sv, captures } }
      this.enter('Review')
    } catch (e) {
      if (epoch !== this.epoch) return
      this.captureFailed(String(e))
    }
  }

  private captureFailed(error: string): void {
    this.d.logger.log('error', 'capture.failed', { attempt: this.shotAttempt, error })
    if (this.shotAttempt < this.d.config.capture.retries) {
      this.shotAttempt++
      this.enter('RecoverCamera')
      return
    }
    this.fail('CAPTURE_FAILED', `ถ่ายภาพไม่สำเร็จ: ${error}`, this.isPaid())
  }

  /** BR-02 / DEC-026: the customer has paid — make sure the camera works again before counting down once more. */
  private async recoverCamera(epoch: number): Promise<void> {
    let cam = await this.safeDetect()
    // answering but failing again: the program between us and the camera may be the problem
    if ((!cam.ready || this.shotAttempt > 1) && this.d.camera.recover && epoch === this.epoch) {
      try {
        cam = await this.d.camera.recover()
      } catch (e) {
        cam = { ready: false, error: String(e) }
      }
    }
    if (!cam.ready && epoch === this.epoch) cam = await this.detectCameraWithRecovery(epoch)
    if (epoch !== this.epoch) return
    if (!cam.ready) return this.fail('CAPTURE_FAILED', `กู้กล้องไม่สำเร็จ: ${cam.error ?? 'unknown'}`, this.isPaid())
    this.note('camera.recovered')
    this.enter('Countdown')
  }

  private isPaid(): boolean {
    return this.d.config.mode === 'event' ? this.record !== null : this.record?.payment?.status === 'paid'
  }

  private fail(code: string, message: string, paid: boolean): void {
    const error: ErrorView = { code, message, paid }
    this.d.logger.log('error', 'session.error', { code, message, paid, session: this.record?.sessionId })
    if (this.record) {
      this.record.status = 'error'
      this.note('error', `${code}: ${message}${paid ? ' (PAID — needs compensation)' : ''}`)
    }
    this.snap = { ...this.snap, error }
    this.enter('Error')
  }

  private endSession(status: 'completed' | 'cancelled', why: string): void {
    if (this.record) {
      if (this.record.status !== 'error') this.record.status = status
      this.note('session.end', why)
    }
    this.enter('Idle')
  }

  // ---------------------------------------------------------------- timers

  private timeoutMs(state: StateName): number | null {
    const t = this.d.config.timeoutsSec
    const map: Partial<Record<StateName, number>> = {
      SelectPayment: t.selectPayment,
      SelectQty: t.selectQty,
      EnterCoupon: t.selectPayment,
      CreatingCharge: t.creatingCharge,
      ConfirmCancel: t.confirmCancel,
      SelectTemplate: t.selectTemplate,
      Instruction: t.instruction,
      Countdown: this.d.config.capture.countdownSec,
      Shooting: t.shooting,
      RecoverCamera: t.recoverCamera,
      Review: t.review,
      SelectFilter: t.selectFilter,
      Compose: t.compose,
      Print: t.print,
      ShowQR: t.showQr,
      Error: t.error,
      DeviceError: t.deviceError
    }
    if (this.d.config.mode === 'event') {
      // DEC-036: the operator decides when to shoot and which shot to keep; the finished print stays a short while
      if (state === 'SelectTemplate' || state === 'Instruction' || state === 'Review') return null
      if (state === 'ShowQR') return this.d.config.event.doneSec * 1000
    }
    const sec = map[state]
    return sec === undefined ? null : sec * 1000
  }

  private armTimer(state: StateName): void {
    if (state === 'WaitPayment' && this.snap.payment) return this.armTimerAt(state, this.snap.payment.expiresAt)
    const ms = this.timeoutMs(state)
    if (ms === null) {
      this.clearTimer()
      this.snap = { ...this.snap, deadline: null }
      return
    }
    this.armTimerAt(state, this.now() + ms)
  }

  private armTimerAt(state: StateName, deadline: number): void {
    this.clearTimer()
    // ConfirmCancel keeps the QR expiry visible but has its own short timeout back to WaitPayment
    const own = state === 'ConfirmCancel' ? this.now() + (this.timeoutMs('ConfirmCancel') ?? 0) : deadline
    const fireAt = Math.min(own, deadline)
    this.snap = { ...this.snap, deadline }
    const epoch = this.epoch
    this.timer = setTimeout(() => {
      if (epoch === this.epoch) this.onTimeout(state, fireAt === deadline)
    }, Math.max(0, fireAt - this.now()))
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private onTimeout(state: StateName, deadlineReached: boolean): void {
    this.d.logger.log('info', 'state.timeout', { state })
    switch (state) {
      case 'SelectPayment':
      case 'SelectQty':
      case 'EnterCoupon':
        return this.endSession('cancelled', `timeout at ${state}`)
      case 'CreatingCharge':
        return this.fail('PAYMENT_CREATE_TIMEOUT', 'สร้าง QR ไม่ทันเวลา', false)
      case 'WaitPayment':
        return void this.cancelPayment('expired')
      case 'ConfirmCancel':
        // QR expired while asking → cancel; otherwise go back to the QR
        return deadlineReached ? void this.cancelPayment('expired') : this.enter('WaitPayment', { keepDeadline: true })
      case 'SelectTemplate': {
        // event mode: nobody paid, the guest walked away → back to Idle
        if (this.d.config.mode === 'event') return this.endSession('cancelled', 'timeout at SelectTemplate')
        // kiosk, BR-02: already paid → never drop the customer, auto-pick the highlighted template
        const id = this.snap.selectedTemplateId ?? this.offered[0]!.id
        return this.chooseTemplate(id, 'timeout')
      }
      case 'Instruction':
        return this.beginShot(1)
      case 'Countdown':
        return this.enter('Shooting')
      case 'Shooting':
        return this.captureFailed('capture timeout')
      case 'RecoverCamera':
        return this.fail('CAPTURE_FAILED', 'กู้กล้องไม่ทันเวลา', this.isPaid())
      case 'Review':
        return this.acceptShot()
      case 'SelectFilter': // BR-02: paid, go on with what is chosen
        return this.enter('Compose')
      case 'Compose':
        return this.fail('COMPOSE_TIMEOUT', 'ประกอบรูปไม่ทันเวลา', this.isPaid())
      case 'Print':
        return this.printFailed('print timeout')
      case 'ShowQR':
        return this.endSession('completed', 'timeout at ShowQR')
      case 'Error':
      case 'DeviceError':
        return this.enter('Idle')
      default:
        return
    }
  }

  private finishCapture(): void {
    this.roundsSinceCycle++
    this.note('capture.done', `${this.record?.captures.length ?? 0} shots`)
    // DEC-036: events print with the event's own settings, no step in between; DEC-058: a newspaper page too
    this.enter(this.d.config.edit.boothStep && this.d.config.mode === 'kiosk' ? 'SelectFilter' : 'Compose')
  }

  /** PRN-4: kiosk prints what was paid for; event prints config.event.printCopies (MODE-3 pending User). */
  private copiesForSession(): number {
    if (this.d.config.mode === 'event') return this.d.config.event.printCopies
    return this.record?.payment?.qty ?? 1
  }

  private async compose(epoch: number): Promise<void> {
    const rec = this.record
    const t = this.offered.find((x) => x.id === rec?.templateId)
    if (!rec || !t) return this.fail('NO_TEMPLATE', 'ไม่พบกรอบรูป', this.isPaid())
    const fileName = `${rec.sessionId}-print${t.size}.jpg`
    const outPath = join(this.d.store.sessionDir(rec), fileName)
    const photoPaths = t.photos.map((_, i) => join(this.d.store.captureDir(rec), rec.captures[i] ?? ''))
    try {
      const started = this.now()
      const { edit } = this.snap
      this.note('compose.edit', `look=${edit.look || '-'} smooth=${edit.smooth} blemish=${edit.blemish}${edit.moles ? '+moles' : ''}`)
      await this.d.compose(t, photoPaths, outPath, edit)
      if (epoch !== this.epoch) return
      const copies = this.copiesForSession()
      rec.print = { file: fileName, copies, status: 'pending' }
      this.note('compose.ok', `${fileName} in ${this.now() - started} ms`)
      let shareLink: string | null = null
      try {
        shareLink = this.d.share?.start(this.d.store.sessionDir(rec), fileName, t.photos.map((_, i) => rec.captures[i] ?? '').filter(Boolean), edit, t.id) ?? null
      } catch (e) {
        this.note('share.start_failed', String(e)) // the print still goes out; only the QR is missing
      }
      this.snap = { ...this.snap, session: { ...this.snap.session!, printUrl: this.d.urls.print(rec.sessionId, fileName), copies, shareLink } }
      this.enter('Print')
    } catch (e) {
      if (epoch !== this.epoch) return
      this.fail('COMPOSE_FAILED', `ประกอบรูปไม่สำเร็จ: ${String(e)}`, this.isPaid())
    }
  }

  private async print(epoch: number): Promise<void> {
    const rec = this.record
    if (!rec?.print) return this.fail('NO_PRINT_FILE', 'ไม่มีไฟล์สำหรับพิมพ์', this.isPaid())
    // DEC-058: the newspaper page slides off the screen; the screen moves on only after it is gone
    const slide = this.d.config.mode === 'newspaper' ? this.sleep(this.d.config.newspaper.slideSec * 1000) : Promise.resolve()
    try {
      await this.d.printer.print(join(this.d.store.sessionDir(rec), rec.print.file), rec.print.copies, {
        size: rec.print.file.endsWith('2x6.jpg') ? '2x6' : rec.print.file.endsWith('a3.jpg') ? 'a3' : '4x6',
        // before this screen gives up, so the pictures do not come out in front of the next customer
        timeoutMs: Math.max(1, this.d.config.timeoutsSec.print - 10) * 1000
      })
      await slide
      if (epoch !== this.epoch) return
      rec.print.status = 'printed'
      this.note('print.ok', `${rec.print.copies} copies`)
      this.enter('ShowQR')
    } catch (e) {
      if (epoch !== this.epoch) return
      this.printFailed(String(e))
    }
  }

  /** PRN-8: keep the composed file + record so staff can reprint; customer sees the paid-error screen. */
  private printFailed(error: string): void {
    if (this.record?.print) this.record.print.status = 'failed'
    this.fail('PRINT_FAILED', `พิมพ์ไม่สำเร็จ: ${error}`, this.isPaid())
  }

  // ---------------------------------------------------------------- helpers

  private note(event: string, detail?: string): void {
    if (!this.record) return
    this.record.events.push({ at: new Date(this.now()).toISOString(), event, detail })
    try {
      this.d.store.save(this.record)
    } catch (e) {
      this.d.logger.log('error', 'session.save_failed', { error: String(e) })
    }
  }

  private relay(name: 'cabinetLight' | 'sessionActive' | 'paid' | 'cameraPower', on: boolean): Promise<void> {
    return this.setChannel(this.d.config.relay.channels[name], on, name)
  }

  private async setChannel(channel: number, on: boolean, name: string): Promise<void> {
    if (!channel) return // DEC-054: 0 = nothing on a relay for this job
    try {
      await this.d.relay.set(channel, on)
    } catch (e) {
      this.d.logger.log('error', 'relay.failed', { name, channel, on, error: String(e) })
    }
  }

  /** DEC-043: the brightness 0–255 the next photo will have, by main; the screen tone-maps the live view to it */
  /** DEC-044: from main, after each photo or when the operator switches the simulation */
  setLiveViewLook(look: LiveLook | null, simulate: boolean): void {
    if (this.snap.liveView.look === look && this.snap.liveView.simulate === simulate) return
    this.snap = { ...this.snap, liveView: { ...this.snap.liveView, look, simulate } }
    this.emit()
  }


  private emit(): void {
    for (const l of this.listeners) l(this.snap)
  }
}
