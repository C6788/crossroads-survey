// Run after npm run build with the same Playwright environment as test:control:browser.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const fs = require('node:fs')
const { createHash } = require('node:crypto')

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
    assert.match(await page.locator('.download-panel:visible').innerText(), /相机时间.*缺测约 95 秒/)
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
      const saved = await received.path()
      assert.equal(fs.statSync(saved).size, file.bytes)
      const hash = createHash('sha256')
      for await (const chunk of fs.createReadStream(saved)) hash.update(chunk)
      assert.equal(hash.digest('hex'), file.sha256)
    }
    await page.keyboard.press('Escape')
    const nav = page.getByRole('navigation', { name: '主导航' })
    assert.deepEqual(await nav.getByRole('link').allTextContents(), ['首页', '智能配时', '成果分析'])
    await page.setViewportSize({ width: 403, height: 828 })
    await page.evaluate(() => { location.hash = '/rounds' })
    await page.waitForURL(url => url.hash === '#/')
    await page.locator('.home-shell main canvas:visible').waitFor()
    assert.ok(await nav.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth))
    await nav.getByRole('link', { name: '成果分析' }).click()
    await page.waitForURL(url => url.hash === '#/analysis')
    await page.setViewportSize({ width: 1440, height: 940 })
    console.log('Offline navigation, legacy route, WebGL2, date switch, seek and downloads OK')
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
        if (day === '周五') {
          assert.deepEqual((await metrics()).map(s => s.trim()),
            ['3,333 辆', '3.60 km/h', '33.34 秒/车', '106.15 米', '963 辆', '85.18%'])
          assert.match(await page.locator('.coverage').innerText(), /缺测约 95 秒/)
          assert.match(await page.locator('.coverage').innerText(), /3,315 辆，配对 2,922 辆/)
          if (i === 2) assert.equal(await page.getByLabel('东进口掉头9辆').count(), 1)
        } else {
          assert.equal((await metrics())[0], '2,136 辆')
          assert.equal(await page.locator('.coverage').count(), 0)
        }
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
    await nav.getByRole('link', { name: '智能配时' }).click()
    assert.ok((await download('配时 CSV')).includes('原方案'))
    assert.ok(JSON.parse(await download('结果 JSON')).plan.spans.length > 0)
    assert.deepEqual(errors, [])
    console.log('Control exports OK')
  } finally {
    await browser.close()
  }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
