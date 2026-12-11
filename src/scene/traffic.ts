import * as T from 'three'
import { phaseIndex } from '../survey'
import { createFleet, createFlow } from './flow'
import { approaches, edge, laneWidth, zebraOffset, zebraWidth, type Approach, type Lane } from './lanes'
import { arcLength, bend, giveWay, slipCrossing, slipPose } from './slip'
import { demoCycle, demoPhases, signal } from './timing'
import { createWalkers } from './walkers'
import type { VehicleType } from './vehicles'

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

function mainRoute(road: Approach, lane: Lane) {
  // Concentric turns end tangent to separate receiving lanes. Progress is
  // arc length, so spacing and speed also hold through the bend.
  const cz = -road.halfWidth - 1.8
  const r = lane.center - cz
  const cx = lane.exit - r
  const turnLength = (r * Math.PI) / 2
  function pose(x: number) {
    const distance = x - cx
    if (!lane.turn || distance <= 0) return { x, z: lane.center, angle: 0 }
    if (distance >= turnLength) return { x: lane.exit, z: cz - (distance - turnLength), angle: Math.PI / 2 }
    const angle = distance / r
    return { x: cx + r * Math.sin(angle), z: cz + r * Math.cos(angle), angle }
  }
  return {
    name: (lane.turn ? 'left-' : 'straight-') + (lane.index + 1),
    movement: lane.turn ? 'left' : 'straight',
    outer: lane.index === road.lanes.length - 1,
    entry: -edge,
    stop: -road.stop - 0.5,
    finish: lane.turn ? cx + turnLength + cz + edge : edge,
    bendEnd: cx + turnLength,
    pose,
  } as const
}

function rightRoute(road: Approach) {
  return {
    name: 'right-turn',
    movement: 'right',
    outer: true,
    entry: bend + road.dx - edge,
    stop: giveWay - 0.5,
    finish: arcLength + edge - road.dz - bend,
    bendEnd: arcLength,
    pose(distance: number) {
      const { x, z, angle } = slipPose(distance)
      return { x: x - road.dx, z: z + road.dz, angle: -angle }
    },
  } as const
}

export function addTraffic(scene: T.Scene) {
  const fleet = createFleet()
  const walk = createWalkers(scene)
  const arms = approaches.map((road, i) => {
    const arm = new T.Group()
    arm.name = road.direction
    arm.rotation.y = (-i * Math.PI) / 2
    scene.add(arm)
    const mastX = 19 + road.dx
    const pole = 13.35 + road.dz
    const leftZ = road.inboundStart + (road.left * laneWidth) / 2
    const straightZ = road.throughStart + (road.straight * laneWidth) / 2
    const end = leftZ - 1.8
    const mast = new T.Mesh(
      new T.BoxGeometry(0.16, 0.16, pole - end),
      new T.MeshLambertMaterial({ color: '#50565a' }),
    )
    mast.position.set(mastX, 4.73, (pole + end) / 2)
    arm.add(mast)
    const phaseId = phaseIndex(road.direction)
    const heads = [signalHead(arm, mastX, leftZ), signalHead(arm, mastX, straightZ)]
    const flows = road.lanes.map((lane) => createFlow(arm, fleet, mainRoute(road, lane)))
    const lanes = road.lanes.map((lane) => {
      const flow = flows[lane.index]
      const inside = flows[lane.index - 1]
      const outside = lane.index + 1 < road.left ? flows[lane.index + 1] : undefined
      const blocked =
        lane.turn && road.left > 1
          ? (type: VehicleType, readyFor: number) =>
              !!(inside?.blocksTurn(type, readyFor, true) || outside?.blocksTurn(type, readyFor, false))
          : undefined
      const exit = (i + (lane.turn ? 1 : 2)) % 4
      const entryClear = zebraOffset + zebraWidth / 2 - road.stop + 0.5
      const exitClear = flow.finish - edge + approaches[exit].stop
      return { flow, exit, entryClear, exitClear, blocked }
    })
    return {
      phaseId,
      heads,
      lanes,
      bypass: createFlow(arm, fleet, rightRoute(road)),
    }
  })

  const flows = arms.flatMap(({ lanes, bypass }) => [...lanes.map(({ flow }) => flow), bypass])

  function step(time: number, dt: number) {
    const phase = signal(time)
    const { start, green } = demoPhases[phase.index]
    const clear = [true, true, true, true]
    let greenSeconds = phase.light === 'green' ? start + green - time : 0
    // Give the last cars from the preceding phase time to clear the far
    // zebra. A car past its line always completes its movement.
    arms.forEach(({ phaseId, lanes }, i) => {
      for (const { flow, exit, entryClear, exitClear } of lanes) {
        if (flow.occupiedUntil(entryClear)) clear[i] = false
        if (flow.occupiedUntil(exitClear)) {
          clear[exit] = false
          if (phaseId !== phase.index) greenSeconds = 0
        }
      }
    })
    const slipClear = arms.map(({ bypass }) => bypass.canYield(slipCrossing + 2.1))
    const yielding = walk(dt, time, phase, clear, slipClear)
    arms.forEach(({ phaseId, lanes, bypass }, i) => {
      bypass.step(dt, yielding[i] ? 0 : Infinity)
      for (const { flow, blocked } of lanes)
        flow.step(dt, phaseId === phase.index ? greenSeconds : 0, blocked)
    })
    // A wave of departures can raise the live share without a new truck.
    // Bring forward a passenger car only where a full safe slot is available.
    if (fleet.needsCar()) {
      const first = T.MathUtils.randInt(0, flows.length - 1)
      for (let i = 0; i < flows.length && fleet.needsCar(); i++) {
        flows[(first + i) % flows.length].admitCar()
      }
    }
  }

  // Start with a full cycle so people have time to reach the islands
  // from the outer sidewalks. Trips and queues carry across the clock wrap.
  let previous = -demoCycle
  return (time: number) => {
    // On returning from a suspended tab, replay one full cycle plus its
    // remainder instead of integrating hours of skipped animation.
    const gap = time - previous
    const elapsed = gap > demoCycle ? demoCycle + (gap % demoCycle) : gap
    const steps = Math.ceil(elapsed * 30)
    for (let i = 0; i < steps; i++) {
      step((previous + (elapsed * i) / steps + demoCycle) % demoCycle, elapsed / steps)
    }
    previous = time
    const phase = signal(time)
    return arms.map(({ phaseId, heads, lanes, bypass }) => {
      const light = phase.index === phaseId ? phase.light : 'red'
      for (const setLight of heads) setLight(light)
      bypass.draw()
      return lanes.reduce((total, { flow }) => total + flow.draw(), 0)
    })
  }
}
