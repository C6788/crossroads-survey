import * as T from 'three'
import { groundMap } from './ground'
import { scenery } from './models'
import { addTraffic } from './traffic'
import { createApproachFocus } from './focus'
import { edge } from './lanes'
import { bearings } from '../survey'
import type { Direction } from '../survey/types'

export function createStage(canvas: HTMLCanvasElement, labels: HTMLElement[]) {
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
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 450)
  const hemi = new T.HemisphereLight(0xfffaff, 0xd8c6b6, 1.84)
  const sun = new T.DirectionalLight(0xfff7e6, 2.03)
  sun.position.set(-46, 81, 32)
  sun.castShadow = true
  const extent = edge * Math.SQRT2 + 3
  Object.assign(sun.shadow.camera, {
    left: -extent,
    right: extent,
    top: extent,
    bottom: -extent,
    near: 1,
    far: 215,
  })
  sun.shadow.mapSize.set(2048, 2048)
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
  scene.add(base, lip, ground, scenery())
  const traffic = addTraffic(scene)
  const anchors = bearings.map((_, i) =>
    new T.Vector3(-edge - 3, 0, 0).applyAxisAngle(new T.Vector3(0, 1, 0), (-i * Math.PI) / 2),
  )
  let w = 1,
    h = 1
  const baseAngle = Math.PI / 4
  const tilt = 0.531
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
  function draw(time: number, dt: number) {
    const rate = 1 - Math.exp(-dt * 9)
    angle += (goalAngle - angle) * rate
    const focusScale = w < 740 ? 1.41 : 1.69
    scale += ((focus ? focusScale : goalScale) - scale) * rate
    const width = Math.min(w * (w < 740 ? 0.94 : 0.78), h * 1.73)
    const px = (width / (size * Math.SQRT2)) * scale
    offset
      .set(Math.sin(angle) * Math.cos(tilt), Math.sin(tilt), Math.cos(angle) * Math.cos(tilt))
      .multiplyScalar(180)
    destination.set(0, 0, 0)
    if (focus) {
      destination.copy(anchors[bearings.indexOf(focus)]).multiplyScalar(0.54)
      destination.y = 0
      if (w >= 740)
        destination.addScaledVector(
          new T.Vector3(Math.cos(angle), 0, -Math.sin(angle)),
          Math.min(w * 0.2, 270) / px,
        )
      else
        destination.addScaledVector(
          new T.Vector3(Math.sin(angle), 0, Math.cos(angle)),
          (h * 0.15) / (px * Math.sin(tilt)),
        )
    }
    target.lerp(destination, rate)
    camera.position.copy(target).add(offset)
    camera.lookAt(target)
    const halfWidth = w / px / 2,
      halfHeight = h / px / 2
    Object.assign(camera, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight })
    camera.updateProjectionMatrix()
    const waiting = traffic(time)
    lens.render(scene, camera, focus, px, dt)
    if (!focus) {
      anchors.forEach((point, i) => {
        const p = point.clone().project(camera)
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
    map.dispose()
    sun.shadow.dispose()
    scene.traverse((node) => {
      if (node instanceof T.Mesh) {
        node.geometry.dispose()
        node.material.dispose()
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
      goalScale = T.MathUtils.clamp(goalScale * factor, 0.68, 1.85)
    },
    reset: () => {
      goalScale = 1
      goalAngle += Math.atan2(Math.sin(baseAngle - goalAngle), Math.cos(baseAngle - goalAngle))
    },
    select: (dir: Direction | null) => {
      focus = dir
    },
  }
}
