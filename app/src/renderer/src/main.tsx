import { createRoot } from 'react-dom/client'
import './styles.css'

// UI-1: no right-click menu, no pinch-zoom gestures
window.addEventListener('contextmenu', (e) => e.preventDefault())
window.addEventListener('wheel', (e) => e.ctrlKey && e.preventDefault(), { passive: false })

// App.tsx talks to the booth program as soon as it is loaded, so each page loads only its own code.
async function page() {
  // no bridge = not inside the program: an iPad opened the page over Wi-Fi (DEC-022)
  if (!('booth' in window)) return (await import('./studio/FrameApp')).FrameApp
  return (await window.booth.getMode()) === 'studio' ? (await import('./studio/StudioApp')).StudioApp : (await import('./App')).App
}

void page().then((Page) => createRoot(document.getElementById('root')!).render(<Page />))
