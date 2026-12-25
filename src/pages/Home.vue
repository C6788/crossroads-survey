<script setup lang="ts">
import { ref, computed, watch, shallowRef, nextTick, onMounted, onBeforeUnmount, onActivated, onDeactivated } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Plus,
  Minus,
  RotateCcw,
  RotateCw,
  Pause,
  Play,
  X,
  ArrowRight,
  BookOpen,
  ChartNoAxesColumn,
  Scan,
  SkipBack,
} from 'lucide-vue-next'
import { friday } from '../friday/source'
import IntersectionView from '../intersection/IntersectionView.vue'
import { createFridayPlayback } from '../friday/scene'
import { signalAt, nextGreen, inGap, type Friday, type Frame, type Visible } from '../friday/replay'
import Inspector from '../friday/Inspector.vue'
import FridayInfo from '../friday/FridayInfo.vue'
import FridayStats from '../friday/FridayStats.vue'
import SundayInfo from '../components/SundayInfo.vue'
import { homeReplay as survey, isSunday, sundayReplay } from '../survey/homeReplay'
import { createBuffer } from '../survey/buffer'
import { createStage } from '../scene/stage'
import { approaches } from '../scene/lanes'
import { signal, lightNames, waitFor } from '../scene/timing'
import {
  summarize,
  clock,
  names,
  bearings,
  classes,
  moves,
  fmt,
  mean,
  type Direction,
} from '../survey'
import { queueAt, stoppedSeconds } from '../survey/motion'
const anomaly = { id: 'L5A-V008049', start: 35 * 60 + 39, freeze: 35 * 60 + 42 }
const gap = friday.gap
const gapLabel = '17:49:16.273–17:50:51'
const gapSeconds = Math.round(gap.end - gap.start)
let showingAnomaly = false
const useR2 = ref(false)
const locked = ref<number | null>(null)
const following = ref(false)
const inspected = shallowRef<Visible>()
const inspectTime = ref(0)
const opposite = ref(false)
let cursor: { x: number; y: number } | null = null
let press: { x: number; y: number; id: number | null } | undefined
let latest: Frame | undefined
function clearInspection() {
  showingAnomaly = false
  cursor = null
  locked.value = null
  following.value = false
  inspected.value = undefined
  press = undefined
}
function stopHover() {
  cursor = null
}
function pickAt(x: number, y: number, touch = false) {
  if (!latest || isSunday.value || waiting.value) return null
  return fridayStage?.hit(latest, x, y, touch) ?? null
}
function finishPress(e: PointerEvent) {
  if (!press || isSunday.value) return
  const start = press
  press = undefined
  if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) return
  clearInspection()
  locked.value = start.id
}
const fridayPlayback = createFridayPlayback(friday)
function videoFrame(time: number, dt: number, data: Friday) {
  const chosen = locked.value ?? (cursor && !infoOpen.value ? pickAt(cursor.x, cursor.y) : null)
  if (!fridayStage) return
  const frame = fridayPlayback(data, time, chosen)
  fridayStage.render(frame, dt, { index: chosen, follow: following.value })
  latest = frame
  const item = chosen === null ? undefined : frame?.visible.find((v) => v.index === chosen)
  if (!item && locked.value !== null) clearInspection()
  // Update the graph at the video's cadence, but always show the exact paused frame.
  const refresh = painted < 0 || Math.abs(time - inspectTime.value) >= 0.08 ||
    (!playing.value && time !== inspectTime.value)
  if (item?.index !== inspected.value?.index || (item && refresh)) {
    inspectTime.value = time
    inspected.value = item
  }
  opposite.value = locked.value === null && (!!visible.value || (!!cursor && cursor.x > window.innerWidth * 0.66))
  return frame
}
type Intersection = InstanceType<typeof IntersectionView>
const classicView = ref<Intersection>(),
  r2View = ref<Intersection>(),
  fridayFrame = shallowRef<Frame>(),
  canvas = ref<HTMLCanvasElement>(),
  labels = ref<HTMLElement>(),
  tail = ref<HTMLElement>()
const playing = ref(true),
  speed = ref(1),
  now = ref(0),
  live = ref(false),
  unavailable = ref(false)
const buffer = createBuffer(computed(() => sundayReplay.value ?? friday))
const { waiting, failed, buffered } = buffer
const selected = ref<Direction | null>(null)
const yielding = computed(() =>
  survey.value.yields.find((e) => e.walkers.length && e.start <= now.value && e.end > now.value),
)
const sundayPhase = computed(() => signal(survey.value, now.value))
const missing = computed(() => !isSunday.value && inGap(friday, now.value))
const fridayPhase = computed(() => signalAt(friday, now.value))
const phase = computed(() => isSunday.value ? sundayPhase.value : fridayPhase.value)
const status = shallowRef(queueAt([], 0))
const visible = computed(() => selected.value || live.value)
const obs = computed(() =>
  survey.value.rows.filter((v) => v.time <= now.value && (!selected.value || selected.value === v.dir)),
)
const stats = computed(() => summarize(obs.value))
const infoOpen = ref(false)
const block = computed(() =>
  sundayReplay.value?.blocks.find((b) => now.value >= b.from && now.value < b.until),
)
const estimated = computed(
  () =>
    sundayReplay.value?.estimated.filter(
      (r) => r.time <= now.value && (!selected.value || selected.value === r.dir),
    ) ?? [],
)
const lastMinute = computed(
  () => [...obs.value, ...estimated.value].filter((r) => r.time > now.value - 60).length,
)
const density = computed(() => {
  const roads = approaches.filter((r) => !selected.value || r.direction === selected.value)
  const count = status.value
    .filter((q) => !selected.value || q.dir === selected.value)
    .reduce((n, q) => n + q.present, 0)
  return count / (0.2 * roads.reduce((n, r) => n + r.inbound, 0))
})
const stops = computed(() =>
  sundayReplay.value?.stream?.stops ?? (sundayReplay.value?.trips ?? []).map((trip) => ({
    dir: trip.dir,
    cross: trip.cross,
    seconds: stoppedSeconds(trip),
  })),
)
const stopDelay = computed(() =>
  mean(stops.value.filter((v) => v.cross <= now.value && (!selected.value || selected.value === v.dir))
    .map((v) => v.seconds)),
)
const road = computed(() => approaches.find((r) => r.direction === selected.value))
const current = computed(() => status.value.find((q) => q.dir === selected.value))
const reference = computed(
  () =>
    survey.value.queues
      .filter((q) => q.dir === selected.value && q.aligned !== null)
      .sort((a, b) => Math.abs(a.aligned! - now.value) - Math.abs(b.aligned! - now.value))[0],
)
const countdown = computed(() => {
  const p = phase.value,
    d = selected.value
  if (!p) return '缺测'
  if ((d && d !== p.w.direction) || (p.light === 'red' && d)) {
    const n = isSunday.value ? waitFor(survey.value, d!, now.value) : nextGreen(friday, now.value, d!)
    return '红灯' + (Number.isFinite(n) ? ' ' + Math.ceil(n) + ' s' : '')
  }
  return lightNames[p.light] + ' ' + p.left + ' s'
})
const route = useRoute(),
  router = useRouter()
let sundayStage: ReturnType<typeof createStage> | undefined
let fridayStage: ReturnType<Intersection['initialize']> | undefined
let stage: typeof sundayStage | typeof fridayStage
let observer: ResizeObserver | undefined
let raf = 0,
  previous = 0,
  elapsed = 0,
  lastX = 0,
  painted = -1
watch([isSunday, useR2], async ([sunday], [wasSunday]) => {
  if (sunday !== wasSunday) {
    buffer.cancel()
    clearInspection()
    latest = undefined
  }
  cursor = null
  infoOpen.value = false
  painted = -1
  // Size a WebGL canvas only after Vue has applied v-show to the new host.
  await nextTick()
  activateStage()
  previous = performance.now()
})
function seek(t: number, resume = false) {
  if (!Number.isFinite(t)) return
  showingAnomaly = false
  painted = -1
  now.value = elapsed = Math.min(3600, Math.max(0, t))
  playing.value = resume && elapsed < 3600
}
function jumpToBlock(t: number) {
  infoOpen.value = false
  seek(t)
}
function example(id: string, t: number) {
  jumpToBlock(t)
  select(null)
  const index = friday.agents.findIndex((a) => a.id === id && a.start <= t && t < a.end)
  if (index >= 0) {
    locked.value = index
    following.value = true
  }
  playing.value = true
  speed.value = 1
}
function showAnomaly() {
  example(anomaly.id, anomaly.start)
  showingAnomaly = locked.value !== null
}
function setClock(e: Event) {
  const f = e.target as HTMLInputElement
  if (f.value) seek(f.valueAsNumber / 1000 - 61200)
  f.value = clock(now.value)
}
function restart() {
  seek(0)
  playing.value = true
}
function overview(wide: boolean) {
  select(null)
  if (wide) stage?.wide()
  else stage?.reset()
}
function toggle() {
  if (elapsed >= 3600) seek(0)
  playing.value = !playing.value
}
function frame(stamp: number) {
  const dt = Math.max(0, (stamp - previous) / 1000)
  previous = stamp
  if (playing.value && !waiting.value) {
    // Only the timeline example freezes on the overlap. Ordinary playback runs through it.
    const end = showingAnomaly ? anomaly.freeze : 3600
    elapsed = Math.min(end, elapsed + dt * speed.value)
    if (elapsed === end) {
      playing.value = false
      showingAnomaly = false
    }
  }
  const data = buffer.at(elapsed, speed.value)
  if (!data) {
    now.value = elapsed
    painted = -1
    raf = requestAnimationFrame(frame)
    return
  }
  const delta = Math.min(0.12, dt)
  const snapshot = 'agents' in data ? videoFrame(elapsed, delta, data) : undefined
  const next = 'agents' in data ? snapshot?.queues : sundayStage?.draw(elapsed, delta, data)
  const ticks = isSunday.value ? 1 : 2
  if ((!isSunday.value && inGap(friday, elapsed) !== missing.value) ||
      Math.floor(elapsed * ticks) !== Math.floor(painted * ticks) ||
      (visible.value && Math.abs(elapsed - painted) >= 0.2) ||
      (!playing.value && painted !== elapsed)) {
    now.value = painted = elapsed
    if (next) status.value = next
    if (snapshot) fridayFrame.value = snapshot
  }
  raf = requestAnimationFrame(frame)
}
function select(dir: Direction | null) {
  clearInspection()
  selected.value = dir
  live.value = false
  stage?.select(dir)
}
function keyboard(e: KeyboardEvent) {
  if (document.querySelector('dialog[open]')) return
  // The timeline keeps focus after a seek. Escape must still release a lock.
  if (e.key === 'Escape' && !isSunday.value && (inspected.value || locked.value !== null)) {
    clearInspection()
    return
  }
  if (/INPUT|SELECT/.test((e.target as HTMLElement).tagName)) return
  if (e.key === 'Escape') select(null)
  if (e.key === 'ArrowLeft') stage?.turn(-0.25)
  if (e.key === 'ArrowRight') stage?.turn(0.25)
  if (e.key === '+' || e.key === '=') stage?.zoom(1.16)
  if (e.key === '-') stage?.zoom(0.86)
}
function startDrag(e: PointerEvent) {
  if (e.button !== 0) return
  const host = e.currentTarget as HTMLElement
  if (!isSunday.value) {
    cursor = null
    press = { x: e.clientX, y: e.clientY, id: pickAt(e.clientX, e.clientY, e.pointerType === 'touch') }
  }
  host.setPointerCapture(e.pointerId)
  lastX = e.clientX
}
function drag(e: PointerEvent) {
  if (!(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
    if (!isSunday.value && e.pointerType !== 'touch' && locked.value === null) {
      cursor = { x: e.clientX, y: e.clientY }
    }
    return
  }
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) <= 6) return
  press = undefined
  stage?.turn((lastX - e.clientX) * 0.008)
  lastX = e.clientX
}
function activateStage() {
  const view = useR2.value ? r2View.value : classicView.value
  const host = isSunday.value ? canvas.value : view?.surface
  if (!host?.clientWidth || !labels.value || !tail.value) return
  const pins = Array.from(labels.value.children) as HTMLElement[]
  try {
    if (isSunday.value) {
      sundayStage ??= createStage(canvas.value!, pins, tail.value)
      stage = sundayStage
    } else {
      fridayStage = view!.initialize(pins, tail.value)
      stage = fridayStage
    }
    stage.resize()
    stage.select(selected.value)
    unavailable.value = false
    painted = -1
  } catch (error) {
    console.error(error)
    unavailable.value = true
  }
}
onMounted(() => {
  observer = new ResizeObserver(() => {
    if (canvas.value?.parentElement?.clientWidth) stage?.resize()
  })
  observer.observe(canvas.value!.parentElement!)
})
onActivated(() => {
  if (route.query.t != null) {
    isSunday.value = false
    seek(Number(route.query.t))
    router.replace({ path: '/' })
  }
  activateStage()
  window.addEventListener('keydown', keyboard)
  previous = performance.now()
  frame(previous)
})
onDeactivated(() => {
  buffer.cancel()
  cancelAnimationFrame(raf)
  window.removeEventListener('keydown', keyboard)
  select(null)
  sundayStage?.clearBlur()
  classicView.value?.clearBlur()
})
onBeforeUnmount(() => {
  observer?.disconnect()
  sundayStage?.dispose()
})
</script>
<template>
  <main class="home" :class="{ missing }" :data-scene="isSunday ? 'sunday' : useR2 ? 'r2' : 'classic'" :aria-busy="waiting" :data-replay-ready="!waiting && !unavailable">
    <div v-if="waiting && !unavailable" class="buffer-message card" role="status">
      <button v-if="failed" @click="buffer.retry">加载失败，点击重试</button>
      <span v-else>正在缓冲 {{ clock(now) }} 的回放…</span>
    </div>
    <IntersectionView
      view="classic"
      queue-label="视频估计队尾"
      v-show="!isSunday && !useR2"
      ref="classicView"
      class="classic-map"
      :class="{ pending: waiting }"
      description="周五视频轨迹全景，拖动旋转，滚轮缩放，点击车辆或行人查看详情"
      @pointerdown="startDrag"
      @pointermove="drag"
      @pointerup="finishPress"
      @pointerleave="stopHover"
      @pointercancel="press = undefined"
      :style="{ cursor: inspected && locked === null ? 'pointer' : undefined }"
      @wheel.prevent="stage?.zoom(Math.exp(Math.max(-0.5, Math.min(0.5, -$event.deltaY * 0.002))))"
    />
    <IntersectionView
      view="r2"
      description="周五视频轨迹鸟瞰，可旋转、缩放，点击人车查看详情"
      queue-label="视频估计队尾"
      v-show="!isSunday && useR2"
      class="friday-host"
      ref="r2View"
      :class="{ pending: waiting }"
      @pointerdown="startDrag"
      @pointermove="drag"
      @pointerup="finishPress"
      @pointerleave="stopHover"
      @pointercancel="press = undefined"
      :style="{ cursor: inspected && locked === null ? 'pointer' : undefined }"
      @wheel.prevent="stage?.zoom(Math.exp(Math.max(-0.5, Math.min(0.5, -$event.deltaY * 0.002))))"
    />
    <canvas
      v-show="isSunday"
      :class="{ pending: waiting }"
      ref="canvas"
      aria-label="三维交通回放，拖动旋转，滚轮缩放"
      @pointerdown="startDrag"
      @pointermove="drag"
      @wheel.prevent="stage?.zoom(Math.exp(Math.max(-0.5, Math.min(0.5, -$event.deltaY * 0.002))))"
    ></canvas>
    <div v-if="unavailable" class="unavailable card">
      当前浏览器未开启 WebGL 2，请开启硬件加速。<RouterLink class="primary" to="/analysis"
        >查看成果分析</RouterLink
      >
    </div>
    <Inspector
      v-if="!isSunday && inspected && !waiting && !unavailable && !infoOpen"
      :item="inspected"
      :time="inspectTime"
      :locked="locked !== null"
      :following="following"
      :opposite="opposite"
      @follow="following = !following"
      @close="clearInspection"
    />
    <FridayInfo v-if="infoOpen && !isSunday" @close="infoOpen = false" @example="example" />
    <SundayInfo
      v-if="infoOpen && sundayReplay"
      :data="sundayReplay"
      @close="infoOpen = false"
      @jump="jumpToBlock"
    />
    <div v-if="missing && !waiting && !unavailable && !visible" class="gap-notice card">
      <strong role="status">相机缺测约 {{ gapSeconds }} 秒</strong>
      <span>{{ gapLabel }}</span>
      <span>此段无视频，车流和信号未知</span>
      <button @click="seek(gap.end, playing)">跳至 17:50:51 <ArrowRight :size="15" /></button>
    </div>
    <div v-show="!waiting" ref="tail" class="tail" hidden></div>
    <div ref="labels" v-show="!visible && !unavailable && !waiting && !following">
      <button
        v-for="dir in bearings"
        :key="dir"
        class="pin"
        :class="phase?.w.direction === dir ? phase.light : ''"
        @click="select(dir)"
      >
        {{ names[dir] }}
      </button>
    </div>
    <template v-if="!unavailable">
      <template v-if="!visible">
        <button v-show="locked === null" class="widget live" @click="live = true">
          <ChartNoAxesColumn class="small-icon" />实时数据统计
          <div v-if="!missing" class="bars">
            <i v-for="q in status" :key="q.dir" :style="{ height: Math.min(100, Math.max(6, q.m / 2)) + '%' }"></i>
          </div>
        </button>
        <button v-if="isSunday" class="widget methods-link" @click="infoOpen = true">
          <BookOpen class="small-icon" />周日拟合说明
        </button>
      </template>
      <aside v-else-if="!isSunday" v-show="!waiting && locked === null" class="detail card">
        <FridayStats
          v-if="fridayFrame"
          :time="now"
          :frame="fridayFrame"
          :selected="selected"
          :countdown="countdown"
          @close="select(null)"
          @select="select"
          @follow="stage?.queueView()"
          @info="infoOpen = true"
          @resume="seek(gap.end, playing)"
        />
      </aside>
      <aside v-else v-show="!waiting" class="detail card">
        <div class="heading">
          <h2>{{ selected ? names[selected] : '全路口' }} · {{ clock(now) }}</h2>
          <button class="icon-btn" aria-label="返回全景" @click="select(null)"><X /></button>
        </div>
        <div v-if="road" class="lane-counts">
          <strong>进口 {{ road.inbound }} 条</strong
          ><span
            >{{ road.left }} 左转 · <template v-if="road.sharedCount">1 直左 · </template
            >{{ road.straight - road.sharedCount }} 直行 · 1 右转</span
          >
          <strong>出口 {{ road.outbound }} 条</strong><span>推算信号 · {{ countdown }}</span>
        </div>
        <div class="summary">
          <div>
            累计驶入{{ isSunday ? ' · 含推算' : ''
            }}<strong>{{ stats.volume + estimated.length }} <small>辆</small></strong>
          </div>
          <div>
            近 60 秒{{ isSunday ? ' · 含推算' : '' }}<strong>{{ lastMinute }} <small>辆</small></strong>
          </div>
        </div>
        <p v-if="isSunday" class="split-count">
          <span>视频记录 {{ stats.volume }} 辆</span><span>空档推算 {{ estimated.length }} 辆</span>
        </p>
        <div class="heading">
          <h3>车队模拟 · 停止线至队尾</h3>
          <button v-if="selected" class="link" @click="stage?.queueView()">查看队尾</button>
        </div>
        <div v-for="q in current ? [current] : status" :key="q.dir" class="queue-row">
          <span>{{ names[q.dir] }}</span
          ><span>{{ q.n }} 辆</span><b>{{ fmt(q.m, 1) }} m</b>
          <div class="meter"><i :style="{ width: q.m / 2 + '%' }"></i></div>
        </div>
        <div class="scale">
          <span v-for="m in [0, 50, 100, 150, 200]" :key="m">{{ m }} m</span>
        </div>
        <div v-if="isSunday" class="pair">
          <span>模拟密度 · 上游 200 m</span><b>{{ fmt(density, 1) }} 辆/km/车道</b>
        </div>
        <div v-if="isSunday" class="pair">
          <span>模拟平均停车延误 · 已过线</span>
          <b>{{ Number.isFinite(stopDelay) ? fmt(stopDelay, 1) + ' s' : '暂无过线车辆' }}</b>
        </div>
        <p v-if="selected && reference">
          人工记录 · 第 {{ reference.index }} 周期
          {{ reference.time == null ? '（时刻推算）' : clock(reference.time) }} · {{ reference.max }} m
        </p>
        <p v-if="current">
          模拟直行 / 左转 / 右转 · {{ current.byTurn.map((n) => fmt(n, 1)).join(' / ') }} m
        </p>
        <h3>视频调查样本 · 不含推算</h3>
        <div class="pair">
          <span>区间车速 · {{ stats.n }} 辆</span><b>{{ fmt(stats.speed) }} km/h</b>
        </div>
        <div class="pair">
          <span>视频平均延误</span><b>{{ fmt(stats.delay) }} s</b>
        </div>
        <h3>车型组成</h3>
        <div class="fleet">
          <span v-for="(c, i) in classes" :key="c"
            >{{ c }} <b>{{ stats.classes[i] }}</b
            ><i :style="{ width: (stats.classes[i] / (stats.volume || 1)) * 100 + '%' }"></i
          ></span>
        </div>
        <h3>已识别转向及缺失</h3>
        <p>
          <span v-for="(m, i) in [...moves, '未知']" :key="m">{{ m }} {{ stats.turns[i] }}　</span>
        </p>
        <button v-if="isSunday" class="primary" @click="infoOpen = true">
          周日拟合说明与原表<ArrowRight />
        </button>
      </aside>
      <div class="playback">
        <button class="icon-btn" title="从头播放" @click="restart">
          <SkipBack />
        </button>
        <button class="icon-btn" :aria-label="playing ? '暂停车流' : '播放车流'" @click="toggle">
          <Pause v-if="playing" /><Play v-else />
        </button>
        <div class="phase-info">
          <strong>{{
            now === 3600
              ? '回放结束'
              : !phase ? '视频缺测'
              : names[phase.w.direction] + ' · ' + lightNames[phase.light] + ' ' + phase.left + ' s'
          }}</strong>
          <div>
            <i v-if="phase" class="lamp" :class="phase.light"></i>
            <span v-if="isSunday" :class="{ inferred: !block }">
              {{ block ? block.name + ' 视频拟合' : now === 3600 ? '周日拟合' : '空档推算' }} ·
              {{
                yielding
                  ? names[yielding.dir][0] + '侧礼让'
                  : !block
                    ? '模拟配时'
                    : survey.segments[sundayPhase.w.segment].cycle + ' s'
              }}
            </span>
            <button v-else class="friday-info" title="周五视频轨迹说明" @click="infoOpen = true">
              {{ missing ? '约 95 秒' : now >= gap.end ? 'L5B' : 'L5A' }} · 相机时间
            </button>
          </div>
        </div>
        <input
          type="time"
          aria-label="跳转调查时间"
          step="1"
          min="17:00:00"
          max="18:00:00"
          :value="clock(now)"
          @focus="playing = false"
          @change="setClock"
        />
        <div class="timeline">
          <button class="icon-btn skip" title="回退 5 秒" aria-label="回退 5 秒" @click="seek(elapsed - 5, playing)">
            <RotateCcw /><span>5</span>
          </button>
          <div class="track">
            <div v-if="buffered" class="buffer-rail" title="绿色表示已缓冲的回放时段">
              <i v-for="(ready, i) of buffered" :key="i" :class="{ ready }"></i>
            </div>
            <input
              type="range"
              aria-label="调查时间轴"
              :aria-valuetext="clock(now) + (missing ? ' 相机缺测' : '')"
              :value="now"
              min="0"
              max="3600"
              step=".1"
              @input="seek(Number(($event.target as HTMLInputElement).value))"
            />
            <div class="bands" v-if="sundayReplay">
              <button
                v-for="b in sundayReplay.blocks"
                :key="b.name"
                :title="b.name + ' · ' + clock(b.from) + ' 至 ' + clock(b.until - 1) + ' 视频拟合'"
                :class="{ active: block === b }"
                :style="{ left: b.from / 36 + '%', width: (b.until - b.from) / 36 + '%' }"
                @click="seek(b.from)"
              >
                {{ b.name }}
              </button>
            </div>
            <template v-else>
              <button
                class="anomaly"
                :title="clock(anomaly.start) + ' · 跟随西进口货车，查看车速突变和车身重叠'"
                :style="{ left: anomaly.start / 36 + '%' }"
                @click="showAnomaly"
              >
                异常片段
              </button>
              <div class="camera-rail" aria-hidden="true">
                <i :style="{ left: gap.start / 36 + '%', width: (gap.end - gap.start) / 36 + '%' }"></i>
              </div>
              <button
                class="gap-marker"
                :class="{ active: missing }"
                :title="gapLabel + ' · 相机缺测约 95 秒'"
                :style="{ left: (gap.start + gap.end) / 72 + '%' }"
                @click="seek(gap.start)"
              >缺测 95秒</button>
              <button class="clip-b" title="17:50:51 · 切换到 L5B" @click="seek(gap.end)">L5B</button>
            </template>
          </div>
          <button class="icon-btn skip" title="快进 5 秒" aria-label="快进 5 秒" @click="seek(elapsed + 5, playing)">
            <RotateCw /><span>5</span>
          </button>
        </div>
        <select v-model.number="speed" aria-label="回放倍速">
          <option v-for="n in [1, 2, 5, 10, 30, 60]" :key="n" :value="n">{{ n }}×</option>
        </select>
      </div>
      <div class="controls" :class="{ compact: visible }">
        <button class="icon-btn" aria-label="缩小" @click="stage?.zoom(0.82)"><Minus /></button
        ><button class="icon-btn" aria-label="放大" @click="stage?.zoom(1.16)"><Plus /></button>
        <button
          class="icon-btn"
          :title="isSunday ? '查看完整 200 米道路' : useR2 ? '切换至原版长引道' : '切换至 R2 三维场景'"
          @click="isSunday ? overview(true) : (useR2 = !useR2)"
        >
          <Scan />
        </button>
        <button class="icon-btn" aria-label="恢复视角" @click="overview(false)">
          <RotateCcw />
        </button>
      </div>
    </template>
  </main>
</template>
<style scoped>
.friday-host {
  position: absolute;
  inset: 0;
  touch-action: none;
  cursor: grab;
}
.friday-host:active { cursor: grabbing; }
.friday-host.pending { opacity: .3; }
.friday-host :deep(canvas) { display: block; width: 100%; height: 100%; }
.friday-info:hover { color: #0879c6; text-decoration: underline; }
@media (min-width: 741px) and (max-width: 960px) {
  .home[data-scene='r2'] .detail { max-height: 48%; top: auto; bottom: 100px; width: 94%; }
  .home[data-scene='r2'] .controls.compact { top: 8px; bottom: auto; }
}
.tail {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none;
  background: #173c54;
  color: white;
  padding: 6px 10px;
  border-radius: 7px;
  font-size: 12px;
}
.tail::after {
  content: '';
  position: absolute;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  border: 5px solid transparent;
  border-top-color: #173c54;
}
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

.widget.live {
  display: block;
}
.playback {
  width: min(max(760px, 49rem), 72vw);
  padding: 0.48rem 0.75rem;
  gap: 0.55rem;
}
.playback select,
.playback input {
  font: inherit;
  color: inherit;
  border: 0;
  background: transparent;
}
.playback select {
  font-weight: 650;
  padding: 0.42rem;
  background: #edf7ff;
  color: #166aa4;
  border-radius: 0.6em;
}
.playback input[type='time'] {
  width: 8.7em;
  font-size: 0.92em;
}
.buffer-message {
  position: absolute;
  z-index: 8;
  left: 50%;
  top: 45%;
  transform: translate(-50%, -50%);
  padding: 0.8em 1em;
  white-space: nowrap;
}
canvas.pending { opacity: 0.3; }
.buffer-rail {
  position: absolute;
  inset: -5px 0 auto;
  display: flex;
  background: #dce5ea;
  border-radius: 2px;
  overflow: hidden;
}
.buffer-rail i { flex: 1; height: 3px; }
.buffer-rail .ready { background: #158a70; }
.timeline {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 4px;
  min-width: 0;
  min-height: 46px;
}
.timeline .skip {
  position: relative;
  width: 38px;
  height: 40px;
}
.skip svg {
  width: 25px;
  height: 25px;
}
.skip span {
  position: absolute;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
}
.track {
  position: relative;
  flex: 1;
  display: flex;
  min-width: 0;
  container-type: inline-size;
  margin-bottom: 14px;
}
.track input {
  width: 100%;
  accent-color: #279dea;
  cursor: pointer;
  margin: 0;
}
.track > button {
  position: absolute;
  top: 100%;
  translate: -50% 0;
  min-width: 36px;
  min-height: 22px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  color: #0b70b3;
}
.track > button:hover {
  background: var(--light);
}
.track .anomaly {
  padding-inline: 6px;
  translate: -90% 0;
  background: #e7f3fc;
  color: #155c90;
}
.track .anomaly:hover {
  background: #cde7fb;
  color: #104a76;
}
.track > button:before {
  content: '';
  background: #1581ce;
  position: absolute;
  height: 5px;
  width: 2px;
  top: -4px;
  pointer-events: none;
}
.track .anomaly::before {
  left: 90%;
}
@container (width < 225px) {
  .track .anomaly {
    padding-inline: 3px;
    font-size: 10px;
  }
  .track > button {
    min-width: 28px;
  }
}
.detail {
  max-height: calc(100% - 115px);
  top: calc(50% - 40px);
  width: min(40vw, 435px);
  font-size: 0.9em;
}
.detail h3 {
  margin: 1em 0 0.5em;
}
.detail p,
.scale {
  font-size: 0.88em;
  color: var(--muted);
  margin-top: 0.42em;
  line-height: 1.65;
}
.queue-row {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 0.28em;
  text-align: right;
  margin: 0.64em 0;
}
.queue-row span:first-child {
  text-align: left;
}
.meter {
  grid-column: span 3;
  background: #edf0f1;
  border-radius: 6px;
}
.meter i {
  display: block;
  height: 6px;
  border-radius: 6px;
  background: #69b37b;
}
.scale,
.pair {
  display: flex;
  justify-content: space-between;
}
.pair {
  margin-top: 0.35em;
}
.fleet {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.48em 1em;
  font-size: 0.9em;
}
.fleet b {
  float: right;
}
.fleet i {
  display: block;
  height: 3px;
  background: #4eaceb;
  border-radius: 1em;
}
@media (max-width: 960px) {
  .playback {
    width: calc(100% - 36px);
    left: 18px;
    bottom: 14px;
  }
  .controls {
    bottom: 100px;
    right: auto;
    left: 18px;
  }
  .detail {
    top: 10px;
    transform: none;
    right: 3%;
    max-height: calc(100% - 114px);
    width: min(440px, 90%);
  }
}
@media (max-width: 740px) {
  .playback {
    display: grid;
    grid-template-columns: auto auto 1fr auto auto;
    gap: 0.18em;
    padding: 0.6em;
  }
  .timeline {
    grid-row: 2;
    grid-column: 1/-1;
  }
  .timeline .skip {
    width: 42px;
    height: 44px;
  }
  .track > button {
    min-height: 25px;
  }
  .playback input[type='time'] {
    width: 7.8em;
    font-size: 11px;
  }
  .phase-info {
    font-size: 11px;
  }
  .controls {
    bottom: 128px;
  }
  .controls.compact {
    top: 8px;
    bottom: auto;
  }
  .detail {
    max-height: 52%;
    top: auto;
    bottom: 118px;
  }
  .widget.live {
    display: flex;
  }
}
.bands {
  position: absolute;
  inset: calc(100% + 2px) 0 auto;
  height: 4px;
  background: #efb967;
  border-radius: 4px;
}
.bands button {
  position: absolute;
  align-items: flex-start;
  border-top: 4px solid #87c9f2;
  font-size: 10px;
  line-height: 1.2;
  font-weight: 650;
  height: 17px;
  color: #32688b;
}
.bands .active,
.bands button:hover {
  color: #075a94;
  border-color: #138dda;
}
.split-count {
  display: flex;
  justify-content: space-around;
}
.split-count span:first-child {
  color: #1568a0;
}
.split-count span:last-child,
.inferred {
  color: #915812;
}
@media (max-width: 380px) {
  .playback {
    width: calc(100% - 16px);
    left: 8px;
    padding-inline: 5px;
    grid-template-columns: auto auto minmax(0, 1fr) auto auto;
  }
  .playback .icon-btn {
    width: 1.95em;
  }
  .playback select {
    padding-inline: 0.18em;
  }
  .phase-info > div {
    font-size: 0.84em;
    gap: 0.25em;
    white-space: normal;
  }
}
.camera-rail {
  position: absolute;
  inset: 100% 7px auto;
  height: 4px;
  background: #94ccec;
  border-radius: 4px;
  pointer-events: none;
}
.camera-rail i {
  position: absolute;
  height: 100%;
  background: #c35b09;
}
.track .anomaly, .track .gap-marker, .track .clip-b {
  top: calc(100% + 4px);
  min-height: 19px;
}
.track .gap-marker {
  translate: -78% 0;
  color: #914000;
  background: #ffead1;
  padding: 0 4px;
}
.track .gap-marker::before { left: 78%; background: #c35b09; }
.track .gap-marker.active, .track .gap-marker:hover { color: white; background: #a64b09; }
.track .clip-b { right: -5px; translate: none; min-width: 26px; }
.track .clip-b::before { display: none; }
.home:not([data-scene="sunday"]) .track { margin-bottom: 21px; }
@container (width < 270px) {
  .track .anomaly { font-size: 10px; padding-inline: 2px; }
  .track .gap-marker { font-size: 10px; padding-inline: 2px; translate: -82% 0; }
  .track .clip-b { right: -10px; font-size: 10px; }
}
.missing :is(.classic-map, .friday-host) { opacity: .36; filter: grayscale(.85); }
.gap-notice {
  position: absolute;
  top: 7%;
  left: 50%;
  translate: -50% 0;
  display: grid;
  justify-items: center;
  gap: 5px;
  padding: 14px 22px;
  font-size: 13px;
  white-space: nowrap;
  color: #645545;
  font-variant-numeric: tabular-nums;
}
.gap-notice strong { color: #974705; font-size: 16px; }
.gap-notice button {
  margin-top: 3px;
  display: flex;
  align-items: center;
  gap: 6px;
  color: #076aa8;
  font-weight: 650;
}
@media (max-width: 740px) {
  .gap-notice { top: 14%; padding: 10px 15px; }
  .missing .detail { max-height: min(68%, calc(100% - 180px)); }
}
</style>
