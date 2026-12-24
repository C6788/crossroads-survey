import { readFile, writeFile } from 'node:fs/promises'
import { build } from 'vite'

// Build the standalone bundle in memory so dist stays split for the web.
const { output: assets } = await build({ mode: 'offline', build: {
  write: false, copyPublicDir: false, reportCompressedSize: false,
} })
const html = assets.find(a => a.fileName === 'index.html').source
const script = html.match(/<script[^>]*src="([^"]+\.js)"[^>]*><\/script>/)
const link = html.match(/<link[^>]*href="([^"]+\.css)"[^>]*>/)
if (!script || !link) throw new Error('构建产物中缺少脚本或样式。')
const js = assets.find(a => './' + a.fileName === script[1])?.code
const css = assets.find(a => './' + a.fileName === link[1])?.source
if (!js || !css) throw new Error('未找到离线构建资源。')
const sheet = await readFile('public/media/traffic-icons.png', 'base64')
const styles = css.replace(
  /(?:\.\.\/|\.\/|\/)media\/traffic-icons\.png/g,
  () => 'data:image/png;base64,' + sheet,
)
if (!styles.includes('data:image/png')) throw new Error('未能嵌入本地图标。')
const output = html
  .replace(script[0], '')
  .replace(link[0], () => '<style>' + styles + '</style>')
  .replace('</body>', () => '<script>' + js.replace(/<\/script/gi, '<\\/script') + '</script></body>')
await writeFile('十字路口交通调查.html', output)
console.log('离线版已生成，可直接打开「十字路口交通调查.html」')
