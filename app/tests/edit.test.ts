import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas'
import { afterAll, describe, expect, it } from 'vitest'
import { composeLargePhotos } from '../src/main/compose'
import { PhotoEditor } from '../src/main/edit/editor'
import { FaceFinder, findFaces } from '../src/main/edit/faces'
import { applyLook, loadLooks, parseCube } from '../src/main/edit/looks'
import { retouch, type Face } from '../src/main/edit/retouch'
import { MemoryLogger } from '../src/main/logger'
import { NO_EDIT, parseEdit } from '../src/shared/edit'
import { fakeTemplate, setup, tick } from './helpers'

const root = mkdtempSync(join(tmpdir(), 'edit-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const rgb = (c: Canvas, x: number, y: number) => [...c.getContext('2d').getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3)]
/** how much neighbouring pixels differ */
function roughness(c: Canvas, x: number, y: number, size: number): number {
  const d = c.getContext('2d').getImageData(x, y, size, size).data
  let sum = 0
  for (let i = 0; i < size * size - 1; i++) sum += Math.abs(d[i * 4]! - d[i * 4 + 4]!)
  return sum / size / size
}

/** Skin with fine grain, an "eye" and a "mouth", two pimples, a dark mole; the rest is a striped blue shirt. */
function drawing(): { c: Canvas; face: Face; pimples: [number, number][]; mole: [number, number] } {
  const c = createCanvas(1200, 1000)
  const g = c.getContext('2d')
  g.fillStyle = 'rgb(60,80,140)'
  g.fillRect(0, 0, 1200, 1000)
  g.fillStyle = 'rgb(90,110,170)'
  for (let x = 0; x < 1200; x += 12) g.fillRect(x, 0, 6, 1000)
  g.fillStyle = 'rgb(222,178,152)'
  g.fillRect(300, 100, 600, 800)
  const img = g.getImageData(300, 100, 600, 800)
  let seed = 1
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647
    for (let k = 0; k < 3; k++) img.data[i + k] = img.data[i + k]! + (seed % 13) - 6
  }
  g.putImageData(img, 300, 100)
  g.fillStyle = 'rgb(30,20,20)'
  g.fillRect(420, 360, 110, 40)
  g.fillStyle = 'rgb(180,70,80)'
  g.fillRect(500, 700, 200, 50)
  const pimples: [number, number][] = [[430, 560], [760, 480]]
  for (const [x, y] of pimples) {
    const r = g.createRadialGradient(x, y, 0, x, y, 17)
    r.addColorStop(0, 'rgba(190,80,70,0.7)')
    r.addColorStop(0.6, 'rgba(195,85,75,0.5)')
    r.addColorStop(1, 'rgba(200,90,80,0)')
    g.fillStyle = r
    g.fillRect(x - 17, y - 17, 34, 34)
  }
  const mole: [number, number] = [700, 620]
  g.fillStyle = 'rgb(70,45,38)'
  g.beginPath()
  g.arc(...mole, 9, 0, 7)
  g.fill()
  return { c, face: { x: 350, y: 280, w: 500, h: 560 }, pimples, mole }
}

describe('retouching (DEC-030)', () => {
  it('removes pimples and leaves eye, mouth, mole and shirt exactly as they were', async () => {
    const { c, face, pimples, mole } = drawing()
    const before = drawing().c
    await retouch(c, [face], { smooth: 0, blemish: true })
    for (const [x, y] of pimples) {
      const [r, gr] = rgb(c, x, y) as [number, number]
      expect(gr).toBeGreaterThan(160) // was ~110
      expect(Math.abs(r - 222)).toBeLessThan(22)
    }
    for (const [x, y] of [[475, 380], [421, 361], [600, 725], [502, 702], mole, [100, 500]] as const) expect(rgb(c, x, y)).toEqual(rgb(before, x, y))
  })

  it('moles go only when asked for; eye and mouth stay even then (DEC-033)', async () => {
    const { c, face, mole } = drawing()
    const before = drawing().c
    await retouch(c, [face], { smooth: 0, blemish: true, moles: true })
    expect(Math.abs(rgb(c, ...mole)[1]! - 178)).toBeLessThan(14) // was 45
    for (const [x, y] of [[475, 380], [421, 361], [600, 725], [502, 702], [100, 500]] as const) expect(rgb(c, x, y)).toEqual(rgb(before, x, y))
  })

  it('a removed pimple leaves no ring and no smooth disc', async () => {
    const { c, face, pimples } = drawing()
    const before = drawing().c
    await retouch(c, [face], { smooth: 0, blemish: true })
    for (const [x, y] of pimples) {
      for (let a = 0; a < 8; a++) for (const r of [6, 12, 17, 22]) expect(Math.abs(rgb(c, x + r * Math.cos(a), y + r * Math.sin(a))[1]! - 178)).toBeLessThan(16)
      expect(roughness(c, x - 8, y - 8, 16)).toBeGreaterThan(roughness(before, 600, 200, 16) * 0.5)
    }
  })

  it('a red patch becomes paler, red lips do not', async () => {
    const { c, face } = drawing()
    const g = c.getContext('2d')
    const glow = g.createRadialGradient(420, 620, 5, 420, 620, 40)
    glow.addColorStop(0, 'rgba(225,140,130,0.6)')
    glow.addColorStop(1, 'rgba(225,140,130,0)')
    g.fillStyle = glow
    g.fillRect(380, 580, 80, 80)
    const redness = () => [...Array(9).keys()].reduce((sum, i) => sum + rgb(c, 416 + (i % 3) * 4, 616 + Math.floor(i / 3) * 4)[0]! - rgb(c, 416 + (i % 3) * 4, 616 + Math.floor(i / 3) * 4)[1]!, 0) / 9
    const was = redness()
    await retouch(c, [face], { smooth: 0, blemish: true })
    expect(redness()).toBeLessThan(was - 5)
    expect(rgb(c, 600, 725)).toEqual(rgb(drawing().c, 600, 725))
  })

  it('smooths skin more with each percentage, not the shirt, and keeps edges', async () => {
    const before = drawing().c
    const rough = [roughness(before, 600, 200, 100)]
    for (const smooth of [10, 30, 70, 100]) {
      const { c, face } = drawing()
      await retouch(c, [face], { smooth, blemish: false })
      rough.push(roughness(c, 600, 200, 100))
      expect(rgb(c, 100, 500)).toEqual(rgb(before, 100, 500))
      expect(rgb(c, 475, 380)).toEqual(rgb(before, 475, 380))
      expect(Math.abs(rgb(c, 475, 356)[1]! - 178)).toBeLessThan(14) // skin right above the eye did not turn dark
    }
    expect(rough).toEqual([...rough].sort((a, b) => b - a))
    expect(rough[1]).toBeLessThan(rough[0]! * 0.95)
    expect(rough[2]).toBeLessThan(rough[0]! * 0.75)
    expect(rough[4]).toBeLessThan(rough[0]! * 0.4)
  })

  it('works without faces, with faces partly outside and on tiny pictures', async () => {
    for (const [w, h] of [[1, 1], [3, 40], [200, 120]] as const) {
      const c = createCanvas(w, h)
      await retouch(c, [{ x: -50, y: -20, w: 90, h: 120 }], { smooth: 100, blemish: true })
      await retouch(c, [], { smooth: 5, blemish: true })
    }
  })
})

describe('looks (IMG-2)', () => {
  const { looks } = loadLooks(join(root, 'none'))
  const through = async (id: string, color: [number, number, number]) => {
    const data = new Uint8ClampedArray([...color, 255])
    await applyLook({ data, width: 1, height: 1 }, looks.find((l) => l.id === id)!)
    return [...data.slice(0, 3)]
  }
  it('has the 14 of the old booth, each with its own id and name', () => {
    expect(looks).toHaveLength(14)
    expect(new Set(looks.map((l) => l.id)).size).toBe(14)
    expect(new Set(looks.map((l) => l.name)).size).toBe(14)
  })
  it('grey is grey, negative is negative, warm is warmer than cool', async () => {
    const [a, b, c] = await through('gray', [200, 100, 50])
    expect(a).toBe(b)
    expect(b).toBe(c)
    expect(await through('negative', [255, 0, 100])).toEqual([0, 255, 155])
    expect((await through('warm', [128, 128, 128]))[2]!).toBeLessThan((await through('cool', [128, 128, 128]))[2]!)
  })

  const cube = (n: number, f: (r: number, g: number, b: number) => number[]) => {
    const rows = ['TITLE "x"', '# comment', `LUT_3D_SIZE ${n}`, '']
    for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) rows.push(f(r / (n - 1), g / (n - 1), b / (n - 1)).join(' '))
    return rows.join('\r\n')
  }
  it('reads .cube files with the right order of colours; a table that changes nothing changes nothing', async () => {
    const id = { id: 'x', name: 'x', ...parseCube(cube(17, (r, g, b) => [r, g, b])) }
    const data = new Uint8ClampedArray(4 * 500).map((_, i) => (i * 37) % 256)
    const copy = data.slice()
    await applyLook({ data, width: 100, height: 5 }, id)
    expect(Math.max(...data.map((v, i) => Math.abs(v - copy[i]!)))).toBeLessThanOrEqual(1)
    const swap = { id: 'y', name: 'y', ...parseCube(cube(2, (r, g, b) => [b, r, g])) }
    const one = new Uint8ClampedArray([200, 100, 50, 255])
    await applyLook({ data: one, width: 1, height: 1 }, swap)
    expect([...one]).toEqual([50, 200, 100, 255])
  })
  it('a broken file is reported, the others still load', () => {
    const dir = join(root, 'filters')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'งานแต่ง.cube'), cube(2, (r, g, b) => [r, g, b]))
    writeFileSync(join(dir, 'broken.cube'), 'LUT_3D_SIZE 4\n0 0 0\n')
    writeFileSync(join(dir, 'one.cube'), 'LUT_1D_SIZE 4\n0 0 0\n')
    writeFileSync(join(dir, 'note.txt'), 'x')
    const r = loadLooks(dir)
    expect(r.looks.slice(14)).toMatchObject([{ id: 'cube:งานแต่ง', name: 'งานแต่ง' }])
    expect(r.errors.map((e) => e.file)).toEqual(['broken.cube', 'one.cube'])
  })
})

describe('editing in previews and prints', () => {
  const { looks } = loadLooks('none')
  it('refuses unknown looks and repairs the rest', () => {
    expect(parseEdit(undefined, looks)).toEqual(NO_EDIT)
    for (const smooth of [101, -5, 2.5, NaN, '40']) expect(parseEdit({ look: 'gray', smooth, blemish: 'x' }, looks)).toEqual({ look: 'gray', smooth: 0, blemish: false })
    expect(parseEdit({ look: '', smooth: 45 }, looks)!.smooth).toBe(45)
    expect(parseEdit({ blemish: true, moles: true }, looks)).toEqual({ look: '', smooth: 0, blemish: true, moles: true })
    expect(parseEdit({ blemish: false, moles: true }, looks)).toEqual(NO_EDIT)
    expect(parseEdit({ look: '../x' }, looks)).toBeNull()
  })

  it('edits the photo, not the frame around it; a photo taken again gets a new preview', async () => {
    const editor = new PhotoEditor(looks, new FaceFinder('none', new MemoryLogger()))
    const t = fakeTemplate('a', 1, { width: 100, height: 200, background: 'rgb(255,0,0)' })
    const photo = join(root, 'p.jpg')
    const write = (color: string) => {
      const c = createCanvas(300, 300)
      c.getContext('2d').fillStyle = color
      c.getContext('2d').fillRect(0, 0, 300, 300)
      writeFileSync(photo, c.toBuffer('image/jpeg', 95))
    }
    write('rgb(0,200,0)')
    const out = join(root, 'out.jpg')
    const gray = { look: 'gray', smooth: 70, blemish: true }
    await composeLargePhotos(t, [photo], out, editor.forPrint(gray))
    const read = async (src: string | Buffer) => {
      const c = createCanvas(100, 200)
      c.getContext('2d').drawImage(await loadImage(src), 0, 0, 100, 200)
      return { photo: rgb(c, 50, 50), frame: rgb(c, 50, 150) }
    }
    for (const r of [await read(out), await read(await editor.previewFrame(t, [photo], gray, 200))]) {
      expect(Math.abs(r.photo[0]! - r.photo[1]!)).toBeLessThan(4)
      expect(r.frame[0]! - r.frame[1]!).toBeGreaterThan(240)
    }
    const whole = await editor.photo(photo, gray, 150)
    expect([whole.width, whole.height]).toEqual([150, 150])
    expect(Math.abs(rgb(whole, 75, 75)[0]! - rgb(whole, 75, 75)[1]!)).toBeLessThan(4)
    expect(rgb(await editor.photo(photo, NO_EDIT, 9999), 75, 75)[1]!).toBeGreaterThan(190)
    expect(editor.forPrint(NO_EDIT)).toBeUndefined()
    write('rgb(255,255,255)')
    utimesSync(photo, new Date(), new Date(Date.now() + 5000))
    expect((await read(await editor.previewFrame(t, [photo], gray, 200))).photo[0]).toBeGreaterThan(245)
  })

  it.runIf(process.platform === 'win32' && existsSync(join(__dirname, '../vendor/face/PhotoboothFace.exe')))('asks the detector of Windows', async () => {
    const exe = join(__dirname, '../vendor/face/PhotoboothFace.exe')
    expect(await findFaces(exe, createCanvas(640, 480))).toEqual([])
  })
})

describe('SelectFilter in the booth (IMG-1)', () => {
  const shoot = async (override: unknown) => {
    // a paying kiosk: events print with the event's settings, without this step (DEC-036)
    const ctx = setup(override)
    await ctx.m.start()
    ctx.m.dispatch({ type: 'TOUCH' })
    await tick()
    ctx.m.dispatch({ type: 'CHOOSE_PROMPTPAY' })
    ctx.m.dispatch({ type: 'SELECT_QTY', qty: 1 })
    await tick()
    ctx.m.dispatch({ type: 'DEV_SIMULATE_PAID' })
    await tick()
    ctx.m.dispatch({ type: 'SELECT_TEMPLATE', id: 't1' })
    ctx.m.dispatch({ type: 'START_CAPTURE' })
    await tick(5000)
    ctx.m.dispatch({ type: 'ACCEPT_SHOT' })
    return ctx
  }
  it('waits for the customer, then prints with what was chosen; the next customer starts fresh', async () => {
    const ctx = await shoot({ edit: { boothStep: true, smooth: 30 } })
    expect(ctx.m.snapshot.state).toBe('SelectFilter')
    expect(ctx.m.snapshot.edit).toEqual({ look: '', smooth: 30, blemish: false })
    ctx.m.dispatch({ type: 'SET_EDIT', edit: { look: 'not offered', smooth: 100, blemish: true } })
    expect(ctx.m.snapshot.edit.smooth).toBe(30)
    ctx.m.dispatch({ type: 'SET_EDIT', edit: { look: '', smooth: 85, blemish: true } })
    ctx.m.dispatch({ type: 'ACCEPT_EDIT' })
    await tick()
    expect(ctx.composer.edits).toEqual([{ look: '', smooth: 85, blemish: true }])
    expect(ctx.m.snapshot.state).toBe('ShowQR')
    ctx.m.dispatch({ type: 'FINISH' })
    expect(ctx.m.snapshot.edit.smooth).toBe(30)
  })
  it('goes on by itself when nobody taps (BR-02)', async () => {
    const ctx = await shoot({ edit: { boothStep: true } })
    await tick(41_000)
    expect(ctx.states).toContain('Compose')
    expect(ctx.printer.jobs).toHaveLength(1)
  })
})
