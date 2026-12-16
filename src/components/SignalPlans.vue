<script setup lang="ts">
import { computed, ref } from 'vue'
import { clock, names, order, segments, windows, survey, round } from '../survey'
import round2 from '../../survey/pedestrian/round-2.png?inline'
import round3 from '../../survey/pedestrian/round-3.png?inline'
import round4 from '../../survey/pedestrian/round-4.png?inline'
import { crosswalks, plans } from '../survey/signals'
import GridTable from './GridTable.vue'

const segment = defineModel<number>('segment', { required: true })
const chosen = computed({
  get: () => segments[segment.value].plan,
  set: (value: number) => {
    segment.value = segments.findIndex((g) => g.plan === value)
  },
})
const walk = ref(false)
const plan = computed(() => plans[chosen.value])
const origin = computed(() => (walk.value ? plan.value.walk : plan.value.motor))
const palette = ['红灯', '绿灯', '黄灯', '全红']
const strips = computed(() => {
  const p = plan.value
  let start = 0
  return (walk.value ? crosswalks : order.map((d) => names[d])).map((name, i) => {
    const parts: { from: number; n: number; color: number }[] = []
    const add = (from: number, n: number, color: number) => {
      if (n > 0) parts.push({ from, n, color })
    }
    if (walk.value) {
      let prev = 0
      for (const [a, b] of p.bars[i]) {
        add(prev, a - prev, 0)
        add(a, b - a, 1)
        prev = b
      }
      add(prev, p.cycle - prev, 0)
    } else {
      add(0, start, 0)
      add(start, p.green[i], 1)
      start += p.green[i]
      add(start, 3, 2)
      start += 3
      add(start, p.red[i], 3)
      start += p.red[i]
      add(start, p.cycle - start, 0)
    }
    return { name, parts }
  })
})
const originals = [round2, round3, round4]
function greenTimes(i: number) {
  return plan.value.bars[i].map(([a, b]) => b - a).join(' + ') + ' 秒'
}
const all = windows.map((w) => {
  const g = segments[w.segment],
    a = Math.max(g.from, w.start),
    b = w.end
  const green = Math.max(0, Math.min(b, w.start + w.green) - a)
  const amber = Math.max(0, Math.min(b, w.start + w.green + w.yellow) - a - green)
  return {
    a,
    cells: [
      clock(a),
      clock(b),
      names[w.direction],
      plans[g.plan].name,
      g.shift,
      green,
      amber,
      b - a - green - amber,
    ],
  }
})
const events = survey.yields
</script>
<template>
  <div class="tools">
    <select v-model.number="chosen" aria-label="图示轮次">
      <option v-for="(p, i) in plans" :key="i" :value="i">{{ p.name }} · {{ p.cycle }} 秒</option>
    </select>
    <button
      v-for="(label, i) in ['机动车', '行人']"
      :key="label"
      class="switch"
      :aria-pressed="walk === !!i"
      @click="walk = !!i"
    >
      {{ label }}
    </button>
    <span class="legend" v-for="(c, i) in palette.slice(0, walk ? 2 : 4)" :key="c"
      ><i :class="'c' + i"></i>{{ c }}</span
    >
  </div>
  <p class="note">
    12 月 6 日{{ walk ? '行人配时 · 方向复核后' : '机动车原图' }} · {{ clock(origin) }} 至
    {{ clock(origin + plan.cycle) }}。色条标注秒数，点击跳至周五对应时刻（L5A 加 54 秒）。
  </p>
  <div class="bands">
    <div v-for="row in strips" :key="row.name" class="band">
      <b>{{ row.name }}</b>
      <div>
        <RouterLink
          v-for="p in row.parts"
          :key="p.from"
          :class="'c' + p.color"
          :style="{ width: (100 * p.n) / plan.cycle + '%' }"
          :to="{ path: '/', query: { t: origin + p.from + 54 } }"
          :title="
            row.name +
            ' · ' +
            palette[p.color] +
            ' ' +
            p.n +
            ' 秒 · 原图 ' +
            clock(origin + p.from) +
            ' 至 ' +
            clock(origin + p.from + p.n) +
            ' · 回放 ' +
            clock(origin + p.from + 54)
          "
        >
          {{ p.n >= 10 ? p.n : '' }}
        </RouterLink>
      </div>
    </div>
  </div>
  <template v-if="walk">
    <p class="note">
      <strong>南侧方向已复核</strong>　南进绿灯 {{ greenTimes(2) }}，南出绿灯
      {{ greenTimes(3) }}。两行与原图互换，其他方向不变。行人遇到尚未驶离的车辆会等待。
    </p>
    <details class="original">
      <summary>对照{{ plan.name }}行人配时原图</summary>
      <div>
        <img :src="originals[chosen]" :alt="plan.name + '行人配时原图，保留调查时的南进、南出标注'" />
      </div>
    </details>
  </template>
  <GridTable
    title="周五机动车配时 · 校时推算"
    :head="['回放开始', '回放结束', '放行进口', '配时', '校时 s', '绿灯 s', '黄灯 s', '全红 s']"
    :data="all.map((v) => v.cells)"
    :times="all.map((v) => v.a)"
    :size="5"
  />
  <p class="note">
    西 → 东 → 南 → 北，直行与左转同放。17:50:10 切换至 L5B，原图时钟减 41 秒。首尾及拼接处按实际回放区间截取。
  </p>
  <GridTable
    title="独立右转礼让 · 模拟"
    :head="['车辆', '进口', '等待开始', '等待结束', '等待 s', '过街人数']"
    :data="
      events.map((e) => [
        e.id,
        names[e.dir],
        clock(e.start),
        clock(e.end),
        round(e.end - e.start),
        e.walkers.length,
      ])
    "
    :times="events.map((e) => e.start)"
    :size="5"
  />
  <p class="note">
    统计车头距让行线 3 米内、速度低于 0.5 米/秒且连续至少 6 秒的等待。人数与等待原因均为模拟，未计入调查。
  </p>
</template>
<style scoped>
.switch {
  padding: 0.48em 0.9em;
  border-radius: 10px;
  background: #f3f5f6;
}
.switch[aria-pressed='true'] {
  background: #e4f4ff;
  color: #146ca5;
  font-weight: 600;
}
.legend {
  display: inline-flex;
  gap: 0.35em;
  align-items: center;
  color: #55636b;
}
.legend i {
  width: 0.75em;
  height: 0.75em;
  border-radius: 3px;
}
.bands {
  display: grid;
  gap: 0.62rem;
  margin: 1rem 0;
  font-size: 0.86em;
}
.band {
  display: grid;
  grid-template-columns: 5.3em 1fr;
  align-items: center;
}
.band > div {
  display: flex;
  border-radius: 6px;
  overflow: hidden;
}
.band a {
  color: white;
  text-align: center;
  line-height: 2.1;
  font-variant-numeric: tabular-nums;
  overflow: hidden;
}
.band a:hover,
.band a:focus-visible {
  box-shadow: inset 0 0 0 2px #263e54;
}
.c0 {
  background: #cc5753;
}
.c1 {
  background: #24845d;
}
.c2 {
  background: #f3c345;
}
.c3 {
  background: #883733;
}
.note strong {
  color: #1d7652;
}
.original {
  margin: 0.75rem 0 1rem;
}
.original summary {
  color: #1176b7;
  font-weight: 550;
  cursor: pointer;
  font-size: 0.91em;
}
.original div {
  overflow: auto;
  margin-top: 0.7em;
  border: 1px solid #e2e8ec;
  border-radius: 10px;
}
.original img {
  display: block;
  width: 100%;
  min-width: 720px;
}
@media (max-width: 620px) {
  .bands {
    font-size: 11px;
  }
}
</style>
