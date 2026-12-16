import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// Review the paired SUMO recordings without reading the local survey tables.
export default defineConfig({
  plugins: [vue()],
  publicDir: false,
  server: { host: '127.0.0.1', open: '/control.html' },
})
