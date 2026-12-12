import * as T from 'three'
import { phaseIndex } from '../survey'
import { approaches } from './lanes'
import { pedestrian } from './models'
import { createFootpaths, crossingHalfLength, type Waypoint } from './footpaths'
import { demoCycle, demoPhases, signal } from './timing'

const shirts = ['#f6b13b', '#c94733', '#f3eee2', '#3882ae', '#389675', '#6560a4', '#de7552']
const random = T.MathUtils.randFloat
const maxCrossingSpeed = 2
type Phase = ReturnType<typeof signal>

// Only vehicles from the next clockwise arm miss this zebra on both
// through and left turns. Use the preceding clearance once the last car exits.
const protection = approaches.map((_, i) => {
  const phase = phaseIndex(approaches[(i + 1) % 4].direction)
  return { phase, end: demoPhases[(phase + 1) % 4].start }
})
function secondsAvailable(i: number, time: number, phase: Phase) {
  const window = protection[i]
  if (phase.index !== window.phase && !(phase.light !== 'green' && (phase.index + 1) % 4 === window.phase))
    return 0
  return (window.end - time + demoCycle) % demoCycle
}

function startTrip(model: ReturnType<typeof pedestrian>, path: Waypoint[]) {
  const { person, stride } = model
  person.visible = true
  person.position.set(path[0].x, 0, path[0].z)
  person.rotation.y = Math.atan2(path[1].x - path[0].x, path[1].z - path[0].z)
  stride(0)
  return {
    person,
    stride,
    animate: model.activity,
    elapsed: 0,
    path,
    next: 1,
    distance: 0,
    pace: random(1.18, 1.65),
    crossingSpeed: 0,
    reaction: 0,
  }
}
type Walker = ReturnType<typeof startTrip>

// People on the pavement follow a slower walker and queue behind anyone
// waiting for the same crossing. Never stop a person already on a zebra.
function sidewalkPace(w: Walker, walkers: Walker[], ux: number, uz: number) {
  let pace = w.pace
  const gate = w.path[w.next + 1]?.crossing
  for (const other of walkers) {
    if (w === other || other.path[other.next - 1].activity) continue
    const dx = other.person.position.x - w.person.position.x
    const dz = other.person.position.z - w.person.position.z
    const d2 = dx * dx + dz * dz
    if (d2 > 2.56 || dx * ux + dz * uz <= 0 || Math.abs(dx * uz - dz * ux) > 0.7) continue
    const ahead = other.path[other.next]
    const sameGate =
      gate?.kind === 'slip' &&
      ahead.crossing?.kind === 'slip' &&
      gate.arm === ahead.crossing.arm &&
      gate.side === ahead.crossing.side
    // Compare along the average heading so two paths merging at an angle
    // cannot both consider the other person to be in front.
    const ox = ahead.x - other.person.position.x
    const oz = ahead.z - other.person.position.z
    const length = Math.hypot(ox, oz)
    const following =
      !ahead.crossing &&
      ux * ox + uz * oz > 0.45 * length &&
      dx * (ux * length + ox) + dz * (uz * length + oz) > 0
    if (following || sameGate) pace = Math.min(pace, Math.max(0, (Math.sqrt(d2) - 0.85) * 2.5))
  }
  return pace
}

export function createWalkers(scene: T.Scene) {
  const route = createFootpaths()
  const pool: ReturnType<typeof pedestrian>[] = []
  const walkers: Walker[] = []
  const entrances = approaches.flatMap((_, corner) =>
    [-1, 0, 1].map((side) => ({ corner, side, wait: random(0, 11) })),
  )
  const headway = approaches.map(() => [0, 0])
  const crossings = approaches.map(() => ({
    seconds: 0,
    mainOpen: false,
    mainOccupied: false,
    slipOccupied: false,
  }))

  function arrive(corner: number, side: number) {
    let model = pool.find(({ person }) => !person.visible)
    if (!model) {
      model = pedestrian(shirts[T.MathUtils.randInt(0, shirts.length - 1)])
      model.person.name = 'pedestrian'
      scene.add(model.person)
      pool.push(model)
    }
    walkers.push(startTrip(model, route(corner, side)))
  }

  function step(dt: number, time: number, phase: Phase, clear: boolean[], slipClear: boolean[]) {
    for (const gate of entrances) {
      gate.wait -= dt
      if (gate.wait <= 0) {
        if (walkers.length < 40) arrive(gate.corner, gate.side)
        gate.wait = gate.side === 0 && gate.corner === 2 ? random(7, 14) : random(10, 29)
      }
    }
    crossings.forEach((state, arm) => {
      state.seconds = secondsAvailable(arm, time, phase) - 0.8
      state.mainOpen = clear[arm] && 2 * crossingHalfLength(arm) <= maxCrossingSpeed * state.seconds
      state.mainOccupied = false
      state.slipOccupied = false
    })
    for (const gap of headway) {
      gap[0] -= dt
      gap[1] -= dt
    }
    for (let i = walkers.length - 1; i >= 0; i--) {
      const w = walkers[i]
      const { person, stride, path, next } = w
      const action = path[next - 1].activity
      if (action && w.elapsed < action.seconds) {
        w.elapsed += dt
        w.animate(action, w.elapsed)
        continue
      }
      const { x, z, crossing, visit, release } = path[next]
      const dx = x - person.position.x
      const dz = z - person.position.z
      const remaining = Math.hypot(dx, dz)
      const yaw = Math.atan2(dx, dz) - person.rotation.y
      person.rotation.y += T.MathUtils.clamp(Math.atan2(Math.sin(yaw), Math.cos(yaw)), -5 * dt, 5 * dt)

      // Decide only at the curb. Once committed, keep walking to the far island.
      if (crossing && !w.crossingSpeed) {
        if (crossing.kind === 'main') {
          const { arm } = crossing.track
          const { mainOpen, seconds } = crossings[arm]
          if (!mainOpen) continue
          w.reaction -= dt
          if (w.reaction > 0 && remaining < maxCrossingSpeed * (seconds - 0.15)) continue
          w.crossingSpeed = Math.max(w.pace + 0.14, remaining / seconds)
        } else {
          w.reaction -= dt
          if (w.reaction > 0) continue
          const { arm, side } = crossing
          const lane = side > 0 ? 1 : 0
          if (!slipClear[arm] || headway[arm][lane] > 0) continue
          headway[arm][lane] = 1.9
          w.crossingSpeed = w.pace + 0.1
        }
      }
      if (crossing?.kind === 'slip') crossings[crossing.arm].slipOccupied = true
      if (crossing?.kind === 'main') crossings[crossing.track.arm].mainOccupied = true

      // A fractional final step can round exactly onto a waypoint.
      const length = Math.max(remaining, 1e-7)
      const pace = w.crossingSpeed || sidewalkPace(w, walkers, dx / length, dz / length)
      if (pace < 0.08) {
        stride(0)
        continue
      }
      const travel = Math.min(remaining, pace * dt)
      person.position.x += dx * (travel / length)
      person.position.z += dz * (travel / length)
      w.distance += travel
      stride(w.distance)
      if (remaining - travel > 1e-7) continue
      person.position.x = x
      person.position.z = z
      if (crossing?.kind === 'main') crossing.track.reserved = false
      const detour = visit?.()
      if (detour) path.splice(next + 1, 0, ...detour)
      release?.()
      w.elapsed = 0
      w.crossingSpeed = 0
      w.next++
      if (w.next === path.length) {
        person.visible = false
        walkers.splice(i, 1)
      } else if (path[w.next].crossing) {
        w.reaction = random(0.25, 1.3)
        stride(0)
        w.distance = 0
      }
    }
  }
  return { step, crossings }
}
