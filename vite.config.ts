import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { readFileSync } from 'node:fs'

import { splitReplay } from './scripts/replay-parts'

export default defineConfig(({ mode, command }) => {
  const files = new Map<string, string>()
  let firstDay: ReturnType<typeof splitReplay>['stream'] | undefined
  const load = (name: string) => {
    const raw = readFileSync('public/data/' + name + '.json', 'utf8')
    if (mode === 'offline' || command !== 'build') return JSON.stringify(raw)
    const result = splitReplay(JSON.parse(raw), files)
    if (name === 'survey') firstDay = result.stream
    return JSON.stringify(JSON.stringify(result))
  }
  return {
    base: './',
    plugins: [vue(), {
      name: 'replay-parts',
      // Start the selected interval alongside Vue/Three, even on a timestamp link.
      transformIndexHtml() {
        if (!firstDay) return
        const { urls, span } = firstDay
        return [{ tag: 'script', injectTo: 'head', children: `
          if (['', '#', '#/'].includes(location.hash.split('?')[0])) {
            const t = Number(new URLSearchParams(location.hash.split('?')[1] || '').get('t')) || 0
            const link = document.createElement('link')
            link.rel = 'preload'
            link.as = 'fetch'
            link.crossOrigin = 'anonymous'
            link.href = ${JSON.stringify(urls)}[Math.min(${urls.length - 1}, Math.max(0, Math.floor(t / ${span})))]
            document.head.append(link)
          }` }]
      },
      generateBundle() {
        for (const [fileName, source] of files) this.emitFile({ type: 'asset', fileName, source })
      },
    }],
    define: {
      __SURVEY__: load('survey'),
      __SUNDAY__: load('sunday'),
    },
    build: {
      target: 'es2022',
      modulePreload: mode === 'offline' ? false : { polyfill: false },
      cssCodeSplit: false,
      rollupOptions: mode === 'offline' ? {
        output: { inlineDynamicImports: true, format: 'iife' },
      } : {},
    },
  }
})
