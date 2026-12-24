import * as T from 'three'
import { vehicle } from '../scene/vehicles'
import { pedestrian, Model } from '../scene/models'
import { type Frame, type Friday, type Motor } from './replay'
import { chassis, wheelPose } from './wheels'

const colors = {
  white: '#f9f8ef',
  grey: '#b1bfcb',
  dark: '#404650',
  blue: '#5596dd',
  red: '#bc4a35',
  green: '#28987c',
}
const trucks = ['#1c9e78', '#d88c24', '#3479ae', '#c75234']
const shirts = ['#e96446', '#ffa529', '#068f84', '#407bba', '#a84f45']

function fleet(
  scene: T.Scene,
  template: T.Mesh<T.BufferGeometry, T.Material>,
  capacity: number,
  name: string,
) {
  const batch = new T.InstancedMesh(template.geometry, template.material, capacity)
  batch.name = name
  batch.count = 0
  batch.frustumCulled = false
  batch.receiveShadow = true
  batch.instanceMatrix.setUsage(T.DynamicDrawUsage)
  scene.add(batch)
  return batch
}

function wheel() {
  // Local Z is the axle. The asymmetric valve and five spokes make rolling
  // visible at close range, including on the far side of the intersection.
  const m = new Model()
  const drum = new T.CylinderGeometry(0.5, 0.5, 1, 20).toNonIndexed().rotateX(Math.PI / 2)
  m.add(0, 0, 0, 2, 2, 1, '#20252c', 0, drum)
  m.add(0, 0, 0, 1.32, 1.32, 1.025, '#c2ccd0', 0, drum)
  m.add(0, 0, 0, 1.1, 1.1, 1.045, '#424854', 0, drum)
  m.add(0, 0, 0, 0.48, 0.48, 1.09, '#e4e5de', 0, drum)
  for (let i = 0; i < 5; i++) {
    const phi = (i * 2 * Math.PI) / 5
    const spoke = new T.BoxGeometry(0.49, 0.135, 1.07).toNonIndexed().rotateZ(phi)
    m.add(0.38 * Math.cos(phi), 0.38 * Math.sin(phi), 0, 1, 1, 1, '#e4e7e4', 0, spoke)
  }
  m.add(0.79, 0, 0, 0.14, 0.14, 1.02, '#919da3', 0, drum)
  return m.mesh()
}

export function actors(scene: T.Scene, source: Friday) {
  const fleets = new Map<string, T.InstancedMesh>()
  const people = shirts.map(() => [] as ReturnType<typeof pedestrian>[])
  const wheels = fleet(scene, wheel(), 6 * 160, '随行程滚动的车轮')
  const shade = new T.Mesh(
    new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ color: '#171b20', transparent: true, opacity: 0.31, depthWrite: false }),
  )
  const shadows = fleet(scene, shade, 160, '车底阴影')
  const matrix = new T.Matrix4(),
    temp = new T.Matrix4(),
    steer = new T.Matrix4(),
    spin = new T.Matrix4()
  const scale = new T.Vector3()
  function batch(a: Motor, index: number) {
    const type = a.body === 'truck' ? 'dump' : a.body
    const color =
      type === 'bus' ? '#289599' : type === 'dump' ? trucks[index % trucks.length] : colors[a.paint]
    const key = type + color
    let mesh = fleets.get(key)
    if (!mesh) {
      const template = vehicle(color, type, true)
      template.material.clippingPlanes = null
      const geo = template.geometry
      geo.computeBoundingBox()
      const b = geo.boundingBox!,
        size = b.getSize(new T.Vector3())
      const [length, width] = source.sizes[a.body]
      geo.translate(-(b.min.x + b.max.x) / 2, 0, 0)
      geo.scale(length / size.x, 1, width / size.z)
      mesh = fleet(scene, template, 160, key)
      fleets.set(key, mesh)
    }
    return mesh
  }
  return (frame: Frame) => {
    wheels.count = shadows.count = 0
    for (const m of fleets.values()) m.count = 0
    const used = shirts.map(() => 0)
    for (const { agent, pose, index, track } of frame.visible) {
      const { x, y, yaw } = pose
      if (agent.body === 'walk') {
        const c = index % shirts.length,
          slot = used[c]++,
          list = people[c]
        if (!list[slot]) {
          const actor = pedestrian(shirts[c])
          actor.person.traverse((node) => {
            if (node instanceof T.Mesh) node.material.clippingPlanes = null
          })
          scene.add(actor.person)
          list.push(actor)
        }
        const { person, stride } = list[slot]
        person.visible = true
        person.position.set(x, 0, -y)
        person.rotation.y = Math.PI / 2 + yaw
        stride(pose.travelled + index * 0.37, T.MathUtils.smoothstep(pose.speed, 0.18, 0.78))
        continue
      }
      const mesh = batch(agent, index)
      const [length, width] = source.sizes[agent.body]
      const spec = chassis[agent.body]
      matrix.makeRotationY(yaw).setPosition(x, 0, -y)
      mesh.setMatrixAt(mesh.count++, matrix)
      temp
        .makeTranslation(-0.08, 0.018, 0)
        .scale(scale.set(length * 0.99, 1, width * 1.07))
        .premultiply(matrix)
      shadows.setMatrixAt(shadows.count++, temp)
      for (const axle of spec.axles) {
        for (const sign of [-1, 1]) {
          const dz = sign * (width * 0.5 - spec.width * 0.29)
          const angles = wheelPose(pose, track, agent.body, dz, axle === spec.front)
          temp
            .makeTranslation(axle, spec.radius + 0.008, dz)
            .multiply(steer.makeRotationY(angles.steer))
            .multiply(spin.makeRotationZ(angles.roll))
            .scale(scale.set(spec.radius, spec.radius, spec.width))
            .premultiply(matrix)
          wheels.setMatrixAt(wheels.count++, temp)
        }
      }
    }
    for (const m of [...fleets.values(), wheels, shadows]) {
      if (m.count) {
        m.instanceMatrix.clearUpdateRanges()
        m.instanceMatrix.addUpdateRange(0, m.count * 16)
        m.instanceMatrix.needsUpdate = true
      }
    }
    people.forEach((list, c) => {
      for (let i = used[c]; i < list.length; i++) list[i].person.visible = false
    })
  }
}
