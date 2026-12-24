import * as T from 'three'
import * as Parser from './parser.js'

/**
 * SUMO 四轮车辆独立渲染模块（Renderer）
 * ------------------------------------------------------------------
 * 职责：
 * 1. 基于 Three.js 构建公常路 × 光侨路 R2 渠化三维场景（道路、标线、环境、绿化、公交站、慢行带、4向信号灯门架）
 * 2. 基于 InstancedMesh 高性能渲染四轮车型（小客车/货车/公交/大型车），并渲染全路网动态尾迹与单车高清轨迹
 * 3. 提供精确的地面/立体车辆拾取（悬停与点击锁定）与高亮瞄准环
 * 4. 内置高 DPI Canvas 2D 多维度实时曲线渲染器（全路网 4 维 + 单车追踪 4 维 + 周期刻度 + 悬停拾取）
 */

const APPROACHES = ["W", "E", "S", "N"];
const VIEW_ORDER = ["bird", "top", "core", "west", "east", "south", "north"];
const VIEW_DEFS = {
  bird: { label: "鸟瞰", target: [0, 5], span: 286, yaw: 0.49, tilt: 0.77 },
  top: { label: "俯视", target: [0, 0], span: 248, yaw: 0, tilt: Math.PI / 2 - 0.001 },
  core: { label: "路口", target: [0, 0], span: 162, yaw: -0.31, tilt: 1.0 },
  west: { label: "西进口", target: [-42, -9], span: 162, yaw: -0.63, tilt: 0.84 },
  east: { label: "东进口", target: [42, 8], span: 162, yaw: 0.96, tilt: 0.84 },
  south: { label: "南进口", target: [8, -42], span: 162, yaw: 0.24, tilt: 0.83 },
  north: { label: "北进口", target: [-8, 47], span: 162, yaw: 2.9, tilt: 0.83 },
};

const SIGNAL_COLORS = {
  red: { on: 0xff6453, dim: 0x3e2727, css: "#e46453", name: "红灯" },
  yellow: { on: 0xffc453, dim: 0x493d20, css: "#e8b54f", name: "黄灯" },
  green: { on: 0x43e2ae, dim: 0x1c4338, css: "#39b891", name: "绿灯" },
};

const VEHICLE_PALETTES = {
  0: [0xe9e7df, 0xd6dcd6, 0xbfc8c9, 0x3d5967, 0x8d4e46, 0xc09f68, 0x6d838c, 0x344b4c, 0xdacfbe, 0xf1efe8],
  1: [0xdacbb1, 0xaeb5b2, 0x9e5d4b, 0x486674, 0xd7d8d2, 0xb08754, 0x6f7e7d],
  2: [0x2f9275, 0x2f9275, 0x279779, 0x3e9b7a, 0x2a876b],
  3: [0xb6aaa4, 0x8e9294, 0x847b73, 0xa59589],
};

// SUMO 坐标位于前保险杠，车身沿局部 -z 方向延伸。
const VEHICLE_SPECS = {
  0: [ // light: SUMO length = 5.0m (整体沿 -z 平移 2.48m -> z ∈ [-4.955, -0.005])
    { role: "shadow", w: 2.25, d: 4.95, y: 0.012, z: -2.48, plane: true },
    { role: "dark", w: 1.76, h: 0.23, d: 4.18, y: 0.2, z: -2.48 },
    { role: "paint", w: 1.84, h: 0.58, d: 4.55, y: 0.58, z: -2.48 },
    { role: "glass", w: 1.62, h: 0.5, d: 2.25, y: 1.1, z: -2.63 },
    { role: "paint", w: 1.5, h: 0.1, d: 1.85, y: 1.38, z: -2.7 },
  ],
  1: [ // truck: SUMO length = 10.0m (整体沿 -z 平移 4.65m -> z ∈ [-9.45, -0.05])
    { role: "shadow", w: 2.72, d: 9.4, y: 0.012, z: -4.75, plane: true },
    { role: "dark", w: 2.05, h: 0.33, d: 8.5, y: 0.42, z: -4.77 },
    { role: "paint", w: 2.38, h: 2.48, d: 6.1, y: 1.81, z: -6.27 },
    { role: "glass", w: 2.08, h: 0.62, d: 0.06, y: 1.96, z: -0.415 },
    { role: "paint", w: 2.28, h: 2.05, d: 2.3, y: 1.41, z: -1.58 },
    { role: "glass", w: 0.055, h: 0.6, d: 1.3, y: 2.0, z: -1.47, x: -1.16 },
    { role: "glass", w: 0.055, h: 0.6, d: 1.3, y: 2.0, z: -1.47, x: 1.16 },
  ],
  2: [ // bus: SUMO length = 12.0m (整体沿 -z 平移 6.00m -> z ∈ [-11.95, -0.05])
    { role: "shadow", w: 2.95, d: 11.9, y: 0.012, z: -6.0, plane: true },
    { role: "dark", w: 2.28, h: 0.23, d: 11.1, y: 0.33, z: -6.05 },
    { role: "paint", w: 2.52, h: 2.6, d: 11.55, y: 1.66, z: -6.08 },
    { role: "cream", w: 2.42, h: 0.17, d: 11.0, y: 3.05, z: -6.12 },
    { role: "glass", w: 2.2, h: 1.04, d: 0.06, y: 2.25, z: -0.28 },
    { role: "glass", w: 0.055, h: 0.78, d: 10.2, y: 2.27, z: -6.25, x: -1.265 },
    { role: "glass", w: 0.055, h: 0.78, d: 10.2, y: 2.27, z: -6.25, x: 1.265 },
    { role: "cream", w: 2.3, h: 0.88, d: 0.06, y: 2.28, z: -11.86 },
  ],
  3: [ // heavy_unknown: SUMO length = 10.0m (与 truck 对齐 -> z ∈ [-9.45, -0.05])
    { role: "shadow", w: 2.72, d: 9.4, y: 0.012, z: -4.75, plane: true },
    { role: "dark", w: 2.05, h: 0.33, d: 8.5, y: 0.42, z: -4.77 },
    { role: "paint", w: 2.38, h: 2.48, d: 6.1, y: 1.81, z: -6.27 },
    { role: "glass", w: 2.08, h: 0.62, d: 0.06, y: 1.96, z: -0.415 },
    { role: "paint", w: 2.28, h: 2.05, d: 2.3, y: 1.41, z: -1.58 },
  ],
};

// 车身姿态参数：单位横向加速度对应的侧倾角、最大侧倾角（度），以及制动/加速俯仰参数。
// 大型车（货车/公交/大型车）质心高、轮距相对窄，侧倾与俯仰幅度显著大于小客车。
const VEHICLE_ATTITUDE = {
  0: { rollGain: 0.55, rollMax: 2.0, pitchGain: 0.3, pitchMax: 1.6 },
  1: { rollGain: 2.0, rollMax: 5.5, pitchGain: 0.55, pitchMax: 2.4 },
  2: { rollGain: 2.0, rollMax: 5.0, pitchGain: 0.55, pitchMax: 2.4 },
  3: { rollGain: 2.0, rollMax: 5.5, pitchGain: 0.55, pitchMax: 2.4 },
};

const { clamp } = Parser

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function colorForVehicle(typeCode, idStr, index) {
  const palette = VEHICLE_PALETTES[typeCode] || VEHICLE_PALETTES[0];
  const n = (hashString(String(idStr)) + index * 40503) >>> 0;
  return palette[n % palette.length];
}

/**
 * 创建主三维场景渲染器
 */
function createSceneRenderer(options) {

  const viewport = options.viewport;
  const sceneHost = options.sceneHost;
  const embeddedModel = options.embeddedModel;
  const initialView = VIEW_DEFS[options.initialView] ? options.initialView : "bird";

  const documents = embeddedModel.map((xml) => new DOMParser().parseFromString(xml, "application/xml"));
  const [base, stops] = documents;

  // ----------------------------------------------------------------
  // Renderer, camera & lights
  // ----------------------------------------------------------------
  const scene = new T.Scene();
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.outputColorSpace = T.SRGBColorSpace;
  sceneHost.appendChild(renderer.domElement);

  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "三维路口场景，可拖动旋转、平移、缩放及悬停查看车辆详情");

  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 1600);
  const hemi = new T.HemisphereLight(0xfffefa, 0xcad8d1, 1.95);
  scene.add(hemi);

  const sun = new T.DirectionalLight(0xfff0d9, 1.63);
  sun.position.set(-82, 148, 64);
  sun.target.position.set(0, 0, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -150;
  sun.shadow.camera.right = 150;
  sun.shadow.camera.top = 150;
  sun.shadow.camera.bottom = -150;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 480;
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.075;
  scene.add(sun, sun.target);

  const fill = new T.DirectionalLight(0xd8e9ef, 0.26);
  fill.position.set(85, 55, -95);
  scene.add(fill);

  // ----------------------------------------------------------------
  // Modelling helpers (aligned with original scene)
  // ----------------------------------------------------------------
  const materialCache = new Map();
  function lambert(color, opts) {
    const key = String(color) + (opts ? JSON.stringify(opts) : "");
    if (!materialCache.has(key)) {
      materialCache.set(key, new T.MeshLambertMaterial(Object.assign({ color }, opts || {})));
    }
    return materialCache.get(key);
  }
  function addMesh(geometry, materialOrColor, group, opts) {
    const o = opts || {};
    const material = typeof materialOrColor === "number" ? lambert(materialOrColor) : materialOrColor;
    const object = new T.Mesh(geometry, material);
    object.castShadow = o.cast !== undefined ? o.cast : true;
    object.receiveShadow = o.receive !== undefined ? o.receive : true;
    (group || scene).add(object);
    return object;
  }
  function points(poly) {
    return poly.getAttribute("shape").trim().split(/\s+/).map((pair) => pair.split(",").map(Number));
  }
  function surface(coords, materialOrColor, bottom, height, group, cast) {
    const shape = new T.Shape(coords.map(([x, y]) => new T.Vector2(x, y)));
    const geometry = new T.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
    geometry.rotateX(-Math.PI / 2);
    const object = addMesh(geometry, materialOrColor, group || scenery, { cast: !!cast, receive: true });
    object.position.y = bottom;
    return object;
  }
  function addBox(px, py, width, depth, height, baseY, materialOrColor, group, cast, receive) {
    const geometry = new T.BoxGeometry(width, height, depth);
    const object = addMesh(geometry, materialOrColor, group || scenery, {
      cast: cast !== undefined ? cast : true,
      receive: receive !== undefined ? receive : true,
    });
    object.position.set(px, baseY + height / 2, -py);
    return object;
  }
  function addDisc(px, py, radius, materialOrColor, topY, group, segments) {
    const geometry = new T.CircleGeometry(radius, segments || 64);
    geometry.rotateX(-Math.PI / 2);
    const object = addMesh(geometry, materialOrColor, group || scenery, { cast: false, receive: true });
    object.position.set(px, topY, -py);
    return object;
  }
  function addRing(px, py, inner, outer, materialOrColor, topY, group, segments) {
    const geometry = new T.RingGeometry(inner, outer, segments || 64);
    geometry.rotateX(-Math.PI / 2);
    const object = addMesh(geometry, materialOrColor, group || scenery, { cast: false, receive: true });
    object.position.set(px, topY, -py);
    return object;
  }
  function addFlatRect(x1, y1, x2, y2, materialOrColor, topY, group) {
    return surface([[x1, y1], [x2, y1], [x2, y2], [x1, y2]], materialOrColor, topY - 0.012, 0.012, group || scenery, false);
  }
  function beamPlan(x1, y1, x2, y2, heightY, thickness, materialOrColor, group) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.hypot(dx, dy);
    const object = addMesh(new T.BoxGeometry(length, thickness, thickness), materialOrColor, group || scenery, { cast: true, receive: true });
    object.position.set((x1 + x2) / 2, heightY, -(y1 + y2) / 2);
    object.rotation.y = Math.atan2(dy, dx);
    return object;
  }
  function localBox(group, w, h, d, x, y, z, mat, cast, receive) {
    const object = addMesh(new T.BoxGeometry(w, h, d), mat, group, {
      cast: cast !== undefined ? cast : true,
      receive: receive !== undefined ? receive : true,
    });
    object.position.set(x, y, z);
    return object;
  }
  function makeCanvasTexture(draw, w, h) {
    const c = document.createElement("canvas");
    c.width = w || 512;
    c.height = h || 256;
    const g = c.getContext("2d");
    draw(g, c.width, c.height);
    const tex = new T.CanvasTexture(c);
    tex.colorSpace = T.SRGBColorSpace;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return tex;
  }

  const scenery = new T.Group();
  scenery.name = "道路与现场环境";
  const greenery = new T.Group();
  greenery.name = "绿化";
  const busStops = new T.Group();
  busStops.name = "公交站";
  const paint = new T.Group();
  paint.name = "道路标线";
  const signalGroup = new T.Group();
  signalGroup.name = "信号灯";
  const slowGroup = new T.Group();
  slowGroup.name = "慢行带";
  const trailGroup = new T.Group();
  trailGroup.name = "动态轨迹";
  const vehicleRoot = new T.Group();
  vehicleRoot.name = "四轮车辆回放";
  scene.add(scenery, greenery, paint, busStops, signalGroup, slowGroup, trailGroup, vehicleRoot);

  // ----------------------------------------------------------------
  // R2 道路几何与标线
  // ----------------------------------------------------------------
  addBox(0, 0, 232, 232, 1.0, -1.09, 0xbdcbc3, scenery, false, true);

  const bays = [...stops.querySelectorAll('[type="bay"]')].map((poly) => {
    const prefix = poly.id.slice(0, -4);
    return { inner: points(poly), outer: points(stops.getElementById(prefix + "_boundary")) };
  });

  function sidewalk(coords) {
    const result = [];
    coords.forEach(([x, y], i) => {
      result.push([x, y]);
      const [u, v] = coords[(i + 1) % coords.length];
      const dx = u - x;
      const dy = v - y;
      if (Math.hypot(dx, dy) < 35) return;
      for (const { inner, outer } of bays) {
        for (const edge of [inner, outer]) {
          const along = ([a, b]) => (a - x) * dx + (b - y) * dy;
          const onSegment = ([a, b]) => Math.abs((a - x) * dy - (b - y) * dx) < 0.001 &&
            along([a, b]) >= 0 && along([a, b]) <= dx * dx + dy * dy + 0.001;
          if (onSegment(edge[0]) && onSegment(edge[3])) {
            result.push(...edge.slice().sort((a, b) => along(a) - along(b)));
          }
        }
      }
    });
    return result;
  }

  const batches = new Map();
  for (const poly of base.querySelectorAll('poly[fill="true"]')) {
    const coords = points(poly);
    const type = poly.getAttribute("type");
    switch (type) {
      case "road": surface(coords, 0x47545b, -0.08, 0.08, scenery, false); break;
      case "sidewalk": surface(sidewalk(coords), 0xd4d3c8, -0.08, 0.24, scenery, false); break;
      case "median":
      case "channelizing-island": surface(coords, 0xd3d3c5, 0, 0.16, scenery, false); break;
      case "landscaping": surface(coords, 0x6b987b, 0.16, 0.18, scenery, false); break;
      default: {
        const color = type === "yellow" ? 0xf1bb47 : type === "bicycle-crossing" ? 0x87cbbd : 0xf4f1e6;
        if (!batches.has(color)) batches.set(color, []);
        const vertices = coords.map(([x, y]) => new T.Vector2(x, y));
        for (const face of T.ShapeUtils.triangulateShape(vertices, [])) {
          for (const i of face) batches.get(color).push(vertices[i].x, 0.024, -vertices[i].y);
        }
      }
    }
  }
  for (const [color, positions] of batches) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    addMesh(geometry, color, paint, { cast: false, receive: true });
  }
  for (const { inner } of bays) surface(inner, 0x4d5d65, -0.08, 0.08, scenery, false);

  // ----------------------------------------------------------------
  // 周边环境设施
  // ----------------------------------------------------------------
  const NW_MEADOW = [[-75, 43], [-68, 36], [-35, 35.5], [-27.5, 46], [-25.5, 62], [-26.8, 83], [-31, 103], [-76, 104], [-78, 84], [-76.5, 61]];
  const NE_PARK = [[29.5, 44], [39, 36.5], [104, 36], [108, 42], [107.5, 106], [98, 108], [44, 107.5], [30.5, 102], [27.5, 76]];
  const SE_GREEN = [[33, -30.5], [106, -31], [108.5, -45], [107, -105], [35, -106], [31, -89], [30.5, -54]];
  surface(NW_MEADOW, 0xa7bc98, 0.16, 0.045, greenery, false);
  surface(NE_PARK, 0x84aa8e, 0.16, 0.05, greenery, false);
  surface(SE_GREEN, 0x88aa90, 0.16, 0.045, greenery, false);
  surface([[33, 35], [40, 43], [32, 52], [27.5, 45]], 0xd9d3bf, 0.16, 0.055, scenery, false);

  const PLAZA = { x: -46, y: -52, r: 17.5 };
  addDisc(PLAZA.x, PLAZA.y, PLAZA.r + 0.6, 0xbfc7b6, 0.183, scenery, 72);
  addDisc(PLAZA.x, PLAZA.y, PLAZA.r, 0xd2ccbd, 0.192, scenery, 72);
  addRing(PLAZA.x, PLAZA.y, 12.7, 14.9, 0xb4c0ae, 0.2, scenery, 72);
  addRing(PLAZA.x, PLAZA.y, 8.3, 10.1, 0xc5c5b5, 0.201, scenery, 72);
  addRing(PLAZA.x, PLAZA.y, 4.8, 6.2, 0x9aafa4, 0.203, scenery, 72);
  addDisc(PLAZA.x, PLAZA.y, 4.2, 0x6f908a, 0.204, scenery, 64);
  addRing(PLAZA.x, PLAZA.y, 4.2, 4.5, 0xe4ddcc, 0.21, scenery, 72);
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2 + 0.08;
    const r1 = 5.1;
    const r2 = 16.7;
    const a1 = new T.Vector3(PLAZA.x + Math.cos(angle) * r1, 0.208, -(PLAZA.y + Math.sin(angle) * r1));
    const a2 = new T.Vector3(PLAZA.x + Math.cos(angle) * r2, 0.208, -(PLAZA.y + Math.sin(angle) * r2));
    const lineGeo = new T.BufferGeometry().setFromPoints([a1, a2]);
    const lineMat = new T.LineBasicMaterial({ color: 0x8da49c, transparent: true, opacity: 0.36 });
    scenery.add(new T.Line(lineGeo, lineMat));
  }

  const canopy = new T.Group();
  canopy.position.set(-49.8, 0.2, 37.4);
  canopy.rotation.y = 0.35;
  scenery.add(canopy);
  localBox(canopy, 15.2, 0.26, 2.35, 0, 2.86, 0, lambert(0x9a5d4c));
  localBox(canopy, 14.4, 0.16, 1.55, 0, 2.67, 0, lambert(0x7e4b40));
  for (const x of [-6.6, -2.3, 2.3, 6.6]) {
    for (const z of [-0.78, 0.78]) {
      const post = addMesh(new T.CylinderGeometry(0.075, 0.095, 2.7, 7), lambert(0x7e4b40), canopy, { cast: true, receive: true });
      post.position.set(x, 1.35, z);
    }
  }
  localBox(canopy, 8.2, 0.16, 0.48, 0, 0.57, -0.62, lambert(0xcaa68b));
  for (const x of [-3.3, 3.3]) localBox(canopy, 0.16, 0.48, 0.35, x, 0.31, -0.62, lambert(0x70534a));

  const COURT = { x: 82, y: 91.5, halfW: 7.2, halfD: 11.2 };
  addFlatRect(COURT.x - 9.3, COURT.y - 13.2, COURT.x + 9.3, COURT.y + 13.2, 0xb8c6a9, 0.213, scenery);
  addFlatRect(COURT.x - COURT.halfW, COURT.y - COURT.halfD, COURT.x + COURT.halfW, COURT.y + COURT.halfD, 0xc58169, 0.22, scenery);
  const courtLineMat = lambert(0xf2e7d6);
  addFlatRect(COURT.x - COURT.halfW + 0.55, COURT.y - COURT.halfD + 0.55, COURT.x + COURT.halfW - 0.55, COURT.y - COURT.halfD + 0.67, courtLineMat, 0.226, scenery);
  addFlatRect(COURT.x - COURT.halfW + 0.55, COURT.y + COURT.halfD - 0.67, COURT.x + COURT.halfW - 0.55, COURT.y + COURT.halfD - 0.55, courtLineMat, 0.226, scenery);
  addFlatRect(COURT.x - COURT.halfW + 0.55, COURT.y - COURT.halfD + 0.55, COURT.x - COURT.halfW + 0.67, COURT.y + COURT.halfD - 0.55, courtLineMat, 0.226, scenery);
  addFlatRect(COURT.x + COURT.halfW - 0.67, COURT.y - COURT.halfD + 0.55, COURT.x + COURT.halfW - 0.55, COURT.y + COURT.halfD - 0.55, courtLineMat, 0.226, scenery);
  addFlatRect(COURT.x - COURT.halfW + 0.55, COURT.y - 0.06, COURT.x + COURT.halfW - 0.55, COURT.y + 0.06, courtLineMat, 0.226, scenery);
  addRing(COURT.x, COURT.y, 1.65, 1.78, courtLineMat, 0.227, scenery, 24);
  for (const side of [-1, 1]) {
    const cy = COURT.y + side * (COURT.halfD - 3.0);
    addFlatRect(COURT.x - 2.4, cy - 0.06, COURT.x - 0.1, cy + 0.06, courtLineMat, 0.227, scenery);
    addFlatRect(COURT.x + 0.1, cy - 0.06, COURT.x + 2.4, cy + 0.06, courtLineMat, 0.227, scenery);
    addFlatRect(COURT.x - 2.4, cy - 1.55, COURT.x - 2.3, cy + 1.55, courtLineMat, 0.227, scenery);
    addFlatRect(COURT.x + 2.3, cy - 1.55, COURT.x + 2.4, cy + 1.55, courtLineMat, 0.227, scenery);
  }

  function facadeMaterial(baseColor, trimColor, glassColor, glassGlow, repeatX, repeatY) {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 128;
    const g = c.getContext("2d");
    g.fillStyle = baseColor; g.fillRect(0, 0, 128, 128);
    g.fillStyle = trimColor; g.fillRect(0, 0, 10, 128); g.fillRect(0, 0, 128, 7);
    g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(10, 0, 3, 128);
    g.fillStyle = glassColor; g.fillRect(31, 29, 67, 66);
    g.fillStyle = glassGlow; g.fillRect(34, 32, 61, 15);
    g.fillStyle = "rgba(16,32,36,.2)"; g.fillRect(34, 73, 61, 20);
    g.fillStyle = trimColor; g.fillRect(29, 95, 71, 3); g.fillRect(29, 27, 3, 70); g.fillRect(97, 27, 3, 70);
    const tex = new T.CanvasTexture(c);
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.colorSpace = T.SRGBColorSpace;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return new T.MeshStandardMaterial({ map: tex, roughness: 0.86, metalness: 0 });
  }
  function buildingMaterials(opts) {
    const wide = facadeMaterial(opts.base, opts.trim, opts.glass, opts.glow, opts.wideCols, opts.rows);
    const narrow = facadeMaterial(opts.base, opts.trim, opts.glass, opts.glow, opts.narrowCols, opts.rows);
    const roof = lambert(opts.roof);
    return [wide, wide, roof, roof, narrow, narrow];
  }

  const TOWER = { x: -92, y: 64, w: 15, d: 28, h: 31 };
  const tower = addMesh(
    new T.BoxGeometry(TOWER.w, TOWER.h, TOWER.d),
    buildingMaterials({ base: "#ad6b59", trim: "#cc917e", glass: "#38565c", glow: "#839ba0", roof: 0x8e5b50, wideCols: 8, narrowCols: 4, rows: 10 }),
    scenery, { cast: true, receive: true }
  );
  tower.position.set(TOWER.x, 0.16 + TOWER.h / 2, -TOWER.y);
  addBox(TOWER.x + 0.2, TOWER.y, 17.2, 30.6, 4.4, 0.16, 0xb47766, scenery, true, true);
  addBox(TOWER.x + TOWER.w / 2 + 0.06, TOWER.y, 0.15, 4.6, 3.0, 0.46, 0x28434a, scenery, true, true);
  addBox(TOWER.x + TOWER.w / 2 + 0.9, TOWER.y, 2.9, 7.2, 0.24, 4.28, 0xdccfbb, scenery, true, true);
  addBox(TOWER.x + TOWER.w / 2 + 2.0, TOWER.y - 3.0, 0.22, 0.22, 4.12, 0.16, 0xcdd5cb, scenery, true, true);
  addBox(TOWER.x + TOWER.w / 2 + 2.0, TOWER.y + 3.0, 0.22, 0.22, 4.12, 0.16, 0xcdd5cb, scenery, true, true);
  addBox(TOWER.x + TOWER.w / 2 + 0.8, TOWER.y, 1.65, 7.0, 0.16, 0.16, 0xd7cebc, scenery, false, true);
  addBox(TOWER.x + TOWER.w / 2 + 0.45, TOWER.y, 1.0, 6.1, 0.16, 0.32, 0xd7cebc, scenery, false, true);
  const annex = addMesh(
    new T.BoxGeometry(13.5, 9.2, 10.5),
    buildingMaterials({ base: "#b57a69", trim: "#d7a08d", glass: "#39565c", glow: "#8ca1a1", roof: 0x8d5c51, wideCols: 4, narrowCols: 3, rows: 3 }),
    scenery, { cast: true, receive: true }
  );
  annex.position.set(TOWER.x - 0.4, 0.16 + 4.6, -(TOWER.y + 19.2));

  const PAVILION = { x: 49, y: 99.5, w: 17, d: 8, h: 5.4 };
  const pavilion = addMesh(
    new T.BoxGeometry(PAVILION.w, PAVILION.h, PAVILION.d),
    buildingMaterials({ base: "#d9d1be", trim: "#f1e9d7", glass: "#38545b", glow: "#9cb1af", roof: 0x275f5a, wideCols: 4, narrowCols: 5, rows: 2 }),
    scenery, { cast: true, receive: true }
  );
  pavilion.position.set(PAVILION.x, 0.21 + PAVILION.h / 2, -PAVILION.y);
  addBox(PAVILION.x, PAVILION.y, PAVILION.w + 1.6, PAVILION.d + 1.6, 0.3, 0.21 + PAVILION.h, 0x215957, scenery, true, true);
  addBox(PAVILION.x, PAVILION.y - PAVILION.d / 2 - 0.02, 5.4, 0.12, 3.2, 0.22, 0x315259, scenery, true, true);
  addBox(PAVILION.x, PAVILION.y - PAVILION.d / 2 - 0.8, 6.8, 1.5, 0.2, 3.7, 0xd8cfba, scenery, true, true);

  const poleMat = lambert(0xe5e8e0);
  const lampFaceMat = new T.MeshLambertMaterial({ color: 0xf8edc7, emissive: 0x76622e, emissiveIntensity: 0.28 });
  function makeStreetlight(px, py, rotation, opts) {
    const o = Object.assign({ double: true, height: 9.3, base: 0.16 }, opts || {});
    const group = new T.Group();
    group.position.set(px, o.base, -py);
    group.rotation.y = rotation || 0;
    scenery.add(group);
    const pole = addMesh(new T.CylinderGeometry(0.09, 0.155, o.height, 8), poleMat, group, { cast: true, receive: true });
    pole.position.y = o.height / 2;
    const baseMesh = addMesh(new T.CylinderGeometry(0.23, 0.27, 0.36, 10), poleMat, group, { cast: true, receive: true });
    baseMesh.position.y = 0.18;
    const directions = o.double ? [-1, 1] : [1];
    for (const side of directions) {
      const arm = addMesh(new T.BoxGeometry(2.22, 0.085, 0.085), poleMat, group, { cast: true, receive: true });
      arm.position.set(side * 1.06, o.height - 0.14, 0);
      arm.rotation.z = side * 0.095;
      const head = addMesh(new T.BoxGeometry(0.98, 0.12, 0.3), lampFaceMat, group, { cast: false, receive: true });
      head.position.set(side * 2.12, o.height + 0.05, 0);
      head.rotation.z = side * 0.095;
      const cap = addMesh(new T.BoxGeometry(1.05, 0.065, 0.35), poleMat, group, { cast: true, receive: true });
      cap.position.set(side * 2.12, o.height + 0.135, 0);
      cap.rotation.z = side * 0.095;
    }
    return group;
  }
  for (const x of [-89, -60, 45, 71, 98]) makeStreetlight(x, 0, Math.PI / 2, { double: true, height: 9.2 });
  for (const y of [49, 74, 96, -45, -70, -96]) makeStreetlight(0, y, 0, { double: true, height: 9.2 });
  const singleLights = [
    [-21.2, 54, 0], [-21.2, 91, 0], [21.4, 54, Math.PI], [21.4, 96, Math.PI],
    [-53, 24.6, -Math.PI / 2], [-85, 24.6, -Math.PI / 2], [53, 31.2, -Math.PI / 2], [93, 31.2, -Math.PI / 2],
    [43.5, -24.4, Math.PI / 2], [103, -24.4, Math.PI / 2], [30.5, -52, Math.PI], [30.5, -103, Math.PI],
    [-21.3, -82, 0], [-21.3, -104, 0],
  ];
  for (const [x, y, r] of singleLights) makeStreetlight(x, y, r, { double: false, height: 7.8 });

  function addRailing(x1, y1, x2, y2, baseY) {
    const group = new T.Group();
    group.position.set((x1 + x2) / 2, baseY || 0.16, -(y1 + y2) / 2);
    group.rotation.y = Math.atan2(y2 - y1, x2 - x1);
    scenery.add(group);
    const length = Math.hypot(x2 - x1, y2 - y1);
    const railMat = lambert(0xc9d4cc);
    for (const yy of [0.48, 0.86]) localBox(group, length, 0.055, 0.055, 0, yy, 0, railMat, true, true);
    const n = Math.max(2, Math.round(length / 1.9));
    for (let i = 0; i <= n; i++) localBox(group, 0.075, 0.98, 0.075, -length / 2 + (length * i) / n, 0.49, 0, railMat, true, true);
  }
  addRailing(-91, 23.35, -56, 23.35, 0.16);
  addRailing(-91, -27.3, -70, -27.3, 0.16);
  addRailing(46, 30.4, 68, 30.4, 0.16);
  addRailing(46, -24.1, 63, -24.1, 0.16);
  addRailing(-19.15, 46, -19.15, 68, 0.16);
  addRailing(29.2, -42, 29.2, -69, 0.16);
  addRailing(-20.1, -45, -20.1, -73, 0.16);

  function makeRoadSign(px, py, rotY, lines) {
    const group = new T.Group();
    group.position.set(px, 0.16, -py);
    group.rotation.y = rotY || 0;
    scenery.add(group);
    const staffMat = lambert(0xd5ddd6);
    for (const x of [-0.58, 0.58]) {
      const staff = addMesh(new T.CylinderGeometry(0.045, 0.06, 3.25, 7), staffMat, group, { cast: true, receive: true });
      staff.position.set(x, 1.62, 0);
    }
    const tex = makeCanvasTexture((g, w, h) => {
      g.fillStyle = "#285e86"; g.fillRect(0, 0, w, h);
      g.strokeStyle = "rgba(255,255,255,.88)"; g.lineWidth = 10; g.strokeRect(10, 10, w - 20, h - 20);
      g.fillStyle = "#fffdf6"; g.textAlign = "center"; g.textBaseline = "middle";
      g.font = "700 104px 'Microsoft YaHei',sans-serif";
      g.fillText(lines[0], w / 2, h / 2 + 5);
    }, 512, 256);
    const panel = addMesh(new T.BoxGeometry(1.9, 0.95, 0.08), [
      lambert(0x285e86), lambert(0x285e86), lambert(0x285e86), lambert(0x285e86),
      new T.MeshBasicMaterial({ map: tex, toneMapped: false }),
      lambert(0xb4c0bd),
    ], group, { cast: true, receive: false });
    panel.position.set(0, 2.92, 0.03);
    return group;
  }
  makeRoadSign(31.6, 35.0, 0.06, ["公常路"]);
  makeRoadSign(-33.0, -30.6, -0.1, ["光侨路"]);

  // ----------------------------------------------------------------
  // 绿化与行道树
  // ----------------------------------------------------------------
  const treeData = [];
  function queueTree(px, py, scale, phase) {
    treeData.push({ px, py, scale: scale || 1, phase: phase === undefined ? treeData.length * 1.618 : phase });
  }
  for (let i = 0; i < 6; i++) {
    const t = 52 + i * 8.7;
    queueTree(t, 37.2 + 0.7 * Math.sin(i * 1.7), 0.9 + 0.1 * Math.sin(i * 2.1 + 0.2), i * 1.618);
    queueTree(t + 1.8, -27.4 + 0.5 * Math.cos(i * 1.3), 0.9 + 0.08 * Math.cos(i * 1.9), i * 1.618 + 2);
    queueTree(-t, 28.5 + 0.6 * Math.sin(i * 1.1), 0.9 + 0.08 * Math.sin(i * 2.4), i * 1.618 + 4);
    queueTree(-t - 3, 46 - (i % 3) * 3, 0.8 + 0.08 * Math.sin(i * 2.5), i * 1.618 + 5);
  }
  for (let i = 0; i < 5; i++) {
    const t = 55 + i * 11;
    queueTree(-32.5 - 0.5 * Math.sin(i * 1.9), t, 0.93 + 0.09 * Math.cos(i * 2.3), i * 1.618 + 8);
    queueTree(33.4 + 0.6 * Math.sin(i * 1.6), -t - 4, 0.9 + 0.1 * Math.sin(i * 2.7), i * 1.618 + 9);
    if (-t - 24 > -104) queueTree(-31 + 0.4 * Math.cos(i * 1.8), -t - 24, 0.84 + 0.08 * Math.sin(i * 1.9), i * 1.618 + 11);
  }
  const random = mulberry32(20261215);
  function farEnough(x, y, minDist) {
    return !treeData.some((tree) => Math.hypot(tree.px - x, tree.py - y) < minDist);
  }
  function reservedParkGround(x, y) {
    const court = x > COURT.x - 10.2 && x < COURT.x + 10.2 && y > COURT.y - 14.1 && y < COURT.y + 14.1;
    const pav = x > PAVILION.x - 10.3 && x < PAVILION.x + 10.3 && y > PAVILION.y - 6.5 && y < PAVILION.y + 6.5;
    return court || pav;
  }
  let attempts = 0;
  let neCount = 0;
  while (neCount < 31 && attempts < 1400) {
    attempts++;
    const x = 34 + random() * 67;
    const y = 43 + random() * 61;
    if (reservedParkGround(x, y) || !farEnough(x, y, 6.6)) continue;
    queueTree(x, y, 0.85 + random() * 0.3, random() * 8);
    neCount++;
  }
  let seCount = 0;
  attempts = 0;
  while (seCount < 19 && attempts < 800) {
    attempts++;
    const x = 39 + random() * 62;
    const y = -98 + random() * 62;
    if (x < 38 && y > -48) continue;
    if (!farEnough(x, y, 7.6)) continue;
    queueTree(x, y, 0.82 + random() * 0.3, random() * 8);
    seCount++;
  }
  let nwCount = 0;
  attempts = 0;
  while (nwCount < 9 && attempts < 500) {
    attempts++;
    const x = -70 + random() * 34;
    const y = 44 + random() * 54;
    if (!farEnough(x, y, 9.8)) continue;
    queueTree(x, y, 0.79 + random() * 0.3, random() * 8);
    nwCount++;
  }
  for (const deg of [112, 137, 162, 187, 213, 238, 263, 288, 314, 339]) {
    const r = 20.2 + 1.0 * Math.sin(deg * 0.21);
    const a = (deg * Math.PI) / 180;
    queueTree(PLAZA.x + Math.cos(a) * r, PLAZA.y + Math.sin(a) * r, 0.86 + 0.11 * Math.cos(a * 3), deg * 0.03);
  }
  queueTree(-26.4, -70.2, 0.82, 11.3);
  queueTree(-65.7, -65.5, 0.82, 13.3);

  const treeCount = treeData.length;
  const crownGeo = new T.DodecahedronGeometry(1, 0);
  const trunkGeo = new T.CylinderGeometry(0.14, 0.23, 1, 7);
  const crownMat = new T.MeshLambertMaterial({ color: 0xffffff });
  const trunkMat = new T.MeshLambertMaterial({ color: 0x8c806b });
  const crowns = new T.InstancedMesh(crownGeo, crownMat, treeCount * 3);
  const trunks = new T.InstancedMesh(trunkGeo, trunkMat, treeCount);
  crowns.castShadow = true; crowns.receiveShadow = true;
  trunks.castShadow = true; trunks.receiveShadow = true;
  const crownColors = [0x5f9278, 0x739f82, 0x86ad8d, 0x9bbb9d, 0x51846e];
  const dummy = new T.Object3D();
  const color = new T.Color();
  treeData.forEach((tree, i) => {
    const s = tree.scale;
    const trunkH = 3.5 * s;
    dummy.position.set(tree.px, 0.19 + trunkH / 2, -tree.py);
    dummy.rotation.set(0, tree.phase, 0.03 * Math.sin(tree.phase * 2));
    dummy.scale.set(s, trunkH, s);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    const wiggle = 0.1 * Math.sin(tree.phase * 3.1);
    const lobes = [
      { x: 0, y: trunkH + 1.55 * s, z: 0, sx: 2.2 * s, sy: 2.35 * s, sz: 2.1 * s, c: 0 },
      { x: -1.0 * s * Math.cos(tree.phase), y: trunkH + 0.95 * s, z: 0.64 * s * Math.sin(tree.phase * 1.7), sx: 1.55 * s, sy: 1.65 * s, sz: 1.5 * s, c: 1 },
      { x: 0.94 * s * Math.sin(tree.phase * 1.3 + 0.5), y: trunkH + 0.82 * s, z: -0.62 * s * Math.cos(tree.phase * 1.1), sx: 1.45 * s, sy: 1.55 * s, sz: 1.6 * s, c: 2 },
    ];
    lobes.forEach((lobe, j) => {
      dummy.position.set(tree.px + lobe.x, 0.19 + lobe.y + wiggle, -tree.py + lobe.z);
      dummy.rotation.set(tree.phase * 0.23, tree.phase + j * 1.3, 0.12 * Math.sin(tree.phase + j));
      dummy.scale.set(lobe.sx, lobe.sy, lobe.sz);
      dummy.updateMatrix();
      crowns.setMatrixAt(i * 3 + j, dummy.matrix);
      const paletteIndex = Math.abs(Math.round(tree.phase * 13.7)) + lobe.c + (i % 2);
      color.setHex(crownColors[paletteIndex % crownColors.length]);
      crowns.setColorAt(i * 3 + j, color);
    });
  });
  crowns.instanceMatrix.needsUpdate = true;
  trunks.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  greenery.add(trunks, crowns);

  const bushGeo = new T.DodecahedronGeometry(1, 0);
  const bushes = [];
  for (let i = 0; i < 13; i++) bushes.push([-24.5 - (i % 2) * 0.5, 40 + i * 1.45, 0.8 + 0.14 * Math.sin(i * 2.1)]);
  for (let i = 0; i < 10; i++) bushes.push([34.5 + i * 1.6, 41.5 + Math.sin(i * 0.8) * 0.5, 0.76 + 0.12 * Math.cos(i * 1.8)]);
  for (let i = 0; i < 10; i++) bushes.push([35.5 + i * 1.55, -34.2, 0.78 + 0.1 * Math.sin(i * 1.9)]);
  const bushMesh = new T.InstancedMesh(bushGeo, new T.MeshLambertMaterial({ color: 0xffffff }), bushes.length);
  bushMesh.castShadow = true; bushMesh.receiveShadow = true;
  bushes.forEach(([x, y, s], i) => {
    dummy.position.set(x, 0.23 + 0.42 * s, -y);
    dummy.rotation.set(0, i * 1.2, 0);
    dummy.scale.set(1.15 * s, 0.55 * s, 0.95 * s);
    dummy.updateMatrix();
    bushMesh.setMatrixAt(i, dummy.matrix);
    color.setHex(i % 3 === 0 ? 0x56856f : i % 3 === 1 ? 0x6d997e : 0x7ba58a);
    bushMesh.setColorAt(i, color);
  });
  bushMesh.instanceMatrix.needsUpdate = true;
  if (bushMesh.instanceColor) bushMesh.instanceColor.needsUpdate = true;
  greenery.add(bushMesh);

  // ----------------------------------------------------------------
  // 公交站雨棚与站台
  // ----------------------------------------------------------------
  const glassMat = new T.MeshPhysicalMaterial({
    color: 0x9dc8c6, transparent: true, opacity: 0.32, roughness: 0.16,
    metalness: 0.0, depthWrite: false, side: T.DoubleSide,
  });
  const shelterFrameMat = lambert(0x23474a);
  const shelterRoofMat = lambert(0x126c66);
  const shelterUnderMat = lambert(0xa0c9bd);
  const benchMat = lambert(0xc9ad88);
  function buildShelter(platformPoly) {
    const coords = points(platformPoly);
    const xs = coords.map((p) => p[0]);
    const ys = coords.map((p) => p[1]);
    const xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys);
    const cx = (xmin + xmax) / 2, cy = (ymin + ymax) / 2;
    const horizontal = (xmax - xmin) >= (ymax - ymin);
    const prefix = platformPoly.id.replace(/_platform$/, "");
    const bayElement = stops.getElementById(prefix + "_bay");
    const bayPts = bayElement ? points(bayElement) : coords;
    const bayCx = bayPts.reduce((sum, p) => sum + p[0], 0) / bayPts.length;
    const bayCy = bayPts.reduce((sum, p) => sum + p[1], 0) / bayPts.length;
    const frontSign = horizontal ? (Math.sign(bayCy - cy) || 1) : (Math.sign(bayCx - cx) || 1);
    const length = horizontal ? xmax - xmin : ymax - ymin;
    const longLen = Math.min(length - 1.0, 11.8);
    const roofWidth = longLen + 1.2;
    const roofDepth = 3.05;
    const roofY = 3.16;
    const group = new T.Group();
    busStops.add(group);
    addBox(cx, cy, horizontal ? longLen + 0.3 : 1.55, horizontal ? 1.55 : longLen + 0.3, 0.045, 0.165, 0xadbdb4, group, false, true);
    if (horizontal) {
      addBox(cx, cy, roofWidth, roofDepth, 0.19, roofY, shelterRoofMat, group, true, true);
      addBox(cx, cy, roofWidth - 0.18, roofDepth - 0.16, 0.045, roofY - 0.045, shelterUnderMat, group, false, true);
      for (const sx of [-longLen / 2 + 0.45, 0, longLen / 2 - 0.45]) {
        for (const sy of [-0.9, 0.9]) addBox(cx + sx, cy + sy, 0.1, 0.1, roofY - 0.18, 0.2, shelterFrameMat, group, true, true);
        addBox(cx + sx, cy - frontSign * 1.31, 0.075, 0.075, 2.56, 0.2, shelterFrameMat, group, true, true);
      }
      addBox(cx, cy - frontSign * 1.31, longLen - 0.9, 0.06, 1.75, 0.76, glassMat, group, false, true);
      addBox(cx, cy - frontSign * 1.32, longLen - 0.8, 0.065, 0.07, 2.5, shelterFrameMat, group, true, true);
      addBox(cx, cy + frontSign * 0.76, longLen * 0.56, 0.42, 0.11, 0.63, benchMat, group, true, true);
      for (const sx of [-longLen * 0.2, longLen * 0.2]) addBox(cx + sx, cy + frontSign * 0.76, 0.16, 0.32, 0.42, 0.21, shelterFrameMat, group, true, true);
      addBox(cx + longLen / 2 + 0.16, cy + frontSign * 0.76, 0.08, 0.08, 2.72, 0.2, shelterFrameMat, group, true, true);
      addBox(cx + longLen / 2 + 0.16, cy + frontSign * 0.76, 0.48, 0.08, 0.55, 2.38, 0xe8efe8, group, true, true);
      addBox(cx + longLen / 2 + 0.16, cy + frontSign * 0.76, 0.22, 0.085, 0.32, 2.49, 0x2b9781, group, true, true);
    } else {
      addBox(cx, cy, roofDepth, roofWidth, 0.19, roofY, shelterRoofMat, group, true, true);
      addBox(cx, cy, roofDepth - 0.16, roofWidth - 0.18, 0.045, roofY - 0.045, shelterUnderMat, group, false, true);
      for (const sy of [-longLen / 2 + 0.45, 0, longLen / 2 - 0.45]) {
        for (const sx of [-0.9, 0.9]) addBox(cx + sx, cy + sy, 0.1, 0.1, roofY - 0.18, 0.2, shelterFrameMat, group, true, true);
        addBox(cx - frontSign * 1.31, cy + sy, 0.075, 0.075, 2.56, 0.2, shelterFrameMat, group, true, true);
      }
      addBox(cx - frontSign * 1.31, cy, 0.06, longLen - 0.9, 1.75, 0.76, glassMat, group, false, true);
      addBox(cx - frontSign * 1.32, cy, 0.065, longLen - 0.8, 0.07, 2.5, shelterFrameMat, group, true, true);
      addBox(cx + frontSign * 0.76, cy, 0.42, longLen * 0.56, 0.11, 0.63, benchMat, group, true, true);
      for (const sy of [-longLen * 0.2, longLen * 0.2]) addBox(cx + frontSign * 0.76, cy + sy, 0.32, 0.16, 0.42, 0.21, shelterFrameMat, group, true, true);
      addBox(cx + frontSign * 0.76, cy + longLen / 2 + 0.16, 0.08, 0.08, 2.72, 0.2, shelterFrameMat, group, true, true);
      addBox(cx + frontSign * 0.76, cy + longLen / 2 + 0.16, 0.08, 0.48, 0.55, 2.38, 0xe8efe8, group, true, true);
      addBox(cx + frontSign * 0.76, cy + longLen / 2 + 0.16, 0.085, 0.22, 0.32, 2.49, 0x2b9781, group, true, true);
    }
  }
  for (const platform of stops.querySelectorAll('[type="platform"]')) buildShelter(platform);

  // ----------------------------------------------------------------
  // 慢行带与单车标识
  // ----------------------------------------------------------------
  const slowGreen = 0x75b29d;
  const slowStrips = [
    { x1: -108, y1: -20.42, x2: -28.2, y2: -18.59 },
    { x1: -108, y1: 16.4, x2: -32.6, y2: 21.2 },
    { x1: -16.94, y1: 40, x2: -15.06, y2: 108 },
    { x1: 18.6, y1: -108, x2: 20.44, y2: -31.8 },
    { x1: 31.4, y1: 25.58, x2: 108, y2: 27.44 },
    { x1: 31.4, y1: -15.98, x2: 108, y2: -12.56 },
  ];
  for (const s of slowStrips) addFlatRect(s.x1, s.y1, s.x2, s.y2, slowGreen, 0.014, slowGroup);

  const bikeTex = makeCanvasTexture((g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = "rgba(248,252,243,.9)";
    g.fillStyle = "rgba(248,252,243,.9)";
    g.lineWidth = 10;
    g.lineCap = "round"; g.lineJoin = "round";
    g.beginPath(); g.moveTo(w / 2, 22); g.lineTo(w / 2 + 27, 63); g.lineTo(w / 2 + 8, 63); g.lineTo(w / 2 + 8, 94); g.lineTo(w / 2 - 8, 94); g.lineTo(w / 2 - 8, 63); g.lineTo(w / 2 - 27, 63); g.closePath(); g.fill();
    g.beginPath(); g.arc(64, 355, 38, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(192, 355, 38, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(64, 355); g.lineTo(108, 280); g.lineTo(170, 280); g.lineTo(192, 355); g.lineTo(132, 355); g.lineTo(108, 280); g.moveTo(170, 280); g.lineTo(150, 245); g.moveTo(135, 245); g.lineTo(168, 245); g.lineTo(108, 280); g.moveTo(108, 280); g.lineTo(96, 236); g.moveTo(75, 236); g.lineTo(105, 236); g.stroke();
  }, 256, 512);
  const bikeMat = new T.MeshBasicMaterial({ map: bikeTex, transparent: true, depthWrite: false, toneMapped: false });
  function addBikeGlyph(px, py, direction) {
    const geo = new T.PlaneGeometry(0.95, 1.9);
    geo.rotateX(-Math.PI / 2);
    const mesh = addMesh(geo, bikeMat, slowGroup, { cast: false, receive: false });
    const directionMap = { north: [0, 1], east: [1, 0], south: [0, -1], west: [-1, 0] };
    const [dx, dy] = directionMap[direction];
    mesh.rotation.y = Math.atan2(-dx, dy);
    mesh.position.set(px, 0.031, -py);
    mesh.renderOrder = 2;
  }
  addBikeGlyph(-55, -19.5, "east"); addBikeGlyph(-91, -19.5, "east");
  addBikeGlyph(-55, 18.8, "west"); addBikeGlyph(-91, 18.8, "west");
  addBikeGlyph(-16, 57, "south"); addBikeGlyph(-16, 88, "south");
  addBikeGlyph(19.5, -55, "north"); addBikeGlyph(19.5, -91, "north");
  addBikeGlyph(58, 26.5, "west"); addBikeGlyph(94, 26.5, "west");
  addBikeGlyph(58, -14.3, "east"); addBikeGlyph(94, -14.3, "east");

  // ----------------------------------------------------------------
  // 四方向信号灯门架
  // ----------------------------------------------------------------
  const signalMats = {};
  for (const app of APPROACHES) {
    signalMats[app] = {};
    for (const colorName of ["red", "yellow", "green"]) {
      signalMats[app][colorName] = new T.MeshLambertMaterial({
        color: SIGNAL_COLORS[colorName].dim,
        emissive: SIGNAL_COLORS[colorName].dim,
        emissiveIntensity: 0.1,
      });
    }
  }
  const signalFrameMat = lambert(0x203135);
  const signalPoleMat = lambert(0xe0e7e0);
  const signalLampGeo = new T.SphereGeometry(0.2, 14, 10);
  const signalHeadGeo = new T.BoxGeometry(2.22, 0.64, 0.1);
  const signalHaloTexture = makeCanvasTexture((g, w, h) => {
    g.clearRect(0, 0, w, h);
    const grad = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.2, "rgba(255,255,255,.9)");
    grad.addColorStop(0.52, "rgba(255,255,255,.32)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  }, 128, 128);
  const signalHaloMats = {};
  for (const app of APPROACHES) {
    signalHaloMats[app] = new T.SpriteMaterial({
      map: signalHaloTexture, color: 0xe46453, transparent: true, opacity: 0.8,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
  }
  function addSignalHead(px, py, rowAlongZ, app) {
    const group = new T.Group();
    group.position.set(px, 5.71, -py);
    if (rowAlongZ) group.rotation.y = -Math.PI / 2;
    signalGroup.add(group);
    addMesh(signalHeadGeo, signalFrameMat, group, { cast: true, receive: true });
    ["red", "yellow", "green"].forEach((colorName, i) => {
      const lamp = addMesh(signalLampGeo, signalMats[app][colorName], group, { cast: false, receive: false });
      lamp.position.set(-0.68 + i * 0.68, 0, 0);
    });
    const halo = new T.Sprite(signalHaloMats[app]);
    halo.position.set(0, 0.06, 0);
    halo.scale.set(2.35, 2.35, 1);
    halo.renderOrder = 4;
    group.add(halo);
    localBox(group, 2.32, 0.055, 0.24, 0, 0.32, 0, signalFrameMat, true, true);
  }
  const gantryDefs = {
    W: { pole: [-30.4, -28.0], end: [-30.4, -1.15], heads: [[-30.4, -20.0], [-30.4, -10.0]], rowAlongZ: true },
    E: { pole: [32.3, 34.3], end: [32.3, 1.2], heads: [[32.3, 21.0], [32.3, 9.0]], rowAlongZ: true },
    N: { pole: [-24.7, 39.2], end: [-0.9, 39.2], heads: [[-18.2, 39.2], [-8.4, 39.2]], rowAlongZ: false },
    S: { pole: [28.5, -32.6], end: [1.3, -32.6], heads: [[21.7, -32.6], [11.0, -32.6]], rowAlongZ: false },
  };
  for (const app of APPROACHES) {
    const def = gantryDefs[app];
    const [px, py] = def.pole;
    const pole = addMesh(new T.CylinderGeometry(0.155, 0.2, 6.35, 10), signalPoleMat, signalGroup, { cast: true, receive: true });
    pole.position.set(px, 0.16 + 6.35 / 2, -py);
    const baseMesh = addMesh(new T.CylinderGeometry(0.3, 0.37, 0.38, 10), signalPoleMat, signalGroup, { cast: true, receive: true });
    baseMesh.position.set(px, 0.16 + 0.17, -py);
    beamPlan(def.pole[0], def.pole[1], def.end[0], def.end[1], 6.34, 0.16, signalPoleMat, signalGroup);
    const mx = (def.pole[0] + def.end[0]) / 2;
    const my = (def.pole[1] + def.end[1]) / 2;
    beamPlan(def.pole[0], def.pole[1], (def.pole[0] + mx) / 2, (def.pole[1] + my) / 2, 6.3, 0.07, signalPoleMat, signalGroup).position.y = 6.58;
    for (const [hx, hy] of def.heads) {
      const hanger = addMesh(new T.BoxGeometry(0.06, 0.36, 0.06), signalPoleMat, signalGroup, { cast: true, receive: true });
      hanger.position.set(hx, 6.1, -hy);
      addSignalHead(hx, hy, def.rowAlongZ, app);
    }
  }

  // ----------------------------------------------------------------
  // 动态轨迹尾迹 & 单车聚焦高亮环
  // ----------------------------------------------------------------
  const MAX_AMBIENT_SEGMENTS = 4800;
  const ambientPos = new Float32Array(MAX_AMBIENT_SEGMENTS * 6);
  const ambientCol = new Float32Array(MAX_AMBIENT_SEGMENTS * 6);
  const ambientGeo = new T.BufferGeometry();
  ambientGeo.setAttribute("position", new T.BufferAttribute(ambientPos, 3).setUsage(T.DynamicDrawUsage));
  ambientGeo.setAttribute("color", new T.BufferAttribute(ambientCol, 3).setUsage(T.DynamicDrawUsage));
  ambientGeo.setDrawRange(0, 0);
  const ambientMat = new T.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    toneMapped: false,
  });
  const ambientTrails = new T.LineSegments(ambientGeo, ambientMat);
  ambientTrails.frustumCulled = false;
  ambientTrails.renderOrder = 3;
  trailGroup.add(ambientTrails);

  const MAX_FOCUS_PTS = 1200;
  const focusPos = new Float32Array(MAX_FOCUS_PTS * 3);
  const focusCol = new Float32Array(MAX_FOCUS_PTS * 3);
  const focusGeo = new T.BufferGeometry();
  focusGeo.setAttribute("position", new T.BufferAttribute(focusPos, 3).setUsage(T.DynamicDrawUsage));
  focusGeo.setAttribute("color", new T.BufferAttribute(focusCol, 3).setUsage(T.DynamicDrawUsage));
  focusGeo.setDrawRange(0, 0);
  const focusMat = new T.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    toneMapped: false,
  });
  const focusTrail = new T.Line(focusGeo, focusMat);
  focusTrail.frustumCulled = false;
  focusTrail.renderOrder = 5;
  trailGroup.add(focusTrail);

  // 单车高亮瞄准环（悬停：亮青色；锁定：琥珀金色）
  const ringGeo = new T.RingGeometry(2.15, 2.75, 36);
  ringGeo.rotateX(-Math.PI / 2);
  const hoverRingMat = new T.MeshBasicMaterial({ color: 0x36d4b0, transparent: true, opacity: 0.88, depthWrite: false, toneMapped: false });
  const hoverRing = new T.Mesh(ringGeo, hoverRingMat);
  hoverRing.visible = false;
  hoverRing.renderOrder = 6;
  trailGroup.add(hoverRing);

  const lockRingMat = new T.MeshBasicMaterial({ color: 0xf4b642, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false });
  const lockRing = new T.Mesh(ringGeo, lockRingMat);
  lockRing.visible = false;
  lockRing.renderOrder = 6;
  trailGroup.add(lockRing);

  // 碰撞冲击标记环（最多同时呈现 6 处碰撞接触点）
  const impactGeo = new T.RingGeometry(0.55, 1.0, 28);
  impactGeo.rotateX(-Math.PI / 2);
  const impactRings = [];
  for (let i = 0; i < 6; i++) {
    const mat = new T.MeshBasicMaterial({ color: 0xff6b4a, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    const ring = new T.Mesh(impactGeo, mat);
    ring.visible = false;
    ring.renderOrder = 7;
    trailGroup.add(ring);
    impactRings.push(ring);
  }

  // ----------------------------------------------------------------
  // 相机状态与控制
  // ----------------------------------------------------------------
  const cam = {
    tx: VIEW_DEFS[initialView].target[0],
    tz: -VIEW_DEFS[initialView].target[1],
    span: VIEW_DEFS[initialView].span,
    yaw: VIEW_DEFS[initialView].yaw,
    tilt: VIEW_DEFS[initialView].tilt,
  };
  let goal = Object.assign({}, cam);
  let cameraTweening = false;
  let currentViewName = initialView;
  let viewportW = 1;
  let viewportH = 1;
  const compassNeedle = options.compassNeedle;

  function updateCamera() {
    const aspect = viewportW / Math.max(1, viewportH);
    const compositionScale = currentViewName === "top" ? 1 : (aspect > 1.55 ? Math.min(1.28, aspect / 1.55) : 1);
    const half = cam.span / (2 * compositionScale);
    camera.left = -half * Math.max(1, aspect);
    camera.right = -camera.left;
    camera.top = half / Math.min(1, aspect);
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    const target = new T.Vector3(cam.tx, 0.2, cam.tz);
    camera.position.setFromSphericalCoords(520, Math.PI / 2 - cam.tilt, cam.yaw).add(target);
    camera.up.set(-Math.sin(cam.yaw) * Math.sin(cam.tilt), Math.cos(cam.tilt), -Math.cos(cam.yaw) * Math.sin(cam.tilt));
    camera.lookAt(target);
    // 切换视角后，车辆投影和鼠标拾取可能先于下一帧绘制。
    camera.updateMatrixWorld();
    if (compassNeedle) compassNeedle.style.transform = "rotate(" + cam.yaw + "rad)";
  }

  function resize() {
    viewportW = Math.max(1, viewport.clientWidth);
    viewportH = Math.max(1, viewport.clientHeight);
    renderer.setSize(viewportW, viewportH, false);
    updateCamera();
  }

  function cancelCameraTween() {
    goal = Object.assign({}, cam);
    cameraTweening = false;
  }

  function stepCamera(dt) {
    if (!cameraTweening) return;
    const k = 1 - Math.exp(-Math.min(dt, 0.08) * 8.5);
    let dyaw = goal.yaw - cam.yaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    cam.tx += (goal.tx - cam.tx) * k;
    cam.tz += (goal.tz - cam.tz) * k;
    cam.span += (goal.span - cam.span) * k;
    cam.yaw += dyaw * k;
    cam.tilt += (goal.tilt - cam.tilt) * k;
    if (
      Math.abs(goal.tx - cam.tx) < 0.03 &&
      Math.abs(goal.tz - cam.tz) < 0.03 &&
      Math.abs(goal.span - cam.span) < 0.1 &&
      Math.abs(dyaw) < 0.001 &&
      Math.abs(goal.tilt - cam.tilt) < 0.001
    ) {
      Object.assign(cam, goal);
      cameraTweening = false;
    }
  }

  function selectView(name) {
    const def = VIEW_DEFS[name];
    if (!def) return;
    currentViewName = name;
    goal = { tx: def.target[0], tz: -def.target[1], span: def.span, yaw: def.yaw, tilt: def.tilt };
    cameraTweening = true;
  }

  function instantView(name) {
    const def = VIEW_DEFS[name] || VIEW_DEFS.bird;
    currentViewName = VIEW_DEFS[name] ? name : "bird";
    cam.tx = def.target[0];
    cam.tz = -def.target[1];
    cam.span = def.span;
    cam.yaw = def.yaw;
    cam.tilt = def.tilt;
    goal = Object.assign({}, cam);
    cameraTweening = false;
    updateCamera();
  }

  function zoomBy(factor) {
    cancelCameraTween();
    cam.span = clamp(cam.span * factor, 58, 430);
    goal = Object.assign({}, cam);
    updateCamera();
  }

  const raycaster = new T.Raycaster();
  const groundPlane = new T.Plane(new T.Vector3(0, 1, 0), 0);
  const vehicleMidPlane = new T.Plane(new T.Vector3(0, 1, 0), -0.9);
  const ndcVec = new T.Vector2();

  function planeAt(clientX, clientY, plane) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    ndcVec.set(((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    raycaster.setFromCamera(ndcVec, camera);
    const hit = new T.Vector3();
    return raycaster.ray.intersectPlane(plane, hit) ? hit : null;
  }

  function groundAt(clientX, clientY) {
    return planeAt(clientX, clientY, groundPlane);
  }

  // ----------------------------------------------------------------
  // 四轮车辆 InstancedMesh 渲染池
  // ----------------------------------------------------------------
  const ZERO_MATRIX = new T.Matrix4().makeScale(0, 0, 0);
  const vehicleDummy = new T.Object3D();
  const vehicleColor = new T.Color();
  const vehicleRoleMats = {
    paint: new T.MeshLambertMaterial({ color: 0xffffff }),
    cream: lambert(0xe9e2d0),
    glass: new T.MeshLambertMaterial({ color: 0x213b43 }),
    dark: new T.MeshLambertMaterial({ color: 0x1b282c }),
    shadow: new T.MeshBasicMaterial({ color: 0x173a38, transparent: true, opacity: 0.2, depthWrite: false, toneMapped: false }),
  };

  const schemeVisuals = new Map();
  let activeVisual = null;
  let activeModel = null;
  let visibleSamples = []; // 当前帧 R2 沙盘内可见车辆样本缓存（供 OBB 悬停/点击拾取）
  const scratchSample = {};
  let vehiclesVisible = true;
  let hoveredVehicleId = null;
  let lockedVehicleId = null;

  function buildSchemeVisual(model) {
    const layer = new T.Group();
    layer.name = model.name + " · 四轮车辆";
    vehicleRoot.add(layer);
    const buckets = [];
    for (let typeCode = 0; typeCode < Parser.FOUR_WHEEL_TYPES.length; typeCode++) {
      const list = model.byType[typeCode] || [];
      const meshes = [];
      const flatFlags = [];
      for (const part of VEHICLE_SPECS[typeCode] || VEHICLE_SPECS[0]) {
        let geometry;
        if (part.plane) {
          geometry = new T.PlaneGeometry(part.w, part.d);
          geometry.rotateX(-Math.PI / 2);
          geometry.translate(part.x || 0, part.y || 0, part.z || 0);
        } else {
          geometry = new T.BoxGeometry(part.w, part.h, part.d);
          geometry.translate(part.x || 0, part.y || 0, part.z || 0);
        }
        const mesh = new T.InstancedMesh(geometry, vehicleRoleMats[part.role] || vehicleRoleMats.paint, Math.max(1, list.length));
        mesh.count = list.length;
        mesh.frustumCulled = false;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
        if (part.role === "shadow") mesh.renderOrder = 1;
        if (part.role === "paint") {
          for (let i = 0; i < list.length; i++) {
            vehicleColor.setHex(colorForVehicle(typeCode, list[i].id, i));
            mesh.setColorAt(i, vehicleColor);
          }
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
        layer.add(mesh);
        meshes.push(mesh);
        flatFlags.push(!!part.plane); // 贴地影子不参与车身侧倾/俯仰
      }
      buckets[typeCode] = { list, meshes, flatFlags };
    }
    return { model, layer, buckets };
  }

  function setActiveSchemeModel(model) {
    if (activeVisual) activeVisual.layer.visible = false;
    activeModel = model;
    let vis = schemeVisuals.get(model.id);
    if (!vis || vis.model !== model) {
      if (vis) vehicleRoot.remove(vis.layer);
      vis = buildSchemeVisual(model);
      schemeVisuals.set(model.id, vis);
    }
    activeVisual = vis;
    activeVisual.layer.visible = vehiclesVisible;
    trailGroup.visible = vehiclesVisible;
    visibleSamples = [];
    ambientGeo.setDrawRange(0, 0);
    focusGeo.setDrawRange(0, 0);
    hoverRing.visible = false;
    lockRing.visible = false;
  }

  const flatMat = new T.Matrix4();
  const bodyMat = new T.Matrix4();
  const pivotShiftMat = new T.Matrix4();

  // 阴影随车头方向贴地旋转，车身绕底盘中心侧倾和俯仰。
  function composeVehicleMatrix(sample, scale, jolt) {
    const angRad = (sample.angle * Math.PI) / 180;
    const yaw = Math.PI - angRad;
    vehicleDummy.position.set(sample.x, 0.03, -sample.y);
    vehicleDummy.scale.set(scale, scale, scale);
    vehicleDummy.rotation.set(0, yaw, 0);
    vehicleDummy.updateMatrix();
    flatMat.copy(vehicleDummy.matrix);

    const att = VEHICLE_ATTITUDE[sample.typeCode] || VEHICLE_ATTITUDE[0];
    const latAcc = sample.speed * ((sample.yawRate * Math.PI) / 180);
    let rollDeg = clamp(-att.rollGain * latAcc, -att.rollMax, att.rollMax);
    let pitchDeg = clamp(-att.pitchGain * sample.accel, -att.pitchMax, att.pitchMax);
    if (jolt) {
      rollDeg = clamp(rollDeg + jolt.roll, -att.rollMax - 3, att.rollMax + 3);
      pitchDeg = clamp(pitchDeg + jolt.pitch, -att.pitchMax - 2, att.pitchMax + 2);
    }
    const rollRad = (rollDeg * Math.PI) / 180;
    const pitchRad = (pitchDeg * Math.PI) / 180;
    const dim = Parser.TYPE_DIMENSIONS[sample.typeCode];
    const centerOff = dim.centerOffset;
    const cx = sample.x + (sample.centerX - sample.x) * scale;
    const cy = sample.y + (sample.centerY - sample.y) * scale;
    const yLift = (Math.abs(Math.sin(rollRad)) * dim.halfW * 0.45 + Math.abs(Math.sin(pitchRad)) * centerOff * 0.22) * scale;

    vehicleDummy.position.set(cx, 0.03 + yLift, -cy);
    vehicleDummy.rotation.set(pitchRad, yaw, rollRad, "YXZ");
    vehicleDummy.updateMatrix();
    pivotShiftMat.makeTranslation(0, 0, centerOff);
    bodyMat.multiplyMatrices(vehicleDummy.matrix, pivotShiftMat);
  }

  /** 两车车身 OBB 净距（负值表示重叠）与分离法向（由 A 指向 B） */
  function obbGap(ax, ay, arad, ahl, ahw, bx, by, brad, bhl, bhw) {
    const dx = bx - ax;
    const dy = by - ay;
    const sinA = Math.sin(arad);
    const cosA = Math.cos(arad);
    const sinB = Math.sin(brad);
    const cosB = Math.cos(brad);
    let best = -Infinity;
    let nx = 0;
    let ny = 0;
    for (let k = 0; k < 4; k++) {
      const ux = k === 0 ? sinA : k === 1 ? cosA : k === 2 ? sinB : cosB;
      const uy = k === 0 ? cosA : k === 1 ? -sinA : k === 2 ? cosB : -sinB;
      const ra = ahl * Math.abs(sinA * ux + cosA * uy) + ahw * Math.abs(cosA * ux - sinA * uy);
      const rb = bhl * Math.abs(sinB * ux + cosB * uy) + bhw * Math.abs(cosB * ux - sinB * uy);
      const proj = dx * ux + dy * uy;
      const gap = Math.abs(proj) - (ra + rb);
      if (gap > best) {
        best = gap;
        const sg = proj >= 0 ? 1 : -1;
        nx = ux * sg;
        ny = uy * sg;
      }
    }
    return { gap: best, nx, ny };
  }

  /**
   * 分离插值时发生重叠的可见车体。仅调整这一帧的副本，不改动轨迹和统计。
   */
  function resolveSubSecondPenetration(samples) {
    const touched = new Set();
    const cell = 14;
    for (let iter = 0; iter < 3; iter++) {
      const grid = new Map();
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const dim = Parser.TYPE_DIMENSIONS[s.typeCode] || Parser.TYPE_DIMENSIONS[0];
        const rad = (s.angle * Math.PI) / 180;
        s._hl = dim.halfL;
        s._hw = dim.halfW;
        s._rad = rad;
        s._cx = s.x - dim.halfL * Math.sin(rad);
        s._cy = s.y - dim.halfL * Math.cos(rad);
        const key = Math.floor(s._cx / cell) + "|" + Math.floor(s._cy / cell);
        let arr = grid.get(key);
        if (!arr) {
          arr = [];
          grid.set(key, arr);
        }
        arr.push(s);
      }
      let changed = false;
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const gx = Math.floor(s._cx / cell);
        const gy = Math.floor(s._cy / cell);
        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            const arr = grid.get((gx + ox) + "|" + (gy + oy));
            if (!arr) continue;
            for (let k = 0; k < arr.length; k++) {
              const o = arr[k];
              if (o.idx <= s.idx) continue;
              const r = obbGap(s._cx, s._cy, s._rad, s._hl, s._hw, o._cx, o._cy, o._rad, o._hl, o._hw);
              if (r.gap >= -1e-4) continue;
              const d = (-r.gap + 1e-3) * 0.5;
              s.x -= r.nx * d;
              s.y -= r.ny * d;
              o.x += r.nx * d;
              o.y += r.ny * d;
              s._cx -= r.nx * d;
              s._cy -= r.ny * d;
              o._cx += r.nx * d;
              o._cy += r.ny * d;
              changed = true;
              touched.add(s);
              touched.add(o);
            }
          }
        }
      }
      if (!changed) break;
    }
    for (const s of touched) {
      const off = Parser.TYPE_DIMENSIONS[s.typeCode].centerOffset;
      s.centerX = s.x - off * Math.sin(s._rad);
      s.centerY = s.y - off * Math.cos(s._rad);
    }
  }

  function speedColorRgb(speedMs) {
    // 0 m/s -> 暖珊瑚 (#e8785a), 7 m/s -> 琥珀金 (#e8bd58), 14 m/s -> 亮青碧 (#38caa0)
    const r = clamp(speedMs / 13.89, 0, 1);
    if (r < 0.5) {
      const k = r * 2;
      return [0.91 + (0.91 - 0.91) * k, 0.47 + (0.74 - 0.47) * k, 0.35 + (0.35 - 0.35) * k];
    }
    const k = (r - 0.5) * 2;
    return [0.91 + (0.22 - 0.91) * k, 0.74 + (0.79 - 0.74) * k, 0.35 + (0.63 - 0.35) * k];
  }

  function updateVehiclesAndTrails(time, pulsePhase) {
    if (!activeVisual || !activeModel) {
      return { activeAll: 0, activeCore: 0, avgSpeedKmh: 0, avgAccel: 0, avgGap: null, halting: 0 };
    }
    const model = activeModel;
    const coreFadeStart = model.coreBound; // 108.5
    const coreFadeEnd = model.coreBound + 5.5; // 114.0（完全落在 232m 底板 116m 内）

    let activeAll = 0;
    let activeCore = 0;
    let speedSum = 0;
    let accelSum = 0;
    let gapSum = 0;
    let gapCount = 0;
    let haltingCount = 0;
    let ambSegCount = 0;

    const nextVisible = [];
    let hoveredSample = null;
    let lockedSample = null;

    // 碰撞冲击：事件发生后 1.4 s 内对涉事车辆施加衰减姿态抖动（物理碰撞反馈）
    const joltById = new Map();
    const collisions = model.collisions || [];
    for (let c = 0; c < collisions.length; c++) {
      const ev = collisions[c];
      const dtEv = time - ev[0];
      if (dtEv < -0.05 || dtEv > 1.4) continue;
      const decay = Math.exp(-3.2 * Math.max(0, dtEv));
      const osc = Math.sin(Math.max(0, dtEv) * 26);
      for (let side = 1; side <= 2; side++) {
        const cur = joltById.get(ev[side]) || { roll: 0, pitch: 0 };
        cur.roll += -4.5 * decay * osc;
        cur.pitch += 2.2 * decay * Math.abs(osc);
        joltById.set(ev[side], cur);
      }
    }

    for (let tc = 0; tc < activeVisual.buckets.length; tc++) {
      const bucket = activeVisual.buckets[tc];
      if (!bucket) continue;
      for (let i = 0; i < bucket.list.length; i++) {
        const veh = bucket.list[i];
        const s = Parser.sampleVehicle(model, veh, time, scratchSample);

        if (s) {
          activeAll++;
          speedSum += s.speed;
          accelSum += s.accel;
          if (s.speed < 0.5) haltingCount++;
          if (s.leaderGap !== null) {
            gapSum += s.leaderGap;
            gapCount++;
          }

          const maxCoord = Math.max(Math.abs(s.x), Math.abs(s.y));
          if (maxCoord <= coreFadeEnd) {
            const scale = maxCoord <= coreFadeStart
              ? 1
              : clamp(1 - (maxCoord - coreFadeStart) / (coreFadeEnd - coreFadeStart), 0, 1);
            if (scale > 0.02) {
              if (maxCoord <= coreFadeStart) activeCore++;
              const copy = { ...s, scale };
              nextVisible.push(copy);
              if (veh.id === hoveredVehicleId) hoveredSample = copy;
              if (veh.id === lockedVehicleId) lockedSample = copy;

              // 渲染柔和动态短尾迹（最近 8 s，仅核心区运动车辆）
              if (vehiclesVisible && s.speed > 0.6 && ambSegCount < MAX_AMBIENT_SEGMENTS - 10) {
                const trail = Parser.sampleVehicleTrail(model, veh, time, 8);
                const rgb = speedColorRgb(s.speed);
                for (let k = 1; k < trail.length && ambSegCount < MAX_AMBIENT_SEGMENTS; k++) {
                  const p0 = trail[k - 1];
                  const p1 = trail[k];
                  if (Math.max(Math.abs(p0[0]), Math.abs(p0[1]), Math.abs(p1[0]), Math.abs(p1[1])) > coreFadeStart) continue;
                  const fade0 = (k - 1) / trail.length;
                  const fade1 = k / trail.length;
                  const o = ambSegCount * 6;
                  ambientPos[o] = p0[0];
                  ambientPos[o + 1] = 0.07;
                  ambientPos[o + 2] = -p0[1];
                  ambientPos[o + 3] = p1[0];
                  ambientPos[o + 4] = 0.07;
                  ambientPos[o + 5] = -p1[1];
                  ambientCol[o] = rgb[0] * (0.35 + 0.65 * fade0);
                  ambientCol[o + 1] = rgb[1] * (0.35 + 0.65 * fade0);
                  ambientCol[o + 2] = rgb[2] * (0.35 + 0.65 * fade0);
                  ambientCol[o + 3] = rgb[0] * (0.35 + 0.65 * fade1);
                  ambientCol[o + 4] = rgb[1] * (0.35 + 0.65 * fade1);
                  ambientCol[o + 5] = rgb[2] * (0.35 + 0.65 * fade1);
                  ambSegCount++;
                }
              }
              continue;
            }
          }
        }
        for (const mesh of bucket.meshes) mesh.setMatrixAt(i, ZERO_MATRIX);
      }
    }

    // 在写入实例矩阵前处理帧间重叠，让车身、阴影、拾取和高亮共用同一位置。
    resolveSubSecondPenetration(nextVisible);
    visibleSamples = nextVisible;
    for (const s of visibleSamples) {
      const { meshes, flatFlags } = activeVisual.buckets[s.typeCode];
      const slot = model.vehicles[s.idx].slot;
      composeVehicleMatrix(s, s.scale, joltById.get(s.id));
      for (let m = 0; m < meshes.length; m++) {
        meshes[m].setMatrixAt(slot, flatFlags[m] ? flatMat : bodyMat);
      }
    }
    for (const bucket of activeVisual.buckets) {
      for (const mesh of bucket.meshes) mesh.instanceMatrix.needsUpdate = true;
    }

    // 碰撞接触点冲击标记环（事件发生后 1.6 s 内扩散并淡出）
    let ringIdx = 0;
    if (vehiclesVisible) {
      for (let c = 0; c < collisions.length && ringIdx < impactRings.length; c++) {
        const ev = collisions[c];
        const dtEv = time - ev[0];
        if (dtEv < 0 || dtEv > 1.6) continue;
        const ring = impactRings[ringIdx++];
        const p = dtEv / 1.6;
        const sc = 1.2 + p * 4.2;
        ring.position.set(ev[4], 0.14, -ev[5]);
        ring.scale.set(sc, 1, sc);
        ring.material.opacity = 0.85 * (1 - p) * (1 - p);
        ring.visible = true;
      }
    }
    for (let i = ringIdx; i < impactRings.length; i++) impactRings[i].visible = false;

    // 更新全路网柔和动态尾迹
    ambientGeo.attributes.position.needsUpdate = true;
    ambientGeo.attributes.color.needsUpdate = true;
    ambientGeo.setDrawRange(0, ambSegCount * 2);

    // 更新焦点车辆（优先锁定车，其次悬停车）完整动态轨迹带 & 高亮瞄准环
    const pulse = 1 + 0.08 * Math.sin((pulsePhase || 0) * 5.2);
    if (lockedSample && vehiclesVisible) {
      const dim = Parser.TYPE_DIMENSIONS[lockedSample.typeCode] || Parser.TYPE_DIMENSIONS[0];
      const ringScale = Math.max(1, dim.halfL / 2.2) * pulse;
      lockRing.position.set(lockedSample.centerX, 0.12, -lockedSample.centerY);
      lockRing.scale.set(ringScale, 1, ringScale);
      lockRing.visible = true;
    } else {
      lockRing.visible = false;
    }

    if (hoveredSample && hoveredSample.id !== lockedVehicleId && vehiclesVisible) {
      const dim = Parser.TYPE_DIMENSIONS[hoveredSample.typeCode] || Parser.TYPE_DIMENSIONS[0];
      const ringScale = Math.max(1, dim.halfL / 2.2) * pulse;
      hoverRing.position.set(hoveredSample.centerX, 0.11, -hoveredSample.centerY);
      hoverRing.scale.set(ringScale, 1, ringScale);
      hoverRing.visible = true;
    } else {
      hoverRing.visible = false;
    }

    const focusTargetId = lockedSample ? lockedSample.id : (hoveredSample ? hoveredSample.id : null);
    if (focusTargetId && vehiclesVisible) {
      const vObj = model.vehicleById.get(focusTargetId);
      const pts = Parser.sampleVehicleTrail(model, vObj, time, 0);
      let written = 0;
      const isLocked = focusTargetId === lockedVehicleId;
      for (let k = 0; k < pts.length && written < MAX_FOCUS_PTS; k++) {
        const p = pts[k];
        if (Math.max(Math.abs(p[0]), Math.abs(p[1])) > coreFadeStart) continue;
        const frac = pts.length > 1 ? k / (pts.length - 1) : 1;
        focusPos[written * 3] = p[0];
        focusPos[written * 3 + 1] = 0.22;
        focusPos[written * 3 + 2] = -p[1];
        if (isLocked) {
          focusCol[written * 3] = 0.25 + 0.72 * frac;
          focusCol[written * 3 + 1] = 0.85 - 0.12 * frac;
          focusCol[written * 3 + 2] = 0.72 - 0.45 * frac;
        } else {
          focusCol[written * 3] = 0.16 + 0.15 * frac;
          focusCol[written * 3 + 1] = 0.65 + 0.25 * frac;
          focusCol[written * 3 + 2] = 0.58 + 0.2 * frac;
        }
        written++;
      }
      focusGeo.attributes.position.needsUpdate = true;
      focusGeo.attributes.color.needsUpdate = true;
      focusGeo.setDrawRange(0, written);
    } else {
      focusGeo.setDrawRange(0, 0);
    }

    return {
      activeAll,
      activeCore,
      avgSpeedKmh: activeAll ? (speedSum / activeAll) * 3.6 : 0,
      avgAccel: activeAll ? accelSum / activeAll : 0,
      avgGap: gapCount ? gapSum / gapCount : null,
      halting: haltingCount,
      hoveredSample,
      lockedSample,
    };
  }

  /**
   * 基于屏幕指针坐标的精确四轮车辆 OBB 拾取
   */
  function pickVehicleAt(clientX, clientY) {
    if (!vehiclesVisible || !visibleSamples.length) return null;
    const pMid = planeAt(clientX, clientY, vehicleMidPlane) || groundAt(clientX, clientY);
    if (!pMid) return null;
    const px = pMid.x;
    const py = -pMid.z;

    let best = null;
    let bestScore = Infinity;
    const pad = 0.9; // 提升高视角下的悬停手感

    for (let i = 0; i < visibleSamples.length; i++) {
      const s = visibleSamples[i];
      const dx = px - s.centerX;
      const dy = py - s.centerY;
      const dist2 = dx * dx + dy * dy;
      if (dist2 > 81) continue; // 9m 快速剔除

      const dim = Parser.TYPE_DIMENSIONS[s.typeCode] || Parser.TYPE_DIMENSIONS[0];
      // SUMO angle: 0° = 北 (+y), 90° = 东 (+x)，前向向量 (sin a, cos a)，右向向量 (cos a, -sin a)
      const rad = (s.angle * Math.PI) / 180;
      const sinA = Math.sin(rad);
      const cosA = Math.cos(rad);
      const along = dx * sinA + dy * cosA;
      const across = dx * cosA - dy * sinA;

      if (Math.abs(along) <= dim.halfL + pad && Math.abs(across) <= dim.halfW + pad) {
        const normDist = Math.hypot(along / (dim.halfL + pad), across / (dim.halfW + pad));
        if (normDist < bestScore) {
          bestScore = normDist;
          best = s;
        }
      }
    }
    return best;
  }

  function updateSignals(signalInfo) {
    if (!signalInfo) return;
    for (const app of APPROACHES) {
      for (const colorName of ["red", "yellow", "green"]) {
        const mat = signalMats[app][colorName];
        const def = SIGNAL_COLORS[colorName];
        const active = signalInfo.lit[app] === colorName;
        mat.color.setHex(active ? def.on : def.dim);
        mat.emissive.setHex(active ? def.on : def.dim);
        mat.emissiveIntensity = active ? 1.25 : 0.08;
      }
      signalHaloMats[app].color.set(SIGNAL_COLORS[signalInfo.lit[app]].css);
    }
  }

  function setLayerVisibility(layerName, visible) {
    const flag = !!visible;
    if (layerName === "vehicles") {
      vehiclesVisible = flag;
      if (activeVisual) activeVisual.layer.visible = flag;
      trailGroup.visible = flag;
    } else if (layerName === "greenery") {
      greenery.visible = flag;
    } else if (layerName === "busStops") {
      busStops.visible = flag;
    } else if (layerName === "signals") {
      signalGroup.visible = flag;
    } else if (layerName === "markings") {
      paint.visible = flag;
    } else if (layerName === "slow") {
      slowGroup.visible = flag;
    }
    renderer.shadowMap.needsUpdate = true;
  }

  function getLayerVisibility() {
    return {
      greenery: greenery.visible,
      busStops: busStops.visible,
      signals: signalGroup.visible,
      markings: paint.visible,
      slow: slowGroup.visible,
      vehicles: vehiclesVisible,
    };
  }

  function project(planX, planY, heightY) {
    const p = new T.Vector3(planX, heightY === undefined ? 0 : heightY, -planY).project(camera);
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + ((p.x + 1) * rect.width) / 2,
      y: rect.top + ((1 - p.y) * rect.height) / 2,
    };
  }

  function renderFrame() {
    renderer.render(scene, camera);
  }

  return {
    scene,
    renderer,
    canvas,
    camera,
    cam,
    VIEW_ORDER,
    VIEW_DEFS,
    SIGNAL_COLORS,
    resize,
    updateCamera,
    stepCamera,
    cancelCameraTween,
    selectView,
    instantView,
    zoomBy,
    groundAt,
    setActiveSchemeModel,
    updateVehiclesAndTrails,
    pickVehicleAt,
    updateSignals,
    setLayerVisibility,
    getLayerVisibility,
    setHoveredVehicle(id) { hoveredVehicleId = id || null; },
    setLockedVehicle(id) { lockedVehicleId = id || null; },
    getLockedVehicle() { return lockedVehicleId; },
    getVisibleSamples() { return visibleSamples; },
    project,
    renderFrame,
    dispose() {
      const resources = new Set();
      scene.traverse((node) => {
        if (node.isInstancedMesh || node.isLight) resources.add(node);
        if (node.geometry) resources.add(node.geometry);
        for (const mat of [node.material].flat()) {
          if (!mat) continue;
          resources.add(mat);
          for (const value of Object.values(mat)) {
            if (value?.isTexture) resources.add(value);
          }
        }
      });
      resources.forEach((resource) => resource.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
    getRenderInfo() {
      return {
        width: viewportW,
        height: viewportH,
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        trees: treeCount,
        camera: { span: cam.span, yaw: cam.yaw, tilt: cam.tilt, tx: cam.tx, tz: cam.tz, tweening: cameraTweening },
      };
    },
    syncGoal() {
      goal = Object.assign({}, cam);
    },
  };
}

/**
 * 嵌入式高 DPI Canvas 2D 多维度实时曲线渲染器
 */
function createMetricsChart(canvasEl) {
  const ctx = canvasEl.getContext("2d");

  const NETWORK_DIMS = {
    speed: { label: "平均车速", unit: "km/h", color: "#5be3be", fill: "rgba(91,227,190,0.22)", minZero: true, field: "avgSpeedKmh" },
    accel: { label: "平均加速度", unit: "m/s²", color: "#8ed6ff", fill: "rgba(142,214,255,0.18)", zeroLine: true, field: "avgAccel" },
    gap: { label: "平均跟车距", unit: "m", color: "#f3c76b", fill: "rgba(243,199,107,0.20)", minZero: true, field: "avgGap" },
    active: { label: "在途车辆", unit: "辆", color: "#79efc9", fill: "rgba(121,239,201,0.22)", minZero: true, field: "activeAll", auxField: "activeCore" },
  };

  const VEHICLE_DIMS = {
    speed: { label: "单车车速", unit: "km/h", color: "#f7c75c", fill: "rgba(247,199,92,0.22)", minZero: true, field: "speedKmh" },
    accel: { label: "单车加速度", unit: "m/s²", color: "#8ed6ff", fill: "rgba(142,214,255,0.20)", zeroLine: true, field: "accel" },
    gap: { label: "单车跟车距", unit: "m", color: "#68e6be", fill: "rgba(104,230,190,0.20)", minZero: true, field: "leaderGap" },
    active: { label: "航向角度", unit: "°", color: "#d7b4ff", fill: "rgba(215,180,255,0.18)", minZero: true, fixedMax: 360, field: "angle" },
  };

  let currentDim = "speed";
  let hoverTime = null;
  let lastPlotMeta = null;

  function setDimension(dim) {
    if (NETWORK_DIMS[dim]) currentDim = dim;
  }

  function getDimension() {
    return currentDim;
  }

  function setHoverTime(t) {
    hoverTime = t === null || t === undefined ? null : t;
  }

  function draw(model, currentTime, vehicleSeries) {
    if (!canvasEl || !ctx || !model) return;
    const rect = canvasEl.getBoundingClientRect();
    const cssW = Math.max(120, Math.round(rect.width));
    const cssH = Math.max(64, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvasEl.width !== Math.round(cssW * dpr) || canvasEl.height !== Math.round(cssH * dpr)) {
      canvasEl.width = Math.round(cssW * dpr);
      canvasEl.height = Math.round(cssH * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    const padL = 30;
    const padR = 8;
    const padT = 8;
    const padB = 15;
    const plotW = Math.max(20, cssW - padL - padR);
    const plotH = Math.max(20, cssH - padT - padB);

    const isVehMode = !!vehicleSeries;
    const cfg = isVehMode ? (VEHICLE_DIMS[currentDim] || VEHICLE_DIMS.speed) : (NETWORK_DIMS[currentDim] || NETWORK_DIMS.speed);

    const tStart = isVehMode ? vehicleSeries.t0 : 0;
    const tEnd = isVehMode ? Math.max(vehicleSeries.t0 + 1, vehicleSeries.tEnd) : Math.max(1, model.duration);
    const tSpan = Math.max(1, tEnd - tStart);

    const values = isVehMode ? vehicleSeries[cfg.field] : (model.series ? model.series[cfg.field] : []);
    const auxValues = (!isVehMode && cfg.auxField && model.series) ? model.series[cfg.auxField] : null;
    const count = values ? values.length : 0;

    let yMin = cfg.minZero ? 0 : Infinity;
    let yMax = cfg.fixedMax !== undefined ? cfg.fixedMax : -Infinity;
    for (let i = 0; i < count; i++) {
      const v = values[i];
      if (v === null || v === undefined || !Number.isFinite(v)) continue;
      if (!cfg.minZero && v < yMin) yMin = v;
      if (cfg.fixedMax === undefined && v > yMax) yMax = v;
    }
    if (!Number.isFinite(yMin)) yMin = 0;
    if (!Number.isFinite(yMax) || yMax <= yMin) yMax = yMin + 1;

    if (cfg.zeroLine) {
      const absMax = Math.max(Math.abs(yMin), Math.abs(yMax), 1.5);
      yMin = -Math.ceil(absMax * 10) / 10;
      yMax = Math.ceil(absMax * 10) / 10;
    } else if (cfg.fixedMax === undefined) {
      yMax = yMax * 1.12;
    }

    const xForT = (t) => padL + clamp((t - tStart) / tSpan, 0, 1) * plotW;
    const yForV = (v) => padT + (1 - clamp((v - yMin) / (yMax - yMin), 0, 1)) * plotH;

    // 背景水平刻度线
    ctx.strokeStyle = "rgba(220,245,236,0.10)";
    ctx.lineWidth = 1;
    for (let g = 0; g <= 2; g++) {
      const yy = padT + (plotH * g) / 2;
      ctx.beginPath();
      ctx.moveTo(padL, yy + 0.5);
      ctx.lineTo(padL + plotW, yy + 0.5);
      ctx.stroke();
    }

    // 信号周期微刻度竖线（仅全路网模式）
    if (!isVehMode && model.spec && model.spec.cycle > 0) {
      const cyc = model.spec.cycle;
      ctx.strokeStyle = "rgba(220,245,236,0.09)";
      ctx.setLineDash([2, 3]);
      for (let tc = cyc; tc < tEnd; tc += cyc) {
        const xx = Math.round(xForT(tc)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(xx, padT);
        ctx.lineTo(xx, padT + plotH);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // 768 s 实测发车窗界线
    const demandEnd = model.durationStats ? model.durationStats.demandWindowEnd : 768;
    if (!isVehMode && demandEnd > tStart && demandEnd < tEnd) {
      const dx = Math.round(xForT(demandEnd)) + 0.5;
      ctx.strokeStyle = "rgba(243,199,107,0.34)";
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(dx, padT);
      ctx.lineTo(dx, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 零参考线（加速度）
    if (cfg.zeroLine && yMin < 0 && yMax > 0) {
      const zy = Math.round(yForV(0)) + 0.5;
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.beginPath();
      ctx.moveTo(padL, zy);
      ctx.lineTo(padL + plotW, zy);
      ctx.stroke();
    }

    // 辅助曲线（核心区在途车数）
    if (auxValues && auxValues.length) {
      ctx.beginPath();
      let started = false;
      const step = Math.max(1, Math.floor(auxValues.length / plotW));
      for (let i = 0; i < auxValues.length; i += step) {
        const v = auxValues[i];
        if (v === null || v === undefined || !Number.isFinite(v)) continue;
        const t = i * model.dt;
        const x = xForT(t);
        const y = yForV(v);
        if (!started) { ctx.moveTo(x, y); started = true; } else { ctx.lineTo(x, y); }
      }
      ctx.strokeStyle = "rgba(255,255,255,0.28)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 主曲线与渐变填充
    if (count > 0) {
      const step = Math.max(1, Math.floor(count / (plotW * 1.2)));
      const pts = [];
      for (let i = 0; i < count; i += step) {
        const v = values[i];
        if (v === null || v === undefined || !Number.isFinite(v)) {
          pts.push(null);
          continue;
        }
        const t = isVehMode ? vehicleSeries.times[i] : i * model.dt;
        pts.push([xForT(t), yForV(v)]);
      }
      if (count > 1) {
        const lastV = values[count - 1];
        if (lastV !== null && lastV !== undefined && Number.isFinite(lastV)) {
          const lastT = isVehMode ? vehicleSeries.times[count - 1] : (count - 1) * model.dt;
          pts.push([xForT(lastT), yForV(lastV)]);
        }
      }

      // 填充
      const baseY = cfg.zeroLine ? yForV(0) : (padT + plotH);
      const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
      grad.addColorStop(0, cfg.fill);
      grad.addColorStop(1, "rgba(18,58,58,0.01)");
      let segStart = null;
      let prevPt = null;
      for (let i = 0; i <= pts.length; i++) {
        const pt = i < pts.length ? pts[i] : null;
        if (pt) {
          if (!segStart) {
            segStart = pt;
            ctx.beginPath();
            ctx.moveTo(pt[0], baseY);
            ctx.lineTo(pt[0], pt[1]);
          } else {
            ctx.lineTo(pt[0], pt[1]);
          }
          prevPt = pt;
        } else if (segStart && prevPt) {
          ctx.lineTo(prevPt[0], baseY);
          ctx.closePath();
          ctx.fillStyle = grad;
          ctx.fill();
          segStart = null;
          prevPt = null;
        }
      }

      // 描边
      ctx.beginPath();
      let down = false;
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        if (!pt) { down = false; continue; }
        if (!down) { ctx.moveTo(pt[0], pt[1]); down = true; } else { ctx.lineTo(pt[0], pt[1]); }
      }
      ctx.strokeStyle = cfg.color;
      ctx.lineWidth = 1.65;
      ctx.lineJoin = "round";
      ctx.stroke();
    }

    // 坐标轴刻度字
    ctx.fillStyle = "rgba(218,242,233,0.58)";
    ctx.font = '9px "Bahnschrift","Segoe UI",sans-serif';
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    const fmtY = (val) => (Math.abs(val) >= 10 || cfg.fixedMax ? Math.round(val) : val.toFixed(1));
    ctx.fillText(fmtY(yMax), padL - 4, padT + 3);
    ctx.fillText(fmtY(yMin), padL - 4, padT + plotH - 1);

    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(Parser.formatTime(tStart), padL, padT + plotH + 3);
    ctx.textAlign = "right";
    ctx.fillText(Parser.formatTime(tEnd), padL + plotW, padT + plotH + 3);

    // 当前播放时刻游标与发光点
    if (currentTime >= tStart - 0.5 && currentTime <= tEnd + 0.5) {
      const cx = xForT(currentTime);
      ctx.strokeStyle = "rgba(255,255,255,0.68)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, padT + plotH);
      ctx.stroke();

      const idx = isVehMode
        ? clamp(Math.round((currentTime - vehicleSeries.t0) / model.dt), 0, count - 1)
        : clamp(Math.round(currentTime / model.dt), 0, count - 1);
      const curV = values && count ? values[idx] : null;
      if (curV !== null && curV !== undefined && Number.isFinite(curV)) {
        const cy = yForV(curV);
        ctx.fillStyle = "rgba(255,255,255,0.28)";
        ctx.beginPath();
        ctx.arc(cx, cy, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 鼠标悬停十字准线与高亮点
    if (hoverTime !== null && hoverTime >= tStart && hoverTime <= tEnd) {
      const hx = xForT(hoverTime);
      ctx.strokeStyle = "rgba(243,199,107,0.85)";
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      const hIdx = isVehMode
        ? clamp(Math.round((hoverTime - vehicleSeries.t0) / model.dt), 0, count - 1)
        : clamp(Math.round(hoverTime / model.dt), 0, count - 1);
      const hv = values && count ? values[hIdx] : null;
      if (hv !== null && hv !== undefined && Number.isFinite(hv)) {
        const hy = yForV(hv);
        ctx.fillStyle = "#f4c259";
        ctx.beginPath();
        ctx.arc(hx, hy, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();

    lastPlotMeta = { padL, padR, padT, padB, plotW, plotH, tStart, tEnd, tSpan, isVehMode, cfg, model, vehicleSeries };
  }

  function timeAtClientX(clientX) {
    if (!lastPlotMeta) return null;
    const rect = canvasEl.getBoundingClientRect();
    const x = clientX - rect.left;
    const frac = clamp((x - lastPlotMeta.padL) / lastPlotMeta.plotW, 0, 1);
    return lastPlotMeta.tStart + frac * lastPlotMeta.tSpan;
  }

  function getHoverReadout(clientX) {
    if (!lastPlotMeta) return null;
    const t = timeAtClientX(clientX);
    if (t === null) return null;
    const { model, vehicleSeries, isVehMode } = lastPlotMeta;
    if (isVehMode && vehicleSeries) {
      const idx = clamp(Math.round((t - vehicleSeries.t0) / model.dt), 0, vehicleSeries.n - 1);
      return {
        mode: "vehicle",
        time: vehicleSeries.times[idx],
        id: vehicleSeries.id,
        typeLabel: vehicleSeries.typeLabel,
        speedKmh: vehicleSeries.speedKmh[idx],
        accel: vehicleSeries.accel[idx],
        leaderGap: vehicleSeries.leaderGap[idx],
        angle: vehicleSeries.angle[idx],
        lanePos: vehicleSeries.lanePos[idx],
      };
    }
    const m = Parser.sampleNetworkMetrics(model, t);
    const sig = Parser.getSignalInfo(model.spec, m.time);
    return {
      mode: "network",
      time: m.time,
      cycleNumber: sig.cycleNumber,
      phaseTitle: sig.title,
      activeAll: m.activeAll,
      activeCore: m.activeCore,
      avgSpeedKmh: m.avgSpeedKmh,
      avgAccel: m.avgAccel,
      avgGap: m.avgGap,
      halting: m.halting,
    };
  }

  return {
    setDimension,
    getDimension,
    setHoverTime,
    draw,
    timeAtClientX,
    getHoverReadout,
  };
}

export {
  VIEW_ORDER,
  VIEW_DEFS,
  SIGNAL_COLORS,
  createSceneRenderer,
  createMetricsChart,
};
