<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { House, Table2, TrafficCone } from 'lucide-vue-next'
import DownloadData from '../components/DownloadData.vue'
import { mountSimulation } from '../sumo/mount.js'
import styles from '../styles/four-rounds.css?inline'

const host = ref<HTMLElement>()
const root = shallowRef<ShadowRoot>()
let dispose: (() => void) | undefined

onMounted(async () => {
  // 隔离原页面的导航、表单和动态生成的图表样式，路由仍由 Vue 管理。
  const shadow = host.value!.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = styles
  shadow.append(style)
  root.value = shadow
  await nextTick()
  if (host.value) dispose = mountSimulation(shadow)
})

onBeforeUnmount(() => dispose?.())
</script>

<template>
  <div ref="host"></div>
  <Teleport v-if="root" :to="root">
    <div class="app">
      <aside class="sidebar" id="sidebar" aria-label="模型控制面板">
        <div class="brand">
          <p class="eyebrow"><span class="eyebrow-dot"></span>深圳 · 光明区<span class="eyebrow-slash">/</span>R2 渠化</p>
          <h1>公常路<span class="title-x">×</span><br />光侨路</h1>
          <div class="brand-foot">
            <span>四轮车辆三维可视化</span>
            <button type="button" class="version-chip" id="versionChip" title="点击或拖放导入标准 SUMO FCD XML">SUMO 全量回放</button>
          </div>
        </div>

        <div class="sidebar-scroll">
          <section class="panel-section" aria-labelledby="viewsTitle">
            <div class="section-head"><h2 id="viewsTitle">视角</h2><span>VIEWS</span></div>
            <div class="view-grid" id="viewButtons" role="group" aria-label="视角选择"></div>
          </section>

          <section class="panel-section" aria-labelledby="layersTitle">
            <div class="section-head"><h2 id="layersTitle">图层</h2><span>LAYERS</span></div>
            <div class="layer-list" id="layerList">
              <label class="layer-row"><span>车辆轨迹</span><input class="layer-toggle" type="checkbox" data-layer="vehicles" checked /><span class="toggle" aria-hidden="true"></span></label>
              <label class="layer-row"><span>绿化与行道树</span><input class="layer-toggle" type="checkbox" data-layer="greenery" checked /><span class="toggle" aria-hidden="true"></span></label>
              <label class="layer-row"><span>公交站</span><input class="layer-toggle" type="checkbox" data-layer="busStops" checked /><span class="toggle" aria-hidden="true"></span></label>
              <label class="layer-row"><span>信号灯</span><input class="layer-toggle" type="checkbox" data-layer="signals" checked /><span class="toggle" aria-hidden="true"></span></label>
              <label class="layer-row"><span>道路标线</span><input class="layer-toggle" type="checkbox" data-layer="markings" checked /><span class="toggle" aria-hidden="true"></span></label>
              <label class="layer-row"><span>慢行带</span><input class="layer-toggle" type="checkbox" data-layer="slow" checked /><span class="toggle" aria-hidden="true"></span></label>
            </div>
          </section>

          <section class="instrument" aria-label="当前仿真状态与多维度实时曲线">
            <div class="instrument-head">
              <span>实时状态</span>
              <span class="live-pill" id="liveModePill"><i></i>全量有效回放</span>
            </div>

            <div class="signal-live">
              <span class="signal-dot" id="signalDot"></span>
              <div class="signal-copy">
                <strong id="phaseTitle">西进口 · 绿灯</strong>
                <span id="phaseSub">剩余 54 秒 · 第 1/6 周期 · 180s</span>
              </div>
            </div>

            <div class="metrics-quad">
              <div class="metric">
                <div class="metric-label"><span>全网在途</span><span class="metric-sub" id="liveCoreSub">路口内 0 辆</span></div>
                <strong id="liveActive">00<small>辆</small></strong>
              </div>
              <div class="metric">
                <div class="metric-label"><span>平均车速</span></div>
                <strong id="liveSpeed">0.0<small>km/h</small></strong>
              </div>
              <div class="metric">
                <div class="metric-label"><span>平均加速度</span></div>
                <strong id="liveAccel">0.00<small>m/s²</small></strong>
              </div>
              <div class="metric">
                <div class="metric-label"><span>平均跟车距</span></div>
                <strong id="liveGap">--<small>m</small></strong>
              </div>
            </div>

            <div class="chart-panel" aria-label="多维度实时曲线">
              <div class="focus-chip" id="focusChip" hidden>
                <span id="focusChipText">veh_0000</span>
                <button type="button" id="focusChipClear" title="解除单车锁定（Esc）" aria-label="解除单车锁定">×</button>
              </div>
              <div class="chart-bar">
                <div class="chart-tabs" id="chartTabs" role="group" aria-label="曲线维度切换">
                  <button type="button" class="chart-tab" data-dim="speed" aria-pressed="true">车速</button>
                  <button type="button" class="chart-tab" data-dim="accel" aria-pressed="false">加速</button>
                  <button type="button" class="chart-tab" data-dim="gap" aria-pressed="false">跟车</button>
                  <button type="button" class="chart-tab" data-dim="active" aria-pressed="false">在途</button>
                </div>
              </div>
              <div class="chart-canvas-wrap">
                <canvas id="metricsChartCanvas" aria-label="多维度仿真时序曲线，悬停查看精确数据点，点击跳转时刻"></canvas>
              </div>
              <div class="chart-hover-tip" id="chartHoverTip" hidden></div>
            </div>

            <button type="button" class="duration-trigger" id="durationTrigger" aria-expanded="false" title="查看当前方案全量有效仿真时长与逐周期统计明细">
              <span id="durationBrief">有效 935s · 5.19周期 · 零误差</span>
              <em>明细 ▸</em>
            </button>
          </section>
        </div>

        <div class="sidebar-foot">
          <span>拖动旋转 · 右键平移 · 滚轮缩放 · 悬停/点击车辆</span>
          <div class="sidebar-foot-row">
            <span><kbd>Space</kbd> 播放 · <kbd>1–7</kbd> 视角</span>
            <button type="button" class="import-link" id="importTrigger" title="对接并解析新的标准 SUMO FCD XML 文件">导入 FCD</button>
          </div>
          <input type="file" id="fcdFileInput" accept=".xml" multiple hidden />
        </div>
      </aside>

      <button class="sidebar-backdrop" id="sidebarBackdrop" aria-label="关闭控制面板" tabindex="-1"></button>

      <main class="main">
        <header class="topbar">
          <button class="icon-button menu-toggle" id="menuToggle" type="button" aria-label="打开控制面板" aria-expanded="false">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h11"/></svg>
          </button>
          <div class="topbar-title">
            <span>方案对比</span>
            <strong id="schemeHeading">第四轮</strong>
          </div>
          <nav class="scheme-tabs" id="schemeTabs" aria-label="信号配时方案"></nav>
          <div class="topbar-badges">
            <div class="cycle-badge cycle-badge--dur" title="全量有效仿真时长（覆盖全部有效周期，无遗漏无重复）">
              <span>有效时长</span><strong id="effectiveDurValue">935</strong><em>s</em>
            </div>
            <div class="cycle-badge" title="当前方案信号周期">
              <span>周期</span><strong id="cycleValue">180</strong><em>s</em>
            </div>
          </div>
          <nav class="project-links" aria-label="交通调查">
              <RouterLink to="/control" title="智能配时" aria-label="智能配时">
                <TrafficCone :size="17" /><span>智能配时</span>
              </RouterLink>
            <DownloadData />
            <RouterLink to="/data" title="周五调查表" aria-label="周五调查表">
              <Table2 :size="17" /><span>调查表</span>
            </RouterLink>
            <RouterLink to="/" title="返回首页" aria-label="返回首页">
              <House :size="17" /><span>首页</span>
            </RouterLink>
          </nav>
        </header>

        <section class="viewport" id="viewport" aria-label="公常路与光侨路交叉口四轮三维场景">
          <div class="scene-host" id="sceneHost"></div>

          <div class="stage-tags" aria-hidden="true">
            <span class="stage-tag">R2 渠化 · 216 m × 216 m</span>
            <span class="stage-tag stage-tag--accent" id="stageCountTag">四轮全量 772 辆 · 5.19 周期</span>
          </div>

          <div class="compass" aria-hidden="true">
            <span class="compass-n">N</span>
            <svg class="compass-needle" viewBox="0 0 40 58"><path d="M20 3 32 50 20 41 8 50Z"/><path class="compass-half" d="M20 3v38l12 9Z"/></svg>
          </div>

          <div class="view-tools" aria-label="场景缩放">
            <button type="button" id="zoomIn" aria-label="放大" title="放大"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>
            <button type="button" id="zoomOut" aria-label="缩小" title="缩小"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg></button>
            <button type="button" id="resetView" aria-label="重置当前视角" title="重置当前视角"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11.5 12 5l8 6.5M6.5 10v8.5h11V10M10 18.5v-5h4v5"/></svg></button>
          </div>

          <div class="scene-caption" id="sceneCaption">
            <span class="caption-line"></span>
            <span id="sceneCaptionText">R2 渠化道路与标线 · 四轮全量轨迹与实时动力学解析</span>
          </div>

          <div class="vehicle-tooltip" id="vehicleTooltip" role="status" hidden></div>
          <div class="duration-popover" id="durationPopover" role="dialog" aria-label="全量有效仿真时长明细" hidden></div>
          <div class="app-toast" id="appToast" role="status" aria-live="polite" hidden></div>

          <div class="drop-overlay" id="dropOverlay" hidden>
            <div class="drop-overlay-card">
              <strong>释放以导入标准 SUMO 四轮输出数据</strong>
              <span>支持 fcd.xml（可同时拖入 net.xml 自动匹配信号配时），实时完成清洗、对齐与有效时长统计</span>
            </div>
          </div>

          <div class="loading-cover" id="loadingCover" role="status" aria-live="polite">
            <div class="loading-card">
              <div class="loading-grid" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>
              <div class="loading-copy"><strong>正在装配四轮交叉口场景</strong><span>载入 R2 渠化几何、四轮全量轨迹与多维时序数据集</span></div>
            </div>
          </div>

          <div class="error-cover" id="errorCover" role="alert" hidden>
            <strong>三维场景未能启动</strong>
            <span id="errorDetail">请检查浏览器是否开启 WebGL。</span>
          </div>
        </section>

        <footer class="timeline" aria-label="仿真时间控制">
          <button class="play-button" id="playButton" type="button" aria-label="暂停仿真" title="播放 / 暂停（Space）">
            <svg class="icon-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5Z"/></svg>
            <svg class="icon-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>
          </button>

          <div class="timeline-main">
            <div class="timeline-top">
              <div class="timeline-status">
                <span class="inline-dot" id="phaseInlineDot"></span>
                <span id="phaseInline">西进口 · 绿灯</span>
                <span class="countdown" id="phaseInlineCountdown">54 s</span>
              </div>
              <div class="time-display"><span id="timeNow">00:00</span><span class="time-total">/ <span id="timeTotal">15:35</span></span></div>
            </div>
            <div class="range-wrap">
              <div class="range-rail" aria-hidden="true">
                <div class="range-fill" id="rangeFill"></div>
                <div class="demand-marker" id="demandMarker" hidden></div>
              </div>
              <input id="rangeInput" type="range" min="0" max="935" step="0.01" value="0" aria-label="仿真时刻" />
            </div>
            <div class="timeline-foot">
              <span id="timelineWindowHint">全量有效时长 1–935 s（共 935 s / 5.19 周期）· 1 s 采样</span>
              <span id="schemeSummary">第四轮 · 180 s 周期</span>
            </div>
          </div>

          <div class="speed-control" aria-label="播放倍速">
            <span class="speed-label">倍速</span>
            <div class="speed-buttons" id="speedButtons" role="group"></div>
          </div>
        </footer>
      </main>
    </div>
  </Teleport>
</template>
