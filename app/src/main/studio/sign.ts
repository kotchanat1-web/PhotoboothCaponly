import { createCanvas } from '@napi-rs/canvas'
import qrcode from 'qrcode-generator'

/** QR code as a grid of dark modules. Level Q still reads with a quarter of it dirty or covered. */
export function qrGrid(text: string): boolean[][] {
  const qr = qrcode(0, 'Q')
  qr.addData(text)
  qr.make()
  const n = qr.getModuleCount()
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => qr.isDark(y, x)))
}

/** 4x6 inch sign (600 dpi) for the photo spot: event name, QR code, what to do. */
export async function renderSign(eventName: string, link: string): Promise<Buffer> {
  const W = 2400
  const H = 3600
  const c = createCanvas(W, H)
  const x = c.getContext('2d')
  const font = (size: number, weight = 'bold') => `${weight} ${size}px "Leelawadee UI", "Noto Sans Thai", Thonburi, sans-serif`
  const line = (text: string, y: number, size: number, color = '#2a1516', weight = 'bold') => {
    x.fillStyle = color
    x.font = font(size, weight)
    const width = x.measureText(text).width
    if (width > W - 300) x.font = font(Math.floor((size * (W - 300)) / width), weight) // long event names shrink to fit
    x.fillText(text, W / 2, y)
  }
  x.fillStyle = '#fff'
  x.fillRect(0, 0, W, H)
  x.textAlign = 'center'
  line(eventName, 380, 190, '#8c1219')
  line('สแกนรับรูปของคุณ', 680, 210)

  const grid = qrGrid(link)
  const cell = Math.floor(1640 / grid.length) // whole pixels keep the edges sharp
  const size = cell * grid.length
  const left = (W - size) / 2
  const top = 860
  x.fillStyle = '#000'
  grid.forEach((row, r) => row.forEach((dark, k) => dark && x.fillRect(left + k * cell, top + r * cell, cell, cell)))

  line('แล้วใส่เลขคิวที่ได้จากช่างภาพ', top + size + 300, 150)
  line('ผู้ที่ใส่เลขคิวเดียวกันจะเห็นรูปของคิวนั้นได้', top + size + 520, 92, '#77605f', 'normal')
  line('ไม่ต้องการให้รูปอยู่บนเว็บ แจ้งทีมงานได้เลย', top + size + 660, 92, '#77605f', 'normal')
  return c.encode('jpeg', 95)
}
