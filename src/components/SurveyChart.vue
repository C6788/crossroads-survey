<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { init, use, graphic, type ECharts } from 'echarts/core'
import { BarChart, LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { byDirection, byTime, names } from '../survey'
use([BarChart, LineChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer])
const { trend } = defineProps<{ trend?: boolean }>()
const root = ref<HTMLDivElement>()
const router = useRouter()
let chart: ECharts, observer: ResizeObserver
const blue = '#47abed',
  red = '#fa5c58',
  green = '#80bd15'
const label = { color: '#60646c', fontSize: 13, hideOverlap: true }
const axis = { type: 'value', axisLabel: label, splitLine: { lineStyle: { color: '#e9e9e9' } }, min: 0 }
const common = {
  animationDuration: 650,
  legend: { top: 3, right: 3, itemWidth: 14, itemHeight: 10, textStyle: { fontSize: 12, color: '#5d6368' } },
  grid: { left: 50, right: 40, top: 50, bottom: 34 },
  tooltip: {
    trigger: 'axis',
    confine: true,
    backgroundColor: '#fffffff2',
    borderWidth: 0,
    textStyle: { color: '#282c34' },
  },
}
function series(name: string, color: string, values: number[], yAxisIndex: number) {
  return {
    name,
    type: 'line',
    smooth: 0.43,
    showSymbol: false,
    color,
    data: values,
    yAxisIndex,
    lineStyle: { width: 2.7 },
    areaStyle: {
      color: new graphic.LinearGradient(0, 0, 0, 1, [
        { offset: 0, color: color + '90' },
        { offset: 1, color: color + '0a' },
      ]),
    },
  }
}
function horizontal(data: string[]) {
  return {
    type: 'category',
    data,
    axisLabel: { ...label, margin: 13 },
    axisTick: { show: false },
    axisLine: { lineStyle: { color: '#e2e2e2' } },
  }
}
onMounted(() => {
  chart = init(root.value!)
  const options = trend
    ? {
        ...common,
        xAxis: { ...horizontal(byTime.map((t) => t.period.slice(0, 5))), boundaryGap: false },
        yAxis: [
          axis,
          {
            ...axis,
            max: ({ max }: { max: number }) => Math.ceil((max * 1.38) / 20) * 20,
            splitLine: { show: false },
          },
        ],
        series: [
          series(
            '车流量 (辆/h)',
            blue,
            byTime.map((t) => t.volume),
            0,
          ),
          series(
            '队长 (m)',
            green,
            byTime.map((t) => t.queue),
            1,
          ),
          series(
            '延误 (s)',
            red,
            byTime.map((t) => +t.delay.toFixed(1)),
            1,
          ),
        ],
      }
    : {
        ...common,
        xAxis: horizontal(byDirection.map((t) => names[t.dir])),
        yAxis: [axis, { ...axis, splitLine: { show: false } }],
        series: [
          {
            type: 'bar',
            name: '最大排队长度 (m)',
            color: blue,
            barWidth: '43%',
            itemStyle: { borderRadius: [5, 5, 0, 0] },
            data: byDirection.map((t) => t.queue),
          },
          {
            type: 'line',
            name: '平均延误 (s)',
            color: red,
            yAxisIndex: 1,
            symbol: 'circle',
            symbolSize: 7,
            lineStyle: { width: 2.7 },
            data: byDirection.map((t) => +t.delay.toFixed(1)),
          },
        ],
      }
  chart.setOption(options)
  chart.getZr().on('click', (event) => {
    const point = [event.offsetX, event.offsetY]
    if (!chart.containPixel({ gridIndex: 0 }, point)) return
    const [i] = chart.convertFromPixel({ gridIndex: 0 }, point)
    const query = trend ? { period: byTime[i].period } : { approach: byDirection[i].dir }
    router.push({ path: '/data', query })
  })
  observer = new ResizeObserver(() => chart.resize())
  observer.observe(root.value!)
})
onBeforeUnmount(() => {
  observer.disconnect()
  chart.dispose()
})
</script>
<template><div class="chart" ref="root"></div></template>
<style scoped>
.chart {
  height: clamp(214px, 26vh, 354px);
  width: 100%;
  margin-top: 0.52em;
}
</style>
