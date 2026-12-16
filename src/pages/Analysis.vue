<script setup lang="ts">
import { ref, computed } from 'vue'
import {
  rows,
  totals,
  byDir,
  longest,
  peak,
  phf,
  manual,
  inHour,
  directions,
  classes,
  clock,
  names,
  mean,
  fmt,
  percent,
  num,
} from '../survey'
import SignalReview from '../components/SignalReview.vue'
import SurveyChart from '../components/SurveyChart.vue'
import Dialog from '../components/Dialog.vue'
const tab = ref(0),
  dir = ref(''),
  detail = ref(-1)
const metrics = [
  [
    'car',
    '驶入交通量',
    num(rows.length),
    '辆',
    '17:00 至 18:00 内的驶入记录，按视频片段、跟踪编号和进口关联。原表共 3,310 条过线，筛除 28 条驶出和 46 条超时记录。',
  ],
  [
    'gauge',
    '区间平均速度',
    fmt(totals.speed),
    'km/h',
    '按 50 米区间除以平均行程时间，再乘 3.6。共有 ' +
      totals.n +
      ' 辆匹配调查记录，平均行程 ' +
      fmt(totals.travel) +
      ' 秒。',
  ],
  [
    'timer',
    '视频平均延误',
    fmt(totals.delay),
    '秒/车',
    '按原表各进口自由流时间逐车计算，负值取零。对 ' +
      totals.n +
      ' 条已匹配记录取算术平均。综合调查原表使用另外的样本及权重。',
  ],
  [
    'queue',
    '最长排队',
    fmt(longest.max),
    '米',
    '人工共调查 85 个进口周期，最长队列在' +
      names[longest.dir] +
      '第 ' +
      longest.index +
      ' 周期，取各转向最大值。',
  ],
  [
    'camera',
    '高峰 15 分钟',
    String(peak.n),
    '辆',
    '按整刻钟划分四段，最高时段 ' +
      peak.label +
      '–' +
      clock(peak.end).slice(0, 5) +
      '。高峰小时系数为小时交通量除以最高 15 分钟流量的四倍，结果为 ' +
      phf +
      '。',
  ],
  [
    'traffic',
    '转向覆盖率',
    totals.coverage,
    '',
    '共有 ' + totals.known + ' 条已知转向，除以 ' + rows.length + ' 条驶入记录。未识别车辆只在动画中补全。',
  ],
]
const cats = ['交通量', '车型', '转向', '车速', '排队长度', '延误与服务水平', '配时与复现']
const charts = [
  '每分钟交通量',
  '各进口驶入量',
  '车型组成',
  '各进口车型数量',
  '交叉口流向 · 已识别车辆',
  '转向占比 · 含未知',
  '车速分布 · km/h',
  '各进口区间平均速度',
  '各周期最大队列 · 周期序号',
  '各进口最长队列',
  '平均延误 · 视频与人工',
  '服务水平 · 全片原表',
]
const notes = [
  '按过线时刻统计。折线每分钟一个点，点击可查逐车记录。',
  '采用视频识别的七种车型，点击色块可查看该车型。',
  '占比以全部驶入车辆为分母。流向图只绘制已识别转向。',
  '以 50 米区间行程时间计算。最后一组包含 30 km/h 及以上车辆。',
  '各进口独立编号，横轴相同序号不代表同一时刻。',
  '人工样本仅含时段内的 94 条，南进口无人工样本。服务水平按原表全片口径列出，A 至 F 依次表示延误程度增加。',
]
const maxFlow = byDir.reduce((a, b) => (a.volume > b.volume ? a : b))
const slow = byDir.reduce((a, b) => (a.speed < b.speed ? a : b))
const worst = byDir.reduce((a, b) => (a.delay > b.delay ? a : b))
const maxClass = Math.max(...totals.classes)
const text = [
  names[maxFlow.dir] +
    '驶入量最大，共 ' +
    num(maxFlow.volume) +
    ' 辆，占 ' +
    percent(maxFlow.volume, rows.length) +
    '。最高 15 分钟出现在 ' +
    peak.label +
    '–' +
    clock(peak.end).slice(0, 5) +
    '。',
  classes[totals.classes.indexOf(maxClass)] +
    '数量最多，共 ' +
    num(maxClass) +
    ' 辆，占 ' +
    percent(maxClass, rows.length) +
    '。',
  '已识别 ' +
    totals.known +
    ' 辆车的转向，其余 ' +
    (rows.length - totals.known) +
    ' 辆保留为未知。右转零记录不代表没有右转需求。',
  names[slow.dir] + '区间平均速度最低，为 ' + fmt(slow.speed) + ' km/h，基于 ' + slow.n + ' 个样本。',
  names[longest.dir] + '排队最长，实测 ' + longest.max + ' 米。东、北两侧部分时刻需要依据周期推算。',
  names[worst.dir] +
    '视频平均延误最高，为 ' +
    fmt(worst.delay) +
    ' 秒/车。不同方法覆盖的车辆和自由流基准不同。',
]
const differences = computed(() =>
  byDir
    .filter((g) => !dir.value || dir.value === g.dir)
    .map((g) => {
      const a = manual.filter((r) => inHour(r.time) && r.dir === g.dir)
      const gap = mean(a.map((r) => r.delay)) - g.delay
      return (
        names[g.dir] +
        (a.length ? '人工比视频' + (gap > 0 ? '高' : '低') + fmt(Math.abs(gap)) + ' 秒' : '缺少人工记录')
      )
    })
    .join('，'),
)
</script>
<template>
  <main class="analysis">
    <section class="metrics">
      <button
        class="card stat"
        v-for="([icon, title, value, unit], i) in metrics"
        :key="title"
        @click="detail = i"
      >
        <span :class="['sprite', icon]"></span
        ><span
          >{{ title
          }}<strong
            >{{ value }} <small>{{ unit }}</small></strong
          ></span
        >
      </button>
    </section>
    <section class="card dashboards">
      <div class="heading wrap">
        <h2>周五晚高峰 · 运行分析</h2>
        <select v-model="dir" aria-label="图表进口">
          <option value="">全部进口</option>
          <option v-for="d in directions" :key="d" :value="d">{{ names[d] }}</option>
        </select>
      </div>
      <div class="tabs">
        <button v-for="(cat, i) in cats" :key="cat" :class="{ chosen: tab === i }" @click="tab = i">
          {{ cat }}
        </button>
      </div>
      <SignalReview v-if="tab === 6" :dir="dir" />
      <div v-else class="charts">
        <div v-for="k in [tab * 2, tab * 2 + 1]" :key="k">
          <h3>{{ charts[k] }}</h3>
          <SurveyChart :kind="k" :dir="dir" />
        </div>
      </div>
      <p v-if="tab !== 6" class="note">{{ notes[tab] }}</p>
    </section>
    <section v-if="tab !== 6" class="card findings">
      <h3>全路口调查发现</h3>
      <p>{{ text[tab] }}</p>
      <p v-if="tab === 5">{{ differences }}。</p>
      <details>
        <summary>查看其他指标结论</summary>
        <p v-for="c in text.filter((v) => v !== text[tab])" :key="c">{{ c }}</p>
      </details>
    </section>
    <Dialog v-if="detail >= 0" :title="metrics[detail][1]" @close="detail = -1"
      ><p>{{ metrics[detail][4] }}</p></Dialog
    >
  </main>
</template>
<style scoped>
.metrics,
.charts {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 1vw;
}
.stat {
  font-size: 0.85em;
  white-space: nowrap;
  gap: 0.45em;
  padding: 1rem 0.4rem;
  text-align: left;
  color: #535f67;
}
.stat .sprite {
  width: clamp(26px, 3vw, 58px);
}
.stat strong {
  display: block;
  color: #252e36;
  font-size: 1.55em;
  margin-top: 0.18em;
}
.stat small {
  font-size: 0.56em;
  font-weight: 500;
}
.charts {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2rem;
}
.charts > div {
  min-width: 0;
}
.dashboards,
.findings {
  margin-top: var(--gap);
}
.findings p,
.findings summary {
  margin-top: 0.6rem;
  color: #4f5963;
  line-height: 1.65;
}
.findings summary {
  cursor: pointer;
  color: #1875ac;
  font-size: 0.9em;
}
@media (max-width: 1220px) {
  .metrics {
    grid-template-columns: repeat(3, 1fr);
  }
}
@media (max-width: 800px) {
  .charts {
    grid-template-columns: 1fr;
  }
  .metrics {
    grid-template-columns: repeat(2, 1fr);
    gap: 9px;
  }
  .stat strong {
    font-size: 1.36em;
  }
}
</style>
