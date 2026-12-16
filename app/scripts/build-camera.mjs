// Builds our camera program (DEC-027) into vendor/camera: node scripts/build-camera.mjs
// Needs Windows (its own C# compiler) and an installed digiCamControl 2.1.7, from which the camera libraries are copied.
// The result is git-ignored: EDSDK.dll and EdsImage.dll belong to Canon (docs/INSTALLER.md).
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const app = resolve(import.meta.dirname, '..')
const out = join(app, 'vendor', 'camera')
const dcc = process.env.DIGICAMCONTROL_DIR ?? 'C:/Program Files (x86)/digiCamControl'
const net = join(process.env.WINDIR ?? 'C:/Windows', 'Microsoft.NET/Framework/v4.0.30319')
const LIBRARIES = [
  'CameraControl.Devices.dll',
  'Canon.Eos.Framework.dll',
  'EDSDK.dll',
  'EdsImage.dll',
  'PortableDeviceLib.dll',
  'Interop.PortableDeviceApiLib.dll',
  'Interop.PortableDeviceTypesLib.dll'
]

if (process.platform !== 'win32') throw new Error('The camera program can only be built on Windows.')
for (const f of LIBRARIES) if (!existsSync(join(dcc, f))) throw new Error(`Missing ${join(dcc, f)} — install digiCamControl 2.1.7 on this development PC first (docs/INSTALLER.md).`)

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
for (const f of LIBRARIES) copyFileSync(join(dcc, f), join(out, f))
execFileSync(
  join(net, 'csc.exe'),
  [
    '/nologo',
    '/target:winexe', // no console window
    '/platform:x86', // the camera libraries are 32-bit
    '/optimize+',
    '/warnaserror+',
    '/codepage:65001',
    `/lib:${join(net, 'WPF')}`,
    `/r:${join(out, 'CameraControl.Devices.dll')}`,
    `/r:${join(out, 'PortableDeviceLib.dll')}`,
    `/r:${join(out, 'Canon.Eos.Framework.dll')}`, // CHG-070: the Canon model name
    '/r:WindowsBase.dll',
    '/r:PresentationCore.dll',
    '/r:System.Web.Extensions.dll',
    '/r:System.Windows.Forms.dll',
    `/out:${join(out, 'PhotoboothCamera.exe')}`,
    join(app, 'camera', 'PhotoboothCamera.cs')
  ],
  { stdio: 'inherit' }
)
console.log(`camera program: ${out}`)
