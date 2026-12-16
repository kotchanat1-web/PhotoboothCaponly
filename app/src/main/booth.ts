import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, screen, session, shell, systemPreferences } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { formatQueue, type EventSwitch, type ExposureKey, type PrintSize, type StudioCommand, type StudioState, type SwitchAction } from '../shared/studio'
import { parseEdit } from '../shared/edit'
import { CAMERA_SETTINGS, type CameraSettingKey, type CameraSettings, type CameraSettingsInfo, type LiveLook, type TestShot, type Snapshot, type UiEvent } from '../shared/types'
import { loadConfig, type BoothConfig } from './config'
import { Graphics, patchLocalConfig, recentPrints, serialPorts } from './kiosk'
import { GRAPHIC_KEYS, type GraphicKey, type KioskSettings } from '../shared/kiosk'
import { modeFromEnv } from './modeChoice'
import type { CameraDriver, CameraStatus } from './drivers/camera'
import { BuiltinCamera } from './drivers/camera/builtin'
import { CameraProgram } from './drivers/camera/cameraProgram'
import { DigicamCamera } from './drivers/camera/digicam'
import { DigicamProgram } from './drivers/camera/digicamProgram'
import { FrameCamera } from './drivers/camera/frameCamera'
import { MockPaymentProvider, type PaymentProvider } from './drivers/payment'
import { ServerPaymentProvider, type WebSocketLike } from './drivers/payment/server'
import { MockPrinter, type PrinterDriver } from './drivers/printer'
import { WindowsPrinter } from './drivers/printer/windows'
import { createSwitches } from './drivers/relay/switches'
import { FileLogger } from './logger'
import { composeLargePhotos } from './compose'
import { PhotoEditor } from './edit/editor'
import { BoothShare } from './boothShare'
import { FaceFinder, findFaces } from './edit/faces'
import { LANDMARK_TIMEOUT_MS, LandmarkFinder, LandmarkInputs, MEDIAPIPE_FILES } from './edit/landmarks'
import { faceToFocus } from './liveBrightness'
import { createCanvas, loadImage, type Canvas, type Image } from '@napi-rs/canvas'
import { isRotation, rotatedSize, unrotatePoint, type Rotation } from '../shared/camera'
import { loadLooks } from './edit/looks'
import { BoothMachine } from './machine'
import { makeMotion } from './motion'
import { Reporter, WatchedLogger } from './reporter'
import { MachineStats } from './machineStats'
import { CameraMemory, SETTING_NAME } from './cameraMemory'
import { RendererRpc } from './rpc'
import { FileSessionStore } from './session'
import { BuiltinTether } from './studio/builtinTether'
import { EventBook, sharedPairing } from './studio/events'
import { RemoteServer } from './studio/remote'
import { Share } from './studio/share'
import { ALL_PHOTOS_LINES, renderSign } from './studio/sign'
import { Studio } from './studio/studio'
import { Tether } from './studio/tether'
import { loadTemplates } from './templates'
import { loadLayouts, onDay, writePreviews } from './newspaper'
import { lightReport, meanBrightness, previewUrl } from './liveBrightness'
import { LookStore, makeLook } from './liveLook'
import { advise, type Settings, CLOSE_ENOUGH_STOPS, FACE_TARGET, fNumber, isoNumber, MEAN_TARGET, shutterSeconds, stopsNeeded } from './exposureAdvice'
import { readExif, shutterText, type ShotExif } from './exif'

// the booth program; index.ts asks for the mode first (DEC-046) and then loads this
const configDir = app.isPackaged ? join(process.resourcesPath, 'config') : join(app.getAppPath(), 'config')
// local.json holds per-machine overrides and (from M2) secrets — never committed (see .gitignore)
const localConfigPath = app.isPackaged ? join(app.getPath('userData'), 'local.json') : join(configDir, 'local.json')
const config = readConfig()

/** A typing mistake in local.json must not end in Electron's raw error window (ISS-006). */
function readConfig(): BoothConfig {
  try {
    return loadConfig(join(configDir, 'default.json'), localConfigPath, modeFromEnv())
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    new FileLogger(join(app.getPath('userData'), 'logs')).log('error', 'config.invalid', { error })
    dialog.showErrorBox(
      'Photobooth: ไฟล์ตั้งค่าไม่ถูกต้อง',
      `แก้ไฟล์นี้แล้วเปิดโปรแกรมใหม่:\n${localConfigPath}\n\nที่อยู่โฟลเดอร์ให้ใช้ / เช่น D:/EventPhotos/wedding และตรวจเครื่องหมาย , กับ " ให้ครบ\n\nรายละเอียด:\n${error}`
    )
    process.exit(1)
  }
}

const dataDir = app.getPath('userData')
const sessionsDir = resolve(config.paths.sessionsDir || join(dataDir, 'sessions'))
const fileLogger = new FileLogger(config.paths.logsDir || join(dataDir, 'logs'))
fileLogger.prune(config.logRetentionDays)
const logger = new WatchedLogger(fileLogger)

// dev: the repo's Templates/ folder; installed: the copy inside the installer (resources/Templates, ISS-005).
// paths.templatesDir in local.json replaces it, e.g. to add frames without a new installer
const templatesDir = resolve(config.paths.templatesDir || join(app.getAppPath(), '..', 'Templates'))
// DEC-058: a newspaper booth offers its A3 pages instead of the photo frames: the program's samples, then the booth's own
const newspaperMode = config.mode === 'newspaper'
const newspaperDirs = [
  app.isPackaged ? join(process.resourcesPath, 'newspapers') : join(app.getAppPath(), 'newspapers'),
  resolve(config.newspaper.dir || join(dataDir, 'newspapers'))
]
const loaded = newspaperMode ? loadLayouts(newspaperDirs, config.newspaper.layouts) : loadTemplates(templatesDir)
for (const e of loaded.errors) logger.log('error', 'template.invalid', e)
logger.log('info', 'templates.loaded', { dir: newspaperMode ? newspaperDirs.join(' + ') : templatesDir, count: loaded.templates.length, visible: loaded.templates.filter((t) => t.visible).length })
const templatesById = new Map(loaded.templates.map((t) => [t.id, t]))

const rpc = new RendererRpc(ipcMain)
const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/
const SAFE_FILE = /^[A-Za-z0-9_-]+\.jpg$/

// DEC-016: DSLR via digiCamControl — live view frames are proxied through booth://liveview/
const digicam =
  config.camera.driver === 'digicam' && config.mode !== 'studio'
    ? new DigicamCamera({
        ...config.camera.digicam,
        logger,
        // DEC-026: nobody watches a booth, so it opens digiCamControl, switches its web server on and restarts it when it hangs
        program:
          process.platform === 'win32' && config.camera.digicam.exe
            ? new DigicamProgram({ exe: config.camera.digicam.exe, settings: ['StartMinimized', 'UseWebserver', 'AllowWebserverActions'], restartWhenStuck: true, logger })
            : undefined
      })
    : null

// DEC-027: our own camera program, no digiCamControl needed (built by scripts/build-camera.mjs)
const cameraExe = app.isPackaged ? join(process.resourcesPath, 'camera', 'PhotoboothCamera.exe') : join(app.getAppPath(), 'vendor', 'camera', 'PhotoboothCamera.exe')
const cameraProgram = config.camera.driver === 'builtin' && config.mode !== 'studio' ? new CameraProgram({ exe: cameraExe, logger }) : null
const builtin = cameraProgram ? new BuiltinCamera({ ...config.camera.digicam, program: cameraProgram }) : null

// DEC-028: built by scripts/build-print.mjs
const mockPrinter = new MockPrinter(join(dataDir, 'mock-printer'))
const windowsPrinter =
  config.printer.driver === 'mock' || process.platform !== 'win32'
    ? null
    : new WindowsPrinter({
        exe: app.isPackaged ? join(process.resourcesPath, 'print', 'PhotoboothPrint.exe') : join(app.getAppPath(), 'vendor', 'print', 'PhotoboothPrint.exe'),
        file: join(dataDir, 'printer.json'),
        logger,
        // a booth that takes real money must not "print" into files because nobody chose a printer (BR-01)
        fallback: config.printer.driver === 'auto' && !((config.mode === 'kiosk' || config.mode === 'newspaper') && config.payment.provider === 'server') ? mockPrinter : undefined,
        newspaperFit: config.newspaper.fit,
        toFileDir: process.env['PHOTOBOOTH_PRINT_TO'] || undefined
      })
const printer: PrinterDriver = windowsPrinter ?? mockPrinter

// DEC-030: built by scripts/build-face.mjs
const looksDir = resolve(config.edit.looksDir || join(dataDir, 'filters'))
const { looks, errors: lookErrors } = loadLooks(looksDir)
for (const e of lookErrors) logger.log('error', 'look.invalid', e)
const faceExe = app.isPackaged ? join(process.resourcesPath, 'face', 'PhotoboothFace.exe') : join(app.getAppPath(), 'vendor', 'face', 'PhotoboothFace.exe')
// DEC-057: MediaPipe in a hidden window finds the points of faces for the shop's face shape and colour
const mediapipeFiles: Record<string, string> = app.isPackaged
  ? Object.fromEntries(MEDIAPIPE_FILES.map((f) => [f, join(process.resourcesPath, 'mediapipe', f)]))
  : Object.fromEntries(
      MEDIAPIPE_FILES.map((f) => [f, f.endsWith('.task') ? join(app.getAppPath(), 'vendor', 'mediapipe', f) : join(app.getAppPath(), 'node_modules', '@mediapipe', 'tasks-vision', 'wasm', f)])
    )
const meshInputs = new LandmarkInputs()
let meshWin: BrowserWindow | null = null
let meshLoaded: Promise<void> | null = null
const meshWindow = (): Promise<BrowserWindow> => {
  if (!meshWin || meshWin.isDestroyed()) {
    const w = new BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } })
    meshWin = w
    meshLoaded = (process.env['ELECTRON_RENDERER_URL'] ? w.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/landmarks.html`) : w.loadFile(join(__dirname, '../renderer/landmarks.html'))).catch((e: unknown) => {
      w.destroy()
      throw e
    })
  }
  const w = meshWin
  return meshLoaded!.then(() => w)
}
const findMesh = async (jpeg: Buffer): Promise<[number, number, number][] | null> => {
  const w = await meshWindow()
  const { url, done } = meshInputs.put(jpeg)
  try {
    return (await Promise.race([
      w.webContents.executeJavaScript(`findMesh(${JSON.stringify(url)})`) as Promise<[number, number, number][] | null>,
      new Promise<never>((_r, fail) => setTimeout(() => fail(new Error('the face points took too long')), LANDMARK_TIMEOUT_MS))
    ]))
  } finally {
    done()
  }
}
const editor = new PhotoEditor(looks, new FaceFinder(faceExe, logger), {
  highlights: config.edit.highlights,
  landmarks: new LandmarkFinder(findMesh, logger),
  beauty: config.edit.beauty
})

const switches = createSwitches(config.relay, logger)
// DEC-055: the kiosk's own pictures, picked in the settings window
const graphics = new Graphics(join(dataDir, 'graphics'))

function createPayment(): PaymentProvider {
  if (config.payment.provider !== 'server') return new MockPaymentProvider({ autoPaySec: config.payment.mock.autoPaySec })
  return new ServerPaymentProvider({
    ...config.payment.server,
    log: (level, event, data) => logger.log(level, event, data),
    // Node's WebSocket (undici) accepts headers as a non-standard option — the booth key goes in Authorization
    webSocket: (url, headers) =>
      new (WebSocket as unknown as new (u: string, o: { headers: Record<string, string> }) => WebSocketLike)(url, { headers })
  })
}

/** DEC-035/037: moving pictures are for the kiosk (and, CHG-069, the newspaper booth); an event gives photos only */
const motionOn = config.motion.enabled && (config.mode === 'kiosk' || config.mode === 'newspaper')

/** DEC-034/036: the booth's gallery pages; in event mode every round goes on the event's one page */
const boothShare = new BoothShare({
  // a PC that already has the guest page for events uses it for the booth too
  ...(config.share.baseUrl ? config.share : config.studio.share),
  sessionsDir,
  edited: (path, e, max) => editor.photo(path, e, max),
  motion: motionOn ? motionOf : undefined,
  eventFile: config.mode === 'event' ? join(dataDir, 'event-page.json') : undefined,
  logger
})

// DEC-044: the live view on screen looks like the last photo (curves from the live view frame before it → the photo)
let onLook: (look: LiveLook | null, simulate: boolean) => void = () => undefined
const lookStore = new LookStore(join(dataDir, 'liveview-look.json'), (l, on) => onLook(l, on))
/** the live view frame just before a shot (null = none to be had: the look stays as it was) */
async function frameBefore(): Promise<Buffer | null> {
  return liveFrame().catch(() => null)
}
function learnLook(before: Buffer | null, photo: string): void {
  if (!before) return
  void makeLook(before, photo)
    .then((l) => {
      if (l) lookStore.set(l)
      // null = the live frame was not usable (camera busy): the old look stays
      logger.log(l ? 'info' : 'warn', 'liveview.look', { liveMean: l?.liveMean ?? null, kept: !l })
    })
    .catch((e) => logger.log('warn', 'liveview.look_failed', { error: String(e) }))
}
/** the last value of each setting the camera said (right after a shot a Nikon may leave the shutter out for a moment) */
let knownSettings: Record<string, string> = {}
/** DEC-048: the DSLR settings of last time, set again at start */
const cameraMemory = new CameraMemory(join(dataDir, 'camera-settings.json'))
/** what the start-up restore did, shown on the operator screen for a few minutes */
let restored: { text: string; at: number } | null = null
/** read the settings and tell the live view brightening about them */
async function cameraSettings(cam: CameraDriver): Promise<Awaited<ReturnType<NonNullable<CameraDriver['settings']>>> | null> {
  if (!cam.settings) return null
  const r = await cam.settings()
  knownSettings = { ...knownSettings, ...Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, v.value])) }
  cameraMemory.observe(r.values as CameraSettings)
  return r
}
/** DEC-048: wait for the camera (up to about 2 minutes), then set what differs from last time */
async function restoreCamera(cam: CameraDriver): Promise<void> {
  try {
    if (!Object.keys(cameraMemory.saved).length) return
    for (let i = 0; i < 24; i++) {
      if (i) await new Promise((r) => setTimeout(r, 5000))
      const r = await cameraSettings(cam).catch(() => null)
      if (!r || !Object.keys(r.values).length) continue
      // an ISO the camera ignores for photos is matched to the photos instead (matchIso)
      const plan = cameraMemory.plan(r.values as CameraSettings).filter(([k]) => !(k === 'iso' && isoIgnored))
      const done: string[] = []
      const failed: string[] = []
      for (const [k, v] of plan) {
        try {
          await cam.setSetting!(k, v)
          done.push(`${SETTING_NAME[k]} ${v}`)
        } catch (e) {
          failed.push(`${SETTING_NAME[k]} ${v}`)
          logger.log('warn', 'camera.restore_failed', { key: k, value: v, why: e instanceof Error ? e.message : String(e) })
        }
      }
      logger.log('info', 'camera.restored', { saved: cameraMemory.saved, done, failed })
      const same = Object.entries(cameraMemory.saved).filter(([k]) => !(k === 'iso' && isoIgnored)).map(([k, v]) => `${SETTING_NAME[k as CameraSettingKey]} ${v}`)
      restored = {
        at: Date.now(),
        text: done.length
          ? `ตั้งค่ากล้องตามครั้งก่อนแล้ว: ${done.join(', ')}${failed.length ? ` (ตั้งไม่ได้: ${failed.join(', ')} — กล้องอาจไม่อยู่โหมด M)` : ''}`
          : failed.length
            ? `ตั้งค่ากล้องตามครั้งก่อนไม่ได้: ${failed.join(', ')} — กล้องอาจไม่อยู่โหมด M`
            : `ค่ากล้องตรงกับครั้งก่อนอยู่แล้ว (${same.join(', ')})`
      }
      await matchIso(cam)
      if (done.length) await cameraSettings(cam).catch(() => null)
      return
    }
    logger.log('warn', 'camera.restore_failed', { why: 'camera did not answer' })
  } finally {
    cameraMemory.startLearning()
  }
}
/** CHG-071: the frame as the screen shows it, turned `rot` degrees clockwise */
function upright(img: Image, rot: Rotation): Image | Canvas {
  if (!rot) return img
  const { w, h } = rotatedSize(img.width, img.height, rot)
  const c = createCanvas(w, h)
  const g = c.getContext('2d')
  g.translate(w / 2, h / 2)
  g.rotate((rot * Math.PI) / 180)
  g.drawImage(img, -img.width / 2, -img.height / 2)
  return c
}
async function liveFrame(): Promise<Buffer> {
  if (builtin) return builtin.frame()
  const r = await net.fetch(`${digicam!.liveViewUrl}?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(1500) })
  if (!r.ok) throw new Error(`live view ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}
function matchingLiveView(cam: CameraDriver): CameraDriver {
  return {
    id: cam.id,
    liveViewSource: cam.liveViewSource,
    detect: () => cam.detect(),
    // DEC-041: focus on the biggest face in the live view (none found → where the camera's focus area is)
    prepare: builtin
      ? async () => {
          const t0 = Date.now()
          // CHG-071: a camera mounted on its side sends the frame sideways; faces are only found upright
          const rot = isRotation(config.camera.rotation) ? config.camera.rotation : 0
          const faces = await liveFrame()
            .then(async (f) => findFaces(faceExe, upright(await loadImage(f), rot)))
            .catch(() => [])
          const found = faceToFocus(faces)
          const point = found && unrotatePoint(found, rot)
          await builtin.focus(point ?? undefined)
          logger.log('info', 'camera.focus', { faces: faces.length, point, ms: Date.now() - t0 })
        }
      : undefined,
    recover: cam.recover && (() => cam.recover!()),
    capture: async (dest: string) => {
      const set = { ...knownSettings }
      const before = await frameBefore()
      await cam.capture(dest)
      // after the shot, so the round does not wait for it: the look of the photo, what the camera really used (EXIF)
      learnLook(before, dest)
      void Promise.all([meanBrightness(dest), cameraSettings(cam).catch(() => null)])
        .then(([photo]) => {
          const exif = readExif(dest)
          noteShot(exif, set)
          const off = mismatches(exif, set)
          logger.log(off.length ? 'warn' : 'info', 'camera.shot', { exif, set, photo: Math.round(photo), off })
        })
        .catch((e) => logger.log('warn', 'camera.shot_check_failed', { error: String(e) }))
    }
  }
}

/**
 * DEC-043: seen on a D7100: an ISO set from here is reported back as set but the photo is still shot at the ISO of
 * the camera body. Once a photo says so, the advice leaves ISO alone (it cannot help) until a photo matches again.
 */
// kept across restarts: the live view target is worked out from the last photo against the settings now
const isoFile = join(dataDir, 'camera-iso.json')
let { isoIgnored, realIso } = ((): { isoIgnored: boolean; realIso: number | null } => {
  try {
    const j = JSON.parse(readFileSync(isoFile, 'utf8')) as { isoIgnored?: unknown; realIso?: unknown }
    return { isoIgnored: j.isoIgnored === true, realIso: Number(j.realIso) > 0 ? Number(j.realIso) : null }
  } catch {
    return { isoIgnored: false, realIso: null }
  }
})()

/** what a photo says about the settings the camera takes from us */
function noteShot(exif: ShotExif, set: Record<string, string>): void {
  const iso = isoNumber(set['iso'] ?? '')
  if (!exif.iso || !iso) return
  // sticky: once seen, the program sets its ISO to the photos' (matchIso) and the photos then match on purpose
  isoIgnored = isoIgnored || Math.abs(Math.log2(exif.iso / iso)) > 0.2
  realIso = exif.iso
  try {
    writeFileSync(isoFile, JSON.stringify({ isoIgnored, realIso }))
  } catch {
    // the next photo says it again
  }
}

/**
 * DEC-048 fix: the D7100 shoots at the ISO of the camera body but shows its live view at the ISO the program set
 * (ISO 100 vs 5000 on the body = live view almost black, mean 3 of 255). Once photos show the program's ISO is ignored,
 * the program's ISO is set to the photos' ISO, so the live view is as bright as the photo.
 */
async function matchIso(cam: CameraDriver): Promise<void> {
  if (!isoIgnored || !realIso || !cam.setSetting) return
  const r = await cameraSettings(cam).catch(() => null)
  const iso = r?.values['iso']
  if (!iso || iso.enabled === false) return
  const near = iso.values
    .map((v) => ({ v, n: isoNumber(v) }))
    .filter((x): x is { v: string; n: number } => x.n !== null)
    .sort((a, b) => Math.abs(Math.log2(a.n / realIso!)) - Math.abs(Math.log2(b.n / realIso!)))[0]
  if (!near || isoNumber(iso.value) === near.n) return
  try {
    await cam.setSetting('iso', near.v)
    cameraMemory.remember('iso', near.v)
    logger.log('info', 'camera.iso_matched', { from: iso.value, to: near.v, photos: realIso })
  } catch (e) {
    logger.log('warn', 'camera.iso_match_failed', { why: e instanceof Error ? e.message : String(e) })
  }
}

/** DEC-046: the newest test shot of the light (event mode), or null */
function latestTestShot(): string | null {
  const dir = join(dataDir, 'test-shots')
  try {
    const f = readdirSync(dir).filter((n) => /^test-\d+\.jpg$/.test(n)).sort().pop()
    return f ? join(dir, f) : null
  } catch {
    return null
  }
}

/** right after a shot the camera may not report a value for a moment: use the last one known (it cannot be set then) */
function withKnown(values: Record<string, { value: string; values: string[]; enabled?: boolean }>): Settings {
  const out: Settings = {}
  for (const k of ['shutterspeed', 'aperture', 'iso'] as const) {
    const v = values[k]
    if (k === 'iso' && isoIgnored && v?.value) out[k] = { ...v, enabled: false }
    else if (v?.value) out[k] = v
    else if (knownSettings[k]) out[k] = { value: knownSettings[k]!, values: [knownSettings[k]!], enabled: false }
  }
  return out
}

/** DEC-043: settings the photo was not shot with (EXIF vs what was set), in words for the operator */
function mismatches(exif: ShotExif, set: Record<string, string>): string[] {
  const out: string[] = []
  const off = (a: number, b: number, stopsPer = 1) => Math.abs(stopsPer * Math.log2(a / b)) > 0.2
  const t = shutterSeconds(set['shutterspeed'] ?? '')
  if (exif.exposureTime && t && off(exif.exposureTime, t)) out.push(`Shutter ตั้ง ${set['shutterspeed']} แต่ถ่ายจริง ${shutterText(exif.exposureTime)}`)
  const f = fNumber(set['aperture'] ?? '')
  if (exif.fNumber && f && off(exif.fNumber, f, 2)) out.push(`F ตั้ง ${set['aperture']} แต่ถ่ายจริง ${exif.fNumber}`)
  const iso = isoNumber(set['iso'] ?? '')
  if (exif.iso && iso && off(exif.iso, iso)) out.push(`ISO ตั้ง ${set['iso']} แต่ถ่ายจริง ${exif.iso}`)
  return out
}

/** the DSLR as the booth uses it (focus on faces, live view brightening); null = webcam / mock */
const dslrCamera = builtin ?? digicam ? matchingLiveView((builtin ?? digicam)!) : null

function createMachine(payment: PaymentProvider): BoothMachine {
  const camera: CameraDriver =
    dslrCamera ??
    new FrameCamera(
      config.camera.driver as 'mock' | 'webcam',
      // 10 s: a lost webcam stream is reopened before grabbing (ISS-007)
      async () => Buffer.from(await rpc.call<ArrayBuffer>('camera:grab', 10_000)),
      () => rpc.call<CameraStatus>('camera:probe', 15_000) // first open of a webcam (e.g. EOS Webcam Utility) can be slow
    )
  return new BoothMachine({
    config,
    camera,
    printer,
    payment,
    relay: switches,
    store: new FileSessionStore(sessionsDir),
    logger,
    templates: loaded.templates,
    looks: editor.looks.filter((l) => config.edit.looks.includes(l.id)),
    // DEC-058: {date} on a newspaper page is the day it is printed
    compose: (t, photos, out, edit) => composeLargePhotos(t.size === 'a3' ? onDay(t, new Date()) : t, photos, out, editor.forPrint(edit)),
    share: boothShare,
    eventEdit: () => boothShare.event?.edit,
    urls: {
      capture: (sessionId, file) => `booth://capture/${sessionId}/${file}`,
      print: (sessionId, file) => `booth://print/${sessionId}/${file}`,
      preview: (id) => `booth://template/${encodeURIComponent(id)}/preview.png`
    }
  })
}

/** DEC-035: ffmpeg set in config, else the one shipped with the program, else the one on PATH */
function ffmpegExe(): string {
  if (config.motion.ffmpegExe) return config.motion.ffmpegExe
  const shipped = app.isPackaged ? join(process.resourcesPath, 'ffmpeg', 'ffmpeg.exe') : join(app.getAppPath(), 'vendor', 'ffmpeg', 'ffmpeg.exe')
  return existsSync(shipped) ? shipped : 'ffmpeg'
}

/** CHG-069: what the newspaper booth keeps of each countdown */
const NEWSPAPER_CLIP_SEC = 5

/** DEC-035: the countdown clips (clips/NN.webm, written by booth:clip) → frame video + short loop */
async function motionOf(dir: string, s: { template: string; photos: string[]; edit: { look: string } }) {
  const t = loaded.templates.find((x) => x.id === s.template)
  if (!t) return []
  const a3 = t.size === 'a3'
  return makeMotion({
    ffmpeg: ffmpegExe(),
    // CHG-069: the newspaper page moves too, with the day's date; its clip is the whole 5 s before the shot
    template: a3 ? onDay(t, new Date()) : t,
    ...(a3 ? { clipSec: NEWSPAPER_CLIP_SEC, videoHeight: 1920 } : {}),
    clips: t.photos.map((_, i) => join(dir, 'clips', `${String(i + 1).padStart(2, '0')}.webm`)),
    stills: t.photos.map((_, i) => join(dir, 'captures', s.photos[i] ?? '')),
    look: editor.look(s.edit.look),
    dir,
    base: basename(dir)
  })
}

/**
 * DEC-036: full screen on the first screen that is not the notebook's own; null when there is none.
 * CHG-060: event.guestScreen "1024x600" = the screen of that size (Windows' own scaling not counted), when it is there.
 */
function openGuestWindow(): BrowserWindow | null {
  const primary = screen.getPrimaryDisplay()
  const others = screen.getAllDisplays().filter((d) => d.id !== primary.id)
  const want = config.event.guestScreen ?? ''
  const sized = (d: Electron.Display) => `${Math.round(d.size.width * d.scaleFactor)}x${Math.round(d.size.height * d.scaleFactor)}`
  const match = want ? others.find((d) => sized(d) === want || `${d.size.width}x${d.size.height}` === want) : undefined
  if (want && !match) logger.log('warn', 'event.guest_screen_missing', { want, found: others.map(sized) })
  const other = match ?? others[0]
  if (!other) return null
  const w = new BrowserWindow({
    x: other.bounds.x,
    y: other.bounds.y,
    width: other.bounds.width,
    height: other.bounds.height,
    fullscreen: true,
    frame: false,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
  })
  w.webContents.on('context-menu', (e) => e.preventDefault())
  w.webContents.on('render-process-gone', (_e, d) => logger.log('error', 'window.crashed', { window: 'guest', reason: d.reason }))
  logger.log('info', 'event.guest_screen', { width: other.bounds.width, height: other.bounds.height })
  return w
}

/** DEC-031: the event that was made or opened last; from here on it is what config.studio says. */
function openEventBook(): EventBook {
  const c = config.studio
  const book = new EventBook({
    root: join(dataDir, 'events'),
    configured: { id: c.eventId, name: c.eventName, inputDir: c.inputDir },
    photosDir: join(app.getPath('pictures'), 'Photobooth'),
    keepFolder: c.camera === 'digicam' && (c.digicamExe === '' || process.platform !== 'win32'),
    logger
  })
  Object.assign(c, { eventId: book.current.id, eventName: book.current.name, inputDir: book.current.inputDir })
  return book
}

function createStudio(book: EventBook): Studio {
  return new Studio({
    config: config.studio,
    eventDir: join(dataDir, 'events', config.studio.eventId),
    templates: loaded.templates,
    printer,
    logger,
    editor,
    start: book.current.start,
    editDefaults: { looks: config.edit.looks, smooth: config.edit.smooth, blemish: config.edit.blemish },
    previewUrl: (id) => `booth://template/${encodeURIComponent(id)}/preview.png`
  })
}

async function main(): Promise<void> {
  // two copies of the program would both write this event's state and print the same queue
  if (!app.requestSingleInstanceLock()) {
    logger.log('warn', 'app.already_running')
    app.quit()
    return
  }
  await app.whenReady()
  logger.log('info', 'app.start', { version: app.getVersion(), mode: config.mode, camera: config.mode === 'studio' ? config.studio.camera : config.camera.driver })

  // booth://capture/<sessionId>/<NN.jpg>        → <sessions>/<sessionId>/captures/NN.jpg
  // booth://print/<sessionId>/<file.jpg>         → <sessions>/<sessionId>/<file.jpg>
  // booth://template/<templateId>/preview.png    → preview of a LOADED template (looked up, never a raw path)
  // booth://edit/<sessionId>/<templateId or "photo">?look=&smooth=&blemish=&moles= → preview of the captured photos, edited (DEC-030)
  // booth://studio/thumb|photo|job|jobthumb/<id>.jpg → studio mode files, looked up by id (DEC-020)
  // booth://liveview/frame.jpg                   → current live view frame of the DSLR (drivers digicam and builtin)
  // DEC-043: the screen reads the live view pixels to tone-map them, so it may read them across origins
  const LIVE_HEADERS = { 'content-type': 'image/jpeg', 'cache-control': 'no-store', 'access-control-allow-origin': '*' }
  const book = config.mode === 'studio' ? openEventBook() : null
  const studio = book && createStudio(book)
  protocol.handle('booth', (req) => {
    const u = new URL(req.url)
    const notFound = () => new Response('not found', { status: 404 })
    const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    if (u.host === 'liveview') {
      if (parts[0] !== 'frame.jpg') return notFound()
      if (builtin) {
        return builtin.frame().then(
          (f) => new Response(new Uint8Array(f), { headers: LIVE_HEADERS }),
          () => notFound()
        )
      }
      if (!digicam) return notFound()
      // CHG-033: the URL never changes and digiCamControl sends no cache header, so Chromium kept handing back
      // an old frame (live view not real time) — ask for a fresh one every time
      return net
        .fetch(`${digicam.liveViewUrl}?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(3000) })
        .then((r) => new Response(r.body, { status: r.status, headers: LIVE_HEADERS }))
        .catch(() => notFound())
    }
    if (u.host === 'mediapipe') {
      const f = mediapipeFiles[parts[0] ?? '']
      return f && existsSync(f) ? net.fetch(pathToFileURL(f).toString()) : notFound()
    }
    if (u.host === 'landmarks') {
      const b = meshInputs.get(parts[0] ?? '')
      return b ? new Response(new Uint8Array(b), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } }) : notFound()
    }
    if (u.host === 'graphic') {
      const f = GRAPHIC_KEYS.includes(parts[0] as GraphicKey) ? graphics.file(parts[0] as GraphicKey) : null
      return f ? net.fetch(pathToFileURL(f).toString()) : notFound()
    }
    if (u.host === 'studio') {
      const p = studio?.filePath(parts[0] ?? '', (parts[1] ?? '').replace(/\.jpg$/, ''))
      return p ? net.fetch(pathToFileURL(p).toString()) : notFound()
    }
    if (u.host === 'template') {
      const t = templatesById.get(parts[0] ?? '')
      return t?.previewPath && parts[1] === 'preview.png' ? net.fetch(pathToFileURL(t.previewPath).toString()) : notFound()
    }
    if (u.host === 'edit') {
      const [id, what] = parts
      // DEC-046: "test" = the latest test shot, larger, to judge the skin editing of an event before its first round
      if (id === 'test' && what === 'photo') {
        const file = latestTestShot()
        const e = parseEdit({ smooth: Number(u.searchParams.get('smooth')), blemish: u.searchParams.get('blemish') === 'true', moles: u.searchParams.get('moles') === 'true' }, editor.looks)
        if (!file || !e) return notFound()
        const sz = Math.min(1400, Math.max(220, Number(u.searchParams.get('size')) || 900))
        return (u.searchParams.get('crop') === 'face' ? editor.previewFace(file, e, sz) : editor.previewPhoto(file, e, sz)).then(
          (b) => new Response(new Uint8Array(b), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } }),
          () => notFound()
        )
      }
      const edit = parseEdit({ look: u.searchParams.get('look') ?? '', smooth: Number(u.searchParams.get('smooth')), blemish: u.searchParams.get('blemish') === 'true', moles: u.searchParams.get('moles') === 'true' }, editor.looks)
      const t = templatesById.get(what ?? '')
      if (!id || !SAFE_SEGMENT.test(id) || !edit || (!t && what !== 'photo')) return notFound()
      const shot = (n: number) => join(sessionsDir, id, 'captures', `${String(n).padStart(2, '0')}.jpg`)
      const size = Math.min(1400, Math.max(220, Number(u.searchParams.get('size')) || 220))
      const made = t
        ? editor.previewFrame(t, t.photos.map((_, i) => shot(i + 1)), edit, 1100)
        : u.searchParams.get('crop') === 'face'
          ? editor.previewFace(shot(1), edit, size)
          : editor.previewPhoto(shot(1), edit, size)
      return made.then(
        (b) => new Response(new Uint8Array(b), { headers: { 'content-type': 'image/jpeg' } }),
        (e: unknown) => {
          logger.log('error', 'edit.preview_failed', { error: String(e) })
          return notFound()
        }
      )
    }
    const [sessionId, file] = parts
    if (!sessionId || !file || !SAFE_SEGMENT.test(sessionId) || !SAFE_FILE.test(file)) return notFound()
    let p: string
    if (u.host === 'capture') p = resolve(sessionsDir, sessionId, 'captures', file)
    else if (u.host === 'print') p = resolve(sessionsDir, sessionId, file)
    else return notFound()
    if (!p.startsWith(sessionsDir + sep)) return notFound()
    return net.fetch(pathToFileURL(p).toString())
  })

  if (config.camera.driver === 'webcam' && process.platform === 'darwin') {
    await systemPreferences.askForMediaAccess('camera')
  }
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'))

  const win = new BrowserWindow({
    width: config.window.width,
    height: config.window.height,
    fullscreen: config.window.fullscreen,
    kiosk: config.window.kiosk, // UI-1
    alwaysOnTop: config.window.alwaysOnTop === true, // DEC-062
    backgroundColor: '#111111',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  win.webContents.on('context-menu', (e) => e.preventDefault()) // UI-1: no right-click
  // tells a closed window, a crashed page and a frozen page apart afterwards (ISS-008)
  win.on('close', () => logger.log('info', 'window.closed'))
  // DEC-057: the hidden window must not keep the program open
  win.on('closed', () => {
    if (meshWin && !meshWin.isDestroyed()) meshWin.destroy()
  })
  win.webContents.on('render-process-gone', (_e, d) => logger.log('error', 'window.crashed', { reason: d.reason, exitCode: d.exitCode }))
  win.on('unresponsive', () => logger.log('error', 'window.frozen'))
  rpc.attach(win.webContents)

  ipcMain.handle('app:mode', () => config.mode)
  const loadInto = async (w: BrowserWindow, hash = '') => {
    if (process.env['ELECTRON_RENDERER_URL']) await w.loadURL(process.env['ELECTRON_RENDERER_URL'] + (hash ? `#${hash}` : ''))
    else await w.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
  }
  const load = () => loadInto(win)

  if (studio && book) {
    studio.subscribe((s: StudioState) => {
      if (!win.isDestroyed()) win.webContents.send('studio:state', s)
    })
    ipcMain.handle('studio:get-state', () => studio.state)
    ipcMain.handle('studio:command', (_e, cmd: StudioCommand) => studio.command(cmd))
    const remote = new RemoteServer({
      port: config.studio.port,
      secretFile: sharedPairing(join(dataDir, 'events'), join(dataDir, 'events', config.studio.eventId)),
      webDir: join(__dirname, '../renderer'),
      devUrl: process.env['ELECTRON_RENDERER_URL'],
      studio,
      templatePreview: (id) => templatesById.get(id)?.previewPath ?? null,
      logger
    })
    const eventDir = join(dataDir, 'events', config.studio.eventId)
    const share = new Share({
      ...config.studio.share,
      get eventName() {
        return config.studio.eventName
      },
      stateFile: join(eventDir, 'share.json'),
      studio,
      edited: (path, e, max) => editor.photo(path, e, max),
      logger
    })
    const ownCamera = config.studio.camera === 'builtin'
    if (process.platform === 'win32' && (ownCamera || config.studio.digicamExe !== '')) {
      // the camera part is told to save here, so a new event needs no hand-made folder.
      // With another camera program a missing folder stays an alert: it may be a typing mistake.
      try {
        mkdirSync(config.studio.inputDir, { recursive: true })
      } catch (e) {
        logger.log('error', 'studio.folder_create_failed', { dir: config.studio.inputDir, error: String(e) })
      }
    }
    const tether = ownCamera
      ? new BuiltinTether({ exe: cameraExe, folder: resolve(config.studio.inputDir), logger })
      : new Tether({ exe: process.platform === 'win32' ? config.studio.digicamExe : '', folder: config.studio.inputDir, logger })
    ipcMain.handle('studio:camera', () => tether.info)
    ipcMain.handle('studio:camera-set', (_e, key: ExposureKey, value: string) => tether.setExposure(key, value))
    ipcMain.handle('studio:camera-shoot', () => tether.shoot())
    ipcMain.handle('studio:printer', () => windowsPrinter?.info() ?? { name: null, printers: [], error: 'ตั้งไว้ให้พิมพ์ลงไฟล์ (printer.driver)', forms: { '4x6': null, '2x6': null, a3: null } })
    ipcMain.handle('studio:printer-choose', async (_e, name: string | null) => {
      windowsPrinter?.choose(name)
      if (name) await windowsPrinter?.autoAll()
      await studio.printerChanged()
      return windowsPrinter?.info()
    })
    const answer = (p: Promise<void> | undefined) => p?.then(() => null, (e: unknown) => (e instanceof Error ? e.message : String(e))) ?? null
    ipcMain.handle('studio:printer-auto', (_e, size: '4x6' | '2x6') => answer(windowsPrinter?.auto(size)))
    ipcMain.handle('studio:printer-setup', (_e, size: PrintSize) => answer(windowsPrinter?.setup(size, win.getNativeWindowHandle().readBigUInt64LE().toString())))
    ipcMain.handle('studio:printer-test', (_e, size: PrintSize) => answer(windowsPrinter?.test(size)))
    ipcMain.handle('studio:switches', () => switches.info)
    ipcMain.handle('studio:switch-set', (_e, channel: number, action: SwitchAction) => switches.command(channel, action))
    ipcMain.handle('studio:share', () => share.info)
    ipcMain.handle('studio:set-hidden', (_e, queue: number, hidden: boolean) => share.setHidden(queue, hidden))
    ipcMain.handle('studio:save-sign', async () => {
      if (!share.link) return
      const file = join(eventDir, 'qr-sign-4x6.jpg')
      await writeFile(file, await renderSign(config.studio.eventName, share.link))
      shell.showItemInFolder(file)
    })
    ipcMain.handle('studio:events', () => book.list())
    ipcMain.handle('studio:event-folder', () => shell.openPath(resolve(config.studio.inputDir)).then(() => undefined))
    ipcMain.handle('studio:event-rename', (_e, name: string) => {
      try {
        config.studio.eventName = book.rename(name)
      } catch (e) {
        return e instanceof Error ? e.message : String(e)
      }
      studio.renamed()
      share.wake()
      return null
    })
    /** Everything of an event (queues, guest link, camera folder) belongs together, so the program starts again with the other one. */
    const leaveEvent = (sure: boolean, choose: () => void): EventSwitch => {
      const { jobs } = studio.state
      const busy = jobs.find((j) => j.status === 'printing' || j.status === 'composing')
      if (busy) return { ok: false, error: `กำลังพิมพ์คิว ${formatQueue(busy.queue)} รอให้เสร็จก่อน` }
      const waiting = jobs.filter((j) => j.status === 'waiting').length
      const online = share.info.pending
      if (!sure && (waiting || online)) {
        const what = [waiting && `รูปที่สั่งพิมพ์แล้วแต่ยังไม่ได้พิมพ์ ${waiting} รายการ`, online && `รูปที่ยังไม่ขึ้นเว็บ ${online} คิว`].filter(Boolean).join(' และ ')
        return { ok: false, ask: `งานนี้ยังมี ${what} จะทำต่อเมื่อเปิดงานนี้อีกครั้ง` }
      }
      try {
        choose()
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
      // electron-vite's page server ends with the program, so in development it is opened by hand
      if (app.isPackaged) app.relaunch()
      setTimeout(() => app.quit(), 300) // the answer reaches the page first
      return { ok: true }
    }
    ipcMain.handle('studio:event-create', (_e, name: string, sameSettings: boolean, sure: boolean) =>
      leaveEvent(sure, () => void book.create(name, sameSettings ? { frames: studio.state.frames, edit: studio.state.edit } : undefined))
    )
    ipcMain.handle('studio:event-open', (_e, id: string, sure: boolean) => leaveEvent(sure, () => book.open(id)))
    ipcMain.handle('studio:remote', () => remote.info)
    ipcMain.handle('studio:reset-pairing', () => remote.resetPairing())
    app.on('before-quit', () => {
      studio.stop()
      remote.stop()
      share.stop()
      tether.stop()
    })
    await remote.start()
    await load()
    studio.start()
    share.wake()
    tether.start()
    return
  }

  if (newspaperMode) {
    // the small pages the customer chooses from, with holes for the live view (made again at every start: {date})
    for (const e of await writePreviews(loaded.templates, join(dataDir, 'newspaper-previews'), new Date())) logger.log('error', 'newspaper.preview_failed', e)
  }
  const payment = createPayment()
  const machine = createMachine(payment)
  lightsOff = () => machine.lightsOff()
  if (builtin ?? digicam) {
    machine.setLiveViewLook(lookStore.shown, lookStore.simulate)
    onLook = (l, on) => machine.setLiveViewLook(l, on)
  }
  // DEC-036: an event shows the live view to the guests on a second screen (HDMI); the notebook only controls.
  // The camera then lives in the guest window (webcam frames, clips). No second screen = the notebook shows it.
  const guest = config.mode === 'event' ? openGuestWindow() : null
  if (guest) rpc.attach(guest.webContents)
  const push = (s: Snapshot) => {
    for (const w of [win, guest]) if (w && !w.isDestroyed()) w.webContents.send('booth:snapshot', s)
  }
  if (config.mode === 'event') {
    ipcMain.handle('event:info', () => ({ ...boothShare.event, guestScreen: guest !== null, rounds: boothShare.recentRounds(), testShot: latestTestShot() !== null }))
    // DEC-046: the editing of every photo of this event
    ipcMain.handle('event:set-edit', (_e, x: unknown) => {
      const edit = parseEdit(x, editor.looks)
      if (!edit) return 'ค่าแต่งรูปไม่ถูกต้อง'
      boothShare.setEventEdit(edit)
      machine.eventEditChanged()
      return null
    })
    ipcMain.handle('event:rename', (_e, name: string) => boothShare.renameEvent(String(name)))
    ipcMain.handle('event:new', (_e, name: string) => boothShare.newEvent(String(name)))
    ipcMain.handle('event:hide', (_e, id: string, hidden: boolean) => boothShare.setHidden(String(id), hidden === true))
  }
  // DEC-039: Shutter / F / ISO / WB of the DSLR from the notebook; null = no DSLR (webcam or mock).
  // DEC-055: also from the kiosk's settings window ("Camera Settings" of the old program)
  if (config.mode === 'event' || config.mode === 'kiosk' || config.mode === 'newspaper') {
    const dslr = builtin ?? digicam
    ipcMain.handle('event:camera', async (): Promise<CameraSettingsInfo | null> => {
      if (!dslr?.settings) return null
      try {
        const r = (await cameraSettings(dslr))!
        return { settings: r.values, mode: r.mode, ...(restored && Date.now() - restored.at < 5 * 60_000 ? { restored: restored.text } : {}) }
      } catch (e) {
        return { settings: {}, error: e instanceof Error ? e.message : String(e) }
      }
    })
    // DEC-042/043: a real photo to set the lights by — not part of a round, not printed, not online
    let testing = false
    const testShot = async (): Promise<TestShot | string> => {
      const dir = join(dataDir, 'test-shots')
      mkdirSync(dir, { recursive: true })
      for (const old of readdirSync(dir).sort().slice(0, -4)) rmSync(join(dir, old), { force: true })
      const file = join(dir, `test-${Date.now()}.jpg`)
      // read before the shot: right after it the camera may report a stale value, or none, for a moment
      const s = await cameraSettings(dslr!).catch(() => null)
      const set = { ...knownSettings }
      await dslrCamera!.prepare?.().catch(() => undefined)
      await dslrCamera!.capture(file)
      const exif = readExif(file)
      const faces = await loadImage(file)
        .then((img) => findFaces(faceExe, img))
        .catch(() => [])
      const r = await lightReport(file, faces)
      noteShot(exif, set)
      const need = stopsNeeded(r.faceMean ?? r.mean, r.faceMean !== undefined ? FACE_TARGET : MEAN_TARGET)
      const advice =
        s && Math.abs(need) > CLOSE_ENOUGH_STOPS
          ? advise(withKnown(s.values), need, { t: exif.exposureTime, f: exif.fNumber, iso: exif.iso })
          : null
      const shot = { shutter: exif.exposureTime ? shutterText(exif.exposureTime) : undefined, f: exif.fNumber, iso: exif.iso }
      const mismatch = mismatches(exif, set)
      logger.log('info', 'camera.test_shot', { ...r, need, advice, shot, set, mismatch })
      if (isoIgnored) mismatch.push('กล้องไม่รับ ISO จากโปรแกรม — ตั้ง ISO ที่ตัวกล้องแทน (ค่าแนะนำจะไม่เปลี่ยน ISO)')
      await matchIso(dslr!)
      return { url: await previewUrl(file), ...r, settings: set, shot, mismatch, need, advice }
    }
    // right after a shot the camera reports no values for a moment (seen on a D7100): try again a little later
    const setAfterShot = async (k: string, v: string): Promise<void> => {
      for (let i = 1; ; i++) {
        try {
          await dslr!.setSetting!(k, v)
          cameraMemory.remember(k, v)
          logger.log('info', 'camera.exposure_set', { key: k, value: v, by: 'auto' })
          return
        } catch (e) {
          if (i >= 4) throw e
          await new Promise((r) => setTimeout(r, 1000))
          await cameraSettings(dslr!).catch(() => null)
        }
      }
    }
    const guarded = async (job: () => Promise<TestShot | string>): Promise<TestShot | string> => {
      if (!dslrCamera || !dslr) return 'ไม่มีกล้อง DSLR'
      if (testing) return 'กำลังถ่ายทดสอบอยู่'
      if (!['Idle', 'ShowQR', 'DeviceError', 'Error'].includes(machine.snapshot.state)) return 'ถ่ายทดสอบได้เมื่อไม่มีรอบที่กำลังถ่าย'
      testing = true
      try {
        return await job()
      } catch (e) {
        return `ถ่ายทดสอบไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}`
      } finally {
        testing = false
      }
    }
    ipcMain.handle('event:test-shot', () => guarded(testShot))
    // DEC-044: the operator's switch "ภาพจำลองแสง"
    ipcMain.handle('event:simulate', (_e, on: unknown) => {
      lookStore.setSimulate(on === true)
      logger.log('info', 'liveview.simulate', { on: lookStore.simulate })
      return lookStore.simulate
    })
    // DEC-043: set what a test shot suggested, then shoot again to check it
    ipcMain.handle('event:apply-advice', (_e, change: unknown) =>
      guarded(async () => {
        if (!change || typeof change !== 'object') return 'ไม่มีค่าแนะนำ'
        for (const [k, v] of Object.entries(change as Record<string, unknown>)) {
          if (!CAMERA_SETTINGS.includes(k as CameraSettingKey) || typeof v !== 'string') return 'ตั้งค่านี้ไม่ได้'
          await setAfterShot(k, v)
        }
        await new Promise((r) => setTimeout(r, 1200))
        return testShot()
      })
    )
    // DEC-043: test shot → set the advice → test shot …, until the face (or the picture) is right; at most 4 photos
    ipcMain.handle('event:auto-exposure', () =>
      guarded(async () => {
        let last: TestShot | string = 'ไม่ได้ถ่าย'
        for (let i = 1; i <= 4; i++) {
          last = await testShot()
          if (typeof last === 'string') return last
          last.tries = i
          if (i === 4) return last
          if (Math.abs(last.need) <= CLOSE_ENOUGH_STOPS || !last.advice || !Object.keys(last.advice.change).length) return last
          for (const [k, v] of Object.entries(last.advice.change)) await setAfterShot(k, v)
          await new Promise((r) => setTimeout(r, 1200))
          await cameraSettings(dslr!).catch(() => null)
        }
        return last
      })
    )
    // diagnostics: a camera setting by PTP code (only the built-in camera program)
    ipcMain.handle('event:camera-prop', (_e, code: unknown, value: unknown) =>
      builtin && typeof code === 'number' ? builtin.prop(code, typeof value === 'number' ? value : undefined).catch((e: unknown) => String(e)) : null
    )
    // diagnostics: mean brightness 0–255 of the live view as the camera sends it (before any brightening)
    ipcMain.handle('event:live-mean', async () => (dslr ? meanBrightness(await liveFrame()).catch(() => null) : null))
    ipcMain.handle('event:camera-set', async (_e, key: unknown, value: unknown): Promise<string | null> => {
      if (!dslr?.setSetting || !CAMERA_SETTINGS.includes(key as CameraSettingKey) || typeof value !== 'string') return 'ตั้งค่านี้ไม่ได้'
      if (machine.snapshot.state === 'Countdown' || machine.snapshot.state === 'Shooting') return 'รอถ่ายรูปนี้เสร็จก่อน'
      try {
        await dslr.setSetting(key as string, value)
        cameraMemory.remember(key as string, value)
        logger.log('info', 'camera.exposure_set', { key, value })
        // the camera takes a moment; the screen reads again in a few seconds anyway
        setTimeout(() => void cameraSettings(dslr).catch(() => undefined), 500)
        return null
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e)
        logger.log('warn', 'camera.exposure_failed', { key, value, why })
        return `กล้องไม่รับค่านี้: ${why}`
      }
    })
  }
  if (config.mode === 'event') {
    ipcMain.handle('event:sign', async () => {
      const ev = boothShare.event
      if (!ev?.link) return 'ยังไม่ได้ตั้งเว็บรับรูป (share.baseUrl / studio.share.baseUrl)'
      const dir = join(app.getPath('pictures'), 'Photobooth')
      mkdirSync(dir, { recursive: true })
      const file = join(dir, `qr-sign-${ev.code}.jpg`)
      await writeFile(file, await renderSign(ev.name, ev.link, ALL_PHOTOS_LINES))
      shell.showItemInFolder(file)
      return null
    })
  }
  machine.subscribe(push)
  if (config.mode === 'kiosk' || config.mode === 'newspaper') kioskStaff(win, machine, loadInto)
  ipcMain.handle('booth:get-snapshot', () => machine.snapshot)
  ipcMain.on('booth:event', (_e, ev: UiEvent) => machine.dispatch(ev))
  // DEC-035: the live view of one countdown; a retake writes the same file again
  ipcMain.handle('booth:clip', async (_e, shot: unknown, data: unknown) => {
    const dir = machine.sessionDir
    if (!motionOn || !dir || !Number.isInteger(shot) || (shot as number) < 1 || (shot as number) > 20) return
    if (!(data instanceof ArrayBuffer) || data.byteLength > 50 * 1024 * 1024) return
    try {
      mkdirSync(join(dir, 'clips'), { recursive: true })
      await writeFile(join(dir, 'clips', `${String(shot).padStart(2, '0')}.webm`), Buffer.from(data))
    } catch (e) {
      logger.log('warn', 'capture.clip_save_failed', { shot, error: String(e) })
    }
  })

  await load()
  if (guest) await loadInto(guest, config.event.guestTouch ? 'guest-touch' : 'guest')
  if (cameraProgram) {
    cameraProgram.start()
    app.on('before-quit', () => cameraProgram.stop())
  }
  if (digicam?.opts.program) {
    digicam.watch()
    app.on('before-quit', () => digicam.stop())
  }
  await machine.start()
  // DEC-048: put back the Shutter / F / ISO / WB of last time once the camera answers
  const settable = builtin ?? digicam
  if (settable) void restoreCamera(settable)
  else cameraMemory.startLearning()
  // DEC-036: the guests frame themselves on the live view before a round starts; the DSLR closes it after shooting
  if (config.mode === 'event' && digicam) {
    let last = 0
    const show = () => {
      if (Date.now() - last < 3000) return
      last = Date.now()
      void digicam.showLiveView()
    }
    show()
    machine.subscribe((s) => {
      if (s.state === 'Idle' || s.state === 'Instruction' || s.state === 'Review' || s.state === 'ShowQR') show()
      if (s.state === 'Idle') void matchIso(digicam)
    })
    setInterval(() => machine.snapshot.state === 'Idle' && show(), 20_000) // the camera was off or replugged
  }

  // ADM-4 / DEC-026: only a booth that takes real money reports; it has the server address and key already
  if ((config.mode === 'kiosk' || config.mode === 'newspaper') && config.payment.provider === 'server') {
    const ready = (p: Promise<{ ready: boolean; error?: string }>, name: string) => p.then((s) => (s.ready ? null : `${name}ไม่พร้อม: ${s.error ?? 'ไม่ทราบสาเหตุ'}`))
    const stats = new MachineStats(app.getPath('pictures')) // where the photos go
    const reporter = new Reporter({
      ...config.payment.server,
      version: app.getVersion(),
      state: () => machine.snapshot.state,
      checks: {
        ...(builtin ? { CAMERA: async () => builtin.problem } : {}),
        ...(digicam?.opts.program ? { CAMERA: async () => digicam.problem } : {}),
        PRINTER: () => ready(printer.status(), 'ปริ้นเตอร์'),
        PAYMENT: () => ready(payment.health(), 'ระบบชำระเงิน'),
        DISK: () => stats.diskProblem()
      },
      metrics: () => stats.read(),
      logger
    })
    logger.onPaidFailure = (text) => reporter.incident(text)
    reporter.start()
    let told = false
    app.on('before-quit', (e) => {
      if (told) return
      told = true
      e.preventDefault()
      void reporter.close().finally(() => app.quit())
    })
    win.on('session-end', () => void reporter.close()) // Windows is shutting down
  }
}

/**
 * DEC-055: a right click with the mouse (touch never opens it) gives staff settings, print again and close,
 * like the old booth program. Settings are written to local.json and used after a restart; pictures change at once.
 */
function kioskStaff(win: BrowserWindow, machine: BoothMachine, loadInto: (w: BrowserWindow, hash?: string) => Promise<void>): void {
  let settingsWin: BrowserWindow | null = null
  const openSettings = (tab: string) => {
    if (settingsWin && !settingsWin.isDestroyed()) {
      settingsWin.webContents.send('settings:tab', tab)
      settingsWin.focus()
      return
    }
    settingsWin = new BrowserWindow({
      parent: win,
      width: 820,
      height: 720,
      title: 'ตั้งค่า',
      alwaysOnTop: true,
      autoHideMenuBar: true,
      backgroundColor: '#f4f1ea',
      webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
    })
    settingsWin.setAlwaysOnTop(true, 'screen-saver') // DEC-062: above a booth window that is always in front
    settingsWin.on('closed', () => (settingsWin = null))
    void loadInto(settingsWin, `settings/${tab}`)
  }
  const free = () => ['Idle', 'DeviceError', 'Error'].includes(machine.snapshot.state)
  const quitAsked = async () => {
    const busy = !free()
    const r = await dialog.showMessageBox(win, {
      type: busy ? 'warning' : 'question',
      buttons: ['ปิดโปรแกรม', 'ยกเลิก'],
      defaultId: 1,
      cancelId: 1,
      message: busy ? 'มีลูกค้ากำลังใช้ตู้อยู่ ปิดโปรแกรมตอนนี้ลูกค้าจะไม่ได้รูป' : 'ปิดโปรแกรมตู้?'
    })
    if (r.response === 0) {
      logger.log('info', 'kiosk.quit_by_staff', { state: machine.snapshot.state })
      app.quit()
    }
  }
  ipcMain.on('kiosk:menu', () => {
    Menu.buildFromTemplate([
      { label: 'ตั้งค่า', click: () => openSettings('general') },
      { label: 'พิมพ์รูปซ้ำ', click: () => openSettings('reprint') },
      { type: 'separator' },
      { label: 'ปิดโปรแกรม', click: () => void quitAsked() }
    ]).popup({ window: win })
  })
  const pushGraphics = () => {
    if (!win.isDestroyed()) win.webContents.send('kiosk:graphics', graphics.info())
  }
  ipcMain.handle('kiosk:graphics', () => graphics.info())

  const owner = () => (settingsWin && !settingsWin.isDestroyed() ? settingsWin : win)
  const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
  const current = (): BoothConfig => {
    try {
      return loadConfig(join(configDir, 'default.json'), localConfigPath)
    } catch {
      return config
    }
  }
  ipcMain.handle('settings:get', (): KioskSettings => {
    const c = current()
    return {
      // DEC-058: a newspaper booth shows and changes its own price per A3 sheet
      prices: newspaperMode ? c.newspaper.prices : c.prices,
      countdownSec: c.capture.countdownSec,
      maxRetakes: c.capture.maxRetakes,
      reviewSec: c.timeoutsSec.review,
      qrExpirySec: c.payment.qrExpirySec,
      motion: c.motion.enabled,
      cameraRotation: c.camera.rotation as 0 | 90 | 180 | 270,
      edit: { smooth: c.edit.smooth, blemish: c.edit.blemish, customerChooses: c.edit.boothStep, ...c.edit.beauty },
      relay: {
        driver: c.relay.driver,
        port: c.relay.serial.port,
        shootLights: c.relay.channels.shootLights,
        cameraPower: c.relay.channels.cameraPower,
        printerPower: c.relay.channels.printerPower,
        cabinetLight: c.relay.channels.cabinetLight,
        everyRounds: c.camera.powerCycle.everyRounds
      },
      screen: { fullscreen: c.window.fullscreen, alwaysOnTop: c.window.alwaysOnTop === true }
    }
  })
  ipcMain.handle('settings:save', (_e, s: KioskSettings): string | null => {
    const n = (v: unknown) => (typeof v === 'number' ? v : Number(v))
    const ch = s.relay
    const used = new Set([...ch.shootLights.map(n), n(ch.cameraPower), n(ch.printerPower), n(ch.cabinetLight)].filter((x) => x > 0))
    if (used.size !== [...ch.shootLights, ch.cameraPower, ch.printerPower, ch.cabinetLight].map(n).filter((x) => x > 0).length) return 'ใช้ช่องรีเลย์ซ้ำกัน หนึ่งช่องต่ออุปกรณ์ได้อย่างเดียว'
    const names: Record<string, { name: string }> = {}
    ch.shootLights.forEach((c, i) => (names[String(n(c))] = { name: `ไฟถ่ายรูป ${i + 1}` }))
    if (n(ch.cameraPower) > 0) names[String(n(ch.cameraPower))] = { name: 'ไฟเลี้ยงกล้อง' }
    if (n(ch.printerPower) > 0) names[String(n(ch.printerPower))] = { name: 'ปริ้นเตอร์' }
    if (n(ch.cabinetLight) > 0) names[String(n(ch.cabinetLight))] = { name: 'ไฟตู้' }
    const c = current()
    // the old "someone is using it" / "paid" lights must not switch a channel that now has another job
    const free = (k: 'sessionActive' | 'paid') => (used.has(c.relay.channels[k]) ? 0 : c.relay.channels[k])
    const error = patchLocalConfig(localConfigPath, JSON.parse(readFileSync(join(configDir, 'default.json'), 'utf8')) as BoothConfig, {
      ...(newspaperMode ? { newspaper: { prices: Object.fromEntries(Object.entries(s.prices).map(([k, v]) => [k, n(v)])) } } : { prices: Object.fromEntries(Object.entries(s.prices).map(([k, v]) => [k, n(v)])) }),
      capture: { countdownSec: n(s.countdownSec), maxRetakes: n(s.maxRetakes) },
      timeoutsSec: { review: n(s.reviewSec) },
      payment: { qrExpirySec: n(s.qrExpirySec) },
      motion: { enabled: s.motion === true },
      edit: {
        smooth: n(s.edit.smooth),
        blemish: s.edit.blemish === true,
        boothStep: s.edit.customerChooses === true,
        beauty: { slim: n(s.edit.slim), eyes: n(s.edit.eyes), makeup: n(s.edit.makeup), tone: n(s.edit.tone) }
      },
      camera: { powerCycle: { everyRounds: n(ch.everyRounds) }, ...(isRotation(n(s.cameraRotation)) ? { rotation: n(s.cameraRotation) } : {}) },
      window: { fullscreen: s.screen.fullscreen === true, alwaysOnTop: s.screen.alwaysOnTop === true },
      relay: {
        driver: ch.driver,
        serial: { port: String(ch.port) },
        switches: names,
        channels: { shootLights: ch.shootLights.map(n), cameraPower: n(ch.cameraPower), printerPower: n(ch.printerPower), cabinetLight: n(ch.cabinetLight), sessionActive: free('sessionActive'), paid: free('paid') }
      }
    })
    if (error) return error
    logger.log('info', 'kiosk.settings_saved', {})
    // DEC-056: the retouching counts from the next round, without a restart
    config.edit.smooth = n(s.edit.smooth)
    config.edit.blemish = s.edit.blemish === true
    config.edit.boothStep = s.edit.customerChooses === true
    config.edit.beauty = { slim: n(s.edit.slim), eyes: n(s.edit.eyes), makeup: n(s.edit.makeup), tone: n(s.edit.tone) }
    editor.setBeauty(config.edit.beauty)
    machine.eventEditChanged()
    // CHG-071: the live view turns at once
    const rot = n(s.cameraRotation)
    if (isRotation(rot) && rot !== config.camera.rotation) {
      config.camera.rotation = rot
      machine.cameraRotationChanged(rot)
    }
    // DEC-062: full screen and always in front change at once
    config.window.fullscreen = s.screen.fullscreen === true
    config.window.alwaysOnTop = s.screen.alwaysOnTop === true
    if (!win.isDestroyed()) {
      win.setAlwaysOnTop(config.window.alwaysOnTop, 'screen-saver')
      win.setFullScreen(config.window.fullscreen)
    }
    return null
  })
  ipcMain.handle('settings:restart', () => {
    if (!free()) return 'รอให้ลูกค้าใช้ตู้เสร็จก่อน'
    app.relaunch()
    app.quit()
    return null
  })
  ipcMain.handle('settings:graphics', () => graphics.info())
  ipcMain.handle('settings:graphic-pick', async (_e, key: GraphicKey) => {
    const r = await dialog.showOpenDialog(owner(), { title: 'เลือกภาพ 1920×1080', properties: ['openFile'], filters: [{ name: 'ภาพ', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })
    if (r.canceled || !r.filePaths[0]) return null
    try {
      graphics.set(key, r.filePaths[0])
      pushGraphics()
      return null
    } catch (e) {
      return errorText(e)
    }
  })
  ipcMain.handle('settings:graphic-folder', async () => {
    const r = await dialog.showOpenDialog(owner(), { title: 'เลือกโฟลเดอร์ที่มีภาพ 1.png ถึง 7.png', properties: ['openDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    try {
      graphics.setFromFolder(r.filePaths[0])
      pushGraphics()
      return null
    } catch (e) {
      return errorText(e)
    }
  })
  ipcMain.handle('settings:graphic-clear', (_e, key: GraphicKey) => {
    if (!GRAPHIC_KEYS.includes(key)) return
    graphics.clear(key)
    pushGraphics()
  })
  const noPrinter = { name: null, printers: [], error: 'ตั้งไว้ให้พิมพ์ลงไฟล์ (printer.driver)', forms: { '4x6': null, '2x6': null, a3: null } }
  const answer = (p: Promise<void> | undefined) => p?.then(() => null, errorText) ?? null
  ipcMain.handle('settings:printer', () => windowsPrinter?.info() ?? noPrinter)
  ipcMain.handle('settings:printer-choose', async (_e, name: string | null) => {
    windowsPrinter?.choose(name)
    if (name) await windowsPrinter?.autoAll()
    return windowsPrinter?.info() ?? noPrinter
  })
  ipcMain.handle('settings:printer-auto', (_e, size: '4x6' | '2x6') => answer(windowsPrinter?.auto(size)))
  ipcMain.handle('settings:printer-setup', (_e, size: PrintSize) => answer(windowsPrinter?.setup(size, owner().getNativeWindowHandle().readBigUInt64LE().toString())))
  ipcMain.handle('settings:printer-test', (_e, size: PrintSize) => answer(windowsPrinter?.test(size)))
  ipcMain.handle('settings:switches', () => switches.info)
  ipcMain.handle('settings:switch-set', (_e, channel: number, action: SwitchAction) => switches.command(channel, action))
  ipcMain.handle('settings:ports', () => serialPorts())
  ipcMain.handle('settings:prints', () => recentPrints(sessionsDir))
  ipcMain.handle('settings:reprint', async (_e, sessionId: string, file: string, copies: number): Promise<string | null> => {
    if (!SAFE_SEGMENT.test(String(sessionId)) || !SAFE_FILE.test(String(file))) return 'ไม่พบไฟล์'
    const m = /-print(2x6|4x6|a3)\.jpg$/.exec(file)
    const path = resolve(sessionsDir, sessionId, file)
    if (!m || !path.startsWith(sessionsDir + sep) || !existsSync(path)) return 'ไม่พบไฟล์'
    if (!free()) return 'พิมพ์ซ้ำได้เมื่อไม่มีลูกค้ากำลังใช้ตู้'
    const n = Math.min(10, Math.max(1, Math.round(Number(copies)) || 1))
    logger.log('info', 'kiosk.reprint', { sessionId, file, copies: n })
    try {
      await printer.print(path, n, { size: m[1] as PrintSize })
      return null
    } catch (e) {
      return errorText(e)
    }
  })
}

app.on('window-all-closed', () => {
  logger.log('info', 'app.windows_closed')
  app.quit()
})
// ISS: a closing program once stayed open without windows — these show how far it got
app.on('before-quit', () => logger.log('info', 'app.before_quit'))
// a reset that was cut short would leave the camera or the lights without power; DEC-054: the photo lights go off
let lightsOff: (() => Promise<void>) | null = null
app.on('will-quit', (e) => {
  const off = lightsOff
  logger.log('info', 'app.will_quit', { lightsOff: off !== null, switchesBusy: switches.busy })
  if (!off && !switches.busy) return
  lightsOff = null
  e.preventDefault()
  const done = (off ? off() : Promise.resolve()).catch(() => undefined).then(() => switches.close())
  // a switch that does not answer must not keep the program open
  void Promise.race([done, new Promise((r) => setTimeout(r, 5000))]).finally(() => {
    logger.log('info', 'app.lights_off_done')
    // ISS: after a close from outside (Browser.close) a second app.quit() here did nothing and the program
    // stayed open without windows; every before-quit / will-quit step has run by now, so leave directly
    app.exit(0)
  })
})
process.on('uncaughtException', (e) => logger.log('error', 'uncaught', { error: String(e), stack: e.stack }))
process.on('unhandledRejection', (e) => logger.log('error', 'unhandled_rejection', { error: String(e) }))

main().catch((e) => {
  logger.log('error', 'app.start_failed', { error: String(e) })
  app.exit(1)
})
