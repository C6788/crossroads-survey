<script setup lang="ts">
import { ref, computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { init, use, type ECharts, type EChartsCoreOption } from 'echarts/core'
import { BarChart, LineChart, PieChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, MarkAreaComponent, LegendComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { friday } from '../friday/source'
import { analysis } from '../survey/analysis'
import {
  clock,
  directions,
  names,
  moves,
  round,
} from '../survey'
use([BarChart, LineChart, PieChart, GridComponent, TooltipComponent, MarkAreaComponent, LegendComponent, CanvasRenderer])
const props = defineProps<{ kind: number; dir: string }>()
const el = ref<HTMLDivElement>()
const colors = ['#359ce5', '#7ab869', '#eeb647', '#ee815c', '#8272bf', '#48b7b0', '#ca7192']
const byDir = computed(() => analysis.value.byDir)
const groups = computed(() => byDir.value.filter((g) => !props.dir || props.dir === g.dir))
const labels = ['0–5', '5–10', '10–15', '15–20', '20–25', '25–30', '≥30']
const levels = 'ABCDEF'
function diagram(): EChartsCoreOption {
  const { rows, minutes, lengths, camera, classNames } = analysis.value
  const n = props.kind,
    gs = groups.value
  const timePlot = camera && (n === 0 || n === 8)
  const gap = friday.gap
  const palette = gs.map((g) => colors[directions.indexOf(g.dir)])
  let labelsX = gs.map((g) => names[g.dir])
  let unit = '辆'
  const series: object[] = []
  function values(
    name: string,
    data: (number | null)[],
    color: string | undefined,
    line = false,
    stack = false,
  ) {
    // The 17:49 and 17:50 bins each have a short observed fragment.
    // Plot each at its covered midpoint and break the line inside the gap.
    const points = timePlot ? minutes.flatMap((m, i) => {
      const start = i * 60, end = start + 60
      const from = start >= gap.start && start < gap.end ? gap.end : start
      const until = end > gap.start && end <= gap.end ? gap.start : end
      const points = [{ value: [(from + until) / 120, data[i]], symbolSize: m.seconds < 60 ? 7 : 4 }]
      if (start <= gap.start && gap.start < end) points.push({ value: [(gap.start + gap.end) / 120, null], symbolSize: 0 })
      return points
    }) : data
    series.push({
      type: line ? 'line' : 'bar',
      cursor: 'default',
      name,
      data: points,
      markArea: timePlot && !series.length ? {
        silent: true,
        itemStyle: { color: '#f8bc663f' },
        label: { color: '#944608', fontSize: 11 },
        data: [[{ name: '缺测', xAxis: gap.start / 60 }, { xAxis: gap.end / 60 }]],
      } : undefined,
      color,
      stack: stack ? '合计' : undefined,
      barMaxWidth: 52,
      showSymbol: line,
      symbolSize: line ? (n === 0 ? 3 : 5) : 0,
      showAllSymbol: true,
      lineStyle: { width: 2.25 },
      itemStyle: { borderRadius: stack ? 0 : [5, 5, 0, 0] },
      label: {
        show: !stack && !line,
        position: 'top',
        color: '#475562',
        formatter: (v: { value: number }) => (n === 11 ? levels[v.value - 1] : v.value),
      },
    })
  }
  if (n === 0 || n === 8) {
    const q = n === 8
    labelsX = q ? minutes.map(b => b.label) : minutes.map(b => b.label + (b.seconds > 0 && b.seconds < 60 ? '*' : ''))
    if (q) unit = '米'
    gs.forEach((g, i) =>
      values(
        names[g.dir],
        q
          ? lengths.get(g.dir)!
          : minutes.map(b => b.seconds ? b.dirs[directions.indexOf(g.dir)] : null),
        palette[i],
        true,
      ),
    )
  } else if (n === 2) {
    series.push({
      type: 'pie',
      cursor: 'default',
      selectedMode: false,
      emphasis: { scale: true },
      radius: ['37%', '61%'],
      center: ['50%', '43%'],
      avoidLabelOverlap: true,
      itemStyle: { borderColor: '#fff', borderWidth: 2 },
      label: { formatter: '{d}%', color: '#444' },
      minShowLabelAngle: 9,
      data: classNames.map((name, i) => ({ name, value: gs.reduce((a, g) => a + g.classes[i], 0) })),
    })
  } else if (n === 3 || n === 5) {
    if (n === 5) unit = '%'
    const cats = n === 3 ? classNames : camera ? moves : [...moves.slice(0, 3), '未知']
    cats.forEach((c, i) =>
      values(
        c,
        gs.map((g) => (n === 3 ? g.classes[i] : round((100 * (c === '未知' ? g.volume - g.known : g.turns[i])) / g.volume))),
        colors[c === '未知' ? moves.length : i],
        false,
        true,
      ),
    )
  } else if (n === 6) {
    labelsX = labels
    const speeds = rows.filter((r) => r.speed != null && (!props.dir || props.dir === r.dir))
    values(
      '测速样本',
      labels.map((_, i) => speeds.filter((r) => Math.min(6, Math.floor(r.speed! / 5)) === i).length),
      colors[0],
    )
  } else if (n === 10) {
    unit = '秒 / 车'
    values(camera ? '估算延误' : '视频', gs.map(g => round(g.delay)), colors[0])
    if (camera) {
      values('可见停车时长', gs.map(g => 'stopped' in g ? round(g.stopped) : null), colors[2])
    }
  } else {
    if (n === 7) unit = 'km/h'
    if (n === 9) unit = '米'
    if (n === 11) unit = 'LOS'
    values(
      ['', '驶入车辆', '', '', '', '', '', '区间平均速度', '', '最大队列', '', '服务水平'][n],
      gs.map((g) =>
        n === 7
          ? round(g.speed)
          : n === 9
            ? Math.max(...lengths.get(g.dir)!.map(v => v ?? 0))
            : n === 11
              ? levels.indexOf(g.los) + 1
              : g.volume,
      ),
      undefined,
    )
    Object.assign(series[0], { colorBy: 'data' })
  }
  const pie = n === 2
  return {
    animationDuration: 350,
    color: [1, 7, 9, 11].includes(n) ? palette : colors,
    tooltip: {
      trigger: pie || n === 11 ? 'item' : 'axis',
      confine: true,
      ...(timePlot ? {
        formatter: (items: { value: [number, number | null]; marker: string; seriesName: string }[]) => {
          const minute = Math.floor(items[0].value[0])
          const bin = minutes[minute]
          if (items[0].value[1] == null) return '17:49:16.273–17:50:51 · 视频缺测'
          const duration = bin.seconds < 60 ? ' · 仅覆盖 ' + round(bin.seconds) + ' 秒' : ''
          return [bin.label + duration, ...items.map(item =>
            item.marker + item.seriesName + '　' + item.value[1] + ' ' + unit)].join('<br>')
        },
      } : {}),
      ...(n === 11
        ? { formatter: (p: { name: string; value: number }) => p.name + ' · ' + levels[p.value - 1] + ' 级' }
        : {}),
    },
    legend: {
      show: series.length > 1 || pie,
      bottom: 0,
      type: 'scroll',
      itemWidth: 12,
      itemHeight: 10,
      textStyle: { fontSize: 12, color: '#58646c' },
    },
    ...(!pie
      ? {
          grid: { left: 48, right: 23, top: 48, bottom: series.length > 1 ? 62 : 38 },
          xAxis: timePlot ? {
            type: 'value', min: 0, max: 60, interval: 10,
            axisLabel: { formatter: (v: number) => clock(v * 60).slice(0, 5), color: '#667480', hideOverlap: true },
            axisTick: { show: false }, splitLine: { show: false },
          } : {
            type: 'category',
            data: labelsX,
            axisTick: { show: false },
            axisLine: { lineStyle: { color: '#ddd' } },
            axisLabel: { color: '#667480', hideOverlap: true },
          },
          yAxis: {
            type: 'value',
            name: unit,
            min: 0,
            max: n === 5 ? 100 : undefined,
            splitLine: { lineStyle: { color: '#edf1f4' } },
            axisLabel: { color: '#65737d' },
            ...(n === 11
              ? { max: 6, interval: 1, axisLabel: { formatter: (v: number) => levels[v - 1] || '' } }
              : {}),
          },
        }
      : {}),
    series,
  }
}
let chart: ECharts | undefined, observer: ResizeObserver | undefined
onMounted(() => {
  if (!el.value) return
  chart = init(el.value)
  chart.setOption(diagram())
  observer = new ResizeObserver(() => chart?.resize())
  observer.observe(el.value)
})
watch(
  () => props.dir,
  () => chart?.setOption(diagram(), true),
)
onBeforeUnmount(() => {
  observer?.disconnect()
  chart?.dispose()
})
const flowPaths = [
  'M 195 260 L 195 59',
  'M 176 260 L 176 192 Q 176 135 119 135 L 72 135',
  'M 213 260 Q 213 186 287 186',
  'M 158 260 L 158 224 C 158 202 132 202 132 224 L 132 251',
]
const flowMoves = computed(() => analysis.value.camera ? moves : moves.slice(0, 3))
const angle = { S: 0, W: 90, N: 180, E: 270 }
const hover = ref('')
</script>
<template>
  <div v-if="kind === 4" class="flowchart">
    <svg viewBox="0 0 360 310" role="img" :aria-label="analysis.camera ? '按进口绘制的直行、左转、右转和掉头数量' : '按进口绘制的直行、左转和右转数量'">
      <path
        fill="#f1f4f5"
        d="M100 43H236V86Q236 104 254 104H302V210H254Q236 210 236 228V270H100V228Q100 210 82 210H48V104H82Q100 104 100 86Z"
      />
      <g v-for="(g, i) in byDir" :key="g.dir">
        <defs>
          <marker
            :id="'head' + i"
            markerUnits="userSpaceOnUse"
            markerWidth="13"
            markerHeight="14"
            refX="10"
            refY="6"
            orient="auto"
          >
            <path d="M0 0L12 6L0 12Z" :fill="colors[i]" />
          </marker>
        </defs>
        <g :transform="'rotate(' + angle[g.dir] + ' 176 156)'" v-if="!dir || g.dir === dir">
          <path
            v-for="(m, k) in flowMoves"
            v-show="g.turns[k]"
            :key="m"
            :d="flowPaths[k]"
            fill="none"
            :stroke="colors[i]"
            :stroke-width="1 + Math.sqrt(g.turns[k]) * 0.48"
            :marker-end="'url(#head' + i + ')'"
            tabindex="0"
            :aria-label="names[g.dir] + m + g.turns[k] + '辆'"
            @mouseenter="hover = names[g.dir] + ' · ' + m + ' ' + g.turns[k] + ' 辆'"
            @mouseleave="hover = ''"
          >
            <title>{{ names[g.dir] }} · {{ m }} {{ g.turns[k] }} 辆</title>
          </path>
        </g>
        <text
          :x="[326, 176, 28, 176][i]"
          :y="[155, 285, 155, 20][i]"
          text-anchor="middle"
          :fill="colors[i]"
          font-size="13"
          font-weight="600"
        >
          {{ names[g.dir] }}
          <tspan :x="[326, 176, 28, 176][i]" dy="15">{{ analysis.camera ? g.volume : g.known }}</tspan>
        </text>
      </g>
    </svg>
    <small>{{ hover || (analysis.camera ? '箭头宽度表示各转向车流量，含补全' : '箭头宽度表示已识别流量') }}</small>
  </div>
  <div v-else class="plot" ref="el"></div>
</template>
<style scoped>
.plot,
.flowchart {
  height: clamp(280px, 36vh, 465px);
  margin-top: 1em;
  min-width: 0;
}
.flowchart {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  text-align: center;
  color: #636f78;
}
.flowchart svg {
  width: 100%;
  height: 100%;
}
.flowchart [tabindex] {
  opacity: 0.83;
}
.flowchart [tabindex]:hover {
  opacity: 1;
  filter: drop-shadow(1px 2px 3px #3334);
}
</style>
