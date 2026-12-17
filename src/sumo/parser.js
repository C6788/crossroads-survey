import { elapsedClock } from '../elapsed.ts'

/**
 * SUMO 四轮车辆独立数据解析模块（DataParser）
 * ------------------------------------------------------------------
 * 职责：
 * 1. 解码预计算四轮全量二进制数据集（20 bytes/样本，含坐标/速度/转向角/加速度/车道/位置/跟车距/前车/信号位）
 * 2. 直接解析标准 SUMO FCD XML（及可选 net.xml 信号配时），完成四轮筛选、异常清洗、格式标准化与时序对齐
 * 3. 统一执行全量有效仿真时长统计（覆盖所有有效信号周期、无遗漏、无重复计算）并提供精度校验接口
 * 4. 提供 O(1) 时刻亚秒级车辆状态插值采样与单车完整轨迹/多维时序提取
 */

const FOUR_WHEEL_TYPES = ["light", "truck", "bus", "heavy_unknown"];
const TYPE_LABELS = {
  light: "小型客车",
  truck: "货运车辆",
  bus: "公交客车",
  heavy_unknown: "大型四轮车",
};
const TYPE_SHORT_LABELS = ["小客车", "货车", "公交", "大型车"];
const TYPE_LENGTHS = [5.0, 10.0, 12.0, 10.0];
const TYPE_HALF_WIDTHS = [0.92, 1.19, 1.26, 1.19];
// centerOffset 是前保险杠到车体中心的距离，对应 renderer.js 中的模型。
const TYPE_DIMENSIONS = [
  { halfW: 1.05, halfL: 2.5, height: 1.55, centerOffset: 2.48 }, // light
  { halfW: 1.32, halfL: 4.85, height: 3.1, centerOffset: 4.65 }, // truck
  { halfW: 1.42, halfL: 6.0, height: 3.25, centerOffset: 6.0 },  // bus
  { halfW: 1.32, halfL: 4.85, height: 3.1, centerOffset: 4.65 }, // heavy_unknown
];
// 附件 R2 路网的车道中心线、车道边界和停车线，坐标单位为米。
const R2_LANE_CENTERS = {
  E_main: [23.65, 20.25, 16.75, 13.25, 9.75, 6.25, 2.84],
  E_in: [27.15, 23.65, 20.25, 16.75, 13.25, 9.75, 6.25, 2.84],
  E_out_main: [-10.5, -7.25, -3.8],
  E_out: [-10.5, -7.25, -3.8],
  W_main: [-16.65, -13.25, -9.75, -6.25, -2.84],
  W_in: [-20.15, -16.65, -13.25, -9.75, -6.25, -2.84],
  W_out_main: [13.15, 9.75, 6.25, 2.84],
  W_out: [13.15, 9.75, 6.25, 2.84],
  N_main: [-13.15, -9.75, -6.25, -2.84],
  N_in: [-16.65, -13.15, -9.75, -6.25, -2.84],
  N_out_main: [9.65, 6.25, 2.84],
  N_out: [9.65, 6.25, 2.84],
  S_main: [16.65, 13.25, 9.75, 6.25, 2.84],
  S_in: [20.15, 16.65, 13.25, 9.75, 6.25, 2.84],
  S_out_main: [-9.65, -6.25, -2.84],
  S_out: [-9.65, -6.25, -2.84],
};
// SUMO 航向从正北顺时针计角。部分导入文件未输出 angle。
const INBOUND_HEADING = { W: 90, E: 270, S: 0, N: 180 };
const R2_LANE_BOUNDS = {
  E_main: [[22.0, 25.3], [18.5, 22.0], [15.0, 18.5], [11.5, 15.0], [8.0, 11.5], [4.5, 8.0], [1.18, 4.5]],
  W_main: [[-18.3, -15.0], [-15.0, -11.5], [-11.5, -8.0], [-8.0, -4.5], [-4.5, -1.18]],
  N_main: [[-14.8, -11.5], [-11.5, -8.0], [-8.0, -4.5], [-4.5, -1.18]],
  S_main: [[15.0, 18.3], [11.5, 15.0], [8.0, 11.5], [4.5, 8.0], [1.18, 4.5]],
};
// R2 四进口主干道停车线合规边界与斑马线包围盒（供前端直连 FCD 保护与全量校验使用）
const R2_STOPLINE_RULES = {
  E_main: { axis: "x", dir: -1, stopLimit: 29.75, safePos: 30.25 },
  W_main: { axis: "x", dir: 1, stopLimit: -26.25, safePos: -26.75 },
  N_main: { axis: "y", dir: -1, stopLimit: 36.75, safePos: 37.25 },
  S_main: { axis: "y", dir: 1, stopLimit: -29.75, safePos: -30.25 },
};
const R2_CROSSWALK_BOXES = [
  [20.15, 29.3, -12.05, 25.35],
  [-25.8, -16.65, -18.35, 14.85],
  [-14.6, 11.35, 27.15, 36.3],
  [-11.35, 18.35, -29.3, -20.15],
];
const MIN_SAFE_GAP = 2.5;
const NON_FOUR_WHEEL_HINTS = [
  "bike", "bicycle", "ped", "walk", "moto", "moped", "scooter", "rail", "tram", "ship",
];
const DIR_NAME = { W: "西", E: "东", S: "南", N: "北" };
const DEFAULT_PHASES = [
  { name: "W_green", duration: 54 },
  { name: "W_yellow", duration: 3 },
  { name: "W_all_red", duration: 1 },
  { name: "E_green", duration: 42 },
  { name: "E_yellow", duration: 3 },
  { name: "E_all_red", duration: 5 },
  { name: "S_green", duration: 29 },
  { name: "S_yellow", duration: 3 },
  { name: "S_all_red", duration: 1 },
  { name: "N_green", duration: 32 },
  { name: "N_yellow", duration: 3 },
  { name: "N_all_red", duration: 4 },
];

const RECORD_STRIDE = 20;
const decodedBlobCache = new Map();

export function clearBlobCache() {
  decodedBlobCache.clear();
}

function clamp(value, lo, hi) {
  return value < lo ? lo : value > hi ? hi : value;
}

function normalizeAngle(deg) {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function shortestAngleDelta(fromDeg, toDeg) {
  let d = normalizeAngle(toDeg) - normalizeAngle(fromDeg);
  if (d > 180) d -= 360;
  else if (d < -180) d += 360;
  return d;
}

function formatTime(seconds) {
  const whole = Math.max(0, Math.floor((Number(seconds) || 0) + 1e-6));
  return elapsedClock(whole);
}

function formatTimePrecise(seconds) {
  const val = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(val / 60);
  const secs = (val % 60).toFixed(1).padStart(4, "0");
  return String(mins).padStart(2, "0") + ":" + secs;
}

function classifyFourWheelType(rawType) {
  const text = String(rawType || "light").trim();
  const low = text.toLowerCase();
  for (let i = 0; i < NON_FOUR_WHEEL_HINTS.length; i++) {
    if (low.indexOf(NON_FOUR_WHEEL_HINTS[i]) >= 0) return -1;
  }
  const exact = FOUR_WHEEL_TYPES.indexOf(text);
  if (exact >= 0) return exact;
  if (low.indexOf("bus") >= 0 || low.indexOf("coach") >= 0) return 2;
  if (low.indexOf("truck") >= 0 || low.indexOf("trailer") >= 0 || low.indexOf("delivery") >= 0) return 1;
  if (low.indexOf("heavy") >= 0) return 3;
  return 0;
}

function decodeBase64ToDataView(key, b64) {
  if (key && decodedBlobCache.has(key)) return decodedBlobCache.get(key);
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (key) decodedBlobCache.set(key, dv);
  return dv;
}

/**
 * 校验单个方案的全量有效仿真时长统计精度（无遗漏、无重复）
 */
function validateDurationStats(scheme) {
  const ds = scheme && scheme.durationStats;
  if (!ds) {
    return { ok: false, message: "缺少 durationStats 统计对象" };
  }
  const cycles = Array.isArray(ds.cycles) ? ds.cycles : [];
  let sumCycleSteps = 0;
  let sumCycleDur = 0;
  let overlapCount = 0;
  let gapBetweenCycles = 0;
  for (let i = 0; i < cycles.length; i++) {
    const c = cycles[i];
    sumCycleSteps += c.validSteps || 0;
    sumCycleDur += c.validDuration || 0;
    if (i > 0) {
      const prev = cycles[i - 1];
      if (c.start < prev.end) overlapCount++;
      if (c.start > prev.end) gapBetweenCycles++;
    }
  }
  const stepsMatch = sumCycleSteps === ds.validSteps;
  const durMatch = Math.abs(sumCycleDur - ds.effectiveDuration) < 1e-6;
  const seriesFlags = scheme.series && Array.isArray(scheme.series.validFlag)
    ? scheme.series.validFlag.reduce((acc, v) => acc + (v ? 1 : 0), 0)
    : ds.validSteps;
  const seriesMatch = seriesFlags === ds.validSteps;
  const ok = stepsMatch && durMatch && seriesMatch && overlapCount === 0 && gapBetweenCycles === 0;
  return {
    ok,
    effectiveDuration: ds.effectiveDuration,
    timelineEnd: ds.timelineEnd,
    validStart: ds.validStart,
    validEnd: ds.validEnd,
    validSteps: ds.validSteps,
    sumCycleSteps,
    sumCycleDur,
    seriesValidSteps: seriesFlags,
    gapSteps: ds.gapSteps || 0,
    duplicateStepsRemoved: ds.duplicateStepsRemoved || 0,
    overlapCount,
    gapBetweenCycles,
    cycleLength: ds.cycleLength,
    totalCycles: ds.totalCycles,
    fullCycles: ds.fullCycles,
    tailSeconds: ds.tailSeconds,
    message: ok ? "全量有效仿真时长与逐周期切分精确一致，无遗漏无重复" : "周期统计存在偏差",
  };
}

/**
 * 将方案元数据与二进制轨迹构建为标准化运行时数据模型
 */
function buildSchemeDataModel(replayMeta, scheme, externalDataView) {
  const dt = Number(scheme.sampleDt || replayMeta.sampleDt || 1);
  const posScale = Number(replayMeta.posScale || 20);
  const speedScale = Number(replayMeta.speedScale || 100);
  const accelScale = Number(replayMeta.accelScale || 100);
  const gapScale = Number(replayMeta.gapScale || 20);
  const stride = Number(replayMeta.recordStride || RECORD_STRIDE);
  const coreBound = Number(replayMeta.coreBound || 108.5);

  const dv = externalDataView || decodeBase64ToDataView(scheme.blob, replayMeta.blobs[scheme.blob]);
  const lanes = Array.isArray(scheme.lanes) ? scheme.lanes : [];
  const vehicles = [];
  const vehicleById = new Map();
  const byType = [[], [], [], []];

  const rawVehicles = Array.isArray(scheme.vehicles) ? scheme.vehicles : [];
  for (let i = 0; i < rawVehicles.length; i++) {
    const r = rawVehicles[i];
    const id = String(r[0]);
    const typeCode = clamp(Number(r[1]) || 0, 0, FOUR_WHEEL_TYPES.length - 1);
    const t0 = Number(r[2]) || 0;
    const n = Number(r[3]) || 0;
    const off = Number(r[4]) || 0;
    const v = {
      idx: i,
      id,
      typeCode,
      typeName: FOUR_WHEEL_TYPES[typeCode],
      typeLabel: TYPE_LABELS[FOUR_WHEEL_TYPES[typeCode]] || "四轮车",
      t0,
      n,
      off,
      tEnd: t0 + Math.max(0, n - 1) * dt,
      slot: byType[typeCode].length,
    };
    vehicles.push(v);
    vehicleById.set(id, v);
    byType[typeCode].push(v);
  }

  const duration = Number(scheme.duration ?? scheme.durationStats?.timelineEnd ?? replayMeta.duration ?? 768);
  const validation = validateDurationStats(scheme);

  return {
    spec: scheme,
    id: scheme.id,
    name: scheme.name,
    duration,
    dt,
    posScale,
    speedScale,
    accelScale,
    gapScale,
    stride,
    coreBound,
    dv,
    lanes,
    vehicles,
    vehicleById,
    byType,
    // 回放事件 [秒, 车辆 A, 车辆 B, 接近速度, 接触点 x, 接触点 y]
    collisions: scheme.collisions ?? [],
    series: scheme.series,
    durationStats: scheme.durationStats,
    tripSummary: scheme.tripSummary || null,
    validation,
  };
}

function readRawSample(model, sampleIndex) {
  const b = sampleIndex * model.stride;
  const dv = model.dv;
  const x = dv.getInt16(b, true) / model.posScale;
  const y = dv.getInt16(b + 2, true) / model.posScale;
  const angle = (dv.getUint16(b + 4, true) / 65536) * 360;
  const speed = dv.getUint16(b + 6, true) / model.speedScale;
  const accel = dv.getInt16(b + 8, true) / model.accelScale;
  const laneIdx = dv.getUint16(b + 10, true);
  const lanePos = dv.getUint16(b + 12, true) / model.posScale;
  const rawGap = dv.getInt16(b + 14, true);
  const leaderVid = dv.getInt16(b + 16, true);
  const signals = dv.getUint16(b + 18, true);
  return {
    x,
    y,
    angle,
    speed,
    accel,
    laneIdx,
    lanePos,
    leaderGap: rawGap < 0 ? null : rawGap / model.gapScale,
    leaderVid,
    signals,
  };
}

const _crScratchPt = [0, 0];

/**
 * 4 点向心 Catmull-Rom（alpha = 0.5）保形位置样条（Barry-Goldman 递推，零临时对象分配）。
 * 仅基于前保险杠位置序列插值，不混用滞后的 SUMO 车身弦向角，消除弯道 S 型过冲与抽搐。
 */
function evalCentripetalCatmullRom(p0x, p0y, p1x, p1y, p2x, p2y, p3x, p3y, f, outPt) {
  const dx12 = p2x - p1x;
  const dy12 = p2y - p1y;
  const d12 = Math.hypot(dx12, dy12);
  if (d12 < 1e-4) {
    outPt[0] = p1x;
    outPt[1] = p1y;
    return;
  }
  const dx01 = p1x - p0x;
  const dy01 = p1y - p0y;
  const d01 = Math.hypot(dx01, dy01);
  const dx23 = p3x - p2x;
  const dy23 = p3y - p2y;
  const d23 = Math.hypot(dx23, dy23);

  // 若相邻段存在大幅反向（如极端回弹），该端退化为线性避免过冲弯折
  const usePrev = d01 > 1e-4 && (dx01 * dx12 + dy01 * dy12) > -0.5 * d01 * d12;
  const useNext = d23 > 1e-4 && (dx12 * dx23 + dy12 * dy23) > -0.5 * d12 * d23;

  const t1 = usePrev ? Math.sqrt(d01) : 0;
  const t2 = t1 + Math.sqrt(d12);
  const t3 = t2 + (useNext ? Math.sqrt(d23) : 0);
  const t = t1 + (t2 - t1) * f;

  const a2x = p1x + dx12 * f;
  const a2y = p1y + dy12 * f;
  let b1x = a2x;
  let b1y = a2y;
  if (usePrev) {
    const w01 = t / t1;
    const a1x = p0x + dx01 * w01;
    const a1y = p0y + dy01 * w01;
    const wb1 = t / t2;
    b1x = a1x + (a2x - a1x) * wb1;
    b1y = a1y + (a2y - a1y) * wb1;
  }
  let b2x = a2x;
  let b2y = a2y;
  if (useNext) {
    const w23 = (t - t2) / (t3 - t2);
    const a3x = p2x + dx23 * w23;
    const a3y = p2y + dy23 * w23;
    const wb2 = (t - t1) / (t3 - t1);
    b2x = a2x + (a3x - a2x) * wb2;
    b2y = a2y + (a3y - a2y) * wb2;
  }
  outPt[0] = b1x + (b2x - b1x) * f;
  outPt[1] = b1y + (b2y - b1y) * f;
}

/**
 * Fritsch-Carlson 保形单调三次插值（PCHIP）节点斜率：
 * 同号取调和平均，异号或极值点置零，避免车身航向插值过冲。
 */
function pchipSlope(dl, dr) {
  if (dl * dr <= 0) return 0;
  return (2 * dl * dr) / (dl + dr);
}

/**
 * 采样单辆四轮车在任意仿真时刻 t（支持亚秒级连续保形插值）的全部运行维度
 */
function sampleVehicle(model, vehicle, time, outObj) {
  if (!vehicle || vehicle.n <= 0) return null;
  const dt = model.dt;
  const lastT = vehicle.tEnd;
  if (time < vehicle.t0 - 1e-5 || time > lastT + 1e-5) return null;

  const rel = clamp((time - vehicle.t0) / dt, 0, vehicle.n - 1);
  const i = Math.min(Math.floor(rel), vehicle.n - 1);
  const j = Math.min(i + 1, vehicle.n - 1);
  const f = j > i ? clamp(rel - i, 0, 1) : 0;

  const s0 = readRawSample(model, vehicle.off + i);
  const s1 = j === i ? s0 : readRawSample(model, vehicle.off + j);
  const hasPrev = i > 0;
  const hasNext = j + 1 < vehicle.n;
  const sPrev = hasPrev ? readRawSample(model, vehicle.off + i - 1) : s0;
  const sNext = hasNext ? readRawSample(model, vehicle.off + j + 1) : s1;

  let x;
  let y;
  const segDist = Math.hypot(s1.x - s0.x, s1.y - s0.y);
  if (f > 0 && f < 1 && segDist > 0.05) {
    evalCentripetalCatmullRom(
      sPrev.x, sPrev.y, s0.x, s0.y, s1.x, s1.y, sNext.x, sNext.y, f, _crScratchPt
    );
    x = _crScratchPt[0];
    y = _crScratchPt[1];
  } else {
    x = s0.x + (s1.x - s0.x) * f;
    y = s0.y + (s1.y - s0.y) * f;
  }

  // 车身航向角与角速度采用 Fritsch-Carlson 单调保形三次样条（PCHIP），减少转弯时车尾抽动
  let angle;
  let yawRate;
  if (j > i) {
    const d1 = shortestAngleDelta(s0.angle, s1.angle);
    const d0 = hasPrev ? shortestAngleDelta(sPrev.angle, s0.angle) : d1;
    const d2 = hasNext ? shortestAngleDelta(s1.angle, sNext.angle) : d1;
    const m0 = hasPrev ? pchipSlope(d0, d1) : d1;
    const m1 = hasNext ? pchipSlope(d1, d2) : d1;
    const f2 = f * f;
    const f3 = f2 * f;
    const delta = (f3 - 2 * f2 + f) * m0 + (-2 * f3 + 3 * f2) * d1 + (f3 - f2) * m1;
    angle = normalizeAngle(s0.angle + delta);
    yawRate = ((3 * f2 - 4 * f + 1) * m0 + (-6 * f2 + 6 * f) * d1 + (3 * f2 - 2 * f) * m1) / dt;
  } else {
    angle = s0.angle;
    yawRate = 0;
  }
  const speed = s0.speed + (s1.speed - s0.speed) * f;
  const accel = s0.accel + (s1.accel - s0.accel) * f;

  const useSecond = f >= 0.5;
  const near = useSecond ? s1 : s0;
  const laneIdx = near.laneIdx;
  const lane = laneIdx < model.lanes.length ? model.lanes[laneIdx] : "--";
  const lanePos = (s0.laneIdx === s1.laneIdx)
    ? s0.lanePos + (s1.lanePos - s0.lanePos) * f
    : near.lanePos;

  let leaderGap = null;
  if (s0.leaderGap !== null && s1.leaderGap !== null && s0.leaderVid === s1.leaderVid) {
    leaderGap = s0.leaderGap + (s1.leaderGap - s0.leaderGap) * f;
  } else {
    leaderGap = near.leaderGap;
  }
  const leaderVid = near.leaderVid;
  const leaderId = (leaderVid >= 0 && leaderVid < model.vehicles.length) ? model.vehicles[leaderVid].id : null;
  const signals = near.signals;

  const res = outObj || {};
  res.idx = vehicle.idx;
  res.id = vehicle.id;
  res.typeCode = vehicle.typeCode;
  res.typeName = vehicle.typeName;
  res.typeLabel = vehicle.typeLabel;
  res.time = time;
  res.x = x;
  res.y = y;
  res.angle = angle;
  res.yawRate = yawRate;
  res.speed = speed;
  res.speedKmh = speed * 3.6;
  res.accel = accel;
  res.lane = lane;
  res.lanePos = lanePos;
  res.leaderGap = leaderGap;
  res.leaderId = leaderId;
  res.signals = signals;
  res.turnRight = (signals & 1) !== 0;
  res.turnLeft = (signals & 2) !== 0;
  res.brakeOn = ((signals & 8) !== 0) || accel < -1.2;
  const centerOff = TYPE_DIMENSIONS[vehicle.typeCode].centerOffset;
  const radHeading = (angle * Math.PI) / 180;
  res.centerX = x - centerOff * Math.sin(radHeading);
  res.centerY = y - centerOff * Math.cos(radHeading);
  res.inCore = Math.abs(x) <= model.coreBound && Math.abs(y) <= model.coreBound;
  return res;
}

/**
 * 提取单车最近若干秒或全行程的平面坐标轨迹（用于 3D 动态轨迹尾迹渲染，弯道段自动加密弧线细分）
 */
function sampleVehicleTrail(model, vehicle, currentTime, windowSec) {
  if (!vehicle || vehicle.n <= 0 || currentTime < vehicle.t0) return [];
  const dt = model.dt;
  const endT = Math.min(currentTime, vehicle.tEnd);
  const startT = windowSec > 0 ? Math.max(vehicle.t0, endT - windowSec) : vehicle.t0;
  const iStart = Math.max(0, Math.floor((startT - vehicle.t0) / dt));
  const iEnd = Math.min(vehicle.n - 1, Math.floor((endT - vehicle.t0) / dt));
  const pts = [];
  const tmp = {};
  for (let i = iStart; i <= iEnd; i++) {
    const s = readRawSample(model, vehicle.off + i);
    const tCur = vehicle.t0 + i * dt;
    pts.push([s.x, s.y, s.speed, tCur]);
    if (i < iEnd) {
      const sNext = readRawSample(model, vehicle.off + i + 1);
      const da = Math.abs(shortestAngleDelta(s.angle, sNext.angle));
      if (da > 2.5 && Math.hypot(sNext.x - s.x, sNext.y - s.y) > 0.4) {
        const subSteps = da > 16 ? 4 : 2;
        for (let k = 1; k < subSteps; k++) {
          const subT = tCur + (dt * k) / subSteps;
          if (subT >= endT) break;
          const sub = sampleVehicle(model, vehicle, subT, tmp);
          if (sub) pts.push([sub.x, sub.y, sub.speed, subT]);
        }
      }
    }
  }
  if (endT > vehicle.t0 + iEnd * dt + 1e-4) {
    const sLast = readRawSample(model, vehicle.off + iEnd);
    const cur = sampleVehicle(model, vehicle, endT, tmp);
    if (cur) {
      const da = Math.abs(shortestAngleDelta(sLast.angle, cur.angle));
      if (da > 4) {
        const midT = (vehicle.t0 + iEnd * dt + endT) * 0.5;
        const mid = sampleVehicle(model, vehicle, midT, {});
        if (mid) pts.push([mid.x, mid.y, mid.speed, midT]);
      }
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(last[0] - cur.x, last[1] - cur.y) > 0.05) {
        pts.push([cur.x, cur.y, cur.speed, endT]);
      }
    }
  }
  return pts;
}

/**
 * 提取单车全生命周期多维度时序数组（速度/加速度/跟车距离/转向角），供聚焦曲线图使用
 */
function extractVehicleSeries(model, vehicle) {
  if (!vehicle) return null;
  const n = vehicle.n;
  const times = new Float32Array(n);
  const speedKmh = new Float32Array(n);
  const accel = new Float32Array(n);
  const leaderGap = new Array(n);
  const angle = new Float32Array(n);
  const lanePos = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = readRawSample(model, vehicle.off + i);
    times[i] = vehicle.t0 + i * model.dt;
    speedKmh[i] = Number((s.speed * 3.6).toFixed(2));
    accel[i] = Number(s.accel.toFixed(2));
    leaderGap[i] = s.leaderGap === null ? null : Number(s.leaderGap.toFixed(2));
    angle[i] = Number(s.angle.toFixed(1));
    lanePos[i] = Number(s.lanePos.toFixed(1));
  }
  return {
    id: vehicle.id,
    typeLabel: vehicle.typeLabel,
    t0: vehicle.t0,
    tEnd: vehicle.tEnd,
    n,
    times,
    speedKmh,
    accel,
    leaderGap,
    angle,
    lanePos,
  };
}

/**
 * 读取当前时刻全路网聚合指标（在途数、可视区数、平均速度、加速度、跟车距、排队数）
 */
function sampleNetworkMetrics(model, time) {
  const s = model.series;
  if (!s || !s.activeAll || !s.activeAll.length) {
    return { activeAll: 0, activeCore: 0, avgSpeedKmh: 0, avgAccel: 0, avgGap: null, halting: 0, valid: false };
  }
  const maxIdx = s.activeAll.length - 1;
  const idx = clamp(Math.round(time / model.dt), 0, maxIdx);
  return {
    time: idx * model.dt,
    activeAll: s.activeAll[idx] || 0,
    activeCore: s.activeCore ? (s.activeCore[idx] || 0) : 0,
    avgSpeedKmh: s.avgSpeedKmh ? (s.avgSpeedKmh[idx] || 0) : 0,
    avgAccel: s.avgAccel ? (s.avgAccel[idx] || 0) : 0,
    avgGap: s.avgGap ? s.avgGap[idx] : null,
    halting: s.halting ? (s.halting[idx] || 0) : 0,
    valid: !!(s.validFlag && s.validFlag[idx]),
  };
}

/**
 * 计算任意时刻信号灯相位、四向灯色、当前周期编号与倒计时
 */
function getSignalInfo(scheme, time) {
  const phases = (scheme && Array.isArray(scheme.phases) && scheme.phases.length) ? scheme.phases : DEFAULT_PHASES;
  const cycle = (scheme && scheme.cycle) || phases.reduce((acc, p) => acc + p.duration, 0);
  const safeT = Math.max(0, Number(time) || 0);
  const cycleNumber = Math.floor(safeT / cycle) + 1;
  const totalCycleSlots = Math.max(1, Math.ceil(((scheme && scheme.duration) || cycle) / cycle));
  const cycleTime = ((safeT % cycle) + cycle) % cycle;
  let acc = 0;
  let phase = phases[phases.length - 1];
  for (let i = 0; i < phases.length; i++) {
    if (cycleTime < acc + phases[i].duration - 1e-6) {
      phase = phases[i];
      break;
    }
    acc += phases[i].duration;
  }
  const remaining = Math.max(0, Math.ceil(acc + phase.duration - cycleTime - 1e-6));
  const m = /^([WESN])_(green|yellow|all_red)$/.exec(phase.name || "");
  const lit = { W: "red", E: "red", S: "red", N: "red" };
  let title = phase.name || "信号相位";
  let colorName = "red";
  let app = null;
  if (m) {
    app = m[1];
    if (m[2] === "green") {
      lit[app] = "green";
      colorName = "green";
      title = DIR_NAME[app] + "进口 · 绿灯";
    } else if (m[2] === "yellow") {
      lit[app] = "yellow";
      colorName = "yellow";
      title = DIR_NAME[app] + "进口 · 黄灯";
    } else {
      title = DIR_NAME[app] + "向清空 · 全红";
      colorName = "red";
    }
  }
  return {
    phase,
    cycleTime,
    remaining,
    lit,
    title,
    colorName,
    app,
    cycle,
    cycleNumber,
    totalCycleSlots,
    phaseIndex: phases.indexOf(phase),
  };
}

export const FCD_BYTES = 64 * 1024 * 1024;
export const NET_BYTES = 4 * 1024 * 1024;
const MAX_SAMPLES = 400000;

// Only decode the lane envelopes on the first import. Built-in rounds share
// some blobs, but the lane index is local to each scheme.
export function r2Network(replay) {
  const { schemes } = replay;
  const bounds = new Map();
  for (const scheme of schemes) {
    const model = buildSchemeDataModel(replay, scheme);
    for (let b = 0; b < model.dv.byteLength; b += model.stride) {
      const lane = model.lanes[model.dv.getUint16(b + 10, true)];
      if (!bounds.has(lane)) bounds.set(lane, [Infinity, -Infinity, Infinity, -Infinity]);
      const box = bounds.get(lane);
      const x = model.dv.getInt16(b, true) / model.posScale;
      const y = model.dv.getInt16(b + 2, true) / model.posScale;
      box[0] = Math.min(box[0], x);
      box[1] = Math.max(box[1], x);
      box[2] = Math.min(box[2], y);
      box[3] = Math.max(box[3], y);
    }
  }
  return {
    lanes: new Set(schemes.flatMap(s => s.lanes)),
    states: new Map(schemes[0].phases.map(p => [p.name, p.state])),
    matches(lane, x, y) {
      const box = bounds.get(lane);
      // Allow for unsampled lane ends and differences in lane geometry.
      const margin = 20;
      return box && x >= box[0]-margin && x <= box[1]+margin &&
        y >= box[2]-margin && y <= box[3]+margin;
    },
  };
}

function checkXml(text, limit) {
  if (text.length > limit || new Blob([text]).size > limit)
    throw Error("文件超过 " + limit / 1048576 + " MiB 上限");
  if (/<!DOCTYPE/i.test(text)) throw Error("请使用不含 DTD 的 SUMO XML");
}

function checkPhases(phases, network) {
  if (!phases.length || phases.length > 3600) throw Error("配时相位数量异常");
  let cycle = 0;
  for (const {name, duration, state} of phases) {
    if (!network.states.has(name) || (state !== undefined && network.states.get(name) !== state))
      throw Error("相位名称或灯色与 R2 不匹配：" + name);
    if (!Number.isFinite(duration) || duration < 0.1 || duration > 3600)
      throw Error("相位时长异常");
    cycle += duration;
  }
  if (cycle < 1 || cycle > 86400) throw Error("信号周期异常");
  return cycle;
}

function parseNetTlLogic(netXmlText, network) {
  checkXml(netXmlText, NET_BYTES);
  const doc = new DOMParser().parseFromString(netXmlText, "application/xml");
  const programs = doc.querySelectorAll("tlLogic");
  const tl = programs[0];
  if (doc.querySelector("parsererror") || doc.documentElement.tagName !== "net" ||
      programs.length !== 1 || tl.getAttribute("id") !== "J" ||
      tl.getAttribute("type") !== "static" || Number(tl.getAttribute("offset")) !== 0)
    throw Error("仅支持 R2 路口 J 的单套静态零偏移配时");
  const lanes = new Set(Array.from(doc.querySelectorAll("edge > lane"), l => l.getAttribute("id")));
  for (const lane of network.lanes) {
    if (!lanes.has(lane)) throw Error("路网与 R2 不匹配，缺少车道 " + lane);
  }
  const phases = Array.from(tl.querySelectorAll("phase"), p => ({
    name: p.getAttribute("name"),
    duration: Number(p.getAttribute("duration")),
    state: p.getAttribute("state"),
  }));
  return { cycle: checkPhases(phases, network), phases };
}

// Fill a single missing sample over at most two seconds before computing any
// metrics. Longer gaps start separate tracks so neither trails nor charts bridge them.
function prepareTracks(steps, dt, count) {
  const previous = new Map();
  const ids = new Set();
  for (const rows of steps.values()) for (const r of rows) ids.add(r.vid);
  const vehicles = ids.size;
  let filled = 0;
  for (const step of [...steps.keys()].sort((a,b) => a-b)) {
    for (const r of steps.get(step)) {
      const id = r.vid;
      const prev = previous.get(id);
      const delta = prev ? step - prev.step : 0;
      const a = prev?.record;
      const interpolate = delta === 2 && delta * dt <= 2;
      if (delta > 1 && !interpolate) {
        let suffix = step;
        do { r.vid = id + "@" + suffix++; } while (ids.has(r.vid));
        ids.add(r.vid);
      } else if (a) r.vid = a.vid;
      if (ids.size > 5000) throw Error("轨迹段超过 5000 条");
      if (r.accel === null)
        r.accel = a && r.vid === a.vid ? (r.speed - a.speed) / (delta * dt) : 0;
      if (interpolate) {
        if (count + ++filled > MAX_SAMPLES) throw Error("补帧后超过 40 万条样本");
        const mid = { ...a, accel: r.accel, leaderId: "", leaderGap: null,
          angle: normalizeAngle(a.angle + shortestAngleDelta(a.angle, r.angle) / 2) };
        for (const k of ["x","y","speed"]) mid[k] = (a[k] + r[k]) / 2;
        if (a.lane === r.lane) mid.pos = (a.pos + r.pos) / 2;
        if (!steps.has(step-1)) steps.set(step-1, []);
        steps.get(step-1).push(mid);
      }
      previous.set(id, { step, record: r });
    }
    for (const r of steps.get(step)) {
      const leader = previous.get(r.leaderId);
      if (leader?.step === step) r.leaderId = leader.record.vid;
    }
  }
  return { filled, vehicles, splits: ids.size - vehicles };
}

// 主路进口按实际行车方向排序，兼容未输出 pos 的 FCD。补帧后再统一处理队列。
function alignApproachQueues(records) {
  const lanes = new Map();
  for (const rec of records) {
    const edge = rec.lane.slice(0, rec.lane.lastIndexOf("_"));
    const rule = R2_STOPLINE_RULES[edge];
    if (!rule) continue;
    if (!lanes.has(rec.lane)) lanes.set(rec.lane, { rule, cars: [] });
    lanes.get(rec.lane).cars.push(rec);
  }
  for (const { rule: { axis, dir, stopLimit, safePos }, cars } of lanes.values()) {
    cars.sort((a, b) => dir * (b[axis] - a[axis]));
    let limit = Infinity;
    for (const car of cars) {
      const front = dir * car[axis];
      const stoppedOverLine = car.speed < 0.2 && front > dir * stopLimit;
      const target = Math.min(limit, stoppedOverLine ? dir * safePos : front);
      car[axis] = dir * target;
      car.pos = Math.max(0, car.pos - (front - target));
      limit = target - TYPE_LENGTHS[car.typeCode] - MIN_SAFE_GAP;
    }
  }
}

function parseFcdXml(xmlText, opts = {}, network) {
  checkXml(xmlText, FCD_BYTES);
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  const parseErr = doc.querySelector("parsererror");
  if (parseErr || doc.documentElement.tagName !== "fcd-export") {
    throw new Error("XML 解析失败，请确认上传的是标准 SUMO FCD 输出文件");
  }
  const timesteps = doc.getElementsByTagName("timestep");
  if (!timesteps || !timesteps.length) {
    throw new Error("未在 XML 中检测到 <timestep> 节点，请确认文件为标准 SUMO fcd-output");
  }

  if (timesteps.length > 100001) throw Error("时间帧超过 100001 帧");
  // 自动探测步长 dt（默认 1 s）
  const rawTimes = [];
  for (let i = 0; i < timesteps.length; i++) {
    const t = parseFloat(timesteps[i].getAttribute("time"));
    if (Number.isFinite(t)) rawTimes.push(t);
  }
  rawTimes.sort((a, b) => a - b);
  let dt = Number(opts.sampleDt || 0);
  if (!dt || !Number.isFinite(dt)) {
    let minDiff = Infinity;
    for (let i = 1; i < rawTimes.length; i++) {
      const d = rawTimes[i] - rawTimes[i - 1];
      if (d > 1e-8 && d < minDiff) minDiff = d;
    }
    dt = Number.isFinite(minDiff) ? Number(minDiff.toFixed(8)) : 1;
  }

  if (dt < 0.01 || dt > 60 || Math.abs(dt*100 - Math.round(dt*100)) > 1e-6)
    throw Error("采样步长须为 0.01–60 秒，精确到百分之一秒");
  const posScale = 20;
  const speedScale = 100;
  const accelScale = 100;
  const gapScale = 20;
  const coreBound = Number(opts.coreBound || 108.5);
  const phases = Array.isArray(opts.phases) && opts.phases.length ? opts.phases : DEFAULT_PHASES;
  const cycle = checkPhases(phases, network);
  if (opts.cycle != null && Math.abs(Number(opts.cycle) - cycle) > 1e-6) throw Error("周期与相位时长不符");
  let rawSamples = 0;

  const seenSteps = new Map();
  let duplicateStepsRemoved = 0;
  let invalidSamplesDropped = 0;
  let nonFourWheelDropped = 0;

  for (let ti = 0; ti < timesteps.length; ti++) {
    const tsEl = timesteps[ti];
    const rawT = parseFloat(tsEl.getAttribute("time"));
    if (!Number.isFinite(rawT) || rawT < 0 || rawT > 7200 || rawT / dt > 100000.000001)
      throw Error("仅支持 0–7200 秒且不超过 10 万个采样间隔的轨迹");
    const gridStep = Math.round(rawT / dt);
    if (Math.abs(gridStep * dt - rawT) > 1e-6) throw Error("时间戳与采样步长不对齐");
    if (seenSteps.has(gridStep)) {
      duplicateStepsRemoved++;
      continue;
    }
    const vehEls = tsEl.getElementsByTagName("vehicle");
    const recs = [];
    const seenVid = new Set();
    for (let vi = 0; vi < vehEls.length; vi++) {
      const vEl = vehEls[vi];
      const vid = (vEl.getAttribute("id") || "").trim();
      if (!vid || seenVid.has(vid)) {
        invalidSamplesDropped++;
        continue;
      }
      const typeCode = classifyFourWheelType(vEl.getAttribute("type") || "light");
      if (typeCode < 0) {
        nonFourWheelDropped++;
        continue;
      }
      const x = parseFloat(vEl.getAttribute("x"));
      const y = parseFloat(vEl.getAttribute("y"));
      const rawAngle = vEl.getAttribute("angle");
      const angle = parseFloat(rawAngle || "0");
      const speed = parseFloat(vEl.getAttribute("speed") || "0");
      const accelRaw = vEl.getAttribute("acceleration");
      const accel = accelRaw !== null ? parseFloat(accelRaw) : NaN;
      const pos = parseFloat(vEl.getAttribute("pos") || "0");
      const lane = (vEl.getAttribute("lane") || "").trim();
      const leaderIdRaw = (vEl.getAttribute("leaderID") || "").trim();
      const leaderGapRaw = parseFloat(vEl.getAttribute("leaderGap") || "-1");
      const signals = parseInt(vEl.getAttribute("signals") || "0", 10) || 0;

      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(angle) || !Number.isFinite(speed)) {
        invalidSamplesDropped++;
        continue;
      }
      if (!network.matches(lane, x, y))
        throw Error("车道或坐标不符合当前 R2 路网：" + (lane || "缺少车道"));
      if (++rawSamples > MAX_SAMPLES) throw Error("超过 40 万条车辆样本");
      const cleanPos = Number.isFinite(pos) ? Math.max(0, pos) : 0;
      const aligned = { x, y, angle: normalizeAngle(angle) };
      // 主干道只校正横向位置，转弯和匝道沿用文件里的轨迹。
      const splitAt = lane.lastIndexOf("_");
      const edge = lane.slice(0, splitAt);
      const center = R2_LANE_CENTERS[edge]?.[lane.slice(splitAt + 1)];
      if (center !== undefined) {
        if (edge[0] === "E" || edge[0] === "W") aligned.y = center;
        else aligned.x = center;
        if (!rawAngle) {
          aligned.angle = normalizeAngle(INBOUND_HEADING[edge[0]] + (edge.includes("_out") ? 180 : 0));
        }
      }
      const cleanGap = (leaderIdRaw && Number.isFinite(leaderGapRaw) && leaderGapRaw >= 0) ? leaderGapRaw : null;
      seenVid.add(vid);
      recs.push({
        vid,
        typeCode,
        x: aligned.x,
        y: aligned.y,
        angle: aligned.angle,
        speed: Math.max(0, speed),
        accel: Number.isFinite(accel) ? accel : null,
        lane,
        pos: cleanPos,
        leaderGap: cleanGap,
        leaderId: cleanGap !== null ? leaderIdRaw : "",
        signals,
      });
    }
    if (recs.length) seenSteps.set(gridStep, recs);
  }

  if (!seenSteps.size) {
    throw new Error("未检测到有效的四轮车辆轨迹样本");
  }

  if (seenSteps.size < 2) throw Error("有效时间点不足两个，无法动态回放");
  const {filled, vehicles, splits} = prepareTracks(seenSteps, dt, rawSamples);
  const sortedSteps = Array.from(seenSteps.keys()).sort((a, b) => a - b);
  const validStartStep = sortedSteps[0];
  const validEndStep = sortedSteps[sortedSteps.length - 1];
  const validSteps = sortedSteps.length;
  const spanSteps = validEndStep - validStartStep + 1;
  const gapSteps = spanSteps - validSteps;
  const effectiveDuration = Math.round(validSteps * dt * 100) / 100;
  const timelineEnd = Math.round(validEndStep * dt * 100) / 100;

  const lanes = [];
  const laneMap = new Map();
  const vehTracks = new Map();
  const vehTypes = new Map();

  const nSlots = validEndStep + 1;
  const activeAll = new Array(nSlots).fill(0);
  const activeCore = new Array(nSlots).fill(0);
  const avgSpeedKmh = new Array(nSlots).fill(0);
  const avgAccel = new Array(nSlots).fill(0);
  const avgGap = new Array(nSlots).fill(null);
  const halting = new Array(nSlots).fill(0);
  const validFlag = new Array(nSlots).fill(0);

  let totalSamples = 0;
  let coreSamples = 0;
  let coreStartStep = null;
  let coreEndStep = null;
  let coreSteps = 0;

  for (let si = 0; si < sortedSteps.length; si++) {
    const step = sortedSteps[si];
    const recs = seenSteps.get(step);
    alignApproachQueues(recs);
    validFlag[step] = 1;
    activeAll[step] = recs.length;
    let speedSum = 0;
    let accelSum = 0;
    let gapSum = 0;
    let gapCnt = 0;
    let haltCnt = 0;
    let coreCnt = 0;

    for (let ri = 0; ri < recs.length; ri++) {
      const rec = recs[ri];
      let laneIdx = laneMap.get(rec.lane);
      if (laneIdx === undefined) {
        laneIdx = lanes.length;
        laneMap.set(rec.lane, laneIdx);
        lanes.push(rec.lane);
      }
      const acc = rec.accel;
      rec.laneIdx = laneIdx;

      vehTypes.set(rec.vid, rec.typeCode);
      if (!vehTracks.has(rec.vid)) vehTracks.set(rec.vid, []);
      vehTracks.get(rec.vid).push({ step, rec });

      totalSamples++;
      speedSum += rec.speed;
      accelSum += acc;
      if (rec.speed < 0.5) haltCnt++;
      if (rec.leaderGap !== null) {
        gapSum += rec.leaderGap;
        gapCnt++;
      }
      if (Math.abs(rec.x) <= coreBound && Math.abs(rec.y) <= coreBound) {
        coreCnt++;
        coreSamples++;
      }
    }

    activeCore[step] = coreCnt;
    avgSpeedKmh[step] = recs.length ? Number(((speedSum / recs.length) * 3.6).toFixed(2)) : 0;
    avgAccel[step] = recs.length ? Number((accelSum / recs.length).toFixed(3)) : 0;
    avgGap[step] = gapCnt ? Number((gapSum / gapCnt).toFixed(2)) : null;
    halting[step] = haltCnt;

    if (coreCnt > 0) {
      if (coreStartStep === null) coreStartStep = step;
      coreEndStep = step;
      coreSteps++;
    }
  }

  const sortedVids = Array.from(vehTracks.keys()).sort((a, b) => {
    const ta = vehTracks.get(a)[0].step;
    const tb = vehTracks.get(b)[0].step;
    return ta !== tb ? ta - tb : a.localeCompare(b);
  });
  const vidToIdx = new Map();
  sortedVids.forEach((v, idx) => vidToIdx.set(v, idx));

  // 计算总密排样本数并分配 ArrayBuffer
  let totalDenseSamples = 0;
  const byType = { light: 0, truck: 0, bus: 0, heavy_unknown: 0 };
  const vehiclesMeta = [];
  for (let i = 0; i < sortedVids.length; i++) {
    const vid = sortedVids[i];
    const track = vehTracks.get(vid);
    const t0Step = track[0].step;
    const tEndStep = track[track.length - 1].step;
    const n = tEndStep - t0Step + 1;
    const tc = vehTypes.get(vid);
    byType[FOUR_WHEEL_TYPES[tc]]++;
    vehiclesMeta.push([vid, tc, t0Step * dt, n, totalDenseSamples]);
    totalDenseSamples += n;
  }

  if (totalDenseSamples !== totalSamples || totalSamples > MAX_SAMPLES) throw Error("轨迹长度校验失败");
  const buffer = new ArrayBuffer(totalDenseSamples * RECORD_STRIDE);
  const dv = new DataView(buffer);
  let writeOffset = 0;

  for (const vid of sortedVids) {
    for (const { rec } of vehTracks.get(vid)) {
      const b = writeOffset * RECORD_STRIDE;
      dv.setInt16(b, Math.round(clamp(rec.x, -1638, 1638) * posScale), true);
      dv.setInt16(b + 2, Math.round(clamp(rec.y, -1638, 1638) * posScale), true);
      dv.setUint16(b + 4, Math.round((rec.angle / 360) * 65536) & 0xffff, true);
      dv.setUint16(b + 6, Math.round(clamp(rec.speed, 0, 655) * speedScale), true);
      dv.setInt16(b + 8, Math.round(clamp(rec.accel, -320, 320) * accelScale), true);
      dv.setUint16(b + 10, rec.laneIdx < 65535 ? rec.laneIdx : 65535, true);
      dv.setUint16(b + 12, Math.round(clamp(rec.pos, 0, 3276) * posScale), true);
      if (rec.leaderGap === null) {
        dv.setInt16(b + 14, -1, true);
        dv.setInt16(b + 16, -1, true);
      } else {
        dv.setInt16(b + 14, Math.round(clamp(rec.leaderGap, 0, 1638) * gapScale), true);
        const lIdx = vidToIdx.has(rec.leaderId) ? vidToIdx.get(rec.leaderId) : -1;
        dv.setInt16(b + 16, lIdx <= 32767 ? lIdx : -1, true);
      }
      dv.setUint16(b + 18, rec.signals & 0xffff, true);
      writeOffset++;
    }
  }

  // 逐周期完整统计（与离线构建保持一致）
  const cycles = [];
  let cursor = 0;
  const numCycleBuckets = timelineEnd > 0 ? Math.ceil(timelineEnd / cycle) : 1;
  for (let ci = 0; ci < numCycleBuckets; ci++) {
    const cStart = ci * cycle;
    const cEnd = Math.min((ci + 1) * cycle, timelineEnd);
    let vSteps = 0;
    let vehSum = 0;
    let spdSum = 0;
    while (cursor < sortedSteps.length && sortedSteps[cursor] * dt <= cEnd + 1e-6) {
      const st = sortedSteps[cursor++];
      vSteps++;
      vehSum += activeAll[st];
      spdSum += avgSpeedKmh[st];
    }
    cycles.push({
      index: ci + 1,
      start: cStart,
      end: cEnd,
      duration: Math.round((cEnd - cStart) * 100) / 100,
      validSteps: vSteps,
      validDuration: Math.round(vSteps * dt * 100) / 100,
      isFull: Math.abs((cEnd - cStart) - cycle) < 1e-6,
      avgVehicles: vSteps ? Number((vehSum / vSteps).toFixed(2)) : 0,
      avgSpeedKmh: vSteps ? Number((spdSum / vSteps).toFixed(2)) : 0,
    });
  }

  const fullCycles = Math.floor(effectiveDuration / cycle);
  const tailSeconds = Math.round((effectiveDuration - fullCycles * cycle) * 100) / 100;

  const schemeObj = {
    id: opts.id || ("custom_" + Date.now().toString(36)),
    name: opts.name || "外部导入",
    tag: cycle + " s 周期",
    note: opts.note || "标准 SUMO FCD 实时解析",
    cycle,
    sampleDt: dt,
    duration: timelineEnd,
    phases,
    blob: null,
    lanes,
    vehicles: vehiclesMeta,
    durationStats: {
      sampleDt: dt,
      validStart: validStartStep * dt,
      validEnd: validEndStep * dt,
      timelineEnd,
      effectiveDuration,
      spanDuration: Math.round(spanSteps * dt * 100) / 100,
      validSteps,
      gapSteps,
      duplicateStepsRemoved,
      invalidSamplesDropped,
      nonFourWheelDropped,
      interpolatedHoles: filled,
      splitTracks: splits,
      rawSamples,
      coreStart: coreStartStep !== null ? coreStartStep * dt : 0,
      coreEnd: coreEndStep !== null ? coreEndStep * dt : 0,
      coreDuration: Math.round(coreSteps * dt * 100) / 100,
      demandWindowEnd: timelineEnd,
      cycleLength: cycle,
      totalCycles: Number((effectiveDuration / cycle).toFixed(2)),
      fullCycles,
      tailSeconds,
      cycles,
    },
    series: {
      activeAll,
      activeCore,
      avgSpeedKmh,
      avgAccel,
      avgGap,
      halting,
      validFlag,
    },
    stats: {
      recordedVehicles: vehicles,
      samples: totalSamples,
      coreSamples,
      byType,
    },
    tripSummary: null,
    isExternal: true,
  };

  const model = buildSchemeDataModel({
    sampleDt: dt,
    posScale,
    speedScale,
    accelScale,
    gapScale,
    recordStride: RECORD_STRIDE,
    coreBound,
    blobs: {},
  }, schemeObj, dv);

  return { scheme: schemeObj, model };
}

/**
 * 检查采样点上的越线停车、停车压线、跨实线变道、低速横移和同车道净距不足 2 米。
 */
function validateTrafficCompliance(model) {
  if (!model || !model.vehicles || !model.vehicles.length) {
    return { ok: false, message: "空方案模型" };
  }
  const maxStep = Math.round(model.duration / model.dt);
  let stoplineViolations = 0;
  let laneLineTouchViolations = 0;
  let solidLaneChangeViolations = 0;
  let lowSpeedCrabViolations = 0;
  let sameLaneOverlaps = 0;
  let minClearGap = Infinity;
  let minLineClearance = Infinity;
  let totalCheckedPairs = 0;

  const frames = new Map();
  for (let vi = 0; vi < model.vehicles.length; vi++) {
    const v = model.vehicles[vi];
    const len = TYPE_LENGTHS[v.typeCode] || 5.0;
    const hw = TYPE_HALF_WIDTHS[v.typeCode] || 0.92;
    let prev = null;
    for (let i = 0; i < v.n; i++) {
      const s = readRawSample(model, v.off + i);
      const step = Math.round((v.t0 + i * model.dt) / model.dt);
      if (step > maxStep) continue;
      const lane = s.laneIdx < model.lanes.length ? model.lanes[s.laneIdx] : "";
      const splitAt = lane.lastIndexOf("_");
      const edge = splitAt > 0 ? lane.slice(0, splitAt) : lane;
      const lidx = splitAt > 0 ? parseInt(lane.slice(splitAt + 1), 10) : -1;
      const rule = R2_STOPLINE_RULES[edge];

      if (s.speed < 0.2) {
        if (rule) {
          const val = rule.axis === "x" ? s.x : s.y;
          if ((rule.dir > 0 && val > rule.stopLimit) || (rule.dir < 0 && val < rule.stopLimit)) {
            stoplineViolations++;
          }
        } else {
          for (let b = 0; b < R2_CROSSWALK_BOXES.length; b++) {
            const box = R2_CROSSWALK_BOXES[b];
            if (s.x >= box[0] && s.x <= box[1] && s.y >= box[2] && s.y <= box[3]) {
              stoplineViolations++;
              break;
            }
          }
        }
        const bounds = R2_LANE_BOUNDS[edge];
        if (bounds && lidx >= 0 && lidx < bounds.length) {
          const [loB, hiB] = bounds[lidx];
          const transVal = (edge[0] === "E" || edge[0] === "W") ? s.y : s.x;
          const clr = Math.min((transVal - hw) - loB, hiB - (transVal + hw));
          if (clr < minLineClearance) minLineClearance = clr;
          if (clr < 0.1) laneLineTouchViolations++;
        }
      }

      if (prev) {
        const dx = s.x - prev.x;
        const dy = s.y - prev.y;
        const rad = (prev.angle * Math.PI) / 180;
        const lat = Math.abs(dx * Math.cos(rad) - dy * Math.sin(rad));
        if (prev.lane !== lane && prev.edge === edge && rule) {
          solidLaneChangeViolations++;
        }
        if (R2_LANE_CENTERS[edge] && Math.min(prev.speed, s.speed) < 2.0 && lat > 0.35) {
          lowSpeedCrabViolations++;
        }
      }
      prev = { x: s.x, y: s.y, angle: s.angle, speed: s.speed, lane, edge };

      if (!frames.has(step)) frames.set(step, new Map());
      const laneMap = frames.get(step);
      if (!laneMap.has(lane)) laneMap.set(lane, []);
      const radNow = (s.angle * Math.PI) / 180;
      laneMap.get(lane).push({
        pos: rule ? rule.dir * s[rule.axis] : s.lanePos,
        len,
        cx: s.x - (len / 2) * Math.sin(radNow),
        cy: s.y - (len / 2) * Math.cos(radNow),
        rad: radNow,
      });
    }
  }

  frames.forEach((laneMap) => {
    laneMap.forEach((list) => {
      if (list.length < 2) return;
      list.sort((a, b) => a.pos - b.pos);
      for (let k = 0; k < list.length - 1; k++) {
        totalCheckedPairs++;
        const rear = list[k];
        const front = list[k + 1];
        // 沿车道方向的几何保险杠净距（与数据层判定口径一致）
        const along = (front.cx - rear.cx) * Math.sin(front.rad) + (front.cy - rear.cy) * Math.cos(front.rad);
        const clearGap = along - (rear.len / 2 + front.len / 2);
        if (clearGap < minClearGap) minClearGap = clearGap;
        if (clearGap < 2.0 - 1e-6) sameLaneOverlaps++;
      }
    });
  });

  const ok =
    stoplineViolations === 0 &&
    laneLineTouchViolations === 0 &&
    solidLaneChangeViolations === 0 &&
    lowSpeedCrabViolations === 0 &&
    sameLaneOverlaps === 0;
  return {
    ok,
    schemeId: model.id,
    schemeName: model.name,
    stoplineViolations,
    laneLineTouchViolations,
    solidLaneChangeViolations,
    lowSpeedCrabViolations,
    sameLaneOverlaps,
    minClearGap: Number.isFinite(minClearGap) ? Number(minClearGap.toFixed(3)) : null,
    minLineClearance: Number.isFinite(minLineClearance) ? Number(minLineClearance.toFixed(3)) : null,
    checkedPairs: totalCheckedPairs,
    message: ok ? "五项采样检查通过" : "检测到交通规则或标线违规",
  };
}

export {
  FOUR_WHEEL_TYPES,
  TYPE_LABELS,
  TYPE_SHORT_LABELS,
  TYPE_DIMENSIONS,
  DIR_NAME,
  RECORD_STRIDE,
  clamp,
  normalizeAngle,
  shortestAngleDelta,
  formatTime,
  formatTimePrecise,
  classifyFourWheelType,
  validateDurationStats,
  validateTrafficCompliance,
  buildSchemeDataModel,
  sampleVehicle,
  sampleVehicleTrail,
  extractVehicleSeries,
  sampleNetworkMetrics,
  getSignalInfo,
  parseNetTlLogic,
  parseFcdXml,
};
