// Photo editing choices (DEC-030, IMG-1, IMG-2): a colour look plus retouching of skin.

export interface PhotoEdit {
  /** id of a look; "" = colours as they were taken */
  look: string
  /** smoother skin in percent: 0 = off … 100 = strongest */
  smooth: number
  /** removes pimples in faces */
  blemish: boolean
  /** with blemish: dark moles too (DEC-033) */
  moles?: boolean
}

export interface LookInfo {
  id: string
  name: string
}

/**
 * DEC-057: the shape and colour of faces, one setting of the shop for every photo (not chosen by customers).
 * Each 0 = off … 100 = the most this program does, which is still meant to look natural.
 */
export interface Beauty {
  /** narrower jaw and cheeks */
  slim: number
  /** slightly bigger eyes */
  eyes: number
  /** soft lip colour and blush */
  makeup: number
  /** warmer, livelier skin of the face */
  tone: number
}
export const NO_BEAUTY: Beauty = { slim: 0, eyes: 0, makeup: 0, tone: 0 }
export const BEAUTY_KEYS = ['slim', 'eyes', 'makeup', 'tone'] as const
export const hasBeauty = (b: Beauty): boolean => BEAUTY_KEYS.some((k) => b[k] > 0)
export const isPercent = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100

export const NO_EDIT: PhotoEdit = { look: '', smooth: 0, blemish: false }
export const isEdited = (e: PhotoEdit): boolean => e.look !== '' || e.smooth > 0 || e.blemish
export const isSmooth = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100

/** Version 0.5.0 and older saved steps 0–3; pages only ever send multiples of 5, so 1–3 cannot be percent. */
export const fromSteps = <E extends { smooth: number }>(e: E): E => ({ ...e, smooth: { 1: 30, 2: 70, 3: 100 }[e.smooth] ?? e.smooth })

/** What a page sent, made safe: unknown looks are refused, the rest is brought into range. */
export function parseEdit(x: unknown, looks: LookInfo[]): PhotoEdit | null {
  if (x === undefined || x === null) return NO_EDIT
  const e = x as Partial<PhotoEdit>
  const look = e.look ?? ''
  if (typeof look !== 'string' || (look !== '' && !looks.some((l) => l.id === look))) return null
  const smooth = isSmooth(e.smooth) ? e.smooth : 0
  return { look, smooth, blemish: e.blemish === true, ...(e.blemish === true && e.moles === true ? { moles: true } : {}) }
}
