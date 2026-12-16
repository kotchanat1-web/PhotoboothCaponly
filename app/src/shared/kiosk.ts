import type { Beauty } from './edit'

// DEC-055: kiosk look and the staff settings window (right click → settings / print again / close)

/** One full-screen picture per screen, in the order of the old booth program's settings (file 1.png … 7.png). */
export const GRAPHIC_KEYS = ['home', 'qty', 'payment', 'coupon', 'scan', 'cancel', 'download'] as const
export type GraphicKey = (typeof GRAPHIC_KEYS)[number]

export const GRAPHIC_NAMES: Record<GraphicKey, string> = {
  home: 'หน้าแรก (Home)',
  qty: 'เลือกจำนวน (Quantity select)',
  payment: 'เลือกช่องทางชำระ (Payment select)',
  coupon: 'ใส่รหัสคูปอง (Voucher code)',
  scan: 'สแกน QR ชำระเงิน (Scan to pay)',
  cancel: 'ยืนยันออกจากหน้าชำระเงิน',
  download: 'สแกนรับรูป (Download)'
}

/** booth:// address of each picture; null = the program's own look for that screen */
export type GraphicsInfo = Record<GraphicKey, string | null>

export interface RecentPrint {
  sessionId: string
  file: string
  size: '2x6' | '4x6' | 'a3'
  at: string
}

export interface PortInfo {
  port: string
  name: string
}

/** What the General and Control Board tabs show and change (written to local.json, used at the next start). */
export interface KioskSettings {
  prices: Record<string, number>
  countdownSec: number
  maxRetakes: number
  reviewSec: number
  qrExpirySec: number
  /** DEC-035: video in the frame + moving picture (the old "Create video") */
  motion: boolean
  /** DEC-056: retouching of every kiosk photo (edit.smooth / blemish); customerChooses = edit.boothStep */
  edit: { smooth: number; blemish: boolean; customerChooses: boolean } & Beauty
  relay: {
    driver: 'mock' | 'none' | 'serial' | 'http'
    port: string
    shootLights: number[]
    cameraPower: number
    printerPower: number
    cabinetLight: number
    everyRounds: number
  }
  /** CHG-071: how the camera is mounted (camera.rotation): the live view is turned by this; photos by the camera's own EXIF */
  cameraRotation: 0 | 90 | 180 | 270
  /** DEC-062: the booth window, changed at once */
  screen: { fullscreen: boolean; alwaysOnTop: boolean }
}
