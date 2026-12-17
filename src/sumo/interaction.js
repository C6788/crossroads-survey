import * as Parser from './parser.js'
import * as Renderer from './renderer.js'

// 由用户选择的 FCD 文件中的标识符和文件名只按文字显示。
function escapeText(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * SUMO 四轮车辆独立交互模块（Interaction）
 * ------------------------------------------------------------------
 * 职责：
 * 1. 管理三维视口指针交互（旋转/平移/滚轮缩放/双击居中/车辆悬停拾取与点击锁定）
 * 2. 管理视角切换、图层开关、方案无缝切换、时间轴播放/暂停/拖拽/倍速与键盘快捷键
 * 3. 管理 3D 车辆悬停详情浮窗、多维曲线悬停提示与点击跳转、全量有效时长周期明细浮层
 * 4. 管理标准 SUMO FCD XML（及可选 net.xml）的文件选择与拖拽直连导入
 */

function createInteractionController(ctx) {

  const {
    state,
    root,
    signal,
    dom,
    sceneRenderer,
    metricsChart,
    getActiveModel,
    getSchemes,
    onSelectScheme,
    importScheme,
    getNetwork,
    onStateChanged,
  } = ctx;

  const canvas = sceneRenderer.canvas;
  const cam = sceneRenderer.cam;

  // ----------------------------------------------------------------
  // 1. 构建静态控件（视角按钮、方案标签、倍速按钮）
  // ----------------------------------------------------------------
  function buildViewButtons() {
    dom.viewButtons.innerHTML = "";
    for (const name of Renderer.VIEW_ORDER) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "view-button";
      btn.dataset.view = name;
      btn.textContent = Renderer.VIEW_DEFS[name].label;
      btn.setAttribute("aria-pressed", name === state.view ? "true" : "false");
      btn.addEventListener("click", () => {
        selectView(name);
        if (window.innerWidth <= 980) closeSidebar();
      });
      dom.viewButtons.appendChild(btn);
    }
  }

  function rebuildSchemeTabs() {
    dom.schemeTabs.innerHTML = "";
    const schemes = getSchemes();
    for (const spec of schemes) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "scheme-tab";
      btn.dataset.scheme = spec.id;
      btn.textContent = spec.name;
      const effDur = spec.durationStats ? spec.durationStats.effectiveDuration : spec.duration;
      btn.title = (spec.note ? spec.note + " · " : "") + "周期 " + spec.cycle + " s · 有效时长 " + effDur + " s";
      btn.setAttribute("aria-pressed", spec.id === state.schemeId ? "true" : "false");
      btn.addEventListener("click", () => {
        onSelectScheme(spec.id);
      });
      dom.schemeTabs.appendChild(btn);
    }
  }

  function syncSchemeTabsUI(activeSpec) {
    for (const btn of dom.schemeTabs.querySelectorAll("[data-scheme]")) {
      btn.setAttribute("aria-pressed", btn.dataset.scheme === activeSpec.id ? "true" : "false");
    }
    const activeTab = dom.schemeTabs.querySelector('[aria-pressed="true"]');
    if (activeTab && dom.schemeTabs.scrollWidth > dom.schemeTabs.clientWidth + 1) {
      dom.schemeTabs.scrollTo({
        left: Math.max(0, activeTab.offsetLeft - (dom.schemeTabs.clientWidth - activeTab.offsetWidth) / 2),
        behavior: "smooth",
      });
    }
  }

  function buildSpeedButtons() {
    dom.speedButtons.innerHTML = "";
    for (const speed of [0.5, 1, 2, 4]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "speed-button";
      btn.dataset.speed = String(speed);
      btn.textContent = (speed === 0.5 ? "0.5" : String(speed)) + "×";
      btn.setAttribute("aria-pressed", speed === state.speed ? "true" : "false");
      btn.addEventListener("click", () => setSpeed(speed));
      dom.speedButtons.appendChild(btn);
    }
  }

  function setSpeed(speed) {
    const val = [0.5, 1, 2, 4].includes(Number(speed)) ? Number(speed) : 1;
    state.speed = val;
    for (const b of dom.speedButtons.querySelectorAll(".speed-button")) {
      b.setAttribute("aria-pressed", b.dataset.speed === String(val) ? "true" : "false");
    }
  }

  function selectView(name) {
    if (!Renderer.VIEW_DEFS[name]) return;
    state.view = name;
    sceneRenderer.selectView(name);
    for (const btn of dom.viewButtons.querySelectorAll("[data-view]")) {
      btn.setAttribute("aria-pressed", btn.dataset.view === name ? "true" : "false");
    }
  }

  function setInstantView(name) {
    const target = Renderer.VIEW_DEFS[name] ? name : "bird";
    state.view = target;
    sceneRenderer.instantView(target);
    for (const btn of dom.viewButtons.querySelectorAll("[data-view]")) {
      btn.setAttribute("aria-pressed", btn.dataset.view === target ? "true" : "false");
    }
  }

  // ----------------------------------------------------------------
  // 2. 图层开关
  // ----------------------------------------------------------------
  for (const toggle of root.querySelectorAll(".layer-toggle")) {
    toggle.addEventListener("change", () => {
      const layer = toggle.dataset.layer;
      state.layers[layer] = toggle.checked;
      sceneRenderer.setLayerVisibility(layer, toggle.checked);
      if (layer === "vehicles" && !toggle.checked) {
        hideVehicleTooltip();
      }
    });
  }

  // ----------------------------------------------------------------
  // 3. 播放、进度条与快捷键
  // ----------------------------------------------------------------
  function syncTransportUI() {
    dom.playButton.dataset.playing = state.playing ? "true" : "false";
    dom.playButton.setAttribute("aria-label", state.playing ? "暂停仿真" : "播放仿真");
    dom.playButton.title = state.playing ? "暂停（Space）" : "播放（Space）";
  }

  function togglePlaying() {
    const model = getActiveModel();
    const maxDur = model ? model.duration : 0;
    if (!state.playing && state.time >= maxDur - 0.01) state.time = 0;
    state.playing = !state.playing;
    syncTransportUI();
  }

  dom.playButton.addEventListener("click", togglePlaying);

  dom.rangeInput.addEventListener("pointerdown", () => {
    state.scrubbing = true;
  });
  dom.rangeInput.addEventListener("input", () => {
    const model = getActiveModel();
    const maxDur = model ? model.duration : 0;
    state.time = Parser.clamp(parseFloat(dom.rangeInput.value) || 0, 0, maxDur);
    onStateChanged(true);
  });
  dom.rangeInput.addEventListener("change", () => {
    const model = getActiveModel();
    const maxDur = model ? model.duration : 0;
    state.time = Parser.clamp(parseFloat(dom.rangeInput.value) || 0, 0, maxDur);
    state.scrubbing = false;
    onStateChanged(true);
  });
  dom.rangeInput.addEventListener("pointerup", () => { state.scrubbing = false; });
  window.addEventListener("pointerup", () => { if (state.scrubbing) state.scrubbing = false; }, { signal });

  function closeSidebar() {
    root.host.classList.remove("sidebar-open");
    dom.menuToggle.setAttribute("aria-expanded", "false");
  }

  dom.menuToggle.addEventListener("click", () => {
    const open = root.host.classList.toggle("sidebar-open");
    dom.menuToggle.setAttribute("aria-expanded", open ? "true" : "false");
  });
  dom.sidebarBackdrop.addEventListener("click", closeSidebar);

  dom.zoomIn.addEventListener("click", () => sceneRenderer.zoomBy(0.84));
  dom.zoomOut.addEventListener("click", () => sceneRenderer.zoomBy(1 / 0.84));
  dom.resetView.addEventListener("click", () => selectView(state.view));

  window.addEventListener("keydown", (event) => {
    const tag = event.composedPath()[0]?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (event.code === "Space" && !event.repeat) {
      if (tag === "BUTTON") return;
      event.preventDefault();
      togglePlaying();
      return;
    }
    if (event.code === "Escape") {
      if (state.lockedVehicleId) {
        clearLockedVehicle();
      }
      if (dom.durationPopover && !dom.durationPopover.hidden) {
        dom.durationPopover.hidden = true;
      }
      return;
    }
    if (event.code === "ArrowLeft" || event.code === "ArrowRight") {
      const model = getActiveModel();
      if (!model) return;
      event.preventDefault();
      const delta = (event.shiftKey ? 10 : 1) * (event.code === "ArrowRight" ? 1 : -1);
      state.time = Parser.clamp(state.time + delta, 0, model.duration);
      onStateChanged(true);
      return;
    }
    const viewIndex = ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7"].indexOf(event.code);
    if (viewIndex >= 0) {
      selectView(Renderer.VIEW_ORDER[viewIndex]);
    }
  }, { signal });

  // ----------------------------------------------------------------
  // 4. 三维画布相机操控 + 车辆悬停详情与点击锁定
  // ----------------------------------------------------------------
  let drag = null;
  let lastPointerClient = { x: 0, y: 0, inside: false };

  function renderVehicleTooltip(sample, clientX, clientY, isLockedHint) {
    const tip = dom.vehicleTooltip;
    if (!tip || !sample) {
      hideVehicleTooltip();
      return;
    }
    const accSign = sample.accel > 0.05 ? "+" : "";
    const accClass = sample.accel > 0.25 ? "is-pos" : sample.accel < -0.35 ? "is-neg" : "";
    const gapText = sample.leaderGap !== null
      ? sample.leaderGap.toFixed(1) + " m" + (sample.leaderId ? " (" + escapeText(sample.leaderId) + ")" : "")
      : "自由流（无前车）";
    const sigBadges = [];
    if (sample.brakeOn) sigBadges.push('<span class="vtip-flag is-brake">制动</span>');
    if (sample.turnLeft) sigBadges.push('<span class="vtip-flag is-turn">左转</span>');
    if (sample.turnRight) sigBadges.push('<span class="vtip-flag is-turn">右转</span>');

    tip.innerHTML =
      '<div class="vtip-head">' +
        '<div class="vtip-id-group">' +
          '<strong>' + escapeText(sample.id) + '</strong>' +
          '<span class="vtip-type">' + escapeText(sample.typeLabel) + '</span>' +
        '</div>' +
        '<span class="vtip-time">t = ' + sample.time.toFixed(1) + ' s</span>' +
      '</div>' +
      '<div class="vtip-grid">' +
        '<div><span>行驶速度</span><strong>' + sample.speedKmh.toFixed(1) + ' km/h <small>(' + sample.speed.toFixed(2) + ' m/s)</small></strong></div>' +
        '<div><span>加速度</span><strong class="' + accClass + '">' + accSign + sample.accel.toFixed(2) + ' m/s²</strong></div>' +
        '<div><span>转向角度</span><strong>' + sample.angle.toFixed(1) + '° <small>(' + (sample.yawRate >= 0 ? "+" : "") + sample.yawRate.toFixed(1) + '°/s)</small></strong></div>' +
        '<div><span>实时坐标</span><strong>(' + sample.x.toFixed(1) + ', ' + sample.y.toFixed(1) + ') m</strong></div>' +
        '<div class="vtip-wide"><span>车道与位置</span><strong>' + escapeText(sample.lane) + ' · ' + sample.lanePos.toFixed(1) + ' m</strong></div>' +
        '<div class="vtip-wide"><span>跟车距离</span><strong>' + gapText + '</strong></div>' +
      '</div>' +
      '<div class="vtip-foot">' +
        '<div class="vtip-flags">' + (sigBadges.length ? sigBadges.join("") : '<span class="vtip-hint-muted">正常行驶</span>') + '</div>' +
        '<span class="vtip-action">' + (isLockedHint ? "已锁定 · 点击解除" : "点击锁定追踪轨迹") + '</span>' +
      '</div>';

    tip.hidden = false;
    const vpRect = dom.viewport.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    let left = clientX - vpRect.left + 16;
    let top = clientY - vpRect.top - tipRect.height - 14;
    if (left + tipRect.width > vpRect.width - 12) {
      left = clientX - vpRect.left - tipRect.width - 16;
    }
    if (top < 12) {
      top = clientY - vpRect.top + 18;
    }
    left = Parser.clamp(left, 10, Math.max(10, vpRect.width - tipRect.width - 10));
    top = Parser.clamp(top, 10, Math.max(10, vpRect.height - tipRect.height - 10));
    tip.style.transform = "translate3d(" + Math.round(left) + "px," + Math.round(top) + "px,0)";
  }

  function hideVehicleTooltip() {
    if (dom.vehicleTooltip) dom.vehicleTooltip.hidden = true;
  }

  function lockVehicle(vehicleId) {
    const model = getActiveModel();
    if (!model || !vehicleId) {
      clearLockedVehicle();
      return;
    }
    const veh = model.vehicleById.get(vehicleId);
    if (!veh) {
      clearLockedVehicle();
      return;
    }
    state.lockedVehicleId = veh.id;
    state.lockedVehicleSeries = Parser.extractVehicleSeries(model, veh);
    sceneRenderer.setLockedVehicle(veh.id);
    syncFocusModeUI();
    onStateChanged(false);
  }

  function clearLockedVehicle() {
    state.lockedVehicleId = null;
    state.lockedVehicleSeries = null;
    sceneRenderer.setLockedVehicle(null);
    syncFocusModeUI();
    onStateChanged(false);
  }

  function syncFocusModeUI() {
    const locked = state.lockedVehicleSeries;
    if (dom.focusChip) {
      if (locked) {
        dom.focusChip.hidden = false;
        dom.focusChipText.textContent = locked.id + " · " + locked.typeLabel;
      } else {
        dom.focusChip.hidden = true;
      }
    }
    if (dom.liveModePill) {
      dom.liveModePill.innerHTML = locked
        ? '<i></i>单车追踪'
        : '<i></i>全量有效回放';
    }
    // 更新第 4 个维度按钮文案（全网：在途；单车：转向）
    const fourthTab = dom.chartTabs && dom.chartTabs.querySelector('[data-dim="active"]');
    if (fourthTab) {
      fourthTab.textContent = locked ? "转向" : "在途";
    }
  }

  if (dom.focusChipClear) {
    dom.focusChipClear.addEventListener("click", clearLockedVehicle);
  }

  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 && event.button !== 2) return;
    canvas.setPointerCapture(event.pointerId);
    sceneRenderer.cancelCameraTween();
    drag = {
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      moved: 0,
      button: event.button,
      pan: event.button === 2 || event.shiftKey,
      anchor: sceneRenderer.groundAt(event.clientX, event.clientY),
    };
  });

  canvas.addEventListener("pointermove", (event) => {
    lastPointerClient = { x: event.clientX, y: event.clientY, inside: true };
    if (drag) {
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      drag.moved += Math.hypot(dx, dy);
      if (drag.pan) {
        const p = sceneRenderer.groundAt(event.clientX, event.clientY);
        if (p && drag.anchor) {
          cam.tx += drag.anchor.x - p.x;
          cam.tz += drag.anchor.z - p.z;
        }
      } else {
        cam.yaw -= dx * 0.007;
        cam.tilt = Parser.clamp(cam.tilt + dy * 0.006, 0.14, Math.PI / 2 - 0.001);
      }
      drag.x = event.clientX;
      drag.y = event.clientY;
      sceneRenderer.syncGoal();
      sceneRenderer.updateCamera();
      hideVehicleTooltip();
      return;
    }

    // 非拖拽悬停拾取四轮车辆
    const hit = sceneRenderer.pickVehicleAt(event.clientX, event.clientY);
    if (hit) {
      state.hoveredVehicleId = hit.id;
      sceneRenderer.setHoveredVehicle(hit.id);
      canvas.style.cursor = "pointer";
      renderVehicleTooltip(hit, event.clientX, event.clientY, hit.id === state.lockedVehicleId);
    } else {
      if (state.hoveredVehicleId) {
        state.hoveredVehicleId = null;
        sceneRenderer.setHoveredVehicle(null);
      }
      canvas.style.cursor = "grab";
      hideVehicleTooltip();
    }
  });

  canvas.addEventListener("pointerleave", () => {
    lastPointerClient.inside = false;
    state.hoveredVehicleId = null;
    sceneRenderer.setHoveredVehicle(null);
    hideVehicleTooltip();
  });

  const endDrag = (event) => {
    if (drag && drag.button === 0 && drag.moved < 5) {
      const hit = sceneRenderer.pickVehicleAt(event.clientX, event.clientY);
      if (hit) {
        if (state.lockedVehicleId === hit.id) {
          clearLockedVehicle();
        } else {
          lockVehicle(hit.id);
        }
      } else if (state.lockedVehicleId) {
        clearLockedVehicle();
      }
    }
    drag = null;
    if (event && canvas.hasPointerCapture && canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", () => { drag = null; });
  canvas.addEventListener("lostpointercapture", () => { drag = null; });

  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    sceneRenderer.cancelCameraTween();
    const before = sceneRenderer.groundAt(event.clientX, event.clientY);
    cam.span = Parser.clamp(cam.span * Math.exp(event.deltaY * 0.0011), 58, 430);
    sceneRenderer.updateCamera();
    const after = sceneRenderer.groundAt(event.clientX, event.clientY);
    if (before && after) {
      cam.tx += before.x - after.x;
      cam.tz += before.z - after.z;
    }
    sceneRenderer.syncGoal();
    sceneRenderer.updateCamera();
  }, { passive: false });

  canvas.addEventListener("dblclick", (event) => {
    const p = sceneRenderer.groundAt(event.clientX, event.clientY);
    if (!p) return;
    sceneRenderer.cancelCameraTween();
    cam.tx = p.x;
    cam.tz = p.z;
    sceneRenderer.syncGoal();
    sceneRenderer.updateCamera();
  });

  // 帧刷新时同步更新悬停车辆的实时数值（无需鼠标移动也能动态刷新速度/坐标/跟车距）
  function refreshLiveHoverTooltip(frameMetrics) {
    if (drag || !lastPointerClient.inside || !state.hoveredVehicleId) return;
    if (frameMetrics && frameMetrics.hoveredSample) {
      renderVehicleTooltip(
        frameMetrics.hoveredSample,
        lastPointerClient.x,
        lastPointerClient.y,
        frameMetrics.hoveredSample.id === state.lockedVehicleId
      );
    } else {
      state.hoveredVehicleId = null;
      sceneRenderer.setHoveredVehicle(null);
      hideVehicleTooltip();
    }
  }

  // ----------------------------------------------------------------
  // 5. 多维度实时曲线交互（维度切换 + 悬停数据点详情 + 点击跳转）
  // ----------------------------------------------------------------
  let chartScrubbing = false;
  if (dom.chartTabs) {
    for (const btn of dom.chartTabs.querySelectorAll("[data-dim]")) {
      btn.addEventListener("click", () => {
        const dim = btn.dataset.dim;
        metricsChart.setDimension(dim);
        for (const b of dom.chartTabs.querySelectorAll("[data-dim]")) {
          b.setAttribute("aria-pressed", b.dataset.dim === dim ? "true" : "false");
        }
        onStateChanged(false);
      });
    }
  }

  function updateChartHover(clientX) {
    const readout = metricsChart.getHoverReadout(clientX);
    if (!readout) {
      metricsChart.setHoverTime(null);
      if (dom.chartHoverTip) dom.chartHoverTip.hidden = true;
      return;
    }
    metricsChart.setHoverTime(readout.time);
    if (dom.chartHoverTip) {
      if (readout.mode === "vehicle") {
        const gStr = readout.leaderGap === null ? "自由流" : readout.leaderGap.toFixed(1) + "m";
        dom.chartHoverTip.innerHTML =
          '<strong>' + Parser.formatTime(readout.time) + ' (' + Math.round(readout.time) + 's)</strong>' +
          '<span>' + readout.speedKmh.toFixed(1) + ' km/h · ' + (readout.accel >= 0 ? "+" : "") + readout.accel.toFixed(2) + ' m/s²</span>' +
          '<span>跟车 ' + gStr + ' · 航向 ' + readout.angle.toFixed(0) + '°</span>';
      } else {
        const gStr = readout.avgGap === null ? "--" : readout.avgGap.toFixed(1) + "m";
        dom.chartHoverTip.innerHTML =
          '<strong>' + Parser.formatTime(readout.time) + ' · 第' + readout.cycleNumber + '周期</strong>' +
          '<span>在途 ' + readout.activeAll + ' 辆(核心 ' + readout.activeCore + ') · 排队 ' + readout.halting + '</span>' +
          '<span>均速 ' + readout.avgSpeedKmh.toFixed(1) + ' km/h · 加速度 ' + (readout.avgAccel >= 0 ? "+" : "") + readout.avgAccel.toFixed(2) + ' · 跟车 ' + gStr + '</span>';
      }
      dom.chartHoverTip.hidden = false;
    }
  }

  if (dom.chartCanvas) {
    dom.chartCanvas.addEventListener("pointermove", (e) => {
      updateChartHover(e.clientX);
      if (chartScrubbing) {
        const t = metricsChart.timeAtClientX(e.clientX);
        const model = getActiveModel();
        if (t !== null && model) {
          state.time = Parser.clamp(t, 0, model.duration);
          onStateChanged(true);
        }
      }
    });
    dom.chartCanvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      chartScrubbing = true;
      dom.chartCanvas.setPointerCapture(e.pointerId);
      const t = metricsChart.timeAtClientX(e.clientX);
      const model = getActiveModel();
      if (t !== null && model) {
        state.time = Parser.clamp(t, 0, model.duration);
        onStateChanged(true);
      }
    });
    dom.chartCanvas.addEventListener("pointerup", (e) => {
      chartScrubbing = false;
      if (dom.chartCanvas.hasPointerCapture && dom.chartCanvas.hasPointerCapture(e.pointerId)) {
        dom.chartCanvas.releasePointerCapture(e.pointerId);
      }
    });
    dom.chartCanvas.addEventListener("pointerleave", () => {
      chartScrubbing = false;
      metricsChart.setHoverTime(null);
      if (dom.chartHoverTip) dom.chartHoverTip.hidden = true;
    });
  }

  // ----------------------------------------------------------------
  // 6. 全量有效仿真时长周期明细弹层
  // ----------------------------------------------------------------
  function populateDurationPopover(model) {
    if (!dom.durationPopover || !model || !model.durationStats) return;
    const ds = model.durationStats;
    const v = model.validation;
    const rows = (ds.cycles || []).map((c) => {
      return (
        '<tr>' +
          '<td>第 ' + c.index + ' 周期' + (c.isFull ? "" : '<em class="cyc-tail">尾段</em>') + '</td>' +
          '<td>' + c.start + '–' + c.end + ' s</td>' +
          '<td>' + c.validDuration + ' s</td>' +
          '<td>' + c.avgVehicles.toFixed(1) + '</td>' +
          '<td>' + c.avgSpeedKmh.toFixed(1) + '</td>' +
        '</tr>'
      );
    }).join("");

    dom.durationPopover.innerHTML =
      '<div class="dpop-head">' +
        '<strong>' + escapeText(model.name) + ' · 全量有效仿真时长明细</strong>' +
        '<span class="dpop-badge ' + (v.ok ? "is-ok" : "is-err") + '">' + (v.ok ? "✓ 无遗漏 · 无重复" : "校验异常") + '</span>' +
      '</div>' +
      '<div class="dpop-summary">' +
        '<div><span>全量有效时长</span><strong>' + ds.effectiveDuration + ' s</strong></div>' +
        '<div><span>有效活跃区间</span><strong>' + ds.validStart + '–' + ds.validEnd + ' s</strong></div>' +
        '<div><span>完整信号周期</span><strong>' + ds.fullCycles + ' 周期 + ' + ds.tailSeconds + ' s</strong></div>' +
        '<div><span>有效帧 / 空洞</span><strong>' + ds.validSteps + ' / ' + ds.gapSteps + '</strong></div>' +
      '</div>' +
      '<div class="dpop-table-wrap"><table class="dpop-table">' +
        '<thead><tr><th>周期</th><th>时间段</th><th>有效时长</th><th>均在途</th><th>均速 km/h</th></tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>' +
      '<div class="dpop-foot">' +
        (model.spec.isExternal
          ? '<span>原始有效 ' + ds.rawSamples + ' 条 · 线性插值 ' + ds.interpolatedHoles + ' 条（计入回放统计） · 长缺口断开 ' + ds.splitTracks + ' 处</span>'
          : '<span>周期求和校验：' + v.sumCycleDur + ' s = ' + ds.effectiveDuration + ' s · 发车窗 0–' + ds.demandWindowEnd + ' s · 核心区 ' + ds.coreStart + '–' + ds.coreEnd + ' s</span>') +
      '</div>';
  }

  if (dom.durationTrigger && dom.durationPopover) {
    dom.durationTrigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const nextHidden = !dom.durationPopover.hidden;
      dom.durationPopover.hidden = nextHidden;
      dom.durationTrigger.setAttribute("aria-expanded", nextHidden ? "false" : "true");
      if (!nextHidden) {
        populateDurationPopover(getActiveModel());
      }
    });
    root.addEventListener("click", (e) => {
      if (!dom.durationPopover.hidden && !dom.durationPopover.contains(e.target) && !dom.durationTrigger.contains(e.target)) {
        dom.durationPopover.hidden = true;
        dom.durationTrigger.setAttribute("aria-expanded", "false");
      }
    });
  }

  // ----------------------------------------------------------------
  // 7. 标准 SUMO FCD XML 文件直连导入（点击按钮 + 视口拖拽）
  // ----------------------------------------------------------------
  let toastTimer, hideTimer;
  signal.addEventListener("abort", () => {
    clearTimeout(toastTimer);
    clearTimeout(hideTimer);
  }, { once: true });
  function showToast(message, isError) {
    if (!dom.toast) return;
    dom.toast.textContent = message;
    dom.toast.classList.toggle("is-error", !!isError);
    dom.toast.hidden = false;
    dom.toast.classList.add("is-show");
    clearTimeout(toastTimer);
    clearTimeout(hideTimer);
    toastTimer = window.setTimeout(() => {
      dom.toast.classList.remove("is-show");
      hideTimer = window.setTimeout(() => { dom.toast.hidden = true; }, 220);
    }, 3600);
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => /\.xml$/i.test(f.name));
    if (!files.length) {
      showToast("请选择标准 SUMO FCD 输出文件（.xml）", true);
      return;
    }
    const nets = files.filter(f => /(^|[._-])net\.xml$/i.test(f.name));
    const tracks = files.filter(f => !nets.includes(f));
    if (tracks.length !== 1 || nets.length > 1) {
      showToast("请选择一个 R2 FCD 文件，可附带一个 *.net.xml 文件", true);
      return;
    }
    const [fcdFile] = tracks;
    const [netFile] = nets;
    try {
      if (fcdFile.size > Parser.FCD_BYTES || netFile?.size > Parser.NET_BYTES)
        throw Error("FCD 上限 64 MiB，路网上限 4 MiB");
      showToast("正在解析并清洗 " + fcdFile.name + " ...");
      const activeModel = getActiveModel();
      let tlOverride = null;
      if (netFile) {
        const netText = await netFile.text();
        tlOverride = Parser.parseNetTlLogic(netText, getNetwork());
      }
      const fcdText = await fcdFile.text();
      if (signal.aborted) return;
      const baseName = fcdFile.name.replace(/\.xml$/i, "").slice(0, 12) || "导入方案";
      const scheme = importScheme(fcdText, {
        name: baseName,
        note: netFile ? "使用导入的 R2 配时" : "沿用配时 · " + activeModel.name,
        cycle: tlOverride ? tlOverride.cycle : (activeModel ? activeModel.spec.cycle : 180),
        phases: tlOverride ? tlOverride.phases : (activeModel ? activeModel.spec.phases : null),
      });
      const ds = scheme.durationStats;
      showToast(
        "已导入 " + scheme.name + "：" +
        scheme.stats.recordedVehicles + " 辆四轮车 · 全量有效时长 " +
        ds.effectiveDuration + " s · 插值 " + ds.interpolatedHoles + " 条 · 断开 " + ds.splitTracks + " 处"
      );
    } catch (err) {
      if (!signal.aborted) showToast("解析失败：" + (err && err.message ? err.message : String(err)), true);
    }
  }

  if (dom.fcdFileInput) {
    dom.fcdFileInput.addEventListener("change", () => {
      if (dom.fcdFileInput.files && dom.fcdFileInput.files.length) {
        handleFiles(dom.fcdFileInput.files);
        dom.fcdFileInput.value = "";
      }
    });
  }
  if (dom.importTrigger && dom.fcdFileInput) {
    dom.importTrigger.addEventListener("click", () => dom.fcdFileInput.click());
  }
  if (dom.versionChip && dom.fcdFileInput) {
    dom.versionChip.addEventListener("click", () => dom.fcdFileInput.click());
  }

  let dragDepth = 0;
  dom.viewport.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    if (dom.dropOverlay) dom.dropOverlay.hidden = false;
  });
  dom.viewport.addEventListener("dragover", (e) => {
    e.preventDefault();
  });
  dom.viewport.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 && dom.dropOverlay) dom.dropOverlay.hidden = true;
  });
  dom.viewport.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    if (dom.dropOverlay) dom.dropOverlay.hidden = true;
    if (e.dataTransfer && e.dataTransfer.files) {
      handleFiles(e.dataTransfer.files);
    }
  });

  buildViewButtons();
  rebuildSchemeTabs();
  buildSpeedButtons();
  syncTransportUI();
  syncFocusModeUI();

  return {
    rebuildSchemeTabs,
    syncSchemeTabsUI,
    syncTransportUI,
    syncFocusModeUI,
    selectView,
    setInstantView,
    setSpeed,
    lockVehicle,
    clearLockedVehicle,
    refreshLiveHoverTooltip,
    populateDurationPopover,
    showToast,
    closeSidebar,
  };
}

export {
  createInteractionController,
};
