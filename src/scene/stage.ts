import * as T from 'three'
import { groundMap } from './ground'
import { scenery } from './models'
import { campusBuilding } from './campusBuilding'
import { addTraffic } from './traffic'
import { createApproachFocus } from './focus'
import { extensions } from './extensions'
import { routeFor } from './routes'
import { approaches, edge, limit } from './lanes'
import { bearings, type Direction, type Survey } from '../survey/types'
import type { Simulation } from '../control/replay'

export function createStage(canvas: HTMLCanvasElement, labels: HTMLElement[], tail: HTMLElement, simulation = false) {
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
  const extent = Math.max(...approaches.map(limit)) + 10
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
  const map = groundMap()
  const ground = new T.Mesh(new T.PlaneGeometry(size, size), new T.MeshLambertMaterial({ map }))
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  const { campus, towerBounds } = campusBuilding()
  scene.add(base, lip, ground, scenery(), campus)
  extensions(scene)
  const traffic = addTraffic(scene, simulation)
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
  const lens = createApproachFocus(renderer, tilt)
  let goalAngle = baseAngle,
    angle = baseAngle,
    scale = 1,
    goalScale = 1
  let focus: Direction | null = null
  const target = new T.Vector3(),
    destination = new T.Vector3(),
    offset = new T.Vector3()
  function resize() {
    w = canvas.clientWidth
    h = canvas.clientHeight
    renderer.setSize(w, h, false)
  }
  function draw(time: number, dt: number, survey: Survey | Simulation) {
    const rate = 1 - Math.exp(-dt * 9)
    angle += (goalAngle - angle) * rate
    const focusScale = Math.min(goalScale, w < 740 ? 1.41 : 1.69)
    scale += ((focus ? focusScale : goalScale) - scale) * rate
    const width = Math.min(w * (w < 740 ? 0.94 : 0.78), h * diagonal / overviewHeight)
    const px = (width / diagonal) * scale
    offset
      .set(Math.sin(angle) * Math.cos(tilt), Math.sin(tilt), Math.cos(angle) * Math.cos(tilt))
      .multiplyScalar(520)
    const lift = Math.max(0, roof + 3 - h * diagonal / (2 * width))
    destination.set(0, lift / Math.cos(tilt), 0)
    if (focus) {
      destination.copy(anchors[bearings.indexOf(focus)]).multiplyScalar(Math.min(2.1, 0.65 / focusScale))
      destination.y = 0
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
    target.lerp(destination, rate)
    camera.position.copy(target).add(offset)
    camera.lookAt(target)
    const halfWidth = w / px / 2,
      halfHeight = h / px / 2
    Object.assign(camera, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight })
    camera.updateProjectionMatrix()
    const waiting = traffic(time, scale, survey)
    lens.render(scene, camera, scale < 0.84 ? null : focus, px, dt)
    const queue = waiting.find(q => q.dir === focus)
    tail.hidden = true
    if (!simulation && queue?.tail) {
      const { dir, lane, turn } = queue.tail
      const path = routeFor(dir, lane, turn)
      const point = path.pose(path.stop - queue.m)
      const p = new T.Vector3(point.x, 3, point.z)
        .applyAxisAngle(new T.Vector3(0, 1, 0), -bearings.indexOf(dir) * Math.PI / 2)
        .project(camera)
      const x = (1 + p.x) * w / 2, y = (1 - p.y) * h / 2
      if (x > 58 && x < w - 58 && y > 50 && y < h - 87) {
        tail.hidden = false
        tail.textContent = '模拟队尾 · ' + queue.m.toFixed(1) + ' m'
        tail.style.transform = 'translate(-50%, -100%) translate(' + x + 'px,' + y + 'px)'
      }
    }
    if (!focus) {
      anchors.forEach((point, i) => {
        const p = point.clone().multiplyScalar(Math.min(4.6, 1 / scale)).project(camera)
        const gap = w < 740 ? 30 : Math.min(34, px * 2.9)
        const anchorY = ((1 - p.y) * h) / 2 - Math.tanh(p.y * 8) * gap
        const y = T.MathUtils.clamp(anchorY, w < 740 ? 95 : 28, h - 56)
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
      if (node instanceof T.Mesh) {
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
    clearBlur: lens.reset,
    dispose,
    turn: (radians: number) => {
      goalAngle += radians
    },
    zoom: (factor: number) => {
      goalScale = T.MathUtils.clamp(goalScale * factor, 0.18, 1.85)
    },
    wide: () => {
      goalAngle += Math.atan2(Math.sin(baseAngle - goalAngle), Math.cos(baseAngle - goalAngle))
      goalScale = w < 740 ? 0.34 : 0.4
    },
    queueView: () => {
      goalAngle += Math.atan2(Math.sin(baseAngle - goalAngle), Math.cos(baseAngle - goalAngle))
      goalScale = w < 740 ? 0.47 : 0.54
    },
    reset: () => {
      goalScale = 1
      goalAngle += Math.atan2(Math.sin(baseAngle - goalAngle), Math.cos(baseAngle - goalAngle))
    },
    select: (dir: Direction | null) => {
      if(dir) goalScale = w < 740 ? 1.41 : 1.69
      else if(focus) goalScale = 1
      focus = dir
    },
  }
}
