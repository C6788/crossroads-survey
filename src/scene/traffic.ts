import * as T from 'three'
import { phaseIndex } from '../survey'
import { createFleet, createFlow } from './flow'
import { approaches, edge, laneWidth, zebraOffset, zebraWidth, type Approach, type Lane } from './lanes'
import { addPedestrianSignals } from './pedestrianSignals'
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

function mainRoute(road: Approach, lane: Lane, movement: 'left' | 'straight') {
  // Concentric turns end tangent to separate receiving lanes. Progress is
  // arc length, so spacing and speed also hold through the bend.
  const cz = -road.halfWidth - 1.8
  const r = lane.center - cz
  const cx = lane.leftExit - r
  const turnLength = (r * Math.PI) / 2
  function pose(x: number) {
    const distance = x - cx
    if (movement === 'straight' || distance <= 0) return { x, z: lane.center, angle: 0 }
    if (distance >= turnLength) return { x: lane.leftExit, z: cz - (distance - turnLength), angle: Math.PI / 2 }
    const angle = distance / r
    return { x: cx + r * Math.sin(angle), z: cz + r * Math.cos(angle), angle }
  }
  return {
    name: movement + '-' + (lane.index + 1),
    movement,
    outer: lane.index === road.lanes.length - 1,
    entry: -edge,
    stop: -road.stop - 0.5,
    finish: movement === 'left' ? cx + turnLength + cz + edge : edge,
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
  const walkers = createWalkers(scene)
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
    const laneFlows = road.lanes.map((lane) => {
      const primary = mainRoute(road, lane, lane.marking === 'left' ? 'left' : 'straight')
      const alternate = lane.marking === 'shared' ? mainRoute(road, lane, 'left') : undefined
      const flow = createFlow(arm, fleet, primary, alternate)
      const exits = (alternate ? [primary, alternate] : [primary]).map((route) => {
        const exit = (i + (route.movement === 'left' ? 1 : 2)) % 4
        return { exit, movement: route.movement, clearAt: route.finish - edge + approaches[exit].stop }
      })
      return { flow, exits, lane }
    })
    const lanes = laneFlows.map(({ flow, exits, lane }) => {
      const inside = laneFlows[lane.index - 1]
      const outside = laneFlows[lane.index + 1]
      const hasTurningNeighbor = inside?.lane.marking === 'left' || (outside && outside.lane.marking !== 'straight')
      const blocked =
        lane.marking !== 'straight' && hasTurningNeighbor
          ? (type: VehicleType, readyFor: number) =>
              !!(inside?.flow.blocksTurn(type, readyFor, true) || outside?.flow.blocksTurn(type, readyFor, false))
          : undefined
      const entryClear = zebraOffset + zebraWidth / 2 - road.stop + 0.5
      return { flow, exits, entryClear, blocked }
    })
    return {
      phaseId,
      heads,
      pedestrianLights: addPedestrianSignals(arm, road),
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
      for (const { flow, exits, entryClear } of lanes) {
        if (flow.occupiedUntil(entryClear)) clear[i] = false
        for (const { exit, movement, clearAt } of exits) {
          if (!flow.occupiedUntil(clearAt, movement)) continue
          clear[exit] = false
          if (phaseId !== phase.index) greenSeconds = 0
        }
      }
    })
    const slipClear = arms.map(({ bypass }) => bypass.canYield(slipCrossing + 2.1))
    walkers.step(dt, time, phase, clear, slipClear)
    arms.forEach(({ phaseId, lanes, bypass }, i) => {
      bypass.step(dt, walkers.crossings[i].slipOccupied ? 0 : Infinity)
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
    return arms.map(({ phaseId, heads, pedestrianLights, lanes, bypass }, i) => {
      const light = phase.index === phaseId ? phase.light : 'red'
      for (const setLight of heads) setLight(light)
      const { mainOpen, mainOccupied } = walkers.crossings[i]
      // Flash green while the last walkers finish and new arrivals wait.
      pedestrianLights(mainOpen || (mainOccupied && time % 1 < 0.5), mainOccupied)
      bypass.draw()
      return lanes.reduce((total, { flow }) => total + flow.draw(), 0)
    })
  }
}
