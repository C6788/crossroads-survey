import * as T from 'three'
import { bearings, type Survey } from '../survey/types'
import { queueAt, activeAt } from '../survey/motion'
import { createFleet } from './flow'
import { approaches } from './lanes'
import { addPedestrianSignals } from './pedestrianSignals'
import { createWalkers } from './walkers'
import { signal } from './timing'
import { walkRemaining } from '../survey/signals'
import { phaseAt, type Simulation } from '../control/replay'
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

export function addTraffic(scene: T.Scene, simulation = false) {
  const fleet = createFleet()
  const walkers = simulation ? null : createWalkers(scene)
  const arms = signalArms(scene, simulation)
  const groups = arms.map((a) => a.arm)
  return (time: number, scale: number, survey: Survey | Simulation) => {
    const current = 'lights' in survey ? (() => {
      const [, , direction, lamp] = phaseAt(survey.lights, time)
      return { w: { direction }, light: ({ g:'green', y:'amber', r:'red' } as const)[lamp] }
    })() : signal(survey, time)
    const trips = activeAt(survey, time)
    fleet.draw(trips, groups, time, scale)
    if ('people' in survey) walkers?.(time, survey.people)
    arms.forEach(({ heads, pedestrian }, i) => {
      for (const set of heads) set(current.w.direction === bearings[i] ? current.light : 'red')
      if (!pedestrian || !('people' in survey)) return
      for (const side of ['inbound', 'outbound'] as const) {
        const remaining = walkRemaining(survey, time, bearings[i], side === 'outbound')
        pedestrian[side](remaining > 0, false)
      }
    })
    return queueAt(trips, time)
  }
}

export function signalArms(scene: T.Scene, simulation: boolean, roads = approaches) {
  return roads.map((road, i) => {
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
      pedestrian: simulation ? null : addPedestrianSignals(arm, road),
    }
  })
}
