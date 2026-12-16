<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { Focus, Minus, Plus, RotateCcw, Scan, X } from 'lucide-vue-next'
import { createStage } from '../scene/stage'
import { bearings, type Direction } from '../survey/types'
import { cn, dirs, phaseAt, type Simulation } from './replay'

const props = defineProps<{ data: Simulation; time: number; frame: number[] }>()
const surface = ref<HTMLCanvasElement>(), labels = ref<HTMLElement>(), tail = ref<HTMLElement>()
const focus = ref<Direction | null>(null)
const missing = ref(false)
let stage: ReturnType<typeof createStage> | undefined
let observer: ResizeObserver | undefined
let x = 0, raf = 0, last = 0, animateUntil = 0
function draw(t:number) {
  raf = 0
  if (!stage || !surface.value?.clientWidth || !surface.value.clientHeight) return
  stage.draw(props.time, Math.min((t-last)/1000, 0.15), props.data)
  last = t
  if (t < animateUntil) raf = requestAnimationFrame(draw)
}
function invalidate(duration = 0) {
  animateUntil = Math.max(animateUntil, performance.now()+duration)
  if (!raf) raf = requestAnimationFrame(draw)
}
watch(() => [props.time, props.data], () => invalidate())
function view(action: 'wide' | 'reset') {
  select(null)
  stage?.[action]()
  invalidate(900)
}
function select(d: Direction | null) {
  focus.value = d
  stage?.select(d)
  invalidate(900)
}
function zoom(factor: number) { stage?.zoom(factor); invalidate(750) }
function down(e: PointerEvent) {
  if (e.button !== 0) return
  surface.value?.setPointerCapture(e.pointerId)
  x = e.clientX
}
function move(e: PointerEvent) {
  if (!surface.value?.hasPointerCapture(e.pointerId)) return
  stage?.turn((x-e.clientX)*0.008)
  x = e.clientX
  invalidate(750)
}
function lamp(d: Direction) {
  const span = phaseAt(props.data.lights, props.time)
  return span[2] === d ? span[3] : 'r'
}
onMounted(() => {
  const canvas = surface.value!
  try {
    if (!canvas.getContext('webgl2', { antialias:true, alpha:true, powerPreference:'high-performance' }))
      throw Error('WebGL 2')
    stage = createStage(canvas, Array.from(labels.value!.children) as HTMLElement[], tail.value!, true)
    observer = new ResizeObserver(() => {
      if (!canvas.clientWidth || !canvas.clientHeight) return
      stage?.resize()
      invalidate(400)
    })
    observer.observe(canvas)
    invalidate(450)
  } catch {
    missing.value = true
  }
})
onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  observer?.disconnect()
  stage?.dispose()
})
</script>

<template>
  <div class="junction">
    <canvas ref="surface" aria-label="SUMO 逐秒车辆轨迹" @pointerdown="down" @pointermove="move"
      @wheel.prevent="zoom(Math.exp(Math.max(-.5,Math.min(.5,-$event.deltaY*.002))))"></canvas>
    <div ref="tail" hidden></div>
    <div v-show="!focus && !missing" ref="labels" class="lane-labels">
      <button v-for="dir in bearings" :key="dir" :data-dir="dir" @click="select(dir)">
        <i :class="lamp(dir)"></i>{{ cn[dir] }}进口 <b>{{ frame[dirs.indexOf(dir)] }}</b> 辆
      </button>
    </div>
    <div v-if="!missing" class="tools3d">
      <button title="放大" aria-label="放大" @click="zoom(1.18)"><Plus /></button>
      <button title="缩小" aria-label="缩小" @click="zoom(0.84)"><Minus /></button>
      <button title="全景" aria-label="全景" @click="view('wide')"><Scan /></button>
      <button title="重置视角" aria-label="重置视角" @click="view('reset')"><RotateCcw /></button>
    </div>
    <button v-if="focus" class="focus" @click="select(null)"><Focus />{{ cn[focus] }}进口 · 排队 {{ frame[dirs.indexOf(focus)] }} 辆 <X /></button>
    <div v-if="missing" class="missing">
      <b>浏览器未能开启 WebGL 2</b>
      <p>开启硬件加速后可看三维车辆。信号与队列回放仍可使用。</p>
      <div v-for="d in bearings" :key="d"><i :class="lamp(d)"></i>{{ cn[d] }}进口　{{ frame[dirs.indexOf(d)] }} 辆</div>
    </div>
    <small v-else>拖动旋转　·　滚轮缩放　·　点击进口查看近景</small>
  </div>
</template>

<style scoped>
.junction{position:relative;overflow:hidden;background:radial-gradient(ellipse at center,#fffdf4 12%,#fbf1dc 100%);min-height:345px;flex:1}
canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab}
canvas:active{cursor:grabbing}
.lane-labels button,.focus,.tools3d{background:#fffffff2;box-shadow:0 2px 9px #5d554126;border:1px solid #ffffffed;position:absolute;z-index:1}
.lane-labels button,.focus{font-size:13px;padding:7px 11px;color:#445062;gap:4px;white-space:nowrap;border-radius:22px}
.lane-labels button{top:0;left:0;transition:background-color .2s}
.lane-labels button:hover,.focus:hover,.tools3d button:hover{background:#e9f6ff}
b{color:#202e3a;font-size:1.06em}
i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:3px;background:#e55d4d}
i.g{background:#12b578}i.y{background:#ecab28}
.tools3d{border-radius:12px;right:12px;top:50%;transform:translateY(-50%);display:grid;overflow:hidden}
.tools3d button{width:34px;height:35px;color:#5a6975}
.focus{top:12px;left:15px}
small{position:absolute;bottom:9px;left:12px;font-size:11px;color:#5c605d;padding:4px 7px;border-radius:6px;background:#fffaf1de;pointer-events:none}
.missing{position:absolute;inset:0;display:grid;place-content:center;gap:12px;line-height:1.6;color:#445062;padding:18px}
@media(max-width:700px){
  .junction{min-height:340px}
  .lane-labels button{padding:5px 7px;font-size:11px;gap:2px}
  .tools3d{right:9px;top:10px;transform:none;display:flex}
  .tools3d button{width:30px;height:30px}
  .focus{top:10px;left:9px;font-size:11px}
  small{font-size:10px}
}
</style>
