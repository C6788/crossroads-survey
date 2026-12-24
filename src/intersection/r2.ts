import * as T from 'three'
import { createSceneRenderer } from '../sumo/renderer.js'
import { groundMap } from '../scene/ground'
import { extensions } from '../scene/extensions'
import { edge } from '../scene/lanes'
import { Model } from '../scene/models'
import { bearings, type Direction } from '../survey/types'
import { intersectionRoads } from './roads'
import type { IntersectionFrame, Point } from './frame'

// Reuse only the R2 park, plaza and architecture. Leave its two CAD road
// layers empty so there is exactly one set of stop bars and lane centres.
export function createR2View(
  host: HTMLElement,
  labels: HTMLElement[],
  tail: HTMLElement,
  description: string,
  queueLabel: string,
) {
  const view = createSceneRenderer({
    viewport: host,
    sceneHost: host,
    embeddedModel: ['<additional/>', '<additional/>'],
    initialView: 'bird',
  })
  const { camera, cam, scene, renderer } = view
  view.canvas.setAttribute('aria-label', description)
  for (const child of scene.children) {
    if (!(child instanceof T.Group)) continue
    child.visible = ['道路与现场环境', '绿化'].includes(child.name)
    child.rotation.y = Math.PI / 2
    // Keep the original street furniture clear of the new road widths.
    for (const group of child.children) {
      if (!(group instanceof T.Group)) continue
      const { x, z } = group.position
      if (
        Math.abs(z) < intersectionRoads[1].halfWidth + 5 ||
        Math.abs(x) < intersectionRoads[0].halfWidth + 5
      )
        group.visible = false
    }
  }
  const field = new T.Mesh(new T.PlaneGeometry(232, 232), new T.MeshLambertMaterial({ color: '#b6c8af' }))
  field.rotation.x = -Math.PI / 2
  field.position.y = -0.065
  field.receiveShadow = true
  scene.add(field)
  const map = groundMap(intersectionRoads)
  const canvas = map.image as HTMLCanvasElement,
    ctx = canvas.getContext('2d')!
  // Use the central carriageways and rounded slip corners of the common
  // map only. The surrounding R2 lawns keep their own paths and court.
  const a = intersectionRoads[1].halfWidth + 5.65,
    b = intersectionRoads[0].halfWidth + 5.65,
    r = 21.45
  ctx.save()
  const k = canvas.width / (2 * edge)
  ctx.setTransform(k, 0, 0, k, canvas.width / 2, canvas.height / 2)
  ctx.globalCompositeOperation = 'destination-in'
  ctx.beginPath()
  ctx.moveTo(-a, -edge)
  ctx.lineTo(a, -edge)
  ctx.arcTo(a, -b, edge, -b, r)
  ctx.lineTo(edge, -b)
  ctx.lineTo(edge, b)
  ctx.arcTo(a, b, a, edge, r)
  ctx.lineTo(a, edge)
  ctx.lineTo(-a, edge)
  ctx.arcTo(-a, b, -edge, b, r)
  ctx.lineTo(-edge, b)
  ctx.lineTo(-edge, -b)
  ctx.arcTo(-a, -b, -a, -edge, r)
  ctx.closePath()
  ctx.fillStyle = '#fff'
  ctx.fill()
  ctx.restore()
  const ground = new T.Mesh(
    new T.PlaneGeometry(2 * edge, 2 * edge),
    new T.MeshLambertMaterial({ map, alphaTest: 0.45 }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  scene.add(ground)
  extensions(scene, intersectionRoads)
  for (const [i, road] of intersectionRoads.entries()) {
    const fixtures = new Model()
    fixtures.add(19 + road.dx, 2.39, 13.35 + road.dz, 0.24, 4.8, 0.24, '#46505a')
    const crown = new T.DodecahedronGeometry(0.5, 0)
    for (let x = road.stop + 2; x < edge; x += 1.7) {
      fixtures.add(-x, 0.4, road.medianCenter, 1.9, 0.9, 2, '#689363', x, crown)
    }
    const mesh = fixtures.mesh()
    mesh.rotation.y = (-i * Math.PI) / 2
    scene.add(mesh)
  }
  // Trim only the panorama extensions at the edge of the square campus.
  const clip = [
    new T.Vector3(1, 0, 0),
    new T.Vector3(-1, 0, 0),
    new T.Vector3(0, 0, 1),
    new T.Vector3(0, 0, -1),
  ].map((n) => new T.Plane(n, 116))
  const coords = { N: [-1, 0], E: [0, 1], S: [1, 0], W: [0, -1] }
  let w = 0,
    h = 0,
    selected: Direction | null = null,
    wide = false,
    follow = false,
    snap = true
  let tracked: Point | null = null,
    trackZoom = 1
  const initial = 0.49 + Math.PI / 2
  let yaw = initial,
    zoom = 1,
    tilt = 0.78
  const pin = new T.Vector3()
  function resize() {
    w = host.clientWidth
    h = host.clientHeight
    view.resize()
    snap = true
  }
  function draw(dt: number, frame: IntersectionFrame) {
    const compact = w <= 960
    const queue = frame.queues.find((q) => q.dir === selected)
    const pos = tracked ?? (follow ? queue?.endPoint : null)
    const [dx, dy] = selected ? coords[selected] : [0, 0]
    const targetX = pos?.x ?? (selected ? dx * 47 : -4)
    const targetY = pos?.y ?? (selected ? dy * 47 : 0)
    const aspect = w / Math.max(1, h)
    const scale = aspect > 1.55 ? Math.min(1.28, aspect / 1.55) : 1
    const span = tracked
      ? (w <= 740 ? 24 : 32) / trackZoom
      : (wide ? 460 : selected ? (compact ? 118 : 146) : 246) / zoom
    const rate = snap ? 1 : 1 - Math.exp(-dt * 8)
    snap = false
    cam.yaw += Math.atan2(Math.sin(yaw - cam.yaw), Math.cos(yaw - cam.yaw)) * rate
    cam.tilt += (tilt - cam.tilt) * rate
    cam.span += (span * scale - cam.span) * rate
    const px = (Math.min(w, h) * scale) / cam.span
    const shiftX = tracked
      ? w > 740
        ? Math.min(w * 0.14, 175) / px
        : 0
      : selected && !compact
        ? Math.min(w * 0.19, 246) / px
        : 0
    const shiftY = tracked
      ? w > 740
        ? 0
        : (-h * 0.085) / px
      : selected && compact
        ? (-h * 0.3) / px / Math.sin(cam.tilt)
        : (-h * 0.06) / px
    cam.tx += (targetX + Math.cos(cam.yaw) * shiftX - Math.sin(cam.yaw) * shiftY - cam.tx) * rate
    cam.tz += (-targetY - Math.sin(cam.yaw) * shiftX - Math.cos(cam.yaw) * shiftY - cam.tz) * rate
    view.updateCamera()
    renderer.clippingPlanes = wide || selected || tracked ? [] : clip
    view.renderFrame()
    const point = (x: number, y: number, lift: number) => {
      pin.set(x, lift, -y).project(camera)
      return [((1 + pin.x) * w) / 2, ((1 - pin.y) * h) / 2]
    }
    tail.hidden = true
    if (queue?.endPoint && !tracked) {
      const [x, y] = point(queue.endPoint.x, queue.endPoint.y, 5)
      if (x > 58 && x < w - 58 && y > 40 && y < h - 96) {
        tail.hidden = false
        tail.textContent = queueLabel + ' · ' + queue.m.toFixed(1) + ' m'
        tail.style.transform = 'translate(-50%, -100%) translate(' + x + 'px,' + y + 'px)'
      }
    }
    if (!selected)
      for (const [i, d] of bearings.entries()) {
        const [x, y] = coords[d],
          s = Math.min(wide ? 210 : 111, (Math.min(w, h) * 0.48) / px)
        const [u, v] = point(x * s, y * s, 4)
        const cx = T.MathUtils.clamp(u, 45, w - 45)
        const cy = T.MathUtils.clamp(v, compact ? 76 : 36, h - (compact ? 146 : 94))
        labels[i].style.transform = 'translate(-50%,-50%) translate(' + cx + 'px,' + cy + 'px)'
      }
  }
  resize()
  function reset() {
    yaw = initial
    tilt = 0.78
    zoom = 1
    wide = follow = false
  }
  return {
    camera,
    scene,
    resize,
    draw,
    dispose: view.dispose,
    reset,
    track(point: Point | null) {
      if (point && !tracked) trackZoom = 1
      tracked = point
    },
    turn(delta: number) {
      yaw += delta
    },
    zoom(factor: number) {
      if (tracked) trackZoom = T.MathUtils.clamp(trackZoom * factor, 0.26, 4)
      else zoom = T.MathUtils.clamp(zoom * factor, 0.7, 12)
    },
    select(d: Direction | null) {
      if (!d && selected) reset()
      selected = d
      follow = wide = false
      if (d) {
        yaw = { E: 1.04, W: -0.8, S: 0.35, N: 2.82 }[d] + Math.PI / 2
        tilt = 0.94
        zoom = 1
      }
    },
    wide() {
      reset()
      wide = true
      yaw = 0.79 + Math.PI / 2
      tilt = 0.82
    },
    queueView() {
      follow = true
      zoom = 1.3
    },
    cropped() {
      return !wide && !selected && !tracked
    },
  }
}
