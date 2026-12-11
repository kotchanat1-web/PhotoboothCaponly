// Puts the MediaPipe face model (DEC-057) into vendor/mediapipe: node scripts/get-mediapipe.mjs
// Apache 2.0, by Google. The WebAssembly part comes from the npm package @mediapipe/tasks-vision.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
const SHA256 = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'
const out = join(resolve(import.meta.dirname, '..'), 'vendor', 'mediapipe')
const file = join(out, 'face_landmarker.task')
const sum = (b) => createHash('sha256').update(b).digest('hex')
if (existsSync(file) && sum(readFileSync(file)) === SHA256) {
  console.log(`face model already there: ${file}`)
} else {
  const r = await fetch(URL)
  if (!r.ok) throw new Error(`download failed: ${r.status}`)
  const b = Buffer.from(await r.arrayBuffer())
  if (sum(b) !== SHA256) throw new Error('the downloaded face model is not the expected file')
  mkdirSync(out, { recursive: true })
  writeFileSync(file, b)
  console.log(`face model: ${file}`)
}
