// Photo editing choices (DEC-030, IMG-1, IMG-2): a colour look plus retouching of skin.

export interface PhotoEdit {
  /** id of a look; "" = colours as they were taken */
  look: string
  /** smoother skin: 0 = off … 3 = strong */
  smooth: 0 | 1 | 2 | 3
  /** removes pimples in faces */
  blemish: boolean
}

export interface LookInfo {
  id: string
  name: string
}

export const NO_EDIT: PhotoEdit = { look: '', smooth: 0, blemish: false }
export const isEdited = (e: PhotoEdit): boolean => e.look !== '' || e.smooth > 0 || e.blemish
export const SMOOTH_NAMES = ['ปิด', 'เบา', 'กลาง', 'มาก'] as const

/** What a page sent, made safe: unknown looks are refused, the rest is brought into range. */
export function parseEdit(x: unknown, looks: LookInfo[]): PhotoEdit | null {
  if (x === undefined || x === null) return NO_EDIT
  const e = x as Partial<PhotoEdit>
  const look = e.look ?? ''
  if (typeof look !== 'string' || (look !== '' && !looks.some((l) => l.id === look))) return null
  const smooth = [0, 1, 2, 3].includes(e.smooth as number) ? (e.smooth as PhotoEdit['smooth']) : 0
  return { look, smooth, blemish: e.blemish === true }
}
