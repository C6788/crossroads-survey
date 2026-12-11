<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChevronLeft, ChevronRight, Download } from 'lucide-vue-next'
import {
  directions,
  names,
  phases,
  phaseName,
  phaseLabel,
  phaseIndex,
  observationTime,
  starts,
  rows,
  num,
  flowStatus,
  exportRows,
  cycle,
} from '../survey'
import PhaseMap from '../components/PhaseMap.vue'
import Dialog from '../components/Dialog.vue'
import type { Direction } from '../survey/types'
const methods = [
  {
    title: '视频观测',
    icon: 'camera',
    desc: '记录信号与车流',
    detail:
      '固定机位拍摄路口，保持停止线、信号灯和车道都在画面里。回看视频，记录每个流向亮灯和切换的时刻，并分方向统计通过路口的车数。',
  },
  {
    title: '排队测量',
    icon: 'queue',
    desc: '测量队尾距离',
    detail:
      '以停止线为起点，沿车道测量到队尾最后一辆车车尾的距离。逐周期记录红灯时的最长队列，分进口统计时段内的最大值，单位为米。',
  },
  {
    title: '延误统计',
    icon: 'timer',
    desc: '统计停车时长',
    detail:
      '对样本车从停车到重新起步计时，同车多次停车的秒数相加，未停车记零。停车总秒数除以该时段的样本车数，得到车均停车延误。',
  },
]
const route = useRoute(),
  router = useRouter()
const selected = ref<number | null>(null)
const method = ref<number | null>(null)
const direction = computed(() => directions.find((d) => d === route.query.approach))
const filtered = computed(() =>
  direction.value ? rows.filter((r) => r.direction === direction.value) : rows,
)
const page = ref(1)
const perPage = 4
const pages = computed(() => Math.ceil(filtered.value.length / perPage))
const shown = computed(() => filtered.value.slice((page.value - 1) * perPage, page.value * perPage))
watch(
  () => route.fullPath,
  () => {
    const at = filtered.value.findIndex((r) => r.period === route.query.period)
    page.value = at < 0 ? 1 : Math.floor(at / perPage) + 1
  },
  { immediate: true },
)
function filter(approach?: Direction) {
  page.value = 1
  router.replace({ path: '/data', query: approach ? { approach } : {} })
}
</script>
<template>
  <main class="data">
    <h2>调查方法与信号相位</h2>
    <section class="how">
      <button v-for="(m, i) in methods" :key="m.title" class="card method" @click="method = i">
        <span class="illustration"><i :class="['sprite', m.icon]"></i></span>
        <span
          ><strong>{{ m.title }}</strong
          ><small>{{ m.desc }}</small></span
        >
      </button>
      <div class="card scheme">
        <div class="heading">
          <h3>信号配时方案（4 相位）</h3>
          <small>周期 {{ cycle }} s</small>
        </div>
        <div class="phases">
          <button v-for="(p, i) in phases" :key="i" @click="selected = i" :title="phaseLabel(i)">
            <PhaseMap :phase="p" /><strong>{{ phaseName(i) }}</strong
            ><small>{{ phaseLabel(i) }}</small>
            <span class="length">
              <i
                ><b :style="{ flex: p.green }"></b><b :style="{ flex: p.yellow }"></b
                ><b :style="{ flex: p.allRed }"></b
              ></i>
              {{ p.seconds }}s
            </span>
          </button>
        </div>
      </div>
    </section>
    <section class="card records">
      <h2>交通调查数据集</h2>
      <div class="heading tools">
        <div class="filters">
          <button :class="{ active: !direction }" @click="filter()">全部方向</button>
          <button v-for="d in directions" :key="d" :class="{ active: direction === d }" @click="filter(d)">
            {{ names[d] }}
          </button>
        </div>
        <button class="export" @click="exportRows(filtered)"><Download />导出 CSV</button>
      </div>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>观测时段</th>
              <th>进口方向</th>
              <th>信号相位</th>
              <th>最大排队长度 (m)</th>
              <th>平均延误 (s)</th>
              <th>车流量 (辆/h)</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="r in shown"
              :key="r.period + r.direction"
              :class="{ highlight: route.query.period === r.period }"
            >
              <td>{{ r.period }}</td>
              <td>{{ names[r.direction] }}</td>
              <td>
                <button @click="selected = phaseIndex(r.direction)">
                  {{ phaseName(phaseIndex(r.direction)) }}
                </button>
              </td>
              <td>{{ r.queue.toFixed(1) }}</td>
              <td>{{ r.delay.toFixed(1) }}</td>
              <td>{{ num(r.volume) }}</td>
              <td>
                <span
                  class="status"
                  :class="{ slow: r.delay >= 38, heavy: r.delay >= 45 }"
                  title="示例分级按车均延误，38 秒起为缓行，45 秒起为拥堵"
                  >{{ flowStatus(r) }}</span
                >
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button aria-label="上一页" :disabled="page === 1" @click="page--"><ChevronLeft /></button>
        <span>{{ page }} / {{ pages }} 页</span>
        <button aria-label="下一页" :disabled="page === pages" @click="page++"><ChevronRight /></button>
      </div>
    </section>
    <Dialog v-if="method !== null" :title="methods[method].title" @close="method = null">
      <p>{{ methods[method].detail }}</p>
    </Dialog>
    <Dialog
      v-if="selected !== null"
      :title="phaseName(selected) + ' · ' + phaseLabel(selected)"
      @close="selected = null"
    >
      <PhaseMap :key="selected" :phase="phases[selected]" />
      <p>
        {{ observationTime(starts[selected]) }} 至
        {{ observationTime(starts[selected] + phases[selected].seconds) }}，
        {{ names[phases[selected].direction] }}直行和左转同时放行。绿灯 {{ phases[selected].green }} 秒， 黄灯
        {{ phases[selected].yellow }} 秒，随后全红 {{ phases[selected].allRed }} 秒。
      </p>
      <button class="primary" @click="selected = (selected + 1) % 4">下一相位 <ChevronRight /></button>
    </Dialog>
  </main>
</template>
<style scoped>
.data {
  margin-top: clamp(24px, 4.2vh, 58px);
}
.how {
  display: grid;
  grid-template-columns: repeat(3, 1fr) 3.15fr;
  gap: var(--gap);
  margin-top: 1.06rem;
}
.method,
.scheme {
  padding: clamp(12px, 1.34vw, 26px);
}
.method {
  flex-direction: column;
  align-items: stretch;
  text-align: left;
  justify-content: space-between;
  gap: 0.82em;
}
.illustration {
  background: #75bfdd;
  border-radius: 10px;
  display: grid;
  place-items: center;
  flex: 1;
  min-height: 0;
}
.method:nth-child(2) .illustration {
  background: #ff7779;
}
.method:nth-child(3) .illustration {
  background: #89d6a4;
}
.illustration i {
  width: 77%;
  transition: transform 0.3s;
}
.method:hover .sprite {
  transform: translateY(-3px) rotate(-5deg) scale(1.05);
}
.method strong {
  font-size: 1.15em;
  font-weight: 600;
}
small {
  font-size: 0.86rem;
  color: #676c6f;
  display: block;
  margin-top: 0.24em;
}
.scheme {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}
.scheme h3 {
  font-size: 1.15rem;
}
.phases {
  margin-top: 1rem;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 0.56rem;
}
.phases button {
  display: block;
  border-radius: 0.6em;
  min-width: 0;
}
.phases button:hover {
  background: #f5faff;
}
.phases strong {
  display: block;
  font-size: 0.98em;
  margin: 0.7em 0 0.08em;
  font-weight: 550;
}
.phases small {
  font-size: 0.8rem;
}
.length {
  font-size: 0.85em;
  display: flex;
  gap: 0.42em;
  align-items: center;
  margin-top: 0.7em;
}
.length i {
  display: flex;
  flex: 1;
  background: #eee;
  border-radius: 8px;
  overflow: hidden;
}
.length b {
  height: 0.8em;
  background: #55b87c;
}
.length b:nth-child(2) {
  background: #f6c64b;
}
.length b:last-child {
  background: #e66259;
}
.records {
  margin-top: var(--gap);
  padding-bottom: 1em;
}
.tools {
  margin: 1em 0;
  flex-wrap: wrap;
}
.filters,
.pager {
  display: flex;
  align-items: center;
  gap: 0.6em;
}
.filters button,
.export,
.pager button {
  border: 1px solid #e3e5e9;
  padding: 0.4em 0.9em;
  border-radius: 1.4em;
  font-size: 0.95em;
}
.filters button.active {
  color: #fff;
  background: #62bde9;
  border-color: #62bde9;
}
.export {
  background: #ffda57;
  border-color: #f6cd3b;
  border-radius: 8px;
  font-weight: 550;
}
.export:hover {
  color: #43340e;
  background: #ffc82c;
}
.scroll {
  overflow: auto;
}
table {
  width: 100%;
  border: 1px solid #eee;
  border-radius: 9px;
  border-spacing: 0;
  overflow: hidden;
  text-align: left;
  font-variant-numeric: tabular-nums;
  font-size: 0.94em;
  white-space: nowrap;
}
td,
th {
  padding: 0.65em 0.9em;
  border-bottom: 1px solid #f0f0f0;
}
th {
  background: #f8f9fa;
  font-weight: 550;
}
tr:last-child td {
  border-bottom: 0;
}
tbody tr:hover,
.highlight {
  background: #edf8ff;
}
.status {
  font-size: 0.88em;
  font-weight: 500;
  padding: 0.12em 0.6em;
  color: #267856;
  background: #dff7e9;
  border-radius: 5px;
}
.slow {
  color: #976318;
  background: #fff0c6;
}
.heavy {
  color: #bd4534;
  background: #ffe8e2;
}
.pager {
  justify-content: center;
  margin-top: 1em;
  font-size: 0.93em;
}
.pager button {
  padding: 0.35em;
  border-radius: 8px;
}
@media (max-width: 930px) {
  .how {
    grid-template-columns: repeat(3, 1fr);
  }
  .scheme {
    grid-column: 1/-1;
  }
  .illustration i {
    max-width: 110px;
  }
  .phases canvas {
    max-width: 140px;
    margin: auto;
  }
}
@media (max-width: 600px) {
  .data {
    margin-top: 20px;
  }
  .how {
    gap: 8px;
  }
  .how .method {
    padding: 7px;
  }
  .method strong {
    font-size: 14px;
  }
  .method small {
    font-size: 11px;
  }
  .filters {
    gap: 3px;
    flex-wrap: wrap;
  }
  .filters button {
    font-size: 12px;
    padding: 0.4em 0.55em;
  }
  .phases {
    gap: 4px;
  }
  .scheme h3 {
    font-size: 14px;
  }
  .length {
    font-size: 11px;
    gap: 2px;
  }
}
</style>
