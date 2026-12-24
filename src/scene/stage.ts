import * as T from 'three'
import { groundMap } from './ground'
import { scenery } from './models'
import { campusBuilding } from './campusBuilding'
import { addTraffic } from './traffic'
import { createApproachFocus } from './focus'
import { extensions } from './extensions'
import { routeFor } from './routes'
import { approaches, edge, limit } from './lanes'
import { bearings, type Direction, type Trip } from '../survey/types'

export function createStage(canvas: HTMLCanvasElement, labels: HTMLElement[], tail: HTMLElement, simulation = false) {
  return createRoadStage(canvas, labels, tail, scene => addTraffic(scene, simulation), { simulation })
}

interface QueueMarker {
  dir: Direction
  m: number
  tail: Trip | null
  endPoint?: { x: number; y: number } | null
}

// Share the landscape and controls while keeping each survey’s road geometry independent.
export function createRoadStage<Data, Q extends QueueMarker>(
  canvas: HTMLCanvasElement, labels: HTMLElement[], tail: HTMLElement,
  makeTraffic: (scene: T.Scene) => (time: number, scale: number, data: Data) => Q[],
  { simulation = false, longView = false, roads = approaches, queueLabel = '模拟队尾' } = {},
) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.localClippingEnabled = true
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 1150)
  const hemi = new T.HemisphereLight(0xfffaff, 0xd8c6b6, 1.84)
  const sun = new T.DirectionalLight(0xfff7e6, 2.03)
  sun.position.set(-46, 81, 32).multiplyScalar(3)
  sun.castShadow = true
  const extent = Math.max(...roads.map(limit)) + 10
  Object.assign(sun.shadow.camera, {
    left: -extent,
    right: extent,
    top: extent,
    bottom: -extent,
    near: 1,
    far: 600,
  })
  const resolution = Math.min(4096, renderer.capabilities.maxTextureSize)
  sun.shadow.mapSize.set(resolution, resolution)
  sun.shadow.normalBias = 0.065
  scene.add(hemi, sun)
  const size = 2 * edge
  const base = new T.Mesh(
    new T.BoxGeometry(size, 2.23, size),
    new T.MeshLambertMaterial({ color: '#9d856b' }),
  )
  base.position.y = -1.25
  const lip = new T.Mesh(new T.BoxGeometry(size, 0.3, size), new T.MeshLambertMaterial({ color: '#cec4a7' }))
  lip.position.y = -0.16
  const map = groundMap(roads)
  const ground = new T.Mesh(new T.PlaneGeometry(size, size), new T.MeshLambertMaterial({ map }))
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  const { campus, towerBounds } = campusBuilding(roads)
  scene.add(base, lip, ground, scenery(roads), campus)
  extensions(scene, roads)
  const traffic = makeTraffic(scene)
  const anchors = bearings.map((_, i) =>
    new T.Vector3(-edge - 3, 0, 0).applyAxisAngle(new T.Vector3(0, 1, 0), (-i * Math.PI) / 2),
  )
  let w = 1,
    h = 1
  const baseAngle = Math.PI / 4
  const tilt = 0.531
  // Leave room above the highest roof corner and below the front of the base.
  const diagonal = size * Math.SQRT2
  const roof = Math.hypot(towerBounds.min.x, towerBounds.min.z) * Math.sin(tilt)
    + towerBounds.max.y * Math.cos(tilt)
  const bottom = diagonal / 2 * Math.sin(tilt) + 2.365 * Math.cos(tilt)
  const overviewHeight = roof + bottom + 6
  const lens = createApproachFocus(renderer, tilt, roads)
  let goalAngle = baseAngle,
    angle = baseAngle,
    scale = 1,
    goalScale = 1
  let focus: Direction | null = null
  let overview = longView, follow = false
  let tracked: { x: number; y: number } | null = null
  let trackZoom = 1
  const target = new T.Vector3(),
    destination = new T.Vector3(),
    offset = new T.Vector3()
  function defaultScale() {
    if (!longView) return 1
    const width = Math.min(w * (w < 740 ? 0.94 : 0.78), h * diagonal / overviewHeight)
    const corners = Math.SQRT2 * Math.max(...roads.map(r => limit(r) + r.halfWidth + 10))
    const px = Math.min((w < 740 ? 1.23 : 0.845) * w / corners, h * .91 / (corners * Math.sin(tilt)))
    return px * diagonal / width
  }
  function resize() {
    w = canvas.clientWidth
    h = canvas.clientHeight
    renderer.setSize(w, h, false)
    if (overview && w && h) scale = goalScale = defaultScale()
  }
  function draw(time: number, dt: number, survey: Data) {
    const rate = 1 - Math.exp(-dt * 9)
    angle += (goalAngle - angle) * rate
    const focusScale = Math.min(goalScale, longView ? 5 : w < 740 ? 1.41 : 1.69)
    const wanted = tracked ? trackZoom : focus ? focusScale : goalScale
    scale += (wanted - scale) * rate
    const width = Math.min(w * (w < 740 ? 0.94 : 0.78), h * diagonal / overviewHeight)
    const px = (width / diagonal) * scale
    const waiting = traffic(time, scale, survey)
    const queue = waiting.find(q => q.dir === focus)
    offset
      .set(Math.sin(angle) * Math.cos(tilt), Math.sin(tilt), Math.cos(angle) * Math.cos(tilt))
      .multiplyScalar(520)
    const lift = Math.max(0, roof + 3 - h * diagonal / (2 * width))
    destination.set(0, lift / Math.cos(tilt), 0)
    if (focus) {
      destination.copy(anchors[bearings.indexOf(focus)]).multiplyScalar(Math.min(2.1, 0.65 / focusScale))
      destination.y = 0
      if (follow && queue?.endPoint) destination.set(queue.endPoint.x, 0, -queue.endPoint.y)
      if (w >= 740)
        destination.addScaledVector(
          new T.Vector3(Math.cos(angle), 0, -Math.sin(angle)),
          Math.min(w * 0.2, 270) / px,
        )
      else
        destination.addScaledVector(
          new T.Vector3(Math.sin(angle) * Math.sin(tilt), -Math.cos(tilt), Math.cos(angle) * Math.sin(tilt)),
          (h * 0.315) / px,
        )
    }
    if (tracked) {
      destination.set(tracked.x, 0, -tracked.y)
      if (w > 740)
        destination.addScaledVector(new T.Vector3(Math.cos(angle), 0, -Math.sin(angle)), Math.min(w*.14,175)/px)
      else
        destination.y = h*.072 / px
    }
    target.lerp(destination, rate)
    camera.position.copy(target).add(offset)
    camera.lookAt(target)
    const halfWidth = w / px / 2,
      halfHeight = h / px / 2
    Object.assign(camera, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight })
    camera.updateProjectionMatrix()
    lens.render(scene, camera, scale < 0.84 || follow || tracked ? null : focus, px, dt)
    tail.hidden = true
    if (!simulation && (queue?.tail || queue?.endPoint)) {
      const p = new T.Vector3()
      if (queue.endPoint) p.set(queue.endPoint.x, 3, -queue.endPoint.y)
      else {
        const { dir, lane, turn } = queue.tail!
        const path = routeFor(dir, lane, turn)
        const point = path.pose(path.stop - queue.m)
        p.set(point.x, 3, point.z).applyAxisAngle(new T.Vector3(0, 1, 0), -bearings.indexOf(dir) * Math.PI / 2)
      }
      p.project(camera)
      const x = (1 + p.x) * w / 2, y = (1 - p.y) * h / 2
      if (x > 58 && x < w - 58 && y > 50 && y < h - 87) {
        tail.hidden = false
        tail.textContent = queueLabel + ' · ' + queue.m.toFixed(1) + ' m'
        tail.style.transform = 'translate(-50%, -100%) translate(' + x + 'px,' + y + 'px)'
      }
    }
    if (!focus) {
      anchors.forEach((point, i) => {
        const p = point.clone().multiplyScalar(Math.min(4.6, 1 / scale)).project(camera)
        const gap = w < 740 ? 30 : Math.min(34, px * 2.9)
        const anchorY = ((1 - p.y) * h) / 2 - Math.tanh(p.y * 8) * gap
        const bottom = longView ? (w < 740 ? 145 : 120) : 56
        const y = T.MathUtils.clamp(anchorY, w < 740 ? 95 : 28, h - bottom)
        const inset = w < 740 ? 0 : 1 - T.MathUtils.smoothstep(Math.abs(y - h * 0.44), 65, 125)
        const margin = 50 + inset * (w * 0.1 + 20)
        const x = T.MathUtils.clamp(((p.x + 1) * w) / 2, margin, w - margin)
        labels[i].style.transform = 'translate(-50%,-50%) translate(' + x + 'px,' + y + 'px)'
      })
    }
    return waiting
  }
  function dispose() {
    lens.dispose()
    sun.shadow.dispose()
    scene.traverse((node) => {
      if (node instanceof T.InstancedMesh) node.dispose()
      if (node instanceof T.Mesh || node instanceof T.Line) {
        node.geometry.dispose()
        const materials = Array.isArray(node.material) ? new Set(node.material) : [node.material]
        for (const material of materials) {
          material.map?.dispose()
          material.dispose()
        }
      }
    })
    renderer.dispose()
  }
  resize()
  return {
    draw,
    resize,
    camera,
    track(point: {x:number; y:number} | null) {
      if (point && !tracked) trackZoom = w < 740 ? 7.5 : 4.6
      tracked = point
    },
    clearBlur: lens.reset,
    dispose,
    turn: (radians: number) => {
      goalAngle += radians
    },
    zoom: (factor: number) => {
      if (tracked) {
        trackZoom = T.MathUtils.clamp(trackZoom * factor, .65, 14)
        return
      }
      overview = false
      goalScale = T.MathUtils.clamp(goalScale * factor, 0.18, longView ? 7 : 1.85)
    },
    wide: () => {
      goalAngle += Math.atan2(Math.sin(baseAngle - goalAngle), Math.cos(baseAngle - goalAngle))
      overview = longView
      goalScale = longView ? defaultScale() : w < 740 ? 0.34 : 0.4
    },
    queueView: () => {
      if (longView) {
        follow = true
        goalScale = w < 740 ? 1.41 : 1.69
        return
      }
      goalAngle += Math.atan2(Math.sin(baseAngle - goalAngle), Math.cos(baseAngle - goalAngle))
      goalScale = w < 740 ? 0.47 : 0.54
    },
    reset: () => {
      follow = false
      overview = longView
      goalScale = defaultScale()
      goalAngle += Math.atan2(Math.sin(baseAngle - goalAngle), Math.cos(baseAngle - goalAngle))
    },
    select: (dir: Direction | null) => {
      follow = false
      if (dir || focus) overview = longView && !dir
      if (dir) goalScale = w < 740 ? 1.41 : 1.69
      else if (focus) goalScale = defaultScale()
      focus = dir
    },
  }
}
