import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    // DEC-046: the booth is loaded after the mode is chosen; keep its file next to index.js (it finds preload/renderer by ../)
    build: { rollupOptions: { input: resolve(import.meta.dirname, 'src/main/index.ts'), output: { chunkFileNames: '[name]-[hash].js' } } }
  },
  preload: {
    build: { rollupOptions: { input: resolve(import.meta.dirname, 'src/preload/index.ts') } }
  },
  renderer: {
    root: resolve(import.meta.dirname, 'src/renderer'),
    build: { rollupOptions: { input: { index: resolve(import.meta.dirname, 'src/renderer/index.html'), landmarks: resolve(import.meta.dirname, 'src/renderer/landmarks.html') } } }, // DEC-057
    plugins: [react()]
  }
})
