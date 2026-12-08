import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { afterAll, describe, expect, it } from 'vitest'
import { PhotoEditor } from '../src/main/edit/editor'
import type { FaceFinder } from '../src/main/edit/faces'
import { KNEE, overExposure, shoulder, softenHighlights } from '../src/main/edit/highlights'
import type { Face } from '../src/main/edit/retouch'
import { loadLooks } from '../src/main/edit/looks'
import { NO_EDIT } from '../src/shared/edit'

const root = mkdtempSync(join(tmpdir(), 'hl-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const FACE: Face = { x: 0.35, y: 0.25, w: 0.3, h: 0.4 }

/** A photo: grey background, a face of `skin` colour, a white shirt-like patch, a dark corner. */
function photo(skin: [number, number, number]) {
  const c = createCanvas(400, 400)
  const g = c.getContext('2d')
  g.fillStyle = 'rgb(120,120,120)'
  g.fillRect(0, 0, 400, 400)
  g.fillStyle = `rgb(${skin.join(',')})`
  g.fillRect(FACE.x * 400, FACE.y * 400, FACE.w * 400, FACE.h * 400)
  g.fillStyle = 'rgb(30,30,40)'
  g.fillRect(0, 0, 60, 60)
  return c
}
const pixels = (c: ReturnType<typeof photo>) => c.getContext('2d').getImageData(0, 0, c.width, c.height)

describe('DEC-053: burnt faces only', () => {
  it('normal skin, even fair skin, is not touched', () => {
    expect(overExposure(pixels(photo([200, 160, 140])), [FACE])).toBe(0)
    expect(overExposure(pixels(photo([235, 205, 190])), [FACE])).toBe(0)
  })
  it('a face near white is over; fully white is the worst', () => {
    const some = overExposure(pixels(photo([250, 238, 230])), [FACE])
    expect(some).toBeGreaterThan(0.3)
    expect(overExposure(pixels(photo([255, 255, 255])), [FACE])).toBe(1)
  })
  it('no face → nothing to judge (a white wall behind people is not a reason)', () => {
    expect(overExposure(pixels(photo([255, 255, 255])), [])).toBe(0)
  })
  it('a few shiny spots on an otherwise fine face do not count', () => {
    const c = photo([210, 170, 150])
    const g = c.getContext('2d')
    g.fillStyle = 'rgb(255,255,255)'
    g.fillRect(190, 150, 12, 12) // the nose shine
    expect(overExposure(pixels(c), [FACE])).toBe(0)
  })
})

describe('DEC-053: the shoulder', () => {
  it('leaves everything up to the knee as it is, keeps order, and lands white lower', () => {
    const t = shoulder(1)
    for (let v = 0; v <= KNEE; v++) expect(t[v]).toBe(v)
    for (let v = 1; v < 256; v++) expect(t[v]!).toBeGreaterThanOrEqual(t[v - 1]!)
    expect(t[255]).toBe(232)
    expect(shoulder(0)[255]).toBe(255)
    expect(shoulder(0.5)[255]).toBeGreaterThan(240)
  })
  it('scales R, G, B together: the colour of skin stays, dark parts stay', async () => {
    const c = photo([255, 240, 225])
    const p = pixels(c)
    await softenHighlights(p, 1)
    const at = (x: number, y: number) => [...p.data.slice((y * 400 + x) * 4, (y * 400 + x) * 4 + 3)]
    const skin = at(200, 200)
    expect(skin[0]).toBeLessThan(240)
    expect(skin[0]! / skin[2]!).toBeCloseTo(255 / 225, 1)
    expect(at(10, 10)).toEqual([30, 30, 40])
    expect(at(380, 380)).toEqual([120, 120, 120])
  })
})

describe('DEC-053 in the editor', () => {
  const { looks } = loadLooks('none')
  const finder = (faces: Face[]) => ({ of: async () => faces }) as unknown as FaceFinder
  const save = (name: string, c: ReturnType<typeof photo>) => {
    const p = join(root, name)
    writeFileSync(p, c.toBuffer('image/png'))
    return p
  }
  const center = async (src: Buffer | string) => {
    const c = createCanvas(400, 400)
    c.getContext('2d').drawImage(await loadImage(src), 0, 0, 400, 400)
    return [...c.getContext('2d').getImageData(200, 200, 1, 1).data.slice(0, 3)]
  }

  it('on: a burnt face is softened in the photo and in the print, even with no other edit', async () => {
    const path = save('burnt.png', photo([255, 252, 248]))
    const editor = new PhotoEditor(looks, finder([FACE]), { highlights: true })
    const c = await editor.photo(path, NO_EDIT, 9999)
    expect((await center(c.toBuffer('image/png')))[0]).toBeLessThan(240)
    expect(editor.forPrint(NO_EDIT)).toBeDefined()
  })
  it('on: a well exposed face is left exactly as taken', async () => {
    const path = save('fine.png', photo([210, 170, 150]))
    const editor = new PhotoEditor(looks, finder([FACE]), { highlights: true })
    expect(await center((await editor.photo(path, NO_EDIT, 9999)).toBuffer('image/png'))).toEqual([210, 170, 150])
  })
  it('off: nothing changes, prints are not edited at all', async () => {
    const path = save('burnt-off.png', photo([255, 252, 248]))
    const editor = new PhotoEditor(looks, finder([FACE]))
    expect(await center((await editor.photo(path, NO_EDIT, 9999)).toBuffer('image/png'))).toEqual([255, 252, 248])
    expect(editor.forPrint(NO_EDIT)).toBeUndefined()
  })
  it('preview of an edited photo is softened once, not twice', async () => {
    const path = save('twice.png', photo([255, 255, 255]))
    const editor = new PhotoEditor(looks, finder([FACE]), { highlights: true })
    const plain = await center((await editor.preview(path, NO_EDIT)).toBuffer('image/png'))
    const smooth = await center((await editor.preview(path, { look: '', smooth: 30, blemish: false })).toBuffer('image/png'))
    expect(plain[0]).toBe(232)
    expect(Math.abs(smooth[0]! - 232)).toBeLessThanOrEqual(2)
  })
})
