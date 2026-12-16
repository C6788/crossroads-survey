import * as Parser from './parser.js'
import * as Renderer from './renderer.js'
import * as Interaction from './interaction.js'
import modelJson from './data/model-r2.json?raw'
import replayJson from './data/four-rounds.json?raw'

export function mountSimulation(root) {
  /**
   * 公常路 × 光侨路 SUMO 四轮车辆可视化应用主入口（App）
   * ------------------------------------------------------------------
   * 负责装配 DataParser、Renderer、Interaction 三大独立模块，
   * 维护主渲染循环、无缝方案切换状态同步以及自动化测试验收接口 window.__JT__。
   */

  const dom = {
    viewport: root.getElementById("viewport"),
    sceneHost: root.getElementById("sceneHost"),
    loadingCover: root.getElementById("loadingCover"),
    errorCover: root.getElementById("errorCover"),
    errorDetail: root.getElementById("errorDetail"),
    viewButtons: root.getElementById("viewButtons"),
    schemeTabs: root.getElementById("schemeTabs"),
    speedButtons: root.getElementById("speedButtons"),
    playButton: root.getElementById("playButton"),
    rangeInput: root.getElementById("rangeInput"),
    rangeFill: root.getElementById("rangeFill"),
    demandMarker: root.getElementById("demandMarker"),
    timeNow: root.getElementById("timeNow"),
    timeTotal: root.getElementById("timeTotal"),
    schemeHeading: root.getElementById("schemeHeading"),
    cycleValue: root.getElementById("cycleValue"),
    effectiveDurValue: root.getElementById("effectiveDurValue"),
    schemeSummary: root.getElementById("schemeSummary"),
    timelineWindowHint: root.getElementById("timelineWindowHint"),
    sceneCaptionText: root.getElementById("sceneCaptionText"),
    stageCountTag: root.getElementById("stageCountTag"),
    signalDot: root.getElementById("signalDot"),
    phaseTitle: root.getElementById("phaseTitle"),
    phaseSub: root.getElementById("phaseSub"),
    phaseInlineDot: root.getElementById("phaseInlineDot"),
    phaseInline: root.getElementById("phaseInline"),
    phaseInlineCountdown: root.getElementById("phaseInlineCountdown"),
    liveActive: root.getElementById("liveActive"),
    liveCoreSub: root.getElementById("liveCoreSub"),
    liveSpeed: root.getElementById("liveSpeed"),
    liveAccel: root.getElementById("liveAccel"),
    liveGap: root.getElementById("liveGap"),
    liveModePill: root.getElementById("liveModePill"),
    focusChip: root.getElementById("focusChip"),
    focusChipText: root.getElementById("focusChipText"),
    focusChipClear: root.getElementById("focusChipClear"),
    chartTabs: root.getElementById("chartTabs"),
    chartCanvas: root.getElementById("metricsChartCanvas"),
    chartHoverTip: root.getElementById("chartHoverTip"),
    durationTrigger: root.getElementById("durationTrigger"),
    durationBrief: root.getElementById("durationBrief"),
    durationPopover: root.getElementById("durationPopover"),
    vehicleTooltip: root.getElementById("vehicleTooltip"),
    menuToggle: root.getElementById("menuToggle"),
    sidebarBackdrop: root.getElementById("sidebarBackdrop"),
    zoomIn: root.getElementById("zoomIn"),
    zoomOut: root.getElementById("zoomOut"),
    resetView: root.getElementById("resetView"),
    versionChip: root.getElementById("versionChip"),
    importTrigger: root.getElementById("importTrigger"),
    fcdFileInput: root.getElementById("fcdFileInput"),
    dropOverlay: root.getElementById("dropOverlay"),
    toast: root.getElementById("appToast"),
  };

  function showFatal(error) {
    console.error(error);
    if (dom.loadingCover) dom.loadingCover.classList.add("is-hidden");
    if (dom.errorCover) dom.errorCover.hidden = false;
    if (dom.errorDetail) {
      dom.errorDetail.textContent = "请检查浏览器 WebGL 支持后重试。" + (error && error.message ? "（" + error.message + "）" : "");
    }
  }

  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  const controller = new AbortController();
  let sceneRenderer, resizeObserver, coverTimer, frameId;
  function dispose() {
    if (controller.signal.aborted) return;
    controller.abort();
    cancelAnimationFrame(frameId);
    clearTimeout(coverTimer);
    resizeObserver?.disconnect();
    sceneRenderer?.dispose();
    Parser.clearBlobCache();
    delete window.__JT__;
  }

  try {
    boot();
  } catch (err) {
    dispose();
    showFatal(err);
  }
  return dispose;

  function boot() {

    const embeddedModel = JSON.parse(modelJson);
    const REPLAY = JSON.parse(replayJson);
    if (!REPLAY || !Array.isArray(REPLAY.schemes) || !REPLAY.schemes.length) {
      throw new Error("缺少预计算四轮回放数据集");
    }
    if (!Array.isArray(embeddedModel) || embeddedModel.length < 2) {
      throw new Error("缺少 R2 渠化道路几何模型");
    }

    const params = new URLSearchParams(window.location.search);
    const requestedScheme = params.get("scheme");
    const defaultSchemeId = REPLAY.defaultScheme || "r4";
    const initialScheme = REPLAY.schemes.some((s) => s.id === requestedScheme)
      ? requestedScheme
      : (REPLAY.schemes.some((s) => s.id === defaultSchemeId) ? defaultSchemeId : REPLAY.schemes[0].id);
    const initialView = Renderer.VIEW_ORDER.includes(params.get("view")) ? params.get("view") : "bird";
    const initialSpeed = [0.5, 1, 2, 4].includes(parseFloat(params.get("speed"))) ? parseFloat(params.get("speed")) : 1;
    const autoplayParam = params.get("autoplay");
    const defaultPlaying = autoplayParam === "0"
      ? false
      : autoplayParam === "1"
        ? true
        : !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const state = {
      schemeId: initialScheme,
      time: Math.max(0, parseFloat(params.get("t") || "0") || 0),
      playing: defaultPlaying,
      speed: initialSpeed,
      view: initialView,
      layers: { vehicles: true, greenery: true, busStops: true, signals: true, markings: true, slow: true },
      scrubbing: false,
      hoveredVehicleId: null,
      lockedVehicleId: null,
      lockedVehicleSeries: null,
    };

    const schemesList = REPLAY.schemes.slice();
    const schemeById = new Map(schemesList.map((s) => [s.id, s]));
    const dataModels = new Map();
    let activeModel = null;
    let currentSignal = null;
    let lastMetrics = { activeAll: 0, activeCore: 0, avgSpeedKmh: 0, avgAccel: 0, avgGap: null, halting: 0 };

    sceneRenderer = Renderer.createSceneRenderer({
      viewport: dom.viewport,
      sceneHost: dom.sceneHost,
      embeddedModel,
      compassNeedle: root.querySelector(".compass-needle"),
      initialView: state.view,
    });

    const metricsChart = Renderer.createMetricsChart(dom.chartCanvas);

    function getOrBuildModel(spec) {
      if (dataModels.has(spec.id)) return dataModels.get(spec.id);
      const model = Parser.buildSchemeDataModel(REPLAY, spec);
      dataModels.set(spec.id, model);
      return model;
    }

    function updateSignalDOM(info) {
      if (!info) return;
      if (dom.signalDot) dom.signalDot.dataset.signal = info.colorName;
      if (dom.phaseInlineDot) {
        dom.phaseInlineDot.style.background = Renderer.SIGNAL_COLORS[info.colorName].css;
        dom.phaseInlineDot.style.boxShadow =
          "0 0 0 3px " +
          (info.colorName === "green"
            ? "rgba(57,184,145,.16)"
            : info.colorName === "yellow"
              ? "rgba(232,181,79,.16)"
              : "rgba(228,100,83,.16)");
      }
      setText(dom.phaseTitle, info.title);
      setText(dom.phaseSub, "剩余 " + info.remaining + " 秒 · 第 " + info.cycleNumber + "/" + info.totalCycleSlots + " 周期 · " + info.cycle + "s");
      setText(dom.phaseInline, info.title);
      setText(dom.phaseInlineCountdown, info.remaining + " s");
    }

    function syncTimeDOM(updateTransport) {
      if (!activeModel) return;
      const dur = Math.max(1, activeModel.duration);
      const ratio = Parser.clamp(state.time / dur, 0, 1);
      if (!state.scrubbing) dom.rangeInput.value = state.time.toFixed(2);
      dom.rangeFill.style.width = (ratio * 100).toFixed(3) + "%";
      dom.rangeInput.setAttribute("aria-valuetext", Parser.formatTime(state.time) + "，" + (currentSignal ? currentSignal.title : ""));
      setText(dom.timeNow, Parser.formatTime(state.time));
      if (updateTransport && interaction) interaction.syncTransportUI();
    }

    function updateMetricsDOM(metrics) {
      if (!metrics) return;
      if (dom.liveActive) {
        dom.liveActive.innerHTML = String(metrics.activeAll).padStart(2, "0") + "<small>辆</small>";
      }
      if (dom.liveCoreSub) {
        setText(dom.liveCoreSub, "路口内 " + metrics.activeCore + " 辆");
      }
      if (dom.liveSpeed) {
        const spText = metrics.avgSpeedKmh < 10 ? metrics.avgSpeedKmh.toFixed(1) : Math.round(metrics.avgSpeedKmh);
        dom.liveSpeed.innerHTML = spText + "<small>km/h</small>";
      }
      if (dom.liveAccel) {
        const sign = metrics.avgAccel > 0.005 ? "+" : "";
        dom.liveAccel.innerHTML = sign + metrics.avgAccel.toFixed(2) + "<small>m/s²</small>";
      }
      if (dom.liveGap) {
        dom.liveGap.innerHTML = metrics.avgGap === null
          ? "--<small>m</small>"
          : (metrics.avgGap >= 100 ? Math.round(metrics.avgGap) : metrics.avgGap.toFixed(1)) + "<small>m</small>";
      }
    }

    function activateScheme(id, options) {
      const opts = options || {};
      const spec = schemeById.get(id) || schemeById.get(defaultSchemeId) || schemesList[0];
      const prevTime = state.time;
      const prevLockedId = state.lockedVehicleId;

      state.schemeId = spec.id;
      activeModel = getOrBuildModel(spec);
      const maxDur = activeModel.duration;

      // 无缝衔接时间（保留同时间点对比；若超出新方案清网终点则平稳钳位）
      let clampedNotice = false;
      if (prevTime > maxDur) {
        state.time = maxDur;
        clampedNotice = true;
      } else {
        state.time = Parser.clamp(prevTime, 0, maxDur);
      }

      // 绑定新方案 3D 渲染池
      sceneRenderer.setActiveSchemeModel(activeModel);

      // 无缝继承或安全释放单车锁定状态（避免旧方案幽灵轨迹与异常状态）
      if (prevLockedId) {
        const nextVeh = activeModel.vehicleById.get(prevLockedId);
        if (nextVeh) {
          state.lockedVehicleId = nextVeh.id;
          state.lockedVehicleSeries = Parser.extractVehicleSeries(activeModel, nextVeh);
          sceneRenderer.setLockedVehicle(nextVeh.id);
        } else {
          state.lockedVehicleId = null;
          state.lockedVehicleSeries = null;
          sceneRenderer.setLockedVehicle(null);
        }
      }
      state.hoveredVehicleId = null;
      sceneRenderer.setHoveredVehicle(null);

      // 动态更新顶栏、时间轴、全量有效时长统计
      const ds = activeModel.durationStats;
      const ts = activeModel.tripSummary;
      dom.rangeInput.max = String(maxDur);
      setText(dom.timeTotal, Parser.formatTime(maxDur));
      setText(dom.schemeHeading, spec.name);
      setText(dom.cycleValue, String(spec.cycle));
      if (dom.effectiveDurValue) setText(dom.effectiveDurValue, String(ds.effectiveDuration));
      if (dom.stageCountTag) {
        setText(dom.stageCountTag, "四轮全量 " + spec.stats.recordedVehicles + " 辆 · " + ds.totalCycles + " 周期");
      }
      if (dom.demandMarker && maxDur > 0 && ds.demandWindowEnd < maxDur) {
        dom.demandMarker.hidden = false;
        dom.demandMarker.style.left = ((ds.demandWindowEnd / maxDur) * 100).toFixed(3) + "%";
        dom.demandMarker.title = "实测需求发车窗截止 " + ds.demandWindowEnd + " s（后段为全量清网周期）";
      } else if (dom.demandMarker) {
        dom.demandMarker.hidden = true;
      }

      setText(
        dom.timelineWindowHint,
        "全量有效时长 " + ds.validStart + "–" + ds.validEnd + " s（共 " + ds.effectiveDuration + " s / " + ds.totalCycles + " 周期）· 1 s 采样"
      );
      setText(
        dom.schemeSummary,
        spec.name + " · " + spec.cycle + " s 周期" +
          (ts ? " · 行程均速 " + ts.avgSpeedKmh + " km/h · 均延误 " + ts.avgTimeLoss + " s" : (spec.note ? " · " + spec.note : ""))
      );
      if (dom.durationBrief) {
        dom.durationBrief.textContent =
          "有效 " + ds.effectiveDuration + "s · " + ds.totalCycles + "周期 · " +
          (activeModel.validation.ok ? "零误差" : "异常");
      }

      if (interaction) {
        interaction.syncSchemeTabsUI(spec);
        interaction.syncFocusModeUI();
        if (dom.durationPopover && !dom.durationPopover.hidden) {
          interaction.populateDurationPopover(activeModel);
        }
        if (clampedNotice && !opts.silent) {
          interaction.showToast(spec.name + " 全量有效时长为 " + ds.effectiveDuration + " s，已自动对齐至末帧");
        }
      }

      // 立即刷新一帧数据与曲线，确保方案切换瞬时生效
      forceSyncCurrentFrame(true);
    }

    function forceSyncCurrentFrame(updateTransport) {
      if (!activeModel) return;
      currentSignal = Parser.getSignalInfo(activeModel.spec, state.time);
      sceneRenderer.updateSignals(currentSignal);
      updateSignalDOM(currentSignal);
      lastMetrics = sceneRenderer.updateVehiclesAndTrails(state.time, performance.now() / 1000);
      updateMetricsDOM(lastMetrics);
      metricsChart.draw(activeModel, state.time, state.lockedVehicleSeries);
      syncTimeDOM(!!updateTransport);
      sceneRenderer.renderFrame();
    }

    const interaction = Interaction.createInteractionController({
      root,
      signal: controller.signal,
      state,
      dom,
      sceneRenderer,
      metricsChart,
      getActiveModel: () => activeModel,
      getSchemes: () => schemesList,
      onSelectScheme: (id) => activateScheme(id),
      onImportScheme: (schemeObj, modelObj) => {
        schemesList.push(schemeObj);
        schemeById.set(schemeObj.id, schemeObj);
        dataModels.set(schemeObj.id, modelObj);
        interaction.rebuildSchemeTabs();
        state.time = 0;
        activateScheme(schemeObj.id, { silent: true });
      },
      onStateChanged: (updateTransport) => {
        forceSyncCurrentFrame(updateTransport);
      },
    });

    resizeObserver = new ResizeObserver(() => {
      sceneRenderer.resize();
      if (activeModel) {
        metricsChart.draw(activeModel, state.time, state.lockedVehicleSeries);
      }
    });
    resizeObserver.observe(dom.viewport);

    // 首次初始化装配
    interaction.setInstantView(state.view);
    activateScheme(state.schemeId, { silent: true });
    sceneRenderer.resize();
    setText(dom.sceneCaptionText, "R2 渠化道路与标线 · 四轮全量轨迹与实时动力学解析 · 悬停查看单车详情");

    let lastFrame = performance.now();
    let firstFrame = true;
    let uiAccumulator = 0;
    let chartAccumulator = 0;

    function frame(now) {
      frameId = requestAnimationFrame(frame);
      const rawDt = (now - lastFrame) / 1000;
      lastFrame = now;
      const dt = Parser.clamp(Number.isFinite(rawDt) ? rawDt : 0, 0, 0.1);

      if (activeModel && state.playing && !state.scrubbing) {
        state.time += dt * state.speed;
        if (state.time >= activeModel.duration) {
          state.time = activeModel.duration;
          state.playing = false;
          interaction.syncTransportUI();
        }
      }

      sceneRenderer.stepCamera(dt);
      sceneRenderer.updateCamera();

      if (activeModel) {
        lastMetrics = sceneRenderer.updateVehiclesAndTrails(state.time, now / 1000);
        currentSignal = Parser.getSignalInfo(activeModel.spec, state.time);
        sceneRenderer.updateSignals(currentSignal);
        updateSignalDOM(currentSignal);
        syncTimeDOM(false);

        uiAccumulator += dt;
        if (uiAccumulator > 0.06 || firstFrame) {
          uiAccumulator = 0;
          updateMetricsDOM(lastMetrics);
          interaction.refreshLiveHoverTooltip(lastMetrics);
        }

        chartAccumulator += dt;
        if (chartAccumulator > 0.08 || firstFrame) {
          chartAccumulator = 0;
          metricsChart.draw(activeModel, state.time, state.lockedVehicleSeries);
        }
      }

      sceneRenderer.renderFrame();

      if (firstFrame) {
        firstFrame = false;
        dom.loadingCover.classList.add("is-hidden");
        coverTimer = setTimeout(() => {
          dom.loadingCover.style.display = "none";
        }, 460);
      }
    }

    frameId = requestAnimationFrame(frame);

    // ----------------------------------------------------------------
    // 兼容原网页并增强的自动化验收与调试接口 window.__JT__
    // ----------------------------------------------------------------
    window.__JT__ = {
      getState() {
        const info = sceneRenderer.getRenderInfo();
        return {
          schemeId: state.schemeId,
          schemeName: activeModel ? activeModel.name : "",
          time: state.time,
          duration: activeModel ? activeModel.duration : 0,
          effectiveDuration: activeModel && activeModel.durationStats ? activeModel.durationStats.effectiveDuration : 0,
          playing: state.playing,
          speed: state.speed,
          view: state.view,
          layers: Object.assign({}, state.layers),
          activeVehicles: lastMetrics.activeAll,
          activeCoreVehicles: lastMetrics.activeCore,
          avgSpeedKmh: lastMetrics.avgSpeedKmh,
          avgAccel: lastMetrics.avgAccel,
          avgGap: lastMetrics.avgGap,
          halting: lastMetrics.halting,
          lockedVehicleId: state.lockedVehicleId,
          hoveredVehicleId: state.hoveredVehicleId,
          chartDim: metricsChart.getDimension(),
          durationValidation: activeModel ? activeModel.validation : null,
          signal: currentSignal ? {
            title: currentSignal.title,
            color: currentSignal.colorName,
            lit: Object.assign({}, currentSignal.lit),
            remaining: currentSignal.remaining,
            cycle: currentSignal.cycle,
            cycleNumber: currentSignal.cycleNumber,
            totalCycleSlots: currentSignal.totalCycleSlots,
            phaseName: currentSignal.phase.name,
          } : null,
          render: { width: info.width, height: info.height, calls: info.calls, triangles: info.triangles },
          camera: info.camera,
          visibility: sceneRenderer.getLayerVisibility(),
          data: {
            schemes: schemesList.length,
            schemeIds: schemesList.map((s) => s.id),
            duration: activeModel ? activeModel.duration : 0,
          },
        };
      },
      selectScheme(id) { activateScheme(id); },
      setTime(t) {
        if (!activeModel) return;
        state.time = Parser.clamp(Number(t) || 0, 0, activeModel.duration);
        forceSyncCurrentFrame(true);
      },
      setPlaying(value) {
        state.playing = !!value;
        interaction.syncTransportUI();
      },
      setSpeed(value) { interaction.setSpeed(value); },
      selectView(name) { interaction.selectView(name); },
      setInstantView(name) { interaction.setInstantView(name); },
      setLayer(name, visible) {
        const input = root.querySelector('.layer-toggle[data-layer="' + name + '"]');
        if (input) {
          input.checked = !!visible;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }
      },
      setChartDim(dim) {
        metricsChart.setDimension(dim);
        if (dom.chartTabs) {
          for (const b of dom.chartTabs.querySelectorAll("[data-dim]")) {
            b.setAttribute("aria-pressed", b.dataset.dim === dim ? "true" : "false");
          }
        }
        forceSyncCurrentFrame(false);
      },
      lockVehicle(id) { interaction.lockVehicle(id); },
      clearLockedVehicle() { interaction.clearLockedVehicle(); },
      getVisibleVehicles() { return sceneRenderer.getVisibleSamples(); },
      getAllDurationValidations() {
        return schemesList.map((s) => ({
          id: s.id,
          name: s.name,
          validation: Parser.validateDurationStats(s),
          stats: s.durationStats,
        }));
      },
      importFcdXml(xmlText, options) {
        const parsed = Parser.parseFcdXml(xmlText, options);
        schemesList.push(parsed.scheme);
        schemeById.set(parsed.scheme.id, parsed.scheme);
        dataModels.set(parsed.scheme.id, parsed.model);
        interaction.rebuildSchemeTabs();
        state.time = 0;
        activateScheme(parsed.scheme.id, { silent: true });
        return parsed.scheme.id;
      },
      snapshotScene() {
        const info = sceneRenderer.getRenderInfo();
        return {
          trees: info.trees,
          samples: activeModel ? activeModel.spec.stats.samples : 0,
          vehicles: activeModel ? activeModel.vehicles.length : 0,
          lanes: activeModel ? activeModel.lanes.length : 0,
        };
      },
      project(planX, planY, heightY) {
        return sceneRenderer.project(planX, planY, heightY);
      },
    };
  }}
