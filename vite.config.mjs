import { defineConfig } from 'vite'
import { resolve } from 'node:path'

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve('index.html'),
        guide: resolve('guide/index.html'),
        en: resolve('en/index.html'),
        enGuide: resolve('en/guide/index.html')
      }
    }
  }
})
