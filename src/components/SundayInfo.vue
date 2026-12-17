<script setup lang="ts">
import { ref } from 'vue'
import { Download } from 'lucide-vue-next'
import { clock, download, type SundaySurvey } from '../survey'
import Dialog from './Dialog.vue'

const props = defineProps<{ data: SundaySurvey }>()
const emit = defineEmits<{ close: []; jump: [time: number] }>()
const files = Object.keys(props.data.raw)
const file = ref(files.find((f) => f.endsWith('/crossings.csv'))!)
const groups = props.data.blocks.map((b) => ({
  ...b,
  n: props.data.rows.filter((r) => r.time >= b.from && r.time < b.until).length,
}))
</script>

<template>
  <Dialog title="周日拟合说明" @close="emit('close')">
    <p>12 月 6 日的三组视频共记录 {{ data.rows.length }} 辆驶入。点选下方时段可跳转至该组开头。</p>
    <div class="groups">
      <button v-for="b in groups" :key="b.name" @click="emit('jump', b.from)">
        <strong>{{ b.name }}</strong>
        <span>{{ clock(b.from) }} – {{ clock(b.until - 1) }}</span>
        <b>{{ b.n }} 辆</b>
      </button>
    </div>
    <p>
      时间轴蓝段为视频拟合，橙段为缺测空档。按邻近信号周期补入 {{ data.estimated.length }} 辆，合计回放
      {{ data.stream?.stops?.length ?? data.trips.length }} 辆。补入车辆不计入视频统计。
    </p>
    <p>
      按三组车流分别校准信号。夜间 L3
      的直行和左转记录与配时吻合度较低，动画过线时间可能有偏差。
      车辆根据到达时的排队情况选道，按灯色和前车位置行驶，右转礼让行人。
    </p>
    <p>
      排队、密度和停车延误来自模拟轨迹。停车延误按 17:00 起上游 200 米内车速低于 0.5 m/s
      的时间计算，取所有已过线车辆的平均值，包含推算车辆和未停车车辆。视频平均延误另列。
    </p>
    <div class="files">
      <select v-model="file" aria-label="周日原始数据表">
        <option v-for="f in files" :key="f" :value="f">{{ f.split('/').at(-1) }}</option>
      </select>
      <button class="link" @click="download('周日-' + file.split('/').at(-1)!.slice(0, -4), data.raw[file])">
        <Download :size="16" />下载原表
      </button>
    </div>
  </Dialog>
</template>
<style scoped>
.groups {
  margin-top: 1em;
  display: grid;
  gap: 5px;
}
.groups button {
  background: #edf7ff;
  color: #185f90;
  border-radius: 9px;
  padding: 0.7em 1em;
  font-variant-numeric: tabular-nums;
  justify-content: space-between;
}
.groups button:hover {
  background: #dcefff;
}
.files {
  display: flex;
  align-items: center;
  gap: 0.8em;
  margin-top: 1.25em;
}
.files select {
  flex: 1;
  min-width: 0;
  padding: 0.6em;
  border: 1px solid var(--edge);
  border-radius: 8px;
  font: inherit;
}
</style>
