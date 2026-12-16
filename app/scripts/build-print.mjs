// Builds the print program (DEC-028) into vendor/print: node scripts/build-print.mjs
// Needs only Windows: its own C# compiler and nothing from other makers.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const app = resolve(import.meta.dirname, '..')
const out = join(app, 'vendor', 'print')
if (process.platform !== 'win32') throw new Error('The print program can only be built on Windows.')
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
execFileSync(
  join(process.env.WINDIR ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  [
    '/nologo',
    '/target:winexe', // no console window
    '/platform:x64', // like the printer drivers
    '/optimize+',
    '/warnaserror+',
    '/codepage:65001',
    '/r:System.Drawing.dll',
    // CHG-071: paper and cutter through the Windows print schema
    `/lib:${join(process.env.WINDIR ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/WPF')}`,
    '/r:System.Printing.dll',
    '/r:ReachFramework.dll',
    '/r:System.Xml.dll',
    '/r:System.Xml.Linq.dll',
    '/r:System.Core.dll',
    '/r:System.Web.Extensions.dll',
    '/r:System.Windows.Forms.dll',
    `/out:${join(out, 'PhotoboothPrint.exe')}`,
    join(app, 'print', 'PhotoboothPrint.cs')
  ],
  { stdio: 'inherit' }
)
console.log(`print program: ${out}`)
