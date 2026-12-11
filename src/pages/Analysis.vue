<script setup lang="ts">
import { computed, ref } from 'vue'
import { longest, slowest, peak, totals, saturation, num, names, survey } from '../survey'
import SurveyChart from '../components/SurveyChart.vue'
import Dialog from '../components/Dialog.vue'
const selected = ref<number | null>(null)
const stats = [
  {
    icon: 'car',
    title: '总观测车辆',
    value: num(totals.volume),
    unit: '辆',
    desc: '汇总所有观测时段中，从四个进口通过路口的车辆数。',
  },
  {
    icon: 'timer',
    title: '平均红灯延误',
    value: totals.delay.toFixed(1),
    unit: 's',
    desc: '每条记录的平均停车延误乘以该时段的样本车数，相加后除以全部样本车数。',
  },
  {
    icon: 'queue',
    title: '最大排队长度',
    value: totals.queue.toFixed(1),
    unit: 'm',
    desc: '比较所有时段各进口的排队长度，最大值出现在' + names[longest.dir] + '。',
  },
  {
    icon: 'gauge',
    title: '高峰饱和度',
    value: saturation.toFixed(2),
    unit: '',
    desc:
      '高峰小时车流量 ' +
      num(peak.volume) +
      ' 辆，除以路口小时通行能力 ' +
      num(survey.hourlyCapacity) +
      ' 辆。',
  },
]
const metric = computed(() => (selected.value === null ? null : stats[selected.value]))
const findings = [
  peak.period + ' 车流量最大，共观测到 ' + num(peak.volume) + ' 辆车。',
  names[longest.dir] + '排队最长，队尾距停止线 ' + longest.queue.toFixed(1) + ' 米。',
  names[slowest.dir] + '平均停车延误最高，每辆车等待 ' + slowest.delay.toFixed(1) + ' 秒。',
]
const suggestions = [
  '按高峰和平峰分别核对配时，比较各时段的通行需求。',
  '检查' + names[longest.dir] + '的队尾是否影响上游出入口。',
  '对比' + names[slowest.dir] + '各车道的等待时间，复核直行和左转的放行时长。',
]
</script>
<template>
  <main class="analysis">
    <section class="metrics">
      <button v-for="(s, i) in stats" :key="s.title" class="card stat" @click="selected = i">
        <span class="picture"><i :class="['sprite', s.icon]"></i></span>
        <span class="metric"
          >{{ s.title
          }}<span
            ><strong>{{ s.value }}</strong> {{ s.unit }}</span
          ></span
        >
      </button>
    </section>
    <section class="charts">
      <div class="card">
        <h2>各方向排队长度与延误对比</h2>
        <SurveyChart />
      </div>
      <div class="card">
        <h2>分时段车辆延误趋势</h2>
        <SurveyChart trend />
      </div>
    </section>
    <section class="card conclusions">
      <h2>核心结论与配时优化建议</h2>
      <div class="columns">
        <div v-for="(list, index) in [findings, suggestions]" :key="index">
          <h3>{{ index === 0 ? '一、现状调查分析' : '二、配时优化建议' }}</h3>
          <ol>
            <li v-for="line in list" :key="line">{{ line }}</li>
          </ol>
        </div>
      </div>
    </section>
    <Dialog v-if="metric" :title="metric.title" @close="selected = null">
      <p>{{ metric.desc }}</p>
      <RouterLink class="primary" to="/data">查看调查数据</RouterLink>
    </Dialog>
  </main>
</template>
<style scoped>
.analysis {
  display: grid;
  gap: var(--gap);
  margin-top: clamp(24px, 4.2vh, 58px);
}
.metrics,
.charts,
.columns {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--gap);
}
.stat {
  display: flex;
  padding: clamp(13px, 1.2vw, 20px);
  justify-content: flex-start;
  gap: 1em;
  text-align: left;
}
.stat:hover {
  translate: 0 -2px;
  box-shadow: 0 7px 18px #67513222;
}
.picture {
  width: 34%;
  max-width: 114px;
  flex-shrink: 0;
  aspect-ratio: 1;
  border-radius: 12px;
  display: grid;
  place-items: center;
  background: #ff7577;
}
.picture i {
  width: 88%;
}
.stat:nth-child(2) .picture {
  background: #59b3ee;
}
.stat:nth-child(3) .picture {
  background: #ffd34a;
}
.stat:nth-child(4) .picture {
  background: #9ad92a;
}
.metric {
  color: #44494e;
  font-size: clamp(14px, 1.16vw, 20px);
  white-space: nowrap;
}
.metric > span {
  display: block;
  color: #191b1e;
  margin-top: 0.26em;
  font-size: 1.12em;
  font-weight: 550;
  line-height: 1.2;
}
.metric strong {
  font: 650 clamp(25px, 2.42vw, 47px) / 1.13 system-ui;
  letter-spacing: -0.03em;
}
.charts,
.columns {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.charts .card {
  min-width: 0;
  padding-bottom: 0.8em;
}
.columns {
  margin-top: 1rem;
}
ol {
  padding-left: 1.1rem;
  margin: 0.6em 0 0;
  list-style: none;
}
li {
  position: relative;
  line-height: 1.73;
  color: #393e43;
  font-size: 0.95em;
}
li + li {
  margin-top: 0.35em;
}
li:before {
  content: '';
  width: 0.61em;
  height: 0.61em;
  background: #fc6c68;
  position: absolute;
  left: -1.1rem;
  top: 0.58em;
  border-radius: 2px;
}
li:nth-child(2):before,
.columns > div + div li:nth-child(3):before {
  background: #4baaf2;
}
li:nth-child(3):before,
.columns > div + div li:nth-child(2):before {
  background: #ffd146;
}
.columns > div + div li:first-child:before {
  background: #8bcc29;
}
@media (max-width: 1024px) {
  .metrics {
    grid-template-columns: 1fr 1fr;
  }
  .picture {
    width: 75px;
  }
}
@media (max-width: 800px) {
  .charts,
  .columns {
    grid-template-columns: 1fr;
  }
  .picture {
    width: 33%;
    border-radius: 8px;
  }
  .metric {
    font-size: 12px;
  }
  .metric strong {
    font-size: 21px;
  }
  .stat {
    gap: 0.65em;
  }
  .analysis {
    margin-top: 18px;
  }
}
@media (max-width: 430px) {
  .metrics {
    gap: 8px;
  }
  .stat.card {
    gap: 0.55em;
    padding: 10px 7px;
  }
  .metric strong {
    font-size: 19px;
  }
}
</style>
