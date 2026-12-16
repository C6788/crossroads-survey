import * as T from 'three'
import { survey, bearings, lengths } from '../survey'
import { queueAt, activeAt } from '../survey/motion'
import { createFleet } from './flow'
import { approaches } from './lanes'
import { addPedestrianSignals } from './pedestrianSignals'
import { createWalkers } from './walkers'
import { signal, waitFor } from './timing'
import { seedPeople } from './peopleRandom'
const activeColors = { red: '#ff392b', amber: '#ffc028', green: '#19f786' }
type Light = keyof typeof activeColors

function signalHead(parent: T.Group, x: number, z: number) {
  const head = new T.Group()
  // The signal is across the intersection from its incoming lane. The
  // emitting face points back towards the centre, along this arm's -X.
  head.position.set(x, 4.45, z)
  head.rotation.y = Math.PI
  const depth = 0.5
  const box = new T.Mesh(
    new T.BoxGeometry(depth, 1.88, 4.06),
    new T.MeshLambertMaterial({ color: '#171e29' }),
  )
  head.add(box)
  const lamps = (['red', 'amber', 'green'] as const).map((color, i) => {
    const lamp = new T.Mesh(new T.CircleGeometry(0.58, 24), new T.MeshBasicMaterial({ side: T.FrontSide }))
    lamp.rotation.y = Math.PI / 2
    lamp.position.set(depth / 2 + 0.005, 0, (1 - i) * 1.3)
    head.add(lamp)
    return { lamp, color }
  })
  parent.add(head)
  let last: Light | undefined
  return (light: Light) => {
    if (last === light) return
    for (const { lamp, color } of lamps) {
      lamp.material.color.set(color === light ? activeColors[color] : '#353c47')
    }
    last = light
  }
}

export function addTraffic(scene: T.Scene) {
  const fleet = createFleet()
  seedPeople(117)
  let walkers = createWalkers(scene)
  const arms = approaches.map((road, i) => {
    const arm = new T.Group()
    arm.name = road.direction
    arm.rotation.y = (-i * Math.PI) / 2
    scene.add(arm)
    const mastX = 19 + road.dx
    const pole = 13.35 + road.dz
    const leftZ = road.inboundStart + (road.left * road.laneWidth) / 2
    const straightZ = road.throughStart + (road.straight * road.laneWidth) / 2
    const end = leftZ - 1.8
    const mast = new T.Mesh(
      new T.BoxGeometry(0.16, 0.16, pole - end),
      new T.MeshLambertMaterial({ color: '#50565a' }),
    )
    mast.position.set(mastX, 4.73, (pole + end) / 2)
    arm.add(mast)
    return {
      arm,
      heads: [signalHead(arm, mastX, leftZ), signalHead(arm, mastX, straightZ)],
      pedestrian: addPedestrianSignals(arm, road),
    }
  })
  const groups = arms.map((a) => a.arm)
  // Pre-index pedestrian conflict windows, including the downstream zebra.
  const blocks = approaches.map(() => ({
    inbound: [] as number[][],
    outbound: [] as number[][],
    slip: [] as number[][],
  }))
  for (const v of survey.trips) {
    const i = bearings.indexOf(v.dir)
    const t = v.cross
    const tail = lengths[v.body] / 6
    if (v.turn === '右转') blocks[i].slip.push([t - 1, t + 1.4 + tail])
    else {
      const exit = (i + (v.turn === '左转' ? 1 : v.turn === '直行' ? 2 : 0)) % 4
      blocks[i].inbound.push([t - 0.6, t + 2 + tail])
      blocks[exit].outbound.push([t + 1, t + 7 + tail])
    }
  }
  for (const b of blocks) for (const list of Object.values(b)) list.sort((a, b) => a[0] - b[0])
  function free(slots: number[][], t: number) {
    let lo = 0,
      hi = slots.length
    while (lo < hi) {
      const i = (lo + hi) >> 1
      if (slots[i][0] < t - 12) lo = i + 1
      else hi = i
    }
    while (lo < slots.length && slots[lo][1] < t) lo++
    return Math.max(0, (slots[lo]?.[0] ?? Infinity) - t)
  }
  let tick = -10000
  function people(time: number) {
    const end = Math.floor(time * 15)
    if (end < tick || end - tick > 120) {
      seedPeople(117)
      walkers = createWalkers(scene, walkers.pool)
      tick = end - 900
    }
    while (tick < end) {
      const t = ++tick / 15
      const available = blocks.map((b, i) => ({
        inbound: Math.min(free(b.inbound, t), waitFor(bearings[i], t)),
        outbound: Math.min(
          free(b.outbound, t),
          waitFor(bearings[(i + 2) % 4], t),
          waitFor(bearings[(i + 3) % 4], t),
        ),
      }))
      walkers.step(
        1 / 15,
        available,
        blocks.map((b) => free(b.slip, t) > 6.5),
      )
    }
  }
  return (time: number, scale: number) => {
    const current = signal(time)
    const trips = activeAt(survey, time)
    fleet.draw(trips, groups, time, scale)
    people(time)
    arms.forEach(({ heads, pedestrian }, i) => {
      for (const set of heads) set(current.w.direction === bearings[i] ? current.light : 'red')
      for (const side of ['inbound', 'outbound'] as const) {
        const { open, occupied } = walkers.crossings[i][side]
        pedestrian[side](open || (occupied && time % 1 < 0.5), occupied)
      }
    })
    return queueAt(trips, time)
  }
}
