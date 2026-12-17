<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { ArrowRight, Play, Pause, SkipBack, SkipForward, Sparkles, Download, Clock3, Power, Flag, ChevronRight } from 'lucide-vue-next'
import Intersection from '../control/Intersection.vue'
import raw from '../control/examples.json?raw'
import { cases, clock, cn, colors, decode, describe, dirs, exportFile, fmt, ink, label, phaseAt, signed, tone,
  type Decision, type Example, type Pair, type Side } from '../control/replay'

const examples: Example[] = JSON.parse(raw)
// A static deployment (including GitHub Pages) never probes a visitor's machine.
const canConnect = !import.meta.env.DEV && location.protocol === 'http:' && location.hostname === '127.0.0.1'
const demoLabel = location.protocol === 'file:' ? '离线演示' : import.meta.env.DEV ? '独立预览' : '在线演示'
const seedName = (id: number) => cases[(id-78000000)%12]
const groupNumber = (id: number) => Math.floor((id-78000000)/12)
const seed = computed(() => 78000000 + scenario.value + group.value*12)
const r = shallowRef<Decision>(examples[1].result), pair = shallowRef<Pair>()
const draft = ref(''), demo = ref(1), scenario = ref(5), group = ref(0), start = ref(300)
const online = ref(false), loaded = ref(false), busy = ref(false), error = ref(false), message = ref('')
const side = ref<Side>('plan'), time = ref(0), playing = ref(false), speed = ref(1)
const sides: Side[] = ['base','plan']
const names = { base:'原方案', plan:'指令方案' }
const frame = (k: Side) => pair.value![k].frames[Math.floor(time.value-r.value.start)]
const now = computed(() => pair.value ? frame(side.value) : [0,0,0,0,0,0])
const light = (k: Side) => phaseAt(r.value[k].spans, time.value)
const validSeconds = computed(() => r.value.finish - r.value.start)
const percent = (t:number) => (100*(t-r.value.start)/validSeconds.value) + '%'
const edited = computed(() => draft.value !== r.value.text || seed.value !== r.value.seed || start.value !== r.value.start)
const first = computed(() => r.value.plan.edits[0]?.[0])
const change = computed(() => r.value.changed ? describe(r.value.plan.name) :
  r.value.goal.mode === 'base' ? '恢复原联合控制' : '本次保留原配时')
const direct = computed(() => ['set','add','cut','fixed'].includes(r.value.goal.mode))
const goalText = (g:Decision['goal']) => [g.target, g.label + (g.seconds ? ' '+g.seconds+' 秒':''),
  g.duration % 60 ? g.duration+' 秒':g.duration/60+' 分钟'].join(' · ')
const metrics = computed(() => {
  const a = r.value.base, b = r.value.plan
  const list = [
    { label:'全路口等待', old:a.metrics.wait, next:b.metrics.wait, diff:r.value.saved, unit:'车秒' },
    { label:'通过量', old:a.metrics.passed, next:b.metrics.passed, diff:b.metrics.passed-a.metrics.passed, unit:'辆' },
  ]
  if (r.value.goal.arms) list.unshift({label:r.value.goal.target+'等待',old:a.target_wait,next:b.target_wait,diff:r.value.target_saved,unit:'车秒'})
  else {
    const n = a.metrics.tail.reduce((x,y)=>x+y), m = b.metrics.tail.reduce((x,y)=>x+y)
    list.push({label:'期末排队',old:n,next:m,diff:n-m,unit:'辆'})
  }
  return list
})
const options = [1,8,2,0,3,4,5,6,7,9,10,11]
const rejection:Record<string,string> = {no_improvement:'目标等待未减少',network_cost:'全路口代价过高',
  other_wait:'其他进口久等',weighted_cost:'加权等待未减少',ok:'满足约束'}
let raf = 0, previous = 0, poll = 0, generation = 0
let disposed = false
const abort = new AbortController()
function seek(t: number) {
  playing.value = false
  time.value = Math.min(r.value.finish,Math.max(r.value.start,t))
}
function tick(stamp:number) {
  if (!playing.value) return
  time.value = Math.min(r.value.finish,time.value+speed.value*Math.min(.35,(stamp-previous)/1000))
  previous = stamp
  if (time.value >= r.value.finish) playing.value = false
  else raf = requestAnimationFrame(tick)
}
function play() {
  if (time.value >= r.value.finish) seek(r.value.start)
  playing.value = !playing.value
}
watch(playing, on => {
  cancelAnimationFrame(raf)
  if (on) {
    previous = performance.now()
    raf = requestAnimationFrame(tick)
  }
})
function note(s:string, bad = false) { message.value = s; error.value = bad }
function invalidate() { if (!busy.value) note('') }
async function display(ex: Example, i: number) {
  const ticket = ++generation
  playing.value = false
  const decoded = await decode(ex)
  if (ticket !== generation || disposed) return
  const data = ex.result
  demo.value = i
  draft.value = data.text
  group.value = groupNumber(data.seed)
  scenario.value = (data.seed-78000000)%12
  start.value = data.start
  r.value = data
  pair.value = decoded
  side.value = 'plan'
  seek(first.value ?? data.start)
  note('')
}
async function loadExample(i:number) {
  if (i<0 || busy.value) return
  try { await display(examples[i],i) }
  catch {
    demo.value = examples.findIndex(ex => ex.result === r.value)
    note('示例校验失败。请使用支持 gzip 和 Web Crypto 的浏览器，并检查轨迹文件。',true)
  }
}
async function status() {
  if (!canConnect || busy.value || disposed) return
  try {
    const data = await (await fetch('/status',{signal:abort.signal,cache:'no-store'})).json()
    online.value = data.app === 'crossroads-natural-v1' && data.configured
    loaded.value = online.value && data.ready
  } catch { online.value = loaded.value = false }
}
async function send(mode:'run'|'preview'|'stop') {
  if (!online.value || busy.value) return
  if (!draft.value.trim() && mode!=='stop') return note('请先输入希望实现的配时目标。',true)
  playing.value = false
  busy.value = true
  const since = Date.now()
  const progress = () => note(({stop:'正在释放模型',preview:'正在解析目标',run:'正在解析、比较方案并生成三维轨迹'})[mode] +
    ' · '+ Math.round((Date.now()-since)/1000)+' 秒')
  progress()
  const timer = window.setInterval(progress,1000)
  try {
    const response = await fetch('/command',{method:'POST',signal:abort.signal,
      headers:{'Content-Type':'application/json','X-Sumo-Local':'v1'},
      body:JSON.stringify({text:draft.value.trim(),seed:seed.value,start:start.value,preview:mode==='preview',stop:mode==='stop'})})
    const data = await response.json()
    if (!response.ok && data.ok) throw Error('请求失败')
    if (!data.ok) { note((data.error || '未能执行。')+' 当前回放未改变。',true); return }
    if (mode === 'stop') note('已释放模型。下次提交时会重新加载。')
    else if (mode === 'preview') note('解析结果　'+goalText(data.result.goal)+'。当前回放未改变。')
    else {
      await display(data,-1)
      note('新方案已载入。模型空闲 3 分钟后自动释放。')
    }
  } catch (ex) {
    if (disposed) return
    const reason = ex instanceof Error && ex.message.includes('不匹配') ? ex.message : '配时请求失败，请检查本机服务。'
    note(reason+' 当前回放未改变。',true)
  }
  finally { window.clearInterval(timer); busy.value=false; void status() }
}
function key(e:KeyboardEvent) {
  if (/INPUT|SELECT|TEXTAREA|BUTTON|SUMMARY|A/.test((e.target as HTMLElement)?.tagName) || document.querySelector('dialog[open]')) return
  if (e.code === 'Space') { e.preventDefault(); play() }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); seek(time.value + (e.key==='ArrowLeft'?-5:5)) }
}
onMounted(() => {
  void loadExample(1)
  void status()
  if (canConnect) poll = window.setInterval(status,12000)
  window.addEventListener('keydown',key)
})
onBeforeUnmount(() => {
  disposed=true
  abort.abort()
  cancelAnimationFrame(raf)
  window.clearInterval(poll)
  window.removeEventListener('keydown',key)
})
</script>

<template>
  <main class="signal-lab">
    <div class="workspace">
      <section class="scene card" aria-label="三维仿真对照">
        <div class="scene-head">
          <div class="side-switch" aria-label="切换显示方案">
            <button v-for="k in sides" :key="k" :aria-pressed="side===k" @click="side=k">{{ names[k] }}</button>
          </div>
          <div class="phase" v-if="pair">
            <i :class="light(side)[3]"></i>{{ time>=r.finish?'回放结束':label(light(side)) }}
            <b>{{ Math.ceil(light(side)[1]-time) }} 秒</b>
          </div>
          <div class="live">排队 <b>{{ now.slice(0,4).reduce((x,y)=>x+y,0) }}</b> 辆　累计等待 <b>{{ fmt(now[4]) }}</b> 车秒</div>
        </div>
        <Intersection v-if="pair" :data="pair[side]" :time="time" :frame="now"/>
        <div class="wait" v-else>正在载入逐秒轨迹…</div>
        <div class="deck">
          <div class="transport">
            <button title="后退 5 秒" aria-label="后退 5 秒" @click="seek(time-5)"><SkipBack /></button>
            <button class="play" :aria-label="playing?'暂停':'播放'" @click="play"><Pause v-if="playing"/><Play v-else/></button>
            <button title="前进 5 秒" aria-label="前进 5 秒" @click="seek(time+5)"><SkipForward /></button>
            <strong>{{ clock(time) }}</strong><span>/ {{ clock(r.finish) }}</span>
            <select v-model.number="speed" aria-label="倍速">
              <option v-for="n in [0.5,1,2,4,8,16]" :value="n" :key="n">{{ n }}×</option>
            </select>
            <button class="jump" :disabled="first==null" @click="seek(first!)"><Flag />首次调整</button>
            <button class="jump" :disabled="r.finish===r.end" @click="seek(r.end)"><Clock3 />恢复段</button>
          </div>
          <div class="tracks">
            <div v-for="k in sides" :key="k" class="track" :class="{chosen:side===k}">
              <button @click="side=k">{{ names[k] }}</button>
              <div class="ribbon">
                <span v-for="s in r[k].spans" :key="s[0]" :title="clock(s[0])+' – '+clock(s[1])+' '+label(s)"
                  :style="{width:percent(s[1]-s[0]+r.start),backgroundColor:ink(s)}">{{ s[3]==='g' && (s[1]-s[0])/validSeconds>.04 ? cn[s[2]]:'' }}</span>
                <em :style="{left:percent(r.end)}"></em><b :style="{left:percent(time)}"></b>
              </div>
            </div>
            <input type="range" step=".1" aria-label="回放进度" :min="r.start" :max="r.finish" :value="time"
              @input="seek(Number(($event.target as HTMLInputElement).value))" />
          </div>
          <div class="legend">
            <span v-for="d in dirs" :key="d"><i :style="{background:colors[d]}"></i>{{ cn[d] }}</span>
            <span><i :style="{background:colors.y}"></i>黄灯</span><span><i :style="{background:colors.r}"></i>全红</span>
            <span class="clock">{{ time>=r.end?'指令已结束':'指令生效中' }}　{{ clock(r.start) }} – {{ clock(r.end) }}</span>
          </div>
        </div>
      </section>
      <aside>
        <section class="card composer">
          <div class="row">
            <h2><Sparkles />自然语言配时</h2>
            <span class="source">{{ online ? '完整配时' : demoLabel + ' · 仅回放' }}</span>
          </div>
          <label class="examples">示例回放
            <select :value="demo" :disabled="busy" aria-label="示例回放" @change="loadExample(Number(($event.target as HTMLSelectElement).value))">
              <option v-if="demo===-1" value="-1" disabled>本次新指令</option>
              <option v-for="i in options" :key="i" :value="i">{{ examples[i].result.text }}</option>
            </select>
          </label>
          <template v-if="online">
            <textarea v-model="draft" maxlength="120" rows="2" aria-label="配时目标" placeholder="例如，未来五分钟优先疏通北进口"
              :disabled="busy" @input="invalidate" @keydown.ctrl.enter.prevent="send('run')"></textarea>
            <div class="conditions">
              <label>车流场景<select v-model.number="scenario" :disabled="busy" aria-label="车流场景" @change="invalidate">
                <option v-for="(s,i) in cases" :key="i" :value="i">{{ s }}</option>
              </select></label>
              <label>组次<select v-model.number="group" :disabled="busy" aria-label="组次" @change="invalidate">
                <option v-for="i in 10" :key="i" :value="i-1">第 {{ i }} 组</option>
              </select></label>
              <label>预热后开始<select v-model.number="start" :disabled="busy" aria-label="开始时间" @change="invalidate">
                <option v-for="i in 27" :key="i" :value="(i-1)*60">{{ clock((i-1)*60) }}</option>
              </select></label>
            </div>
            <div class="submit">
              <button :disabled="busy" @click="send('preview')">解析</button>
              <button :disabled="busy" class="primary" @click="send('run')">{{ busy?'正在处理':'执行配时' }}<ArrowRight /></button>
            </div>
            <button v-if="loaded" class="link release" :disabled="busy" @click="send('stop')"><Power />释放模型</button>
          </template>
          <div v-else class="offline">
            <p>可切换 {{ examples.length }} 组预计算的 SUMO 回放，比较同一车流下的两套配时。</p>
            <p v-if="canConnect">本机桥接服务未就绪。请检查第五轮客户端配置或重新启动服务。</p>
            <p v-else>此页面不能提交新指令。完整配时需要在已接入第五轮服务的电脑上启动本地客户端。</p>
          </div>
          <p role="status" v-if="message || edited" :class="{loss:error}">{{ message || '输入已改变，当前仍显示上次结果。' }}</p>
        </section>
        <section class="card report">
          <div class="row">
            <h3>配时效果</h3>
            <span class="source">{{ demo===-1?'本次计算':'已验证回放' }}</span>
          </div>
          <p class="title">{{ r.text }}</p>
          <small>{{ seedName(r.seed) }} · 第 {{ groupNumber(r.seed)+1 }} 组 · {{ clock(r.start) }} – {{ clock(r.end) }}</small>
          <div class="totals" v-for="m in metrics" :key="m.label">
            <div>{{ m.label }}<small>{{ fmt(m.old) }} → {{ fmt(m.next) }} {{ m.unit }}</small></div>
            <b :class="tone(m.diff)">{{ m.diff === 0 ? '持平' : (m.label==='通过量'? signed(m.diff):signed(-m.diff)) }}<small v-if="m.diff"> {{ m.unit }}</small></b>
          </div>
          <div class="reason">
            <b>{{ change }}</b>
            <p v-if="direct">指定秒数优先执行，可能增加全口等待。{{ r.plan.limited ? '部分绿灯已触及时长限制。':'' }}</p>
            <p v-else-if="!r.changed && r.goal.mode!=='base'">备选方案未能同时降低目标等待并满足其他方向的限制。</p>
            <p v-else>指令结束后回到原控制器，含恢复段全口等待变化 {{ signed(-r.after_saved) }} 车秒。</p>
          </div>
        </section>
      </aside>
    </div>
    <section class="card details">
      <div class="row">
        <div><h3>同一车流下的配时对照</h3>
          <p>{{ goalText(r.goal) }}　·　车流 {{ r.seed }}　·　{{ r.variants.length }} 个方案</p></div>
        <div class="export"><button @click="exportFile(r,'csv')"><Download/>配时 CSV</button><button @click="exportFile(r,'json')"><Download/>结果 JSON</button></div>
      </div>
      <div class="tables">
        <div class="scroll"><table>
          <thead><tr><th>进口</th><th>原等待</th><th>新等待</th><th>变化（车秒）</th><th>累计绿灯（秒）</th></tr></thead>
          <tbody><tr v-for="(d,i) in dirs" :key="d" :class="{emphasis:r.goal.arms.includes(d)}">
            <td>{{ cn[d] }}进口</td><td>{{ fmt(r.base.metrics.arms[i]) }}</td><td>{{ fmt(r.plan.metrics.arms[i]) }}</td>
            <td :class="tone(r.base.metrics.arms[i]-r.plan.metrics.arms[i])">{{ signed(r.plan.metrics.arms[i]-r.base.metrics.arms[i]) }}</td>
            <td>{{ r.base.green[i] }} → {{ r.plan.green[i] }}</td>
          </tr></tbody>
        </table></div>
        <div class="scroll"><table>
          <thead><tr><th>方案</th><th>目标等待</th><th>全口等待</th><th>选择依据</th></tr></thead>
          <tbody><tr v-for="(v,i) in r.variants" :key="i" :class="{emphasis:i===r.choice}">
            <td>{{ describe(v.name) }}</td><td>{{ fmt(v.target_wait) }}</td><td>{{ fmt(v.metrics.wait) }}</td>
            <td>{{ i===r.choice?'已采用':i===0?'原方案':rejection[v.reason] }}</td>
          </tr></tbody>
        </table></div>
      </div>
      <div class="edits" v-if="r.plan.edits.length">
        <b>跳到调整时刻</b>
        <button v-for="[t,d,,action] in r.plan.edits" :key="t" @click="side='plan';seek(t)">
          {{ clock(t) }} {{ cn[d] }}{{ action==='switch'?'切相':'延长' }}<ChevronRight/>
        </button>
      </div>
      <p>计时从 330 秒预热结束后开始。上方两条相位带按同一时间轴对齐，浅色为恢复段。绿色数字表示改善，橙色表示变差。等待含停车和待发车辆，单位为车秒。</p>
      <p>基线为第五轮 PPO 与 7B 动作收益及风险评估。使用已知测试车流试算，优先指令允许全口等待最多增加 8%。明确指定秒数时按相位边界执行。每条指令独立计算。</p>
      <p>第五轮使用简化路网，东、南、北进口的直行车道各比首页少一条。轨迹按转向与逐秒进度映射，额外车道不分摊车流。排队、通过量和等待来自原仿真，包含画面外车辆。右转让行，未模拟行人。结果仅适用于该仿真路网。</p>
    </section>
  </main>
</template>

<style scoped src="../styles/control.css"></style>
