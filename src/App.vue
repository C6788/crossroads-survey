<script setup lang="ts">
import { ref } from 'vue'
import { Maximize, Minimize, CircleHelp } from 'lucide-vue-next'

import Dialog from './components/Dialog.vue'
const help = ref(false)
const full = ref(false)
document.addEventListener('fullscreenchange', () => (full.value = !!document.fullscreenElement))
async function toggleFull() {
  if (document.fullscreenElement) await document.exitFullscreen()
  else await document.documentElement.requestFullscreen()
}
</script>
<template>
  <div class="shell" :class="{ 'home-shell': $route.path === '/' }">
    <header class="topbar card">
      <RouterLink class="brand" to="/">
        <i class="sprite traffic"></i>
        <div>
          <h1>十字路口交通调查</h1>
          <small>公常路 × 光侨路 · 周五 17:00–18:00</small>
        </div>
      </RouterLink>
      <nav aria-label="主导航">
        <RouterLink to="/">首页</RouterLink>
        <RouterLink to="/data">数据展示</RouterLink>
        <RouterLink to="/analysis">成果分析</RouterLink>
      </nav>
      <div class="utilities">
        <button class="icon-btn" title="使用说明" aria-label="使用说明" @click="help = true">
          <CircleHelp />
        </button>
        <button class="icon-btn fullscreen" title="切换全屏" aria-label="切换全屏" @click="toggleFull">
          <Minimize v-if="full" /><Maximize v-else />
        </button>
      </div>
    </header>
    <RouterView v-slot="{ Component }">
      <KeepAlive include="Home"><component :is="Component" /></KeepAlive>
    </RouterView>
    <Dialog v-if="help" title="使用说明" @close="help = false">
      <p>
        滚动鼠标滚轮缩放，按住左键横向拖动来旋转路口。点击进口名称查看该方向的排队长度和车辆延误，按 Esc
        返回全景。
      </p>
      <p>
        拖动时间轴或输入时间跳转。蓝色标记为 17:50:10 视频切换点。点击进口查看详情，缩小或使用全景按钮查看 200
        米引道。
      </p>
      <p>
        车辆数、车型与已知转向来自过线记录。信号灯采用 12 月 6 日配时，按周五车流校时，依次放行西、东、南、北。南进口匹配率较低。南侧两段行人配时已按复核方向互换。屏幕车队、行人及缺失轨迹为模拟，统计仅使用调查记录。
      </p>
      <p>数据展示页可筛选、导出、查看调查方法及原表。点击图表或明细中的回放按钮可继续查阅。</p>
    </Dialog>
  </div>
</template>
