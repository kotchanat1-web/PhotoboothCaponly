// Shared types between main (core) and renderer (UI).
// State names follow PRD v1.2 section 5 (state machine).

import type { LookInfo, PhotoEdit } from './edit'

/** studio = photographer + staff screen (DEC-020, shared/studio.ts); it does not use the booth state machine */
/** newspaper = a kiosk that prints one A3 newspaper page per sheet on an inkjet (DEC-058) */
export type BoothMode = 'kiosk' | 'event' | 'studio' | 'newspaper'

export type StateName =
  | 'Idle'
  | 'CheckDevices'
  | 'DeviceError'
  | 'SelectPayment'
  | 'SelectQty'
  | 'EnterCoupon'
  | 'CreatingCharge'
  | 'WaitPayment'
  | 'ConfirmCancel'
  | 'SelectTemplate'
  | 'Instruction'
  | 'Countdown'
  | 'Shooting'
  | 'RecoverCamera'
  | 'Review'
  | 'SelectFilter'
  | 'Compose'
  | 'Print'
  | 'ShowQR'
  | 'Error'

export interface TemplateInfo {
  id: string
  name: string
  size: '4x6' | '2x6' | 'a3'
  shots: number
  /** booth:// URL of the old system preview.png, if any */
  previewUrl: string | null
  /** DEC-058: a black-and-white page (the live view is shown grey too) */
  mono?: boolean
  /** DEC-058: where each photo lies on the page, as parts of its width and height (photo 1 first); the newspaper
   * page shows the live view there while the customer chooses */
  slots?: { x: number; y: number; w: number; h: number }[]
}

export interface PaymentView {
  provider: string
  chargeId: string
  qty: number
  amount: number
  currency: string
  qrPayload: string
  /** real QR image (data: URL) from the payment server; null for mock */
  qrImage: string | null
  expiresAt: number
}

export interface SessionView {
  sessionId: string
  templateId: string | null
  shotsTotal: number
  /** 1-based index of the current shot */
  shotIndex: number
  /** booth:// URLs of captured shots */
  captures: string[]
  /** booth:// URL of the composed print image (after Compose) */
  printUrl: string | null
  /** number of prints for this session (PRN-4) */
  copies: number
  /** CAM-5: retakes still allowed for the current shot */
  retakesLeft: number
  /** DEC-034: this customer's own page with the pictures; null = no QR */
  shareLink: string | null
  /** DEC-051: width ÷ height of each photo's place in the frame (photo 1 first): the part of the live view that is kept */
  slotAspects?: number[]
}

export interface ErrorView {
  code: string
  message: string
  /** true when the customer already paid — staff must compensate (BR-02 draft) */
  paid: boolean
}

export interface Snapshot {
  state: StateName
  mode: BoothMode
  /** epoch ms when the current state times out, or null */
  deadline: number | null
  prices: Record<string, number>
  currency: string
  templates: TemplateInfo[]
  selectedTemplateId: string | null
  session: SessionView | null
  /** DEC-030: what the customer chose so far, and the looks offered */
  edit: PhotoEdit
  looks: LookInfo[]
  payment: PaymentView | null
  error: ErrorView | null
  liveView: {
    source: 'mock' | 'webcam' | 'digicam'
    mirror: boolean
    /** camera mounting rotation, applied to webcam frames (display + capture) */
    rotation: 0 | 90 | 180 | 270
    webcam: { deviceLabel: string; idealWidth: number; idealHeight: number }
    /** DEC-044: the DSLR live view is shown like the last photo (null = as the camera sends it) */
    look?: LiveLook | null
    /** DEC-044: the operator's switch "ภาพจำลองแสง" */
    simulate?: boolean
  }
  /** true when the payment provider is the mock (shows dev-only "simulate paid") */
  devPayment: boolean
  /** DEC-045: the booth has coupon codes (the coupon button works) */
  couponEnabled: boolean
  /** DEC-045: why the last code was not taken */
  couponError: string | null
  /** DEC-058: seconds the printed newspaper page takes to slide off the screen */
  slideSec?: number
  /** DEC-061: the booth's name (config boothName), the newspaper booth's masthead */
  boothName?: string
}

export type UiEvent =
  | { type: 'TOUCH' }
  | { type: 'ACTIVITY' }
  | { type: 'BACK' }
  | { type: 'CHOOSE_PROMPTPAY' }
  | { type: 'CHOOSE_COUPON' }
  | { type: 'SUBMIT_COUPON'; code: string }
  | { type: 'SELECT_QTY'; qty: number }
  | { type: 'CANCEL_REQUEST' }
  | { type: 'CONFIRM_CANCEL' }
  | { type: 'HIGHLIGHT_TEMPLATE'; id: string }
  | { type: 'SELECT_TEMPLATE'; id: string }
  | { type: 'START_CAPTURE' }
  | { type: 'ACCEPT_SHOT' }
  | { type: 'RETAKE' }
  | { type: 'SET_EDIT'; edit: PhotoEdit }
  | { type: 'ACCEPT_EDIT' }
  | { type: 'FINISH' }
  | { type: 'DEV_SIMULATE_PAID' }
  /** DEC-036, event mode: the operator starts a round with this frame / stops the round */
  | { type: 'START_WITH_TEMPLATE'; id: string }
  | { type: 'CANCEL_SESSION' }

/** DEC-036: event mode — the page every round goes on */
export interface EventInfo {
  code?: string
  name?: string
  /** the address on the printed sign; null = no gallery set */
  link?: string | null
  /** a second screen shows the live view to the guests */
  guestScreen: boolean
  rounds: { id: string; print: string; hidden: boolean; online: boolean }[]
  /** DEC-046: how every photo of this event is edited */
  edit?: PhotoEdit
  /** DEC-046: there is a test shot to preview the editing on */
  testShot?: boolean
}

/** DEC-039: what the operator can set on the DSLR from the event screen */
export const CAMERA_SETTINGS = ['shutterspeed', 'aperture', 'iso', 'whitebalance'] as const
export type CameraSettingKey = (typeof CAMERA_SETTINGS)[number]
/** a key the camera does not let us set right now (e.g. not in M) is left out */
export type CameraSettings = Partial<Record<CameraSettingKey, { value: string; values: string[]; enabled?: boolean }>>
/** what the event screen gets: the settings and the camera's exposure mode (when the camera says it) */
export interface CameraSettingsInfo {
  settings: CameraSettings
  mode?: string
  error?: string
  /** DEC-048: what was set back from last time when the program started (shown for a few minutes) */
  restored?: string
}

/** DEC-042: a test shot for setting the lights: the photo, its mean 0–255, % too bright / too dark, the settings */
/** DEC-044: how to turn a live view frame into what the photo looks like */
export interface LiveLook {
  /** per colour (red, green, blue): value in the live view → value in the photo */
  curves: number[][]
  /** mean brightness 0–255 of the live view frame the curves were made from; frames are first brought to it */
  liveMean: number
}

export interface TestShot {
  url: string
  mean: number
  bright: number
  dark: number
  /** DEC-043: brightness of the biggest face's skin, when a face was found */
  faceMean?: number
  /** what was set */
  settings: Record<string, string>
  /** what the camera really shot with (EXIF) */
  shot: { shutter?: string; f?: number; iso?: number }
  /** settings the photo was not shot with, in words */
  mismatch: string[]
  /** stops of light the photo needs (+ brighter); within ±0.35 = good */
  need: number
  advice: { change: Record<string, string>; stops: number } | null
  /** photos the automatic search took */
  tries?: number
}

/** Requests main sends to the renderer (camera frames come from the live view in the UI). */
export type RpcMethod = 'camera:probe' | 'camera:grab'
