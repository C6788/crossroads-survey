<script setup lang="ts">
import SignalPlans from '../components/SignalPlans.vue'
import { ref, computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Download, Files, RotateCcw } from 'lucide-vue-next'
import PhaseMap from '../components/PhaseMap.vue'
import GridTable from '../components/GridTable.vue'
import Dialog from '../components/Dialog.vue'
import {
  survey,
  rows,
  classes,
  moves,
  directions,
  arm,
  clock,
  preciseClock,
  segments,
  queues,
  manual,
  names,
  summarize,
  percent,
  fmt,
  inHour,
  intervals,
  download,
  percentile,
  mean,
  round,
  type Direction,
} from '../survey'
import { activeAt, queueAt } from '../survey/motion'
const route = useRoute()
const methods = [
  [
    'camera',
    '高空视频',
    '逐车过线与转向',
    'L5A、L5B 依次对齐至 17:00 和 17:50:10。按数据集标注归入 12 月 11 日，视频名含 12 月 4 日，原始日期及拼接间隔待核。原表有 3,310 条过线，筛去 28 条驶出和 46 条超时记录，得到 3,236 辆。车型、转向仅统计识别结果。',
  ],
  [
    'queue',
    '人工测量',
    '每周期最长队列',
    '记录红灯转绿时队尾距停止线的距离。东、北没有实测时刻，按周期序号对齐。南、西按校时后的周期顺序对照。缺失的右转数据留空。人工表与视频按相同编号对应。',
  ],
  [
    'timer',
    '速度与延误',
    '50 米区间调查',
    '区间平均速度为 180 除以平均行程秒数。视频逐车延误取行程时间减原表分进口自由流时间与零的较大值，人工表按 4.7 秒计算。人工共 102 条，7 条早于 17:00，1 条无时刻。综合结果沿用原表的 3,310 条过线权重。',
  ],
  [
    '',
    '信号推算',
    '西 → 东 → 南 → 北',
    '采用 12 月 6 日的三轮机动车与行人配时，按周五过线时间校准。黄灯 3 秒。已知直行及左转命中 94.60%，南进口 66%。独立右转不参与。方向复核后，三轮行人图的南进和南出配时互换，其他方向和机动车配时保持不变。若车还在驶离路口，行人等冲突车道清空后再过街。可在「信号配时 → 行人」查看原图。',
  ],
  [
    '',
    '调查方法总览',
    '',
    'arm1 至 arm4（人工 t1 至 t4）依次为东、南、西、北。使用 L5 高空视频获取过线、车型、转向和 50 米区间行程，人工记录队列与延误。点击各方法卡片查看详情。过线和车速按片段、跟踪编号、进口匹配。三轮行人图经方向复核，回放中互换了南进与南出配时，可在「信号配时 → 行人」对照原图。三维动画估计的缺失轨迹不会进入统计。视频名日期 12 月 4 日，与数据集日期 12 月 11 日不同。',
  ],
]
const method = ref(-1),
  segment = ref(0)
const tabs = ['交通量', '车型', '转向', '车速', '排队长度', '延误', '信号配时']
const tab = ref(0),
  source = ref(0),
  full = ref(false),
  archive = ref(false)
const filenames = Object.keys(survey.raw)
const file = ref(filenames[0])
const raw = computed(() =>
  survey.raw[file.value]
    .trimEnd()
    .split(/\r?\n/)
    .map((s) => s.split(',')),
)
const approach = ref(''),
  cls = ref(''),
  turn = ref(''),
  from = ref(''),
  to = ref(''),
  step = ref(5),
  group = ref('进口'),
  speedBin = ref(-1),
  cycle = ref(0)
function reset() {
  approach.value = cls.value = turn.value = from.value = to.value = ''
  group.value = '进口'
  speedBin.value = -1
  cycle.value = 0
}
function change(i: number) {
  tab.value = i
  source.value = 0
  reset()
}
watch(
  () => route.fullPath,
  () => {
    const q = route.query
    change(Math.max(0, tabs.indexOf(String(q.tab))))
    approach.value = String(q.approach || '')
    cls.value = String(q.cls || '')
    turn.value = String(q.turn || '')
    source.value = Number(q.source || 0)
    full.value = q.full === '1'
    from.value = String(q.from || '')
    to.value = String(q.to || '')
    method.value = q.methods ? 4 : -1
    speedBin.value = q.bin == null ? -1 : Number(q.bin)
    cycle.value = Number(q.cycle || 0)
  },
  { immediate: true },
)
const hand = computed(() => tab.value === 5 && source.value === 1)
const combined = computed(() => tab.value === 5 && source.value === 2)
const queue = computed(() => tab.value === 4)
const speed = computed(() => tab.value === 3 || tab.value === 5)
const dirs = computed(() => directions.filter((d) => !approach.value || approach.value === d))
const seconds = (s: string) => s.split(':').reduce((n, v) => n * 60 + Number(v), 0) * 60 - 61200
const start = computed(() => (from.value ? seconds(from.value) : full.value ? (hand.value ? -600 : 0) : 0))
const end = computed(() => (to.value ? seconds(to.value) : full.value ? 3720 : 3600))
function matches(dir: Direction, t: number | null, c = '', m: string | null = null) {
  if (!dirs.value.includes(dir) || (!full.value && t != null && !inHour(t))) return false
  if (t === null) {
    if (from.value || to.value || (hand.value && !full.value)) return false
  } else if (t < start.value || t >= end.value) return false
  return (!cls.value || cls.value === c) && (!turn.value || turn.value === (m ?? '未知'))
}
const vehicles = computed(() => {
  const all = full.value
    ? speed.value
      ? [...survey.crossings.filter((r) => r.travel != null), ...survey.extra]
      : survey.crossings
    : rows
  return all.filter(
    (r) =>
      matches(r.dir, r.time, r.cls, r.turn) &&
      (speedBin.value < 0 || (r.speed != null && Math.min(6, Math.floor(r.speed / 5)) === speedBin.value)),
  )
})
const timed = computed(() => vehicles.value.filter((r) => r.travel !== null))
const samples = computed(() => manual.filter((r) => matches(r.dir, r.time, r.cls, r.turn)))
const qrows = computed(() =>
  queues.filter((q) => matches(q.dir, q.time) && (!cycle.value || cycle.value === q.index)),
)
const stat = computed(() => summarize(vehicles.value))
const periods = computed(() => intervals(vehicles.value, step.value, start.value, end.value))
const top = computed(() => intervals(vehicles.value, 15, start.value, end.value).sort((a, b) => b.n - a.n)[0])
const categories = computed(() => (group.value === '车型' ? classes : dirs.value))
const groups = computed(() =>
  categories.value.map((c) => {
    const a = vehicles.value.filter((r) => (group.value === '车型' ? c === r.cls : c === r.dir))
    return { label: group.value === '车型' ? c : names[c as Direction], ...summarize(a) }
  }),
)
const list = computed(() => (speed.value ? timed.value : vehicles.value))
const trips = new Map(survey.trips.map((t) => [t.id, t]))
function animation(r: (typeof rows)[number]) {
  const t = trips.get(r.id)
  if (!t || r.status !== '驶入') return [null, null, null, null, null]
  return [
    round(t.cross - r.time),
    t.turn,
    r.turn ? '实测' : '推算',
    round(t.simTravel),
    r.travel != null ? '实测' : '推算',
  ]
}
function sampleStats(values: number[]) {
  return [values.length, fmt(mean(values)), fmt(Math.max(...values)), fmt(percentile(values, 0.95))]
}
function compare(q: (typeof queues)[number]) {
  if (q.aligned == null) return null
  const t = q.aligned - 0.1
  return round(queueAt(activeAt(survey, t), t).find((v) => v.dir === q.dir)!.m)
}
function meanColumn(values: (number | null)[]) {
  return fmt(mean(values.filter((x): x is number => x !== null)))
}
</script>
<template>
  <main class="data">
    <section class="how">
      <button class="method card" v-for="(m, i) in methods.slice(0, 3)" :key="m[1]" @click="method = i">
        <i :class="['sprite', m[0]]"></i
        ><span
          ><strong>{{ m[1] }}</strong
          ><small>{{ m[2] }}</small></span
        >
      </button>
      <div class="scheme card">
        <div class="heading">
          <button @click="method = 3"><strong>信号配时 · 推算</strong></button
          ><select v-model="segment" aria-label="配时时段">
            <option v-for="(s, i) in segments" :key="i" :value="i">
              {{ clock(s.from) }} · {{ s.cycle }} s
            </option>
          </select>
        </div>
        <div class="phases">
          <button v-for="p in segments[segment].phases" :key="p.direction" @click="method = 3">
            <PhaseMap :phase="p" />{{ names[p.direction] }} · {{ p.green }} s
          </button>
        </div>
      </div>
    </section>
    <section class="card records">
      <div class="heading wrap">
        <h2>周五调查记录</h2>
        <button class="link" @click="archive = !archive">
          <Files />{{ archive ? '返回统计' : '查看原始 CSV' }}
        </button>
      </div>
      <template v-if="archive">
        <div class="tools">
          <select v-model="file" aria-label="原始表格">
            <option v-for="f in filenames" :key="f">{{ f }}</option></select
          ><button class="link" @click="download(file.split('/').pop()!.slice(0, -4), survey.raw[file])">
            <Download />下载原表
          </button>
        </div>
        <GridTable :title="file.split('/').pop()!" :head="raw[0]" :data="raw.slice(1)" />
      </template>
      <template v-else>
        <div class="tabs">
          <button v-for="(t, i) in tabs" :key="t" :class="{ chosen: tab === i }" @click="change(i)">
            {{ t }}
          </button>
        </div>
        <SignalPlans v-if="tab === 6" v-model:segment="segment" />
        <template v-else>
          <div class="tools">
            <select v-if="tab === 5" v-model.number="source" aria-label="延误来源" @change="reset">
              <option :value="0">视频调查</option>
              <option :value="1">人工调查</option>
              <option :value="2">综合调查 · 原表</option>
            </select>
            <select v-if="!combined && !queue" v-model="full" aria-label="统计范围" @change="reset">
              <option :value="false">17:00–18:00</option>
              <option :value="true">完整原表</option>
            </select>
            <select v-model="approach" aria-label="进口">
              <option value="">全部进口</option>
              <option v-for="d in directions" :key="d" :value="d">{{ names[d] }} · {{ arm(d) }}</option>
            </select>
            <template v-if="!combined">
              <template v-if="!queue">
                <select v-model="cls" aria-label="车型">
                  <option value="">全部车型</option>
                  <option
                    v-for="c in [...new Set([...classes, ...(hand ? manual.map((r) => r.cls) : [])])]"
                    :key="c"
                  >
                    {{ c }}
                  </option>
                </select>
                <select v-model="turn" aria-label="转向">
                  <option value="">全部转向</option>
                  <option v-for="m in [...moves, '未知']" :key="m">{{ m }}</option>
                </select>
              </template>
              <span
                ><input
                  type="time"
                  v-model="from"
                  aria-label="起始时间"
                  :min="full ? '16:50' : '17:00'"
                  :max="full ? '18:02' : '18:00'" />
                –
                <input
                  type="time"
                  aria-label="结束时间"
                  v-model="to"
                  :min="full ? '16:50' : '17:00'"
                  :max="full ? '18:02' : '18:00'"
              /></span>
              <select v-if="[2, 3, 5].includes(tab) && !hand" v-model="group" aria-label="分组">
                <option>进口</option>
                <option>车型</option>
              </select>
              <select v-if="tab < 2" v-model.number="step" aria-label="统计间隔">
                <option v-for="n in [1, 5, 15]" :key="n" :value="n">{{ n }} 分钟</option>
              </select>
            </template>
            <button class="link" @click="reset"><RotateCcw />清除筛选</button>
          </div>
          <p v-if="end <= start" class="note">结束时间应晚于开始时间。</p>
          <template v-if="queue">
            <p class="note">
              东、北按周期序号对齐，回放链接使用推算时刻。指定时段后只统计有实测时刻的记录。{{
                cycle ? '当前显示第 ' + cycle + ' 周期。' : ''
              }}
            </p>
            <GridTable
              title="各进口排队长度 · 米"
              :head="['进口', '周期数', '平均最大', '最长', 'P95', '直行均值', '左转均值', '右转均值']"
              :data="
                dirs.map((d) => {
                  const a = qrows.filter((q) => q.dir === d)
                  return [
                    names[d],
                    ...sampleStats(a.map((q) => q.max)),
                    ...[0, 1, 2].map((i) => meanColumn(a.map((q) => q.values[i]))),
                  ]
                })
              "
            />
            <GridTable
              title="人工排队记录"
              :head="[
                '进口',
                '周期',
                '记录时间',
                '直行 m',
                '左转 m',
                '右转 m',
                '最大 m',
                '对齐时刻（推算）',
                '模拟 m',
                '来源',
              ]"
              :data="
                qrows.map((q) => [
                  names[q.dir],
                  q.index,
                  q.time == null ? null : clock(q.time),
                  ...q.values,
                  q.max,
                  q.aligned == null ? null : clock(q.aligned),
                  compare(q),
                  q.source,
                ])
              "
              :times="qrows.map((q) => (q.aligned == null ? q.time : q.aligned - 0.1))"
            />
          </template>
          <template v-else-if="combined">
            <p class="note">
              按完整原表 3,310
              条过线加权。西、东、北为人工样本，南为视频补充。与严格一小时的视频统计分开使用。
            </p>
            <GridTable
              title="综合延误 · 原表"
              :head="['统计范围', '样本', '交通量', '平均行程 s', '平均延误 s', '总延误 车·小时', '数据来源']"
              :data="
                survey.combined
                  .filter((r) => !approach || r.统计范围 === arm(approach))
                  .map((r) => [
                    r.统计范围,
                    r.样本数,
                    r.交通量_辆,
                    r.平均行程时间_s,
                    r.平均延误_s,
                    r.推算周五总延误_车小时,
                    r.备注,
                  ])
              "
            />
          </template>
          <template v-else-if="hand">
            <p class="note">
              人工调查共 102 条。7 条早于 17:00，1 条缺少时间。南进口无人工样本。当前平均延误
              {{ fmt(mean(samples.map((v) => v.delay))) }} 秒。
            </p>
            <GridTable
              title="分进口人工延误"
              :head="['进口', '样本数', '平均延误 s', '最大延误 s', 'P95 s']"
              :data="
                dirs.map((d) => [
                  names[d],
                  ...sampleStats(samples.filter((v) => v.dir === d).map((v) => v.delay)),
                ])
              "
            />
            <GridTable
              title="人工抽样明细"
              :head="['编号', '时间', '进口', '车型', '转向', '行程 s', '延误 s', '速度 km/h', '来源']"
              :times="samples.map((r) => r.time)"
              :data="
                samples.map((r) => [
                  r.id,
                  r.time == null ? null : clock(r.time),
                  names[r.dir],
                  r.cls,
                  r.turn,
                  r.travel,
                  r.delay,
                  r.speed,
                  r.source,
                ])
              "
            />
          </template>
          <template v-else>
            <p class="note">
              {{
                full
                  ? speed
                    ? '按原始测速表 1,584 条筛选，其中 5 条未匹配驶入车辆。'
                    : '完整原表含驶出和超时记录。'
                  : '按过线时刻筛选驶入记录，动画推算值不计入统计。'
              }}
              当前 {{ vehicles.length }} 条 · 已知转向 {{ stat.known }} 条（{{ stat.coverage }}） · 测速
              {{ stat.n }} 条（缺 {{ vehicles.length - stat.n }} 条）。{{
                speedBin >= 0
                  ? '当前速度组 ' +
                    speedBin * 5 +
                    ' 至 ' +
                    (speedBin === 6 ? '更高' : (speedBin + 1) * 5) +
                    ' km/h。'
                  : ''
              }}
            </p>
            <template v-if="tab === 0">
              <div class="strip">
                <span v-for="g in groups" :key="g.label"
                  >{{ g.label }} <b>{{ g.volume }}</b>
                  <small>{{ percent(g.volume, stat.volume) }}</small></span
                >
              </div>
              <p class="note" v-if="!full && !from && !to && stat.volume">
                最高 15 分钟为 {{ top.label }}–{{ clock(top.end).slice(0, 5) }}，共 {{ top.n }} 辆 ·
                高峰小时系数 {{ fmt(stat.volume / (4 * top.n), 3) }}
              </p>
              <GridTable
                :title="step + ' 分钟交通量'"
                :size="6"
                :head="['时段', ...directions.map((d) => names[d]), '合计']"
                :data="periods.map((p) => [p.label + '–' + clock(p.end).slice(0, 5), ...p.dirs, p.n])"
                :times="periods.map((p) => p.start)"
              />
            </template>
            <template v-if="tab === 1">
              <GridTable
                title="车型组成 · 辆"
                :head="['车型', '合计', '占比', ...dirs.map((d) => names[d])]"
                :data="
                  classes.map((c, i) => [
                    c,
                    stat.classes[i],
                    percent(stat.classes[i], stat.volume),
                    ...groups.map((g) => g.classes[i]),
                  ])
                "
              />
              <GridTable
                :title="step + ' 分钟车型分布'"
                :size="5"
                :head="['时段', ...classes]"
                :data="
                  periods.map((p) => [
                    p.label,
                    ...summarize(vehicles.filter((r) => r.time >= p.start && r.time < p.end)).classes,
                  ])
                "
              />
            </template>
            <p v-if="tab === 2" class="note">
              一小时内记录了 11 辆掉头车，东、西各 5 辆，北 1
              辆。选择「掉头」可查看视频识别明细。回放不会为未知转向添加掉头。
            </p>
            <GridTable
              v-if="tab === 2"
              title="转向流量 · 辆及已知转向占比"
              :head="[group, ...moves, '未知', '识别率']"
              :data="
                groups.map((g) => [
                  g.label,
                  ...g.turns.slice(0, 4).map((n) => n + ' · ' + percent(n, g.known)),
                  g.turns[4],
                  g.coverage,
                ])
              "
            />
            <template v-if="speed">
              <p class="note">
                50 米区间平均速度 {{ fmt(stat.speed) }} km/h · 视频平均延误 {{ fmt(stat.delay) }} s ·
                逐车延误按分进口自由流时间计算，原表汇总另列。
              </p>
              <GridTable
                v-if="tab === 3"
                title="速度分布 · km/h"
                :head="[group, '样本', '平均行程 s', '区间平均', '算术平均', '中位', '最低', '最高']"
                :data="
                  groups.map((g) => [
                    g.label,
                    g.n,
                    ...[g.travel, g.speed, g.avg, g.median, g.min, g.max].map((n) => fmt(n)),
                  ])
                "
              />
              <GridTable
                v-else
                title="视频平均延误"
                :head="[group, '样本', '平均延误 s', '平均行程 s']"
                :data="groups.map((g) => [g.label, g.n, fmt(g.delay), fmt(g.travel)])"
              />
              <GridTable
                v-if="tab === 5 || full"
                title="视频原表对照 · 全片，独立于时段及车型筛选"
                :head="['进口', '样本', '自由流 s', '平均行程 s', '平均延误 s', 'LOS']"
                :data="
                  survey.video
                    .filter((v) => dirs.some((d) => arm(d) === v.approach))
                    .map((v) => [
                      v.approach,
                      v.sample_n,
                      v.freeflow_s,
                      v.mean_travel_s,
                      v.mean_delay_s,
                      v.LOS,
                    ])
                "
              />
            </template>
            <GridTable
              :title="tabs[tab] + '逐车明细'"
              :head="[
                '时间',
                '进口',
                '车型',
                '转向',
                '出口',
                '方向',
                '编号',
                '上游时刻',
                '行程 s',
                '速度 km/h',
                '延误 s',
                '像素 X',
                '像素 Y',
                '动画过线偏差 s',
                '动画转向',
                '转向依据',
                '动画行程 s',
                '行程目标依据',
              ]"
              :times="list.map((r) => r.time)"
              :simulated="list.map((r) => (r.status === '驶入' ? (trips.get(r.id)?.cross ?? null) : null))"
              :data="
                list.map((r) => [
                  preciseClock(r.time),
                  names[r.dir],
                  r.cls,
                  r.turn,
                  r.out ? names[r.out][0] + '出口' : null,
                  r.status,
                  r.id,
                  r.up == null ? null : preciseClock(r.up),
                  r.travel,
                  r.speed == null ? null : round(r.speed),
                  r.delay,
                  r.status === '未匹配' ? null : r.x,
                  r.status === '未匹配' ? null : r.y,
                  ...animation(r),
                ])
              "
            />
          </template>
        </template>
      </template>
    </section>
    <Dialog v-if="method >= 0" :title="methods[method][1]" @close="method = -1">
      <p>{{ methods[method][3] }}</p>
      <p v-if="method === 3" v-for="p in segments[segment].phases" :key="p.direction">
        {{ names[p.direction] }}　绿 {{ p.green }} s · 黄 {{ p.yellow }} s · 全红 {{ p.allRed }} s
      </p>
    </Dialog>
  </main>
</template>
<style scoped>
.how {
  display: grid;
  grid-template-columns: repeat(3, 1fr) 2fr;
  gap: var(--gap);
  margin: var(--gap) 0;
}
.method {
  flex-direction: column;
  gap: 0.45em;
}
.method i {
  width: 4.2em;
}
.method small {
  display: block;
  color: var(--muted);
  margin-top: 0.3em;
}
.scheme {
  min-width: 0;
}
.scheme select {
  font-size: 0.78em;
}
.phases {
  display: flex;
  gap: 0.4rem;
  margin-top: 0.65em;
}
.phases button {
  display: block;
  flex: 1;
  font-size: 0.76em;
  white-space: nowrap;
  min-width: 0;
}
.phases canvas {
  margin-bottom: 0.35em;
}
@media (max-width: 1050px) {
  .how {
    grid-template-columns: repeat(3, 1fr);
  }
  .scheme {
    grid-column: 1/-1;
  }
  .phases button {
    max-width: 130px;
  }
  .phases {
    justify-content: space-evenly;
  }
  .method i {
    width: 3em;
  }
}
@media (max-width: 600px) {
  .method small {
    display: none;
  }
  .how {
    gap: 7px;
  }
  .method {
    font-size: 0.9rem;
  }
  .scheme .heading {
    flex-wrap: wrap;
  }
}
</style>
