<script setup lang="ts">
import { computed, ref } from 'vue'
import { directions, names, fmt, num } from '../survey'
import { isSunday } from '../survey/homeReplay'
import { analysis } from '../survey/analysis'
import SurveyChart from '../components/SurveyChart.vue'
const tab = ref(0)
const dir = ref('')
const metrics = computed(() => {
  const { totals, longest, peak } = analysis.value
  return [
    ['car', isSunday.value ? '视频驶入量' : '驶入交通量', num(totals.volume), '辆'],
    ['gauge', '区间平均速度', fmt(totals.speed), 'km/h'],
    ['timer', '视频平均延误', fmt(totals.delay), '秒/车'],
    ['queue', isSunday.value ? '模拟最长排队' : '最长排队', fmt(longest), '米'],
    peak === null ? ['camera', '行程样本数', num(totals.n), '辆'] : ['camera', '高峰 15 分钟', String(peak), '辆'],
    ['traffic', '转向覆盖率', totals.coverage, ''],
  ]
})
const cats = ['交通量', '车型', '转向', '车速', '排队长度', '延误与服务水平']
const charts = computed(() => [
  '每分钟交通量',
  '各进口驶入量',
  '车型组成',
  '各进口车型数量',
  '交叉口流向 · 已识别车辆',
  '转向占比 · 含未知',
  '车速分布 · km/h',
  '各进口区间平均速度',
  isSunday.value ? '每分钟最大队列 · 模拟' : '各周期最大队列 · 周期序号',
  isSunday.value ? '各进口最长队列 · 模拟' : '各进口最长队列',
  isSunday.value ? '平均延误 · 视频驶入样本' : '平均延误 · 视频与人工',
  '服务水平 · 全片原表',
])
const notes = computed(() => [
  isSunday.value ? '仅统计视频驶入，未计入 650 辆空档推算。折线断开处无视频记录，带 * 的分钟仅覆盖部分时段。' : '按过线时刻统计。折线每分钟一个点。',
  null,
  '占比以全部驶入车辆为分母。流向图仅统计直行、左转和右转。',
  '以 50 米区间行程时间计算。最后一组包含 30 km/h 及以上车辆。',
  isSunday.value ? '周日无人工排队记录。按首页动画轨迹逐秒取样，包含空档推算车辆。' : '各进口独立编号，横轴相同序号不代表同一时刻。',
  isSunday.value ? '平均延误按 879 条视频驶入行程计算。服务水平沿用原表 880 条行程的分级，含 1 条驶出记录。' : '人工样本仅含时段内的 94 条，南进口无人工样本。服务水平按原表全片口径列出，A 至 F 依次表示延误程度增加。',
])
</script>
<template>
  <main class="analysis">
    <section class="metrics">
      <div v-for="[icon, title, value, unit] in metrics" :key="title" class="card stat">
        <span :class="['sprite', icon]" aria-hidden="true"></span>
        <span>{{ title }}<strong>{{ value }} <small>{{ unit }}</small></strong></span>
      </div>
    </section>
    <section class="card dashboards">
      <div class="heading wrap">
        <h2>{{ isSunday ? '周日' : '周五' }}晚高峰 · 运行分析</h2>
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
      <div class="charts" :key="String(isSunday)">
        <div v-for="k in [tab * 2, tab * 2 + 1]" :key="k">
          <h3>{{ charts[k] }}</h3>
          <SurveyChart :kind="k" :dir="dir" />
        </div>
      </div>
      <p v-if="notes[tab]" class="note">{{ notes[tab] }}</p>
    </section>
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
  display: flex;
  align-items: center;
  justify-content: center;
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
.dashboards {
  margin-top: var(--gap);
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
