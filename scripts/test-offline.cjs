// Run after npm run build with the same Playwright environment as test:control:browser.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const fs = require('node:fs')
const replay = require('../src/sumo/data/four-rounds.json')
const file = (name, xml) => ({ name, mimeType: 'application/xml', buffer: Buffer.from(xml) })
const fcd = (times, lane = 'W_main_0') => '<fcd-export>' + times.map(t =>
  `<timestep time="${t}">${t === 1 ? '' : `<vehicle id="car" lane="${lane}" x="${-80+t*2}" y="-15.85" speed="${t*2}"/>`}</timestep>`
).join('') + '</fcd-export>'
const net = '<net><edge>' + [...new Set(replay.schemes.flatMap(s => s.lanes))]
  .map(id => `<lane id="${id}"/>`).join('') + '</edge><tlLogic id="J" type="static">' +
  replay.schemes[0].phases.map(p => `<phase name="${p.name}" duration="${p.duration}" state="${p.state}"/>`).join('') +
  '</tlLogic></net>'

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, offline: true })
    page.setDefaultTimeout(12000)
    const errors = [], downloads = []
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
    page.on('download', d => downloads.push(d))
    await page.goto(pathToFileURL('十字路口交通调查.html').href + '#/?t=2112')
    await page.waitForFunction(() => document.querySelector('input[type=time]')?.value === '17:35:12')
    assert.ok(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')))
    await page.getByText('周日', {exact:true}).first().click()
    assert.equal(await page.locator('input[type=time]').inputValue(), '17:35:12')
    const download = async text => {
      const pending = page.waitForEvent('download')
      await page.getByText(text, {exact:true}).first().click()
      return fs.readFileSync(await (await pending).path(), 'utf8')
    }
    await page.getByText('周日拟合说明', {exact:true}).first().click()
    const raw = await download('下载原表')
    assert.ok(Object.values(require('../public/data/sunday.json').raw).includes(raw.slice(1)))
    await page.keyboard.press('Escape')
    downloads.length = 0
    await page.getByText('下载数据', {exact:true}).first().click()
    await page.locator('.download-panel:visible').waitFor()
    const { archives } = require('../src/downloads.json')
    assert.equal(downloads.length, 0)
    assert.equal(await page.locator('.download-panel .archive').count(), 2)
    for (const file of archives) {
      const link = page.locator('.download-panel .archive').filter({ hasText: new RegExp('^' + file.label) })
      const path = '下载数据/' + file.filename
      assert.equal(await link.getAttribute('href'), './' + path)
      // A standalone HTML copy may not include the optional offline ZIPs.
      if (!fs.existsSync(path)) continue
      const pending = page.waitForEvent('download')
      await link.click()
      const received = await pending
      assert.equal(received.suggestedFilename(), file.filename)
      assert.equal(fs.statSync(await received.path()).size, file.bytes)
    }
    await page.keyboard.press('Escape')
    await page.getByText('数据展示', {exact:true}).first().click()
    await page.waitForFunction(() => window.__JT__)
    console.log('Offline WebGL2, date switch, seek and download choices OK')
    const state = () => page.evaluate(() => window.__JT__.getState())
    for (const scheme of replay.schemes) {
      await page.evaluate(id => {
        window.__JT__.setPlaying(false)
        window.__JT__.selectScheme(id)
        window.__JT__.setTime(130)
      }, scheme.id)
      const s = await state()
      assert.equal(s.activeVehicles, scheme.series.activeAll[130])
      assert.equal(s.duration, scheme.duration)
      assert.ok(s.render.triangles > 0)
    }
    // 第四轮公交车出弯时，从车身中心拾取。切换视角后立即投影。
    const bus = await page.evaluate(() => {
      const app = window.__JT__
      app.setTime(659.5)
      app.setInstantView('top')
      const v = app.getVisibleVehicles().find(car => car.id === 'veh_0544')
      return app.project(v.centerX, v.centerY, 0.9)
    })
    await page.mouse.click(bus.x, bus.y)
    assert.equal((await state()).lockedVehicleId, 'veh_0544')
    await page.keyboard.press('Escape')
    assert.equal((await state()).lockedVehicleId, null)
    const input = page.locator('#fcdFileInput')
    for (const [xml, extra, message] of [
      [fcd([0]), null, '时间点不足'],
      [fcd([0,1,7201]), null, '7200'],
      [fcd([0,0.001]), null, '步长'],
      [fcd([0,2], 'E_in_1'), null, '坐标'],
      [fcd([0,2], 'other'), null, '车道'],
      [fcd([0,2]), net.replace('W_green','unknown'), '灯色'],
      [fcd([0,2]), net.replace('GGGGG','rrrrr'), '灯色'],
    ]) {
      await input.setInputFiles([file('fcd.xml', xml), ...(extra ? [file('test.net.xml', extra)] : [])])
      await page.locator('#appToast.is-error').filter({hasText:message}).waitFor()
      assert.equal((await state()).schemeId, 'r4')
    }
    await input.setInputFiles([file('fcd.xml',fcd([0,1,2,5])), file('test.net.xml',net)])
    await page.waitForFunction(() => window.__JT__.getState().data.schemes === 5)
    for (const [t,n] of [[1,1],[2,1],[3,0],[5,1]]) {
      await page.evaluate(t => window.__JT__.setTime(t),t)
      const s = await state()
      assert.equal(s.activeVehicles, n)
      assert.equal(s.signal.cycle, 165)
      assert.equal(s.signal.lit.W,'green')
      assert.equal(s.durationValidation.validSteps,4)
      assert.ok(s.durationValidation.ok)
      if (t === 1 || t === 2) assert.equal(s.avgAccel,2)
    }
    await page.evaluate(() => window.__JT__.setTime(1))
    assert.deepEqual(await page.evaluate(() => {
      const { x, y, angle } = window.__JT__.getVisibleVehicles()[0]
      return [x, y, angle]
    }), [-78, -16.65, 90])
    await input.setInputFiles(file('alone.xml', fcd([0, 0.5, 1.5])))
    await page.waitForFunction(() => window.__JT__.getState().data.schemes === 6)
    assert.equal((await state()).signal.cycle, 165)
    assert.equal((await state()).duration, 1.5)
    await page.evaluate(() => { location.hash = '/data?tab=车型&cls=小客车' })
    await page.waitForURL(url => url.hash === '#/analysis')
    const metrics = () => page.locator('.metrics strong').allTextContents()
    assert.deepEqual((await metrics()).map(s => s.trim()), ['2,136 辆','4.57 km/h','33.74 秒/车','88.95 米','879 辆','86.94%'])
    const tabs = page.locator('.analysis .tabs button')
    const direction = page.getByLabel('图表进口')
    for (let i = 0; i < 6; i++) {
      await tabs.nth(i).click()
      await direction.selectOption('E')
      for (const day of ['周五','周日']) {
        await page.getByRole('button', { name: day, exact: true }).click()
        assert.equal(await direction.inputValue(), 'E')
        assert.equal((await metrics())[0], day === '周日' ? '2,136 辆' : '3,236 辆')
        assert.equal(await page.locator('.charts canvas, .charts svg').count(), 2)
        assert.equal(await tabs.nth(i).getAttribute('class'), 'chosen')
      }
      await direction.selectOption('')
    }
    console.log('Friday/Sunday analysis, six tabs and direction filter OK')
    await page.getByRole('button', { name: '车型', exact: true }).click()
    assert.equal(await page.locator('.analysis .note, .findings, a[href*="#/data"]').count(), 0)
    await page.locator('.plot').first().click()
    assert.ok(page.url().endsWith('#/analysis'))
    await page.evaluate(() => { location.hash = '/control' })
    assert.ok((await download('配时 CSV')).includes('原方案'))
    assert.ok(JSON.parse(await download('结果 JSON')).plan.spans.length > 0)
    assert.deepEqual(errors, [])
    console.log('Four rounds and R2 import OK')
  } finally {
    await browser.close()
  }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
