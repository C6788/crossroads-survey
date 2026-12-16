<script setup lang="ts">
import { computed } from 'vue'
import { survey, order, names, arm, round, clock, mean, percentile } from '../survey'
import { plans, compliance, controlled, deviation } from '../survey/signals'
import { activeAt, queueAt } from '../survey/motion'
import GridTable from './GridTable.vue'
const props = defineProps<{ dir: string }>()
const source = new Map(survey.rows.map((r) => [r.id, r]))
const totals = compliance(survey)
const groups = computed(() =>
  order
    .filter((d) => !props.dir || props.dir === d)
    .map((d) => {
      const idx = order.indexOf(d)
      const all = survey.trips.filter((t) => t.dir === d)
      const measured = all.filter((t) => source.get(t.id)!.travel !== null)
      const q = survey.queues.filter((q) => q.dir === d && q.aligned != null)
      const error = q.map((x) => {
        const t = x.aligned! - 0.1
        return Math.abs(queueAt(activeAt(survey, t), t).find((v) => v.dir === d)!.m - x.max)
      })
      const free = Number(survey.video.find((v) => v.approach === arm(d))!.freeflow_s)
      return {
        d,
        idx,
        ...compliance(survey, d),
        row: [
          names[d],
          measured.length,
          round(mean(measured.map((t) => source.get(t.id)!.delay!))),
          round(mean(measured.map((t) => Math.max(0, t.simTravel - free)))),
          q.length,
          round(mean(error)),
          round(
            percentile(
              all.map((t) => Math.abs(t.cross - t.target)),
              0.95,
            ),
          ),
        ],
      }
    }),
)
const gaps = computed(() =>
  survey.rows.filter(
    (r) => controlled(r) && (!props.dir || r.dir === props.dir) && deviation(survey, r) !== 0,
  ),
)
</script>
<template>
  <div class="heading wrap">
    <h3>直行与左转过线匹配率</h3>
    <RouterLink class="link" :to="{ path: '/data', query: { tab: '信号配时' } }"
      >查看六张配时图与右转回放 →</RouterLink
    >
  </div>
  <p class="note">
    全路口 {{ totals.good }} / {{ totals.total }} 辆在本进口绿灯或黄灯期间过线，命中
    {{ round(totals.rate) }}%。右转、掉头和未知转向均未参与。原图来自 12 月 6 日，周五灯色为推算。
  </p>
  <div class="results">
    <div v-for="g in groups" :key="g.d">
      <div class="heading">
        <strong>{{ names[g.d] }} · {{ arm(g.d) }}</strong
        ><span>{{ g.good }} / {{ g.total }}</span>
      </div>
      <div class="meter"><span :style="{ width: g.rate + '%' }" :class="{ low: g.rate < 90 }"></span></div>
      <b>{{ round(g.rate) }}%</b>
      <p v-for="p in plans" :key="p.name">
        {{ p.name }}绿灯 {{ p.green[g.idx] }} s · {{ round((p.green[g.idx] / p.cycle) * 100) }}%
      </p>
    </div>
  </div>
  <p class="note" v-if="!dir || dir === 'S'">
    南进口 34 条未命中记录中，没有一条已匹配的 50 米行程超过 15
    秒。仅凭过线时刻无法判断是识别偏差、配时变化还是其他原因。南进与南出的行人配时已互换，不影响机动车匹配率。
  </p>
  <GridTable
    title="实测与回放对照"
    :head="[
      '进口',
      '视频样本',
      '调查延误 s',
      '模拟延误 s',
      '排队周期',
      '队长平均绝对误差 m',
      '过线误差 P95 s',
    ]"
    :data="groups.map((g) => g.row)"
  />
  <p class="note">
    延误使用相同车辆和原表自由流时间。排队取每个配对周期放行前 0.1
    秒，人工队列已参与校准。过线误差统计全部驶入车辆。
  </p>
  <GridTable
    title="未命中的过线记录"
    :head="['车辆', '进口', '转向', '调查时刻', '距放行窗 s', '50 米行程 s']"
    :data="
      gaps.map((r) => [r.id, names[r.dir], r.turn, clock(r.time), round(deviation(survey, r)), r.travel])
    "
    :times="gaps.map((r) => r.time)"
    :size="5"
  />
  <p class="note">
    负值表示早于最近的放行窗口，正值表示晚于窗口。回放跳到调查时刻，画面中的车辆可能因灯色与避让调整过线时间。
  </p>
</template>
<style scoped>
.results {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 215px), 1fr));
  gap: 1em;
  margin: 1.1em 0;
}
.results > div {
  background: #f6f9fb;
  padding: 1em;
  border-radius: 14px;
  font-size: 0.9em;
}
.meter {
  background: #dce6eb;
  border-radius: 5px;
  height: 9px;
  margin: 0.9em 0 0.5em;
}
.meter span {
  display: block;
  background: #2699df;
  height: 100%;
  border-radius: inherit;
}
.meter .low {
  background: #d8892f;
}
.results b {
  font-size: 1.4em;
}
.results p {
  margin-top: 0.42em;
  color: #52616d;
}
</style>
