<script setup lang="ts">
import Dialog from '../components/Dialog.vue'
import { CarFront, Footprints } from 'lucide-vue-next'
import { friday } from './source'
const r = friday.report
defineEmits<{ close: []; example: [id: string, t: number] }>()
</script>

<template>
  <Dialog title="周五视频轨迹复现" @close="$emit('close')">
    <p>悬停查看人车数据，点击锁定后可跟随。拖动时间轴或调整倍速，数据和车轮会跟着画面一起变化。</p>
    <div class="examples">
      <button class="primary" @click="$emit('example', 'L5A-V000007', 26)">
        <CarFront :size="17" />看车辆左转 · 17:00:26
      </button>
      <button class="primary" @click="$emit('example', 'L5A-P000153', 65)">
        <Footprints :size="17" />看行人过街 · 17:01:05
      </button>
    </div>
    <p>
      <b>视频记录</b>　使用周五 L5 原始人车轨迹，17:50:10 切换至 L5B。上游断面有
      {{ r.entries.toLocaleString() }} 条驶入记录，路口有
      {{ r.releases.toLocaleString() }} 条过线记录，两处能配对的
      {{ r.linked.toLocaleString() }} 条合并绘制。另有 {{ r.exitMatches }} 条轨迹在出口再次被识别，
      过线时刻只在画面中补估，未计入过线统计。上游转向中有 301 条依据轨迹或车道补判，220 条按比例分配。
    </p>
    <p>
      <b>行人</b>　按 {{ r.people }} 个行人标识复现 {{ r.main }} 段主路过街和
      {{ r.slip }} 段右转通道过街。镜头外的人车未补造，缺帧插值和过街位置补估会在详情中标注。
    </p>
    <p>
      <b>读数与画面</b>　位置是相对于视频标定原点的东、北坐标，校核点均方根误差约 {{ r.checkError }} 米。
      方位从正北顺时针算，停车时方向不可靠，显示为“—”。速度取自识别轨迹，加速度按约一秒内的速度变化估算。
      主车道宽 3.2 米。相邻车身重叠时会适当调整画面位置，其中 {{ r.laneTies }} 处过线车道冲突按横向位置校正。
      前轮转角依据显示路径和车型轴距推算。车身尺寸、颜色和轮胎动作仅供示意。
    </p>
    <p>
      <b>信号与统计</b
      >　配时由视频和调查方案拟合，独立右转礼让行人。两种视图共用同一时间轴。人工调查、成果分析和下载仍保留原调查口径。
    </p>
  </Dialog>
</template>
<style scoped>
p {
  line-height: 1.62;
  font-size: 0.93em;
}
.examples {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 1em 0;
}
button {
  font-size: 0.89em;
  gap: 0.4em;
}
</style>
