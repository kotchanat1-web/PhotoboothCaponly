// Builds the face finder (DEC-030) into vendor/face: node scripts/build-face.mjs
// Needs only Windows 10/11: its own C# compiler and its own descriptions of the Windows functions.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const app = resolve(import.meta.dirname, '..')
const out = join(app, 'vendor', 'face')
if (process.platform !== 'win32') throw new Error('The face finder can only be built on Windows.')
const windows = process.env.WINDIR ?? 'C:/Windows'
const net = join(windows, 'Microsoft.NET/Framework64/v4.0.30319')
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
execFileSync(
  join(net, 'csc.exe'),
  [
    '/nologo',
    '/target:winexe', // no console window
    '/platform:x64',
    '/optimize+',
    '/warnaserror+',
    '/codepage:65001',
    `/r:${join(net, 'System.Runtime.dll')}`,
    ...['Foundation', 'Graphics', 'Media', 'Storage'].map((f) => `/r:${join(windows, 'System32/WinMetadata', `Windows.${f}.winmd`)}`),
    `/out:${join(out, 'PhotoboothFace.exe')}`,
    join(app, 'face', 'PhotoboothFace.cs')
  ],
  { stdio: 'inherit' }
)
console.log(`face finder: ${out}`)
