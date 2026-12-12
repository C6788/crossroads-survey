<script setup lang="ts">
import { ref, computed, onActivated, onDeactivated, onBeforeUnmount, onMounted } from 'vue'
import {
  Plus,
  Minus,
  RotateCcw,
  Pause,
  Play,
  X,
  ArrowRight,
  BookOpen,
  ChartNoAxesColumn,
} from 'lucide-vue-next'
import { createStage } from '../scene/stage'
import { approaches, maxQueue } from '../scene/lanes'
import { demoCycle, signal } from '../scene/timing'
import { bearings, byDirection, phases, phaseLabel, names, num, rows, observationTime } from '../survey'
import type { Direction } from '../survey/types'
const canvas = ref<HTMLCanvasElement>()
const labels = ref<HTMLElement>()
const playing = ref(true)
const selected = ref<Direction | null>(null)
const details = computed(() => byDirection.find((item) => item.dir === selected.value))
const road = computed(() => approaches.find((a) => a.direction === selected.value))
const times = computed(() => rows.filter((r) => r.direction === selected.value))
const phase = ref(signal(0))
const queues = ref([0, 0, 0, 0])
const queueSummary = computed(
  () => '模拟排队车辆 · ' + bearings.map((d, i) => names[d] + ' ' + queues.value[i] + ' 辆').join('，'),
)
const activeDirection = computed(() =>
  phase.value.light === 'red' ? null : phases[phase.value.index].direction,
)
const lightNames = { green: '绿灯', amber: '黄灯', red: '全红' }
const unavailable = ref(false)
let stage: ReturnType<typeof createStage> | undefined
let observer: ResizeObserver
let raf = 0,
  previous = 0,
  time = 0
function frame(now: number) {
  const dt = Math.max(0, (now - previous) / 1000)
  previous = now
  if (playing.value) time += dt
  const current = signal(time)
  if (current.tick !== phase.value.tick) phase.value = current
  const counts = stage?.draw(time, dt)
  if (counts?.some((n, i) => n !== queues.value[i])) queues.value = counts
  raf = requestAnimationFrame(frame)
}
function select(dir: Direction | null) {
  selected.value = dir
  stage?.select(dir)
}
function keyboard(e: KeyboardEvent) {
  if (document.querySelector('dialog[open]')) return
  if (e.key === 'Escape') select(null)
  if (selected.value) return
  if (e.key === 'ArrowLeft') stage?.turn(-0.25)
  if (e.key === 'ArrowRight') stage?.turn(0.25)
  if (e.key === '+' || e.key === '=') stage?.zoom(1.16)
  if (e.key === '-') stage?.zoom(0.86)
}
let lastX = 0
function startDrag(e: PointerEvent) {
  if (e.button !== 0 || selected.value) return
  canvas.value?.setPointerCapture(e.pointerId)
  lastX = e.clientX
}
function drag(e: PointerEvent) {
  if (!canvas.value?.hasPointerCapture(e.pointerId)) return
  stage?.turn((lastX - e.clientX) * 0.008)
  lastX = e.clientX
}
function wheel(e: WheelEvent) {
  if (selected.value) return
  stage?.zoom(Math.exp(-Math.max(-110, Math.min(110, e.deltaY)) * 0.0017))
}
onMounted(() => {
  const el = canvas.value!
  if (!el.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'high-performance' })) {
    unavailable.value = true
    return
  }
  stage = createStage(el, Array.from(labels.value!.children) as HTMLElement[])
  observer = new ResizeObserver(() => {
    if (el.clientWidth) stage?.resize()
  })
  observer.observe(el)
})
onActivated(() => {
  window.addEventListener('keydown', keyboard)
  previous = performance.now()
  frame(previous)
})
onDeactivated(() => {
  cancelAnimationFrame(raf)
  window.removeEventListener('keydown', keyboard)
  select(null)
  stage?.clearBlur()
})
onBeforeUnmount(() => {
  observer?.disconnect()
  stage?.dispose()
})
</script>
<template>
  <main class="home" :class="{ focused: selected }">
    <canvas
      ref="canvas"
      aria-label="十字路口三维模型，按住左键拖动旋转，滚轮缩放"
      @pointerdown="startDrag"
      @pointermove="drag"
      @wheel.prevent="wheel"
    ></canvas>
    <div v-if="unavailable" class="unavailable card">
      当前浏览器未开启 WebGL 2，开启硬件加速后可浏览三维路口。<RouterLink to="/data" class="primary"
        >查看调查数据</RouterLink
      >
    </div>
    <div ref="labels" class="labels" v-show="!selected && !unavailable">
      <button
        v-for="dir in bearings"
        :key="dir"
        class="pin"
        :class="dir === activeDirection ? phase.light : ''"
        @click="select(dir)"
      >
        {{ names[dir] }}
      </button>
    </div>
    <template v-if="!selected">
      <RouterLink class="widget live" to="/analysis" :title="queueSummary">
        <span>实时数据统计</span><ChartNoAxesColumn class="small-icon" />
        <div class="bars">
          <i
            v-for="(n, i) in queues"
            :key="i"
            :style="{ height: Math.max(6, (n / maxQueue) * 100) + '%' }"
          ></i>
        </div>
      </RouterLink>
      <RouterLink class="widget methods-link" to="/data"
        ><BookOpen class="small-icon" />调查方法总览</RouterLink
      >
      <div class="playback" v-if="!unavailable">
        <button
          class="icon-btn"
          :title="playing ? '暂停车流' : '播放车流'"
          :aria-label="playing ? '暂停车流' : '播放车流'"
          @click="playing = !playing"
        >
          <Pause v-if="playing" /><Play v-else />
        </button>
        <div
          class="phase-info"
          :title="'时钟对应实测时刻，倒计时按演示秒数计算。演示周期 ' + demoCycle + ' 秒。'"
        >
          <strong>{{ activeDirection ? phaseLabel(phase.index) + ' · 直行＋左转' : '全红清空' }}</strong>
          <div>
            <time>{{ observationTime(phase.observed) }}</time
            ><i class="lamp" :class="phase.light"></i> {{ lightNames[phase.light] }} {{ phase.left }} s
          </div>
        </div>
      </div>
      <div class="controls" v-if="!unavailable">
        <button class="icon-btn" aria-label="缩小" title="缩小" @click="stage?.zoom(0.82)"><Minus /></button>
        <button class="icon-btn" aria-label="放大" title="放大" @click="stage?.zoom(1.2)"><Plus /></button>
        <button class="icon-btn" aria-label="恢复视角" title="恢复视角" @click="stage?.reset()">
          <RotateCcw />
        </button>
      </div>
    </template>
    <template v-if="details && selected">
      <div class="dismiss" @click="select(null)"></div>
      <aside class="detail card">
        <div class="heading">
          <h2>{{ names[selected] }}调查数据</h2>
          <button class="icon-btn" aria-label="返回全景" @click="select(null)"><X /></button>
        </div>
        <div v-if="road" class="lane-counts">
          <strong>进口 {{ road.inbound }} 条</strong>
          <span>{{ road.left }} 条左转、<template v-if="road.sharedCount">{{ road.sharedCount }} 条直行兼左转、</template>{{ road.straight - road.sharedCount }} 条直行、1 条独立右转</span>
          <strong>出口 {{ road.outbound }} 条</strong>
          <span
            >{{ road.outbound - 1 }} 条接{{ names[road.throughFrom] }}直行，1 条接{{
              names[road.rightFrom]
            }}右转</span
          >
        </div>
        <div class="summary">
          <div>
            最大排队长度<strong>{{ details.queue.toFixed(1) }} <small>m</small></strong>
          </div>
          <div>
            平均延误<strong>{{ details.delay.toFixed(1) }} <small>s</small></strong>
          </div>
        </div>
        <h3>分时段记录 · {{ num(details.volume) }} 辆</h3>
        <div class="mini-table"><span>观测时段</span><span>排队长度</span><span>平均延误</span></div>
        <div v-for="r of times" :key="r.period" class="mini-table">
          <span>{{ r.period }}</span
          ><span>{{ r.queue.toFixed(1) }} m</span><span>{{ r.delay.toFixed(1) }} s</span>
        </div>
        <RouterLink class="primary" :to="{ path: '/data', query: { approach: selected } }"
          >查看{{ names[selected] }}记录<ArrowRight
        /></RouterLink>
      </aside>
    </template>
  </main>
</template>
<style scoped>
.home {
  position: relative;
  flex: 1;
  min-height: 0;
  isolation: isolate;
}
canvas {
  width: 100%;
  height: 100%;
  position: absolute;
  touch-action: none;
  cursor: grab;
  filter: drop-shadow(8px 13px 9px #72563642);
}
canvas:active {
  cursor: grabbing;
}
.pin,
.widget,
.playback,
.controls {
  position: absolute;
  background: #fffefbf5;
  box-shadow:
    0 5px 10px -4px #634a2c42,
    0 1px 4px #3928170c;
  border: 1px solid #f2ece1;
  border-radius: 0.72em;
  white-space: nowrap;
}
.pin {
  left: 0;
  top: 0;
  padding: 0.52em 0.85em;
  font-size: clamp(16px, 1.33vw, 24px);
  font-weight: 600;
  line-height: 1.35;
  transition:
    color 0.15s,
    background 0.15s,
    box-shadow 0.15s;
}
.pin:hover,
.widget:hover {
  background: white;
  color: #0b8fe9;
  box-shadow: 0 5px 14px #4487ae37;
}
.widget {
  top: 44%;
  transform: translateY(-50%);
  text-align: center;
  padding: 1.03em 0.92em;
  font-size: clamp(12px, 1vw, 20px);
  font-weight: 500;
}
.live {
  left: 2.1%;
}
.methods-link {
  right: 2.1%;
}
.bars {
  height: 2.2em;
  display: flex;
  gap: 0.19em;
  align-items: end;
  margin-top: 0.56em;
}
.bars i {
  flex: 1;
  background: #71b5e6;
  transition: height 0.25s;
  border-radius: 2px;
}
.bars i:nth-child(2) {
  background: #96cb74;
}
.bars i:nth-child(3) {
  background: #ffce4b;
}
.bars i:nth-child(4) {
  background: #fb9469;
}
.small-icon {
  display: none;
}
.playback,
.controls {
  display: flex;
  align-items: center;
  bottom: 3.5vh;
  padding: 0.32em;
  font-size: 0.94rem;
}
.controls {
  right: 2.3vw;
  gap: 0.25em;
}
.playback {
  left: 2.3vw;
  padding-right: 1em;
  gap: 0.5em;
  min-width: 11rem;
  font-variant-numeric: tabular-nums;
}
.lamp {
  width: 0.65em;
  aspect-ratio: 1;
  border-radius: 50%;
  background: #ef5049;
}
.lamp.green {
  background: #42c085;
}
.lamp.amber {
  background: #f8b226;
}
.pin.green {
  color: #126c45;
  border-color: #3eb781;
  background: #edfff5;
}
.pin.amber {
  color: #865600;
  border-color: #e9ad24;
  background: #fff7d8;
}
.phase-info {
  padding-block: 0.24em;
  white-space: nowrap;
}
.phase-info > div {
  display: flex;
  align-items: center;
  gap: 0.4em;
  font-size: 0.9em;
  color: #505965;
}
.phase-info time {
  margin-right: 0.3em;
}
.dismiss {
  position: absolute;
  inset: 0;
}
.detail {
  width: min(40vw, 490px);
  position: absolute;
  top: 50%;
  right: 4%;
  transform: translateY(-50%);
  max-height: 95%;
  overflow: auto;
  animation: reveal 0.37s ease-out;
}
@keyframes reveal {
  from {
    opacity: 0;
    translate: 25px 0;
  }
}
.lane-counts {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.32em 1em;
  margin-top: 0.85em;
  font-size: 0.9em;
  color: #505965;
}
.lane-counts strong {
  color: #272a2f;
}
.summary {
  display: flex;
  gap: 1rem;
  margin: 1.3rem 0;
}
.summary > div {
  flex: 1;
  font-size: 0.95rem;
  border-radius: 12px;
  background: #edf8ff;
  padding: 1em;
  color: #3675a3;
}
.summary > div + div {
  background: #fff6dd;
  color: #976821;
}
.summary strong {
  font-size: 1.97em;
  display: block;
}
.summary small {
  font-size: 0.6em;
}
.mini-table {
  display: grid;
  grid-template-columns: 1.65fr 1fr 1fr;
  padding: 0.66rem 0;
  border-bottom: 1px solid #eee;
  font-size: 0.93rem;
}
.mini-table span:not(:first-child) {
  text-align: right;
}
.detail h3 + .mini-table {
  color: #787d84;
  margin-top: 0.48rem;
}
.detail .primary {
  margin-top: 1.24em;
  width: 100%;
}
.unavailable {
  position: absolute;
  top: 40%;
  left: 18%;
  width: 64%;
  display: grid;
  gap: 1em;
}
@media (max-width: 740px) {
  .widget {
    top: 7%;
    display: flex;
    gap: 0.45em;
    align-items: center;
    padding: 0.7em;
  }
  .small-icon {
    display: inline-block;
    color: #188ece;
  }
  .bars {
    display: none;
  }
  .pin {
    font-size: 14px;
  }
  .detail {
    width: 94%;
    right: 3%;
    top: auto;
    bottom: 10px;
    transform: none;
    max-height: 55%;
  }
}
</style>
