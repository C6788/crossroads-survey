import * as T from 'three'
import { sample, type Friday, type Frame, type Visible } from './replay'

export interface Highlight {
  index: number | null
  follow: boolean
}
const heights = { car: 1.67, van: 2.8, bus: 2.7, truck: 3.15, walk: 1.86 }

export function pick(
  camera: T.OrthographicCamera,
  host: HTMLElement,
  source: Friday,
  frame: Frame,
  clientX: number,
  clientY: number,
  touch = false,
) {
  const rect = host.getBoundingClientRect()
  const x = clientX - rect.left,
    y = clientY - rect.top
  if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null
  const pointer = new T.Vector2((2 * x) / rect.width - 1, 1 - (2 * y) / rect.height)
  const ray = new T.Raycaster()
  ray.setFromCamera(pointer, camera)
  const local = new T.Ray(),
    nearest = new T.Vector3(),
    transform = new T.Matrix4(),
    box = new T.Box3()
  let best = Infinity,
    id: number | null = null
  for (const { agent, pose, index } of frame.visible) {
    const { x: px, y: py, yaw } = pose
    const walk = agent.body === 'walk'
    const [len, width] = agent.body === 'walk' ? [0.6, 0.58] : source.sizes[agent.body]
    const h = heights[agent.body]
    transform.makeRotationY(yaw).setPosition(px, 0, -py).invert()
    local.copy(ray.ray).applyMatrix4(transform)
    box.min.set(-len / 2, 0, -width / 2)
    box.max.set(len / 2, h, width / 2)
    let score: number
    if (local.intersectBox(box, nearest)) {
      // When projections overlap select the foremost physical body.
      score = local.origin.distanceTo(nearest) - 2000
    } else {
      // A person at overview scale may be only two pixels across.
      nearest.set(px, h * 0.54, -py).project(camera)
      const offset = Math.hypot(
        ((nearest.x - pointer.x) * rect.width) / 2,
        ((nearest.y - pointer.y) * rect.height) / 2,
      )
      if (offset > (touch ? 13 : walk ? 6 : 4.5)) continue
      score = offset
    }
    if (score < best) {
      best = score
      id = index
    }
  }
  return id
}

export function createHighlight(scene: T.Scene, source: Friday) {
  const ring = new T.Mesh(
    new T.RingGeometry(0.9, 1, 64).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ color: '#12adff', depthWrite: false, side: T.DoubleSide }),
  )
  const halo = new T.Mesh(
    new T.RingGeometry(1, 1.045, 64).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ color: '#ffffff', depthWrite: false, side: T.DoubleSide }),
  )
  ring.add(halo)
  const n = 56
  const positions = new T.BufferAttribute(new Float32Array(n * 2 * 3), 3)
  positions.setUsage(T.DynamicDrawUsage)
  const colors = new T.BufferAttribute(new Float32Array(n * 2 * 4), 4)
  const color = new T.Color('#1ac7ff')
  const geometry = new T.BufferGeometry()
  const indices: number[] = []
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 2; j++) colors.setXYZW(i * 2 + j, color.r, color.g, color.b, (0.95 * i) / (n - 1))
    const a = 2 * i
    if (i) indices.push(a - 2, a - 1, a, a - 1, a + 1, a)
  }
  geometry.setIndex(indices)
  geometry.setAttribute('position', positions)
  geometry.setAttribute('color', colors)
  const ribbon = new T.Mesh(
    geometry,
    new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: T.DoubleSide }),
  )
  ribbon.frustumCulled = false
  ring.visible = ribbon.visible = false
  scene.add(ring, ribbon)
  return (item: Visible | undefined, time: number) => {
    ring.visible = ribbon.visible = !!item
    if (!item) return
    const { agent, pose, track } = item
    const walk = agent.body === 'walk'
    const [length, width] = agent.body === 'walk' ? [1.3, 1.3] : source.sizes[agent.body]
    ring.position.set(pose.x, 0.095, -pose.y)
    ring.scale.set(length / 2 + 0.65, 1, width / 2 + 0.65)
    ring.rotation.y = pose.yaw
    const start = Math.max(agent.start, time - 6)
    for (let i = 0; i < n; i++) {
      const p = sample(track, start + ((time - start) * i) / (n - 1) - agent.start)
      const w = (walk ? 0.12 : 0.29) * (0.4 + (0.6 * i) / (n - 1))
      const a = w * Math.sin(p.yaw),
        b = w * Math.cos(p.yaw)
      positions.setXYZ(2 * i, p.x - a, 0.07, -p.y - b)
      positions.setXYZ(2 * i + 1, p.x + a, 0.07, -p.y + b)
    }
    positions.needsUpdate = true
  }
}
