/** What canvas getImageData gives: RGBA, 8 bit. */
export interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}

/** Rows of a print-size picture between two pauses. */
export const ROWS = 64

/** Editing a print takes a second or two of pure calculating; camera, iPad and window must be served meanwhile. */
export const pauseForOthers = (): Promise<void> => new Promise((r) => setImmediate(r))
