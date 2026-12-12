import { benches, hoops, type Activity } from './campus'
import * as T from 'three'
import { randomSource } from './ground'
import { approaches, edge } from './lanes'

// Clip moving models at the square boundary, even partway through a stride.
export const boundaryPlanes = [
  new T.Plane(new T.Vector3(1, 0, 0), edge),
  new T.Plane(new T.Vector3(-1, 0, 0), edge),
  new T.Plane(new T.Vector3(0, 0, 1), edge),
  new T.Plane(new T.Vector3(0, 0, -1), edge),
]

const box = new T.BoxGeometry().toNonIndexed()
const crown = new T.DodecahedronGeometry(0.5, 0)
const material = () => new T.MeshLambertMaterial({ vertexColors: true, flatShading: true })

// Batch the scenery into a single draw call, keeping one transform per moving car.
export class Model {
  vertices: number[] = []
  colors: number[] = []
  add(x: number, y: number, z: number, w: number, h: number, d: number, hex: string, angle = 0, shape = box) {
    const src = shape.getAttribute('position')
    const color = new T.Color(hex)
    const cos = Math.cos(angle),
      sin = Math.sin(angle)
    for (let i = 0; i < src.count; i++) {
      const dx = src.getX(i) * w,
        dz = src.getZ(i) * d
      this.vertices.push(x + dx * cos + dz * sin, y + src.getY(i) * h, z - dx * sin + dz * cos)
      this.colors.push(color.r, color.g, color.b)
    }
  }
  mesh() {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(this.vertices, 3))
    geometry.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    geometry.computeVertexNormals()
    const mesh = new T.Mesh(geometry, material())
    mesh.receiveShadow = true
    return mesh
  }
}

export function scenery() {
  const model = new Model()
  // Keep the campus and each island together as the two road axes widen.
  const { dx, dz } = approaches[0]
  const add = (...args: Parameters<Model['add']>) => {
    args[0] += Math.sign(args[0]) * dx
    args[2] += Math.sign(args[2]) * dz
    model.add(...args)
  }
  const rand = randomSource(731)
  const greens = ['#467c38', '#529444', '#81b64c', '#66923d', '#357049', '#81ac38']
  function tree(x: number, z: number, h: number, variant = 0) {
    const color = greens[variant % greens.length]
    add(x, h * 0.31, z, 0.39, h * 0.62, 0.39, '#875c36')
    add(x, 0.055, z, 1.4, 0.11, 1.4, '#738448')
    add(x, h * 0.76, z, h * 0.6, h * 0.74, h * 0.61, color, rand() * 3, crown)
    for (let i = 0; i < 9; i++) {
      const a = rand() * Math.PI * 2
      const r = rand() * 0.13 * h
      const size = (0.24 + rand() * 0.19) * h
      add(
        x + r * Math.cos(a),
        h * (0.56 + rand() * 0.38),
        z + r * Math.sin(a),
        size,
        size * 1.2,
        size,
        color,
        a,
        crown,
      )
    }
  }
  function bush(x: number, z: number) {
    add(x, 0.6, z, 1.95, 1.35, 1.8, greens[Math.floor(rand() * 6)], rand(), crown)
  }
  function bench(x: number, z: number, rotate = false) {
    for (const offset of [-1, 1]) {
      add(x + (rotate ? 0 : offset), 0.34, z + (rotate ? offset : 0), 0.21, 0.68, 0.25, '#484645')
    }
    for (const k of [-0.3, 0, 0.3])
      add(
        x + (rotate ? k : 0),
        0.71,
        z + (rotate ? 0 : k),
        2.86,
        0.14,
        0.24,
        '#ae693b',
        rotate ? Math.PI / 2 : 0,
      )
    add(
      x + (rotate ? 0.4 : 0),
      1.07,
      z + (rotate ? 0 : 0.4),
      2.86,
      0.42,
      0.13,
      '#b47646',
      rotate ? Math.PI / 2 : 0,
    )
  }
  // North and south campus greens.
  for (const [x, z, h] of [
    [-41, -41, 5.6],
    [-41, -34, 4.7],
    [-39, -29, 3.4],
    [-23, -42, 6],
    [-22, -26, 4],
    [-24, -33, 3],
    [23, 40, 6],
    [19, 34, 4.5],
    [19, 30, 3.7],
    [25, 36, 3.7],
    [36, 32, 6.3],
    [40, 39, 5.8],
    [39, 33, 3.8],
    [38, 20, 4],
    [30, 19, 3.4],
    [-40, 31, 4.9],
    [-42, 35, 4.1],
    [-39, 39, 5.3],
    [-36, 41, 4],
    [-32, 34, 3.4],
  ])
    tree(x, z, h, Math.floor(rand() * 6))
  for (let i = 0; i < 7; i++) tree(18 + i * 4, -41, 4.1 + rand() * 3.1, i + 1)
  for (let i = 0; i < 4; i++) tree(26 + i * 5, -20.8, 3.7 + rand() * 2.5, i + 3)
  for (let i = 0; i < 8; i++) {
    bush(-42 + i * 1.66, 18.7)
    bush(-18.7, 30 + i * 1.8)
    bush(24 + rand() * 18, -23.2)
    bush(32 + rand() * 10, 23 + rand() * 12)
  }
  for (const seat of benches) bench(seat.x, seat.z, seat.rotated)
  for (let i = 0; i < 4; i++) {
    const cos = Math.round(Math.cos((Math.PI * i) / 2)),
      sin = Math.round(Math.sin((Math.PI * i) / 2))
    const local = (x: number, z: number) => [x * cos - z * sin, x * sin + z * cos] as const
    const road = approaches[i]
    if (road.inboundStart + road.throughStart > 2) {
      const middle = (road.inboundStart - road.throughStart) / 2
      for (let s = road.stop + 2; s < edge - 1; s += 1.65) {
        const [mx, mz] = local(-s, middle)
        model.add(mx, 0.36, mz, 1.85, 0.9, 1.85, greens[Math.floor(s) % 4], s, crown)
      }
    }
    const [x, z] = local(19, 13.35)
    add(x, 2.42, z, 0.17, 4.84, 0.17, '#46505a')
    add(x, 4.72, z, 0.64, 0.24, 0.63, '#64717b')
    const [a, b] = local(-23.2, 12.25)
    add(a, 2.6, b, 0.13, 5.2, 0.13, '#5f6369')
    add(a, 5.27, b, 1.05, 0.19, 0.63, '#f8f5da', (-i * Math.PI) / 2)
    tree(...local(-19.4, 13.55), 3.65 + rand() * 0.65, i + 1)
    bush(...local(-13.05, 20.35))
    for (const pos of [-34, -37, -40, -43]) {
      const [x1, z1] = local(pos, 14.65)
      add(x1, 0.41, z1, 0.1, 0.82, 0.1, '#848884')
    }
    const [rx, rz] = local(-38.5, 14.65)
    for (const height of [0.38, 0.78]) add(rx, height, rz, 9, 0.07, 0.07, '#969b9c', (-i * Math.PI) / 2)
  }
  for (const x of hoops) {
    add(x, 1.42, -31.25, 0.13, 2.84, 0.13, '#e4e7dd')
    add(x, 2.98, -31.25, 0.12, 1, 1.7, '#ffffff')
    const rimX = x + (x < 30 ? 0.37 : -0.37)
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6
      add(rimX + 0.3 * Math.cos(a), 2.67, -31.25 + 0.3 * Math.sin(a),
        0.17, 0.07, 0.07, '#ff7736', -a - Math.PI / 2)
    }
  }
  for (const z of [-38, -24.5]) {
    for (let i = 0; i <= 8; i++) add(21.4 + i * 2.7, 1.5, z, 0.1, 3, 0.11, '#3b644c')
    for (let y = 0.45; y <= 3; y += 0.6) add(32.2, y, z, 21.6, 0.04, 0.04, '#567865')
  }
  const mesh = model.mesh()
  mesh.castShadow = true
  return mesh
}

// Local +Z is the walking direction. Each joint pivots at the hip or shoulder.
export function pedestrian(color: string) {
  const person = new T.Group()
  const body = new Model()
  body.add(0, 1.1, 0, 0.47, 0.7, 0.36, color)
  body.add(0, 1.62, 0, 0.37, 0.38, 0.39, '#e6af85')
  body.add(0, 1.8, -0.02, 0.4, 0.17, 0.43, '#413637')
  body.add(0, 1.12, -0.22, 0.36, 0.44, 0.16, '#38465b')
  person.add(body.mesh())
  const limbs = [-1, 1].map((side) => {
    const leg = new Model()
    leg.add(0, -0.36, 0, 0.18, 0.76, 0.21, '#34394b')
    leg.add(0, -0.74, 0.04, 0.19, 0.12, 0.31, '#252934')
    const foot = leg.mesh()
    foot.position.set(side * 0.12, 0.8, 0)
    const arm = new Model()
    arm.add(0, -0.2, 0, 0.15, 0.5, 0.2, color)
    arm.add(0, -0.52, 0, 0.14, 0.19, 0.16, '#e6af85')
    const hand = arm.mesh()
    hand.position.set(side * 0.29, 1.36, 0)
    person.add(foot, hand)
    return { foot, hand, side }
  })
  const unit = (value: number) => T.MathUtils.clamp(value, 0, 1)
  let folded: T.Mesh | undefined
  let ball: T.Mesh | undefined
  function activity(action: Activity, elapsed: number) {
    person.rotation.y = action.yaw
    if (action.kind === 'sit') {
      if (!folded) {
        const legs = new Model()
        for (const side of [-0.12, 0.12]) {
          legs.add(side, 0.83, 0.2, 0.18, 0.18, 0.47, '#34394b')
          legs.add(side, 0.59, 0.42, 0.18, 0.46, 0.19, '#34394b')
          legs.add(side, 0.35, 0.47, 0.19, 0.12, 0.31, '#252934')
        }
        folded = legs.mesh()
        person.add(folded)
      }
      person.position.y = 0.04
      folded.visible = true
      for (const { foot, hand } of limbs) {
        foot.visible = false
        hand.rotation.x = -0.65
      }
      return
    }
    if (!ball) {
      ball = new T.Mesh(new T.SphereGeometry(0.18, 10, 8), new T.MeshLambertMaterial({ color: '#e87724' }))
      person.add(ball)
    }
    const t = elapsed % action.interval
    const lift = unit(t / 0.45)
    const flight = unit((t - 0.45) / 1.05)
    const back = unit((t - 1.5) / 1.2)
    const jump = 0.28 * Math.sin(Math.PI * unit((t - 0.18) / 0.62))
    person.position.y = jump
    for (const { hand } of limbs) hand.rotation.x = -0.65 - 2.05 * lift * (1 - flight)
    ball.visible = true
    const handZ = 0.32
    const z = handZ + (action.range - handZ) * flight * (1 - back)
    let height = 1.06 + 0.91 * lift + jump
    if (t >= 0.45) height = 2.19 + 0.48 * flight + 4.9 * flight * (1 - flight)
    if (t >= 1.5) {
      // Drop from the rim, bounce once, and return to the shooter's hands.
      height = back < 0.52 ? 2.67 - 2.49 * (back / 0.52) ** 2
        : 0.18 + 0.88 * ((back - 0.52) / 0.48) + 0.52 * Math.sin(Math.PI * (back - 0.52) / 0.48)
    }
    ball.position.set(0, height - jump, z)
  }
  function stride(distance: number) {
    if (folded) folded.visible = false
    if (ball) ball.visible = false
    const swing = Math.sin((distance * Math.PI) / 0.77)
    person.position.y = -0.035 * swing ** 2
    for (const { foot, hand, side } of limbs) {
      foot.visible = true
      foot.rotation.x = side * swing * 0.48
      hand.rotation.x = -side * swing * 0.39
    }
  }
  person.traverse((node) => {
    if (node instanceof T.Mesh) node.material.clippingPlanes = boundaryPlanes
  })
  return { person, stride, activity }
}
