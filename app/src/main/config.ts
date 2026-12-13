import { existsSync, readFileSync } from 'node:fs'
import { BEAUTY_KEYS, isPercent, isSmooth, type Beauty, type PhotoEdit } from '../shared/edit'
import type { BoothMode } from '../shared/types'

export interface BoothConfig {
  mode: BoothMode
  boothName: string
  /** DEC-062: alwaysOnTop = the booth window stays in front of every other window */
  window: { fullscreen: boolean; alwaysOnTop: boolean; kiosk: boolean; width: number; height: number }
  prices: Record<string, number>
  /**
   * DEC-045: free coupon codes of this booth, set in local.json (never in git: the repo is public), e.g.
   * { "<code>": { "qty": 1 } } — the code is typed on the payment screen; qty = sheets printed. Empty = no coupon button.
   */
  coupons: Record<string, { qty?: number }>
  currency: string
  timeoutsSec: {
    selectPayment: number
    selectQty: number
    creatingCharge: number
    confirmCancel: number
    /** repairing the camera after a failed shot (DEC-026) */
    recoverCamera: number
    selectTemplate: number
    instruction: number
    shooting: number
    review: number
    selectFilter: number
    compose: number
    print: number
    showQr: number
    error: number
    deviceError: number
  }
  /** retries = automatic re-shoot after a failed capture; maxRetakes = customer "ถ่ายใหม่" per shot (CAM-5) */
  capture: { countdownSec: number; retries: number; maxRetakes: number; mirrorLiveView: boolean }
  camera: {
    /** builtin = our own camera program (DEC-027), digicam = digiCamControl (DEC-016) */
    driver: 'mock' | 'webcam' | 'digicam' | 'builtin'
    /** mounting rotation in degrees (0/90/180/270), applied to webcam frames */
    rotation: number
    /** W1/W2 (DEC-015): deviceLabel = part of the camera name, e.g. "EOS Webcam Utility"; empty = first camera */
    webcam: { deviceLabel: string; idealWidth: number; idealHeight: number }
    /** everyRounds (DEC-054): also power-cycle the camera after every N rounds with photos, while the booth is free; 0 = never */
    powerCycle: { enabled: boolean; maxAttempts: number; offMs: number; bootMs: number; everyRounds: number }
    /** DEC-016: DSLR via digiCamControl web server; exposure values "" = leave as set on the camera (CAM-1).
     *  exposure and captureTimeoutMs also count for the driver "builtin" */
    digicam: {
      baseUrl: string
      captureTimeoutMs: number
      /** CameraControl.exe, opened and restarted by the booth (DEC-026); "" = opened by hand */
      exe: string
      exposure: { shutterspeed: string; aperture: string; iso: string; whitebalance: string }
    }
  }
  /** auto = the printer chosen on the setup page (DEC-028), files until one is chosen; windows = never files; mock = always files */
  printer: { driver: 'auto' | 'windows' | 'mock' }
  /**
   * provider "server" = our payment server (DEC-018): QR expiry is set by the server (QR_EXPIRY_SEC);
   * boothId/boothKey come from `npm run add-booth` in server/ and belong in local.json only (secret).
   */
  payment: {
    provider: 'mock' | 'server'
    qrExpirySec: number
    mock: { autoPaySec: number }
    server: { baseUrl: string; boothId: string; boothKey: string; pollSec: number; lateWatchSec: number }
  }
  relay: {
    /** serial = relay board on a COM port, http = network switches (DEC-029) */
    driver: 'mock' | 'none' | 'serial' | 'http'
    serial: { port: string; baudRate: number }
    /** how long "reset" keeps the power off */
    resetOffMs: number
    /** channel number → what hangs on it; the addresses are only for driver "http"; null = not there */
    switches: Record<string, { name: string; onUrl?: string; offUrl?: string } | null>
    /**
     * which channel the booth uses for what. DEC-054: shootLights = the photo lights, on from payment until the last
     * photo is accepted; printerPower = the printer, switched on when the program starts (0 = not on a relay)
     */
    channels: { cabinetLight: number; sessionActive: number; paid: number; cameraPower: number; shootLights: number[]; printerPower: number }
    /** DEC-054: how long a printer just switched on may take before Windows reports it ready */
    printerBootSec: number
  }
  /**
   * DEC-030, colour looks and retouching. looks = ids offered (Event: until staff choose others on the setup page),
   * smooth / blemish = how every photo starts. looksDir = folder with .cube files, "" = "filters" in the data folder.
   * boothStep = customers of a booth choose; false = the starting values are used without asking.
   */
  edit: {
    looks: string[]
    smooth: PhotoEdit['smooth']
    blemish: boolean
    boothStep: boolean
    looksDir: string
    /** DEC-053: pull highlights down a little, only in photos whose faces are burnt white */
    highlights: boolean
    /** DEC-057: face shape and colour of every photo, 0–100 each (0 = off) */
    beauty: Beauty
  }
  /** MODE-3 details pending User — prints per session in event mode (M1-2 Q2) */
  /** DEC-036: doneSec = how long the finished print stays on the guest screen */
  event: {
    printCopies: number
    doneSec: number
    /** CHG-060: which screen the guests see: "" = the first one that is not the notebook's, "1024x600" = the one of that size */
    guestScreen?: string
    /** CHG-060: the guest screen is a touch screen: guests pick the frame, shoot, retake there too */
    guestTouch?: boolean
  }
  /**
   * mode "studio" (DEC-020): camera software saves JPEGs into inputDir; eventId = folder name of this event's data.
   * The three are only the first event: others are made on the screen and replace them at start (DEC-031).
   */
  studio: {
    eventId: string
    eventName: string
    inputDir: string
    /** highest queue number on the guests' cards */
    queueMax: number
    maxCopies: number
    pollMs: number
    /** iPads / phones on the same Wi-Fi open http://<this PC>:<port> (DEC-022) */
    port: number
    /** who talks to the camera: digiCamControl (DEC-024) or our own camera program (DEC-027) */
    camera: 'digicam' | 'builtin'
    /** CameraControl.exe of digiCamControl, run in the background (DEC-024); "" = use another camera program */
    digicamExe: string
    /** guest page (DEC-023): address of the gallery Worker + its UPLOAD_KEY; the key belongs in local.json only */
    share: { baseUrl: string; key: string }
  }
  /** kiosk/event (DEC-034): each session's own page on the gallery Worker; empty baseUrl = studio.share, then off */
  share: { baseUrl: string; key: string }
  /** DEC-035: moving picture of each kiosk session (print frame video + short loop) made with ffmpeg */
  motion: { enabled: boolean; /** "" = bundled resources/ffmpeg/ffmpeg.exe, then ffmpeg on PATH */ ffmpegExe: string }
  /**
   * DEC-058: mode "newspaper" — one A3 newspaper page per sheet (Epson L15150). prices = per number of sheets;
   * dir = the booth's own pages (<id>.json), "" = "newspapers" in the data folder; they are added to the samples
   * and replace a sample with the same id. layouts = ids offered in this order, empty = all.
   * fit: auto = fill the paper when the driver prints borderless, else the whole page inside the printable area;
   * fill = always fill the paper (edges may be cut); fit = always the whole page (white edges).
   * slideSec = how long the page takes to slide off the screen; the print screen stays at least that long
   */
  newspaper: { prices: Record<string, number>; dir: string; layouts: string[]; fit: 'auto' | 'fill' | 'fit'; slideSec: number }
  paths: { sessionsDir: string; logsDir: string; templatesDir: string }
  logRetentionDays: number
}

type Json = Record<string, unknown>

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Deep-merge plain objects; arrays and scalars from `override` replace `base`. */
export function deepMerge<T>(base: T, override: unknown): T {
  if (!isObject(base) || !isObject(override)) return (override === undefined ? base : override) as T
  const out: Json = { ...base }
  for (const [k, v] of Object.entries(override)) {
    out[k] = k in out ? deepMerge(out[k], v) : v
  }
  return out as T
}

/** Returns a list of problems; empty list = valid. */
export function validateConfig(c: BoothConfig): string[] {
  const errors: string[] = []
  if (!['kiosk', 'event', 'studio', 'newspaper'].includes(c.mode)) errors.push(`mode must be "kiosk", "event", "studio" or "newspaper" (got "${String(c.mode)}")`)
  if (c.mode === 'studio') {
    const s = c.studio
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(s.eventId)) errors.push('studio.eventId may only contain A-Z a-z 0-9 _ -')
    if (s.camera !== 'digicam' && s.camera !== 'builtin') errors.push('studio.camera must be "digicam" or "builtin"')
    // with our own or digiCamControl's help the folder is made by itself, another program saves where it wants
    if (!s.inputDir && s.camera === 'digicam' && s.digicamExe === '') errors.push('studio.inputDir must be the folder where the camera software saves photos')
    if (!Number.isInteger(s.queueMax) || s.queueMax < 1 || s.queueMax > 999999) errors.push('studio.queueMax must be an integer 1-999999')
    if (!Number.isInteger(s.maxCopies) || s.maxCopies < 1) errors.push('studio.maxCopies must be an integer >= 1')
    if (!Number.isInteger(s.port) || s.port < 1024 || s.port > 65535) errors.push('studio.port must be 1024-65535')
    if (s.share.baseUrl && !/^https?:\/\//.test(s.share.baseUrl)) errors.push('studio.share.baseUrl must start with https://')
    if (s.share.baseUrl && !s.share.key) errors.push('studio.share.key must be set in local.json when studio.share.baseUrl is set')
    if (!(s.pollMs >= 200)) errors.push('studio.pollMs must be >= 200')
  }

  if (c.share.baseUrl && !/^https?:\/\//.test(c.share.baseUrl)) errors.push('share.baseUrl must start with https://')
  if (c.share.baseUrl && !c.share.key) errors.push('share.key must be set in local.json when share.baseUrl is set')

  for (const [code, cp] of Object.entries(c.coupons ?? {})) {
    if (!/^[A-Za-z0-9]{1,20}$/.test(code)) errors.push(`coupons: code "${code}" may only be letters and digits, 1-20`)
    const q = cp?.qty ?? 1
    if (!Number.isInteger(q) || q < 1 || q > 10) errors.push(`coupons["${code}"].qty must be an integer 1-10`)
  }

  const priceTable = (table: Record<string, number>, name: string) => {
    const qtys = Object.keys(table ?? {})
    if (qtys.length === 0) errors.push(`${name} must have at least one entry`)
    for (const q of qtys) {
      const n = Number(q)
      const price = table[q]
      if (!Number.isInteger(n) || n < 1) errors.push(`${name} key "${q}" must be a positive integer quantity`)
      if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) errors.push(`${name}["${q}"] must be a number >= 0`)
    }
  }
  priceTable(c.prices, 'prices')
  const np = c.newspaper
  if (!np || typeof np !== 'object') errors.push('newspaper settings are missing')
  else {
    priceTable(np.prices, 'newspaper.prices')
    if (typeof np.dir !== 'string') errors.push('newspaper.dir must be a folder ("" = newspapers in the data folder)')
    if (!Array.isArray(np.layouts) || np.layouts.some((l) => typeof l !== 'string')) errors.push('newspaper.layouts must be a list of page ids')
    if (!['auto', 'fill', 'fit'].includes(np.fit)) errors.push('newspaper.fit must be "auto", "fill" or "fit"')
    if (!(typeof np.slideSec === 'number' && np.slideSec >= 0 && np.slideSec < c.timeoutsSec.print - 10)) errors.push('newspaper.slideSec must be 0 or more and at least 10 less than timeoutsSec.print')
  }

  for (const [k, v] of Object.entries(c.timeoutsSec)) {
    if (typeof v !== 'number' || !(v > 0)) errors.push(`timeoutsSec.${k} must be > 0`)
  }
  if (!['mock', 'webcam', 'digicam', 'builtin'].includes(c.camera.driver)) errors.push('camera.driver must be "mock", "webcam", "digicam" or "builtin"')
  if (!/^https?:\/\//.test(c.camera.digicam.baseUrl)) errors.push('camera.digicam.baseUrl must start with http:// or https://')
  if (!(c.camera.digicam.captureTimeoutMs > 0)) errors.push('camera.digicam.captureTimeoutMs must be > 0')
  for (const [k, v] of Object.entries(c.camera.digicam.exposure)) {
    if (typeof v !== 'string') errors.push(`camera.digicam.exposure.${k} must be a string ("" = keep camera setting)`)
  }
  if (![0, 90, 180, 270].includes(c.camera.rotation)) errors.push('camera.rotation must be 0, 90, 180 or 270')
  if (!(c.camera.webcam.idealWidth > 0 && c.camera.webcam.idealHeight > 0)) errors.push('camera.webcam.idealWidth/idealHeight must be > 0')
  if (!(c.capture.countdownSec > 0)) errors.push('capture.countdownSec must be > 0')
  if (!Number.isInteger(c.capture.maxRetakes) || c.capture.maxRetakes < 0) errors.push('capture.maxRetakes must be an integer >= 0')
  if (!(c.payment.qrExpirySec > 0)) errors.push('payment.qrExpirySec must be > 0')
  if (!['auto', 'windows', 'mock'].includes(c.printer.driver)) errors.push('printer.driver must be "auto", "windows" or "mock"')
  if (c.payment.provider !== 'mock' && c.payment.provider !== 'server') errors.push('payment.provider must be "mock" or "server"')
  if (c.payment.provider === 'server') {
    const s = c.payment.server
    if (!/^https?:\/\//.test(s.baseUrl)) errors.push('payment.server.baseUrl must start with https:// (http:// only for local testing)')
    if (!s.boothId || !s.boothKey) errors.push('payment.server.boothId and boothKey must be set in local.json')
    if (!(s.pollSec > 0)) errors.push('payment.server.pollSec must be > 0')
    if (!(s.lateWatchSec >= 0)) errors.push('payment.server.lateWatchSec must be >= 0')
  }

  if (!Array.isArray(c.edit.looks) || c.edit.looks.some((l) => typeof l !== 'string')) errors.push('edit.looks must be a list of filter ids')
  // 1–3 were steps until version 0.5.0; as percent they would silently do nothing
  if (typeof c.edit.highlights !== 'boolean') errors.push('edit.highlights must be true or false')
  if (typeof c.edit.beauty !== 'object' || c.edit.beauty === null || BEAUTY_KEYS.some((k) => !isPercent(c.edit.beauty[k])))
    errors.push('edit.beauty must have slim, eyes, makeup and tone, each 0 to 100')
  if (!isSmooth(c.edit.smooth) || [1, 2, 3].includes(c.edit.smooth)) errors.push('edit.smooth is a percentage: 0 (off) or 5 to 100')

  const relay = c.relay
  if (!['mock', 'none', 'serial', 'http'].includes(relay.driver)) errors.push('relay.driver must be "mock", "none", "serial" or "http"')
  if (relay.driver === 'serial' && !/^COM\d+$/i.test(relay.serial.port)) errors.push('relay.serial.port must look like "COM3"')
  if (relay.driver === 'serial' && !(relay.serial.baudRate > 0)) errors.push('relay.serial.baudRate must be > 0')
  if (!(relay.resetOffMs >= 1000 && relay.resetOffMs <= 60_000)) errors.push('relay.resetOffMs must be 1000-60000')
  const channel = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 255
  if (!Array.isArray(relay.channels.shootLights) || !relay.channels.shootLights.every(channel)) errors.push('relay.channels.shootLights must be a list of channel numbers 1-255')
  for (const k of ['cabinetLight', 'sessionActive', 'paid', 'cameraPower', 'printerPower'] as const) {
    if (relay.channels[k] !== 0 && !channel(relay.channels[k])) errors.push(`relay.channels.${k} must be 0 or a channel number 1-255`)
  }
  if (!(relay.printerBootSec >= 0 && relay.printerBootSec <= 300)) errors.push('relay.printerBootSec must be 0-300')
  const every = c.camera.powerCycle.everyRounds
  if (!Number.isInteger(every) || every < 0) errors.push('camera.powerCycle.everyRounds must be an integer >= 0')
  for (const [ch, s] of Object.entries(relay.switches)) {
    if (!/^([1-9]\d?|1\d\d|2[0-4]\d|25[0-5])$/.test(ch)) errors.push(`relay.switches: "${ch}" must be a channel number 1-255`)
    if (!s) continue
    if (!s.name) errors.push(`relay.switches.${ch}.name must be set`)
    for (const k of ['onUrl', 'offUrl'] as const) if (s[k] && !/^https?:\/\//.test(s[k])) errors.push(`relay.switches.${ch}.${k} must start with http://`)
    if (!s.onUrl !== !s.offUrl) errors.push(`relay.switches.${ch} needs both onUrl and offUrl`)
  }

  if (!Number.isInteger(c.event.printCopies) || c.event.printCopies < 1) errors.push('event.printCopies must be an integer >= 1')
  if (typeof c.event.doneSec !== 'number' || c.event.doneSec < 1) errors.push('event.doneSec must be a number >= 1')
  if (c.event.guestScreen !== undefined && (typeof c.event.guestScreen !== 'string' || !/^(\d+x\d+)?$/.test(c.event.guestScreen)))
    errors.push('event.guestScreen must be "" or a size like "1024x600"')
  if (c.event.guestTouch !== undefined && typeof c.event.guestTouch !== 'boolean') errors.push('event.guestTouch must be true or false')
  // templates are loaded from paths.templatesDir (templates.ts); ids = folder names, unique by construction (DEC-012)
  return errors
}

/** Settings are edited by hand in Notepad: name the file, and ignore the mark some editors put at the start. */
function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  } catch (e) {
    throw new Error(`${path}\n${e instanceof Error ? e.message : String(e)}`)
  }
}

/** Load default.json, then merge optional local.json (per-machine, not in git). */
/** `mode` (DEC-046): the mode picked when the program opened, over the one in local.json */
export function loadConfig(defaultPath: string, localPath: string, mode?: BoothMode): BoothConfig {
  const base = readJson(defaultPath) as BoothConfig
  const local = existsSync(localPath) ? readJson(localPath) : undefined
  const cfg = deepMerge(base, local)
  if (mode) cfg.mode = mode
  const errors = validateConfig(cfg)
  if (errors.length > 0) throw new Error(`Invalid config:\n- ${errors.join('\n- ')}`)
  return cfg
}
