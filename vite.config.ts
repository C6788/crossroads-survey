import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { readFileSync } from 'node:fs'

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [vue()],
  define: {
    __SURVEY__: JSON.stringify(readFileSync('public/data/survey.json', 'utf8')),
    __SUNDAY__: JSON.stringify(readFileSync('public/data/sunday.json', 'utf8')),
  },
  build: {
    target: 'es2022',
    modulePreload: mode === 'offline' ? false : { polyfill: false },
    cssCodeSplit: false,
    rollupOptions: mode === 'offline' ? {
      output: { inlineDynamicImports: true, format: 'iife' },
    } : {},
  },
}))
