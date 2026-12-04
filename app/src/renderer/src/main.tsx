import { createRoot } from 'react-dom/client'
import { App } from './App'
import { StudioApp } from './studio/StudioApp'
import './styles.css'

// UI-1: no right-click menu, no pinch-zoom gestures
window.addEventListener('contextmenu', (e) => e.preventDefault())
window.addEventListener('wheel', (e) => e.ctrlKey && e.preventDefault(), { passive: false })

void window.booth.getMode().then((mode) => {
  createRoot(document.getElementById('root')!).render(mode === 'studio' ? <StudioApp /> : <App />)
})
