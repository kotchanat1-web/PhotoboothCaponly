/**
 * DEC-051: where a photo of `aspect` (width ÷ height) is cut from a frame w × h — the frame fills the slot, centred,
 * the same way the print is made (coverRect).
 */
export function keptPart(w: number, h: number, aspect: number): { x: number; y: number; w: number; h: number } {
  if (w / h > aspect) {
    const kw = h * aspect
    return { x: (w - kw) / 2, y: 0, w: kw, h }
  }
  const kh = w / aspect
  return { x: 0, y: (h - kh) / 2, w, h: kh }
}
