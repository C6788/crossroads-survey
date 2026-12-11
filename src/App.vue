<script setup lang="ts">
import { ref } from 'vue'
import { Maximize, Minimize, CircleHelp } from 'lucide-vue-next'
import { survey } from './survey'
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
          <small>校外交通调查展示平台<span v-if="survey.example"> · 示例数据</span></small>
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
        右转车辆走街角的专用道，不等主路信号。首页时钟对应实测时刻，倒计时按演示秒数计算。绿灯和全红间隔缩短至原来的三分之二，黄灯仍为 3 秒。
      </p>
      <p>
        点击“调查方法总览”查看观测方式和四个信号相位。数据展示页可以按方向导出
        CSV，成果分析页的图表可以点击查看对应记录。
      </p>
      <p v-if="survey.example">
        当前为演示用示例数据，模型中的车流用于说明通行过程。实际调查结果以小组现场记录为准。
      </p>
    </Dialog>
  </div>
</template>
