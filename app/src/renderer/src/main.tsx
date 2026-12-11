import { createRoot } from 'react-dom/client'
import './styles.css'

// UI-1: no right-click menu, no pinch-zoom gestures
window.addEventListener('contextmenu', (e) => e.preventDefault())
window.addEventListener('wheel', (e) => e.ctrlKey && e.preventDefault(), { passive: false })

// App.tsx talks to the booth program as soon as it is loaded, so each page loads only its own code.
async function page() {
  // no bridge = not inside the program: an iPad opened the page over Wi-Fi (DEC-022)
  if (!('booth' in window)) return (await import('./studio/FrameApp')).FrameApp
  if (location.hash.startsWith('#settings')) return (await import('./settings/SettingsApp')).SettingsApp // DEC-055
  const mode = await window.booth.getMode()
  if (mode === 'studio') return (await import('./studio/StudioApp')).StudioApp
  if (mode === 'event') return (await import('./event/EventApp')).EventApp // DEC-036
  return (await import('./App')).App
}

void page().then((Page) => createRoot(document.getElementById('root')!).render(<Page />))
