import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { afterAll, describe, expect, it } from 'vitest'
import { boomerang, decode, makeMotion } from '../src/main/motion'
import type { PhotoElement } from '../src/main/templates'
import { loadLayouts, onDay } from '../src/main/newspaper'
import { fakeTemplate } from './helpers'

// Runs the real ffmpeg when this PC has one on PATH (the booth PC does); skipped elsewhere.
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg'
const hasFfmpeg = spawnSync(FFMPEG, ['-version'], { windowsHide: true }).status === 0

const root = mkdtempSync(join(tmpdir(), 'motion-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** A webm like the one MediaRecorder writes: moving test picture, 640x480, `sec` seconds. */
function clip(name: string, sec: number): string {
  const out = join(root, name)
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=640x480:rate=30:duration=${sec}`, '-c:v', 'libvpx', '-b:v', '1M', out])
  return out
}

function probe(file: string): { w: number; h: number; frames: number } {
  const r = spawnSync(FFMPEG, ['-i', file, '-map', '0:v', '-f', 'null', '-'], { windowsHide: true, encoding: 'utf8' })
  const size = /, (\d+)x(\d+)/.exec(r.stderr)!
  const frames = [...r.stderr.matchAll(/frame=\s*(\d+)/g)].pop()!
  return { w: Number(size[1]), h: Number(size[2]), frames: Number(frames[1]) }
}

describe('boomerang', () => {
  it('plays forward then back without repeating the ends', () => {
    expect(boomerang(4)).toEqual([0, 1, 2, 3, 2, 1])
    expect(boomerang(1)).toEqual([0])
  })
})

describe.runIf(hasFfmpeg)('DEC-035: moving pictures from the countdown clips', () => {
  it('keeps only the last seconds of a clip, at the exact slot size', async () => {
    const frames = await decode(FFMPEG, clip('long.webm', 5), 120, 200)
    expect(frames.length).toBe(36) // 2.4 s × 15 fps
    expect(frames[0]!.length).toBe(120 * 200 * 4)
  }, 30_000) // making the test clip with ffmpeg can take over 5 s while every test runs at once

  it('makes the frame video and the short loop; a slot without a clip shows its photo', async () => {
    const slots: PhotoElement[] = [
      { kind: 'photo', photoNumber: 1, x: 100, y: 100, w: 1000, h: 1500, rotation: 0, opacity: 1, z: 0 },
      { kind: 'photo', photoNumber: 2, x: 1300, y: 100, w: 1000, h: 1500, rotation: 5, opacity: 1, z: 1 }
    ]
    const t = fakeTemplate('two', 2, { width: 2400, height: 3600, photos: slots, elements: slots })
    const still = join(root, 'still.jpg')
    writeFileSync(still, await createCanvas(300, 450).encode('jpeg', 80))
    const files = await makeMotion({ ffmpeg: FFMPEG, template: t, clips: [clip('a.webm', 3), null], stills: [still, still], dir: root, base: 's1' })
    expect(files.map((f) => f.kind)).toEqual(['video', 'gif'])
    const video = probe(join(root, files[0]!.file))
    expect(video).toMatchObject({ w: 1080, h: 1620 })
    expect(video.frames).toBe(70) // 36 forward + 34 back
    expect(probe(join(root, files[1]!.file))).toMatchObject({ w: 720, h: 1080 })
    for (const f of files) expect(existsSync(join(root, f.poster))).toBe(true)
  }, 60_000)

  it('CHG-069: a newspaper page moves too, keeping the whole 5 s before the shot', async () => {
    const t = loadLayouts([join(__dirname, '..', 'newspapers')], ['daily-moment']).templates[0]!
    const still = join(root, 'still.jpg')
    writeFileSync(still, await createCanvas(300, 450).encode('jpeg', 80))
    const files = await makeMotion({ ffmpeg: FFMPEG, template: onDay(t, new Date(2026, 11, 13)), clips: [clip('np.webm', 6)], stills: [still], dir: root, base: 's3', clipSec: 5, videoHeight: 1920 })
    expect(files.map((f) => f.kind)).toEqual(['video', 'gif'])
    const video = probe(join(root, files[0]!.file))
    expect(video.h).toBe(1920)
    expect(video.w % 2).toBe(0)
    expect(video.frames).toBe(148) // 75 forward + 73 back
  }, 120_000)

  it('no clips → nothing to make', async () => {
    const t = fakeTemplate('one', 1)
    expect(await makeMotion({ ffmpeg: FFMPEG, template: t, clips: [null], stills: ['x'], dir: root, base: 's2' })).toEqual([])
  })
})
