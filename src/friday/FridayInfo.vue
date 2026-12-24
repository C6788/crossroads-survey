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
      <b>复现局限</b>　遮挡、识别换号和坐标误差可能造成画面中的车身重叠、人车速度忽快忽慢。
      画面重叠不能证明现场发生碰撞。无法可靠接续时，轨迹在最后一次观测处结束。
    </p>
    <p>
      <b>视频记录</b>　17:50:10 从 L5A 切换到 L5B。上游驶入 {{ r.entries.toLocaleString() }} 辆，路口过线
      {{ r.releases.toLocaleString() }} 辆，两处配对 {{ r.linked.toLocaleString() }} 辆。上游有 301
      条转向由轨迹或车道补判，220 条按比例分配。
    </p>
    <p>
      <b>轨迹接续</b>　按车型、颜色、时间、位置和方向自动匹配 {{ r.linkCandidates }} 段出口记录， 其中
      {{ r.links }} 段接回原车。另有 {{ r.exitMatches }} 条过线时刻由位置补估。两者均未增加过线计数。
      {{ r.people }} 个行人标识涉及 {{ r.main }} 段主路过街和 {{ r.slip }} 段右转道过街。
      {{ r.longerWalks }} 段行人轨迹找回了过街前或过街后的记录。
    </p>
    <p>
      <b>停车与礼让</b>　优先采用识别表的停车时长。记录为零时，短暂低速按缓行展示。
      缺记录时，结合连续低速和位移估计。右转独立通行、礼让行人，没有单独的右转信号灯。
    </p>
    <p>
      <b>读数与画面</b>　位置是相对标定原点的东、北坐标，校核误差约 {{ r.checkError }} 米。
      方位从正北顺时针算。速度来自视频识别，加速度按约一秒内的速度变化估算。
      前轮转角、车身尺寸和颜色仅供示意。信号由视频和调查方案拟合。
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
