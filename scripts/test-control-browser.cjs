/* Exercise the production component with in-memory assets and a mocked bridge.
   No private survey tables, SSH connection, or external requests are required. */
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const examples = require('../src/control/examples.json')

async function main() {
  const { build } = await import('vite')
  const { output } = await build({
    configFile: 'vite.control.config.ts',
    base: './',
    logLevel: 'error',
    build: { write: false, rollupOptions: { input: 'control.html' } },
  })
  const assets = new Map(output.map(file => [file.fileName, file.code ?? file.source]))
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH })
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1440, height: 940 } })
    const errors = [], commands = [], probes = []
    const bad = structuredClone(examples[1])
    bad.result.plan.spans = bad.result.base.spans
    page.on('pageerror', err => errors.push(err.message))
    await page.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.pathname.endsWith('/status')) {
        probes.push(request.url())
        return route.fulfill({ json: { configured: true, app: 'crossroads-natural-v1' } })
      }
      if (url.pathname.endsWith('/command')) {
        commands.push(request.headers()['x-sumo-local'])
        if (commands.length === 1) return route.abort()
        if (commands.length === 2)
          return route.fulfill({ status: 503, json: { ok: false, error: '轨迹服务 SSH 连接失败。' } })
        return route.fulfill({ json: { ok: true, ...bad } })
      }
      const name = url.pathname.replace(/^\/(crossroads-survey\/)?/, '')
      if (!assets.has(name)) return route.fulfill({ status: 404 })
      const type = name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html'
      return route.fulfill({ contentType: type + '; charset=utf-8', body: assets.get(name) })
    })

    const canvas = page.locator('.junction canvas')
    const badge = page.locator('.composer .source')
    await page.goto('https://example.test/crossroads-survey/control.html')
    await canvas.waitFor()
    assert.equal(await badge.innerText(), '在线演示 · 仅回放')
    assert.equal(await page.locator('.examples option').count(), 12)
    assert.equal(await page.locator('textarea').count(), 0)
    assert.deepEqual(probes, [])
    assert.deepEqual(commands, [])

    await page.goto('http://127.0.0.1:8766/control.html')
    await canvas.waitFor()
    await page.locator('textarea').waitFor()
    assert.equal(await badge.innerText(), '完整配时')
    assert.match(await page.locator('.phase').innerText(), /西进口绿灯/)
    await page.locator('.side-switch button').first().click()
    assert.match(await page.locator('.phase').innerText(), /西进口黄灯/)
    await page.getByRole('button', { name: '前进 5 秒' }).click()
    const state = () => page.locator('.report,.side-switch [aria-pressed=true],.phase,.live,.transport strong,.lane-labels button')
      .allInnerTexts()
    const before = await state()
    const previous = await canvas.elementHandle()
    for (const reason of ['配时请求失败', 'SSH 连接失败', '信号配时与车辆轨迹不匹配']) {
      await page.locator('textarea').fill('未来四分钟，把北进口的绿灯设为30秒')
      await page.getByRole('button', { name: '执行配时' }).click()
      const note = page.getByRole('status').filter({ hasText: reason })
      await note.waitFor()
      assert.match(await note.innerText(), /当前回放未改变/)
      assert.deepEqual(await state(), before)
      assert.ok(await canvas.evaluate((current, old) => current === old, previous))
    }
    assert.deepEqual(commands, ['v1', 'v1', 'v1'])
    assert.deepEqual(errors, [])
    console.log('Static HTTPS replay and local request failures verified (network, SSH, signal mismatch).')
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
