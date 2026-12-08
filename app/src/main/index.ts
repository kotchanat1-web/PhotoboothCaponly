import { app, BrowserWindow, protocol } from 'electron'
import { join } from 'node:path'
import type { BoothMode } from '../shared/types'
import { chooserHtml, ENV, modeFromArgs, modeFromUrl, readLastMode, saveLastMode } from './modeChoice'

// must be before the app is ready, whatever mode follows
protocol.registerSchemesAsPrivileged([{ scheme: 'booth', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])

/** DEC-046: a small window asks which mode to open; null = closed without choosing */
function askMode(last: BoothMode): Promise<{ mode: BoothMode | null; win: BrowserWindow }> {
  const win = new BrowserWindow({ width: 760, height: 420, resizable: false, autoHideMenuBar: true, title: 'Photobooth', webPreferences: { sandbox: true, contextIsolation: true } })
  return new Promise((resolve) => {
    let done = false
    win.webContents.on('will-navigate', (e, url) => {
      e.preventDefault()
      const mode = modeFromUrl(url)
      if (mode && !done) {
        done = true
        resolve({ mode, win })
      }
    })
    win.on('closed', () => {
      if (!done) {
        done = true
        resolve({ mode: null, win })
      }
    })
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(chooserHtml(last))}`)
  })
}

async function start(): Promise<void> {
  let mode = modeFromArgs(process.argv)
  if (!mode) {
    if (!app.requestSingleInstanceLock()) return app.quit()
    await app.whenReady()
    const lastFile = join(app.getPath('userData'), 'last-mode.json')
    const { mode: chosen, win } = await askMode(readLastMode(lastFile))
    if (!chosen) return app.quit()
    mode = chosen
    saveLastMode(lastFile, mode)
    // the booth's own window replaces this one
    app.once('browser-window-created', () => setTimeout(() => !win.isDestroyed() && win.close(), 800))
    win.hide()
  }
  process.env[ENV] = mode
  await import('./booth')
}

void start()
