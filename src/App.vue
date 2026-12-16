<script setup lang="ts">
import { ref } from 'vue'
import { Maximize, Minimize, CircleHelp } from 'lucide-vue-next'

import { isSunday } from './survey/homeReplay'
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
  <div :class="{ shell: !$route.meta.standalone, 'home-shell': $route.path === '/' }">
    <header v-if="!$route.meta.standalone" class="topbar card">
      <RouterLink class="brand" to="/">
        <i class="sprite traffic"></i>
        <div>
          <h1>十字路口交通调查</h1>
          <small>公常路 × 光侨路 · {{ $route.path === '/' && isSunday ? '周日' : '周五' }} 17:00–18:00</small>
        </div>
      </RouterLink>
      <div v-if="$route.path === '/'" class="day-switch" role="group" aria-label="回放日期">
        <button :aria-pressed="!isSunday" title="12 月 11 日 · 周五" @click="isSunday = false">周五</button>
        <button :aria-pressed="isSunday" title="12 月 6 日 · 周日" @click="isSunday = true">周日</button>
      </div>
      <nav aria-label="主导航">
        <RouterLink to="/">首页</RouterLink>
        <RouterLink to="/rounds">数据展示</RouterLink>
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
        首页可切换周五与周日，保留当前时间、倍速和视角。拖动时间轴或输入时间跳转，周五的 L5B 标记和周日的
        L1、L2、L3 色条可直接定位片段。
      </p>
      <p>
        周日蓝色区间按视频记录拟合，橙色空档按相邻信号周期推算。累计驶入会分列两部分，视频车速、视频延误、车型和转向统计只用视频驶入记录。排队、密度和停车延误根据模拟轨迹计算。
      </p>
      <p>
        信号灯按 12 月 6
        日配时分别校时，依次放行西、东、南、北。屏幕车队、行人和缺失轨迹为模拟。南侧两段行人配时已按复核方向互换。
      </p>
      <p>
        「数据展示」打开 SUMO 四轮仿真，可在右上角打开周五调查表或返回首页。调查表和成果分析中的回放链接会切回周五。周日原表可在首页「周日拟合说明」中查看。
      </p>
    </Dialog>
  </div>
</template>
<style scoped>
.day-switch {
  display: flex;
  padding: 3px;
  border-radius: 0.75rem;
  background: #eaf2f6;
  color: #506476;
  flex-shrink: 0;
}
.day-switch button {
  font-size: 0.95rem;
  font-weight: 600;
  border-radius: 0.57rem;
  padding: 0.5em 1.08em;
}
.day-switch [aria-pressed='true'] {
  background: white;
  box-shadow: 0 1px 4px #264e6a26;
  color: #086dae;
}
@media (max-width: 850px) {
  .day-switch button {
    padding: 0.5em 0.75em;
  }
}
@media (max-width: 740px) {
  .home-shell .topbar {
    display: grid;
    grid-template-columns: 1fr auto auto;
    gap: 8px;
  }
  .home-shell .day-switch {
    grid-column: 2 / 4;
  }
  .home-shell nav {
    grid-column: 1 / 3;
    grid-row: 2;
  }
  .home-shell .utilities {
    grid-column: 3;
    grid-row: 2;
    padding-left: 0;
  }
}
@media (max-width: 440px) {
  .day-switch {
    margin-left: auto;
  }
  .day-switch button {
    padding: 0.54em 0.64em;
  }
  .home-shell .brand small {
    letter-spacing: 0;
  }
}
@media (max-width: 380px) {
  .home-shell .traffic {
    display: none;
  }
  .home-shell .topbar {
    gap: 6px;
  }
}
</style>
