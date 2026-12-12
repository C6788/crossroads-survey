import * as T from 'three'
import {
  hitchFromNose,
  isHeavyTruck,
  steerAxle,
  trailerAxle,
  vehicle,
  vehicleLengths,
  type VehicleType,
} from './vehicles'

const palette = [
  '#f9f8ef',
  '#e2e8e8',
  '#e3b22f',
  '#5596dd',
  '#404650',
  '#fcf9ed',
  '#b13e2b',
  '#c6cecf',
  '#fafdfa',
  '#485362',
]
const random = T.MathUtils.randFloat
const braking = 3.6
const minimumGap = 2.2
const largeVehicleLimit = 0.3
const arrivalWindow = 10
const paintOptions: Record<VehicleType, string[]> = {
  car: palette,
  bus: ['#289599'],
  van: ['#4374ab', '#c15636'],
  dump: ['#1c9e78', '#d88c24', '#3479ae', '#c75234'],
  boxTruck: ['#b94e59', '#969d9f', '#4473a6', '#dad9d1', '#338b8b'],
  semi: ['#c73431', '#35629b', '#35816a', '#da802d'],
  trike: ['#a52338', '#326ea5', '#33836e', '#d48923'],
}

const isLarge = (type: VehicleType) => isHeavyTruck(type) || type === 'van' || type === 'bus'

export function createFleet() {
  const pool = new Map<string, T.Mesh[]>()
  const recent: VehicleType[] = []
  let active = 0
  let large = 0

  function choose(route: Route): VehicleType {
    // Check every rolling group of ten arrivals across all arms.
    // Keep headroom on the road as faster passenger cars leave first.
    const canAddLarge =
      large + 1 <= (active + 1) * 0.25 &&
      recent.filter(isLarge).length + 1 <= (recent.length + 1) * largeVehicleLimit
    if (route.outer && !recent.includes('trike') && Math.random() < 0.09) return 'trike'
    if (!canAddLarge) return 'car'
    const roll = Math.random()
    if (route.movement !== 'straight') {
      if (roll < 0.085) return 'semi'
      if (roll < 0.17) return 'boxTruck'
      if (roll < 0.25) return 'dump'
      return 'car'
    }
    if (roll < 0.05) return 'bus'
    if (roll < 0.09) return 'van'
    if (roll < 0.19) return 'semi'
    if (roll < 0.31) return 'boxTruck'
    if (roll < 0.39) return 'dump'
    return 'car'
  }

  function enter(type: VehicleType) {
    const colors = paintOptions[type]
    const color = colors[T.MathUtils.randInt(0, colors.length - 1)]
    const key = type + color
    const models = pool.get(key) ?? []
    let mesh = models.find((model) => !model.visible)
    if (!mesh) {
      mesh = models[0]?.clone() ?? vehicle(color, type)
      models.push(mesh)
      pool.set(key, models)
    }
    mesh.visible = true
    active++
    if (isLarge(type)) large++
    recent.push(type)
    if (recent.length === arrivalWindow) recent.shift()
    return mesh
  }

  function leave(car: Driver) {
    car.mesh.visible = false
    active--
    if (isLarge(car.type)) large--
  }

  return { choose, enter, leave, needsCar: () => large > active * largeVehicleLimit }
}

type Pose = { x: number; z: number; angle: number }
type Route = {
  name: string
  movement: 'straight' | 'left' | 'right'
  outer: boolean
  entry: number
  stop: number
  finish: number
  bendEnd: number
  pose: (distance: number) => Pose
}

type Driver = {
  route: Route
  mesh: T.Mesh
  type: VehicleType
  length: number
  front: number
  speed: number
  cruise: number
  acceleration: number
  gap: number
  stoppingPoint: number
  headway: number
  reaction: number
  wait: number
  reserved: boolean
  readyFor: number
}

function heading(from: Pose, to: Pose) {
  return Math.atan2(from.z - to.z, to.x - from.x)
}

function placeVehicle(car: Driver, route: Route) {
  const { mesh, front, length, type } = car
  const center = front - length / 2
  if (type === 'semi') {
    // Both bodies share the pin. Tracking separate axles along the path
    // lets the tractor lead into a turn and the trailer straighten later.
    const at = front - 0.05 - hitchFromNose
    const pin = route.pose(at)
    const cab = heading(pin, route.pose(at + steerAxle))
    const trailer = heading(route.pose(at - trailerAxle), pin)
    mesh.position.set(pin.x, 0, pin.z)
    mesh.rotation.y = cab
    mesh.children[0].rotation.y = trailer - cab
  } else if (type === 'boxTruck' && route.movement !== 'straight') {
    // A rigid box spans a chord between its axle groups, keeping both
    // overhangs inside the turning envelope.
    const rear = route.pose(center - 3.9)
    const nose = route.pose(center + 3.9)
    mesh.position.set((rear.x + nose.x) / 2, 0, (rear.z + nose.z) / 2)
    mesh.rotation.y = heading(rear, nose)
  } else {
    const { x, z, angle } = route.pose(center)
    mesh.position.set(x, 0, z)
    mesh.rotation.y = angle
  }
}

// On adjacent concentric left turns the outer trailer cuts towards the
// inner lane. Two wide trucks also need clearance for a rigid box's swing.
function turnsConflict(inner: VehicleType, outer: VehicleType) {
  if (outer === 'semi') return true
  if (!isHeavyTruck(inner) || !isHeavyTruck(outer)) return false
  return inner !== 'dump' || outer !== 'dump'
}

export function createFlow(arm: T.Group, fleet: ReturnType<typeof createFleet>, primary: Route, alternate?: Route) {
  const { entry, stop, movement } = primary
  const cars: Driver[] = []
  const meanWait = movement === 'straight' ? 5.8 : 8.5
  let arrival = random(0, meanWait)

  function arrive(forceCar = false) {
    const route = alternate && Math.random() < 0.5 ? alternate : primary
    const requested = forceCar ? 'car' : fleet.choose(route)
    const tail = cars.at(-1)
    const margin = random(0, 0.65)
    const space = tail ? tail.front - tail.length - entry - minimumGap - margin : Infinity
    const extraGap = isHeavyTruck(requested) ? 0.8 : 0
    const type = space >= vehicleLengths[requested] + 0.1 + extraGap ? requested : 'car'
    const length = vehicleLengths[type] + 0.1
    if (space < length) return false
    const heavy = isHeavyTruck(type)
    const trike = type === 'trike'
    const gap = minimumGap + margin + (heavy ? extraGap : 0)
    const mesh = fleet.enter(type)
    mesh.name = route.name
    arm.add(mesh)
    const laneSpeed =
      route.movement === 'right' ? random(5.3, 7.4) : route.movement === 'left' ? random(7.1, 9.1) : random(9.1, 12.2)
    const cruise = trike ? random(4.2, 5.7) : heavy ? laneSpeed * 0.86 : laneSpeed
    cars.push({
      route,
      mesh,
      type,
      front: entry,
      length,
      cruise,
      speed: cruise,
      gap,
      stoppingPoint: stop - margin,
      acceleration: heavy ? random(1.25, 1.85) : trike ? random(1.4, 2.1) : random(2.1, 3.4),
      headway: heavy ? random(1.35, 1.8) : random(0.86, 1.4),
      reaction: random(0.28, 1.16),
      wait: 0,
      reserved: false,
      readyFor: 0,
    })
    return true
  }

  function blocksTurn(type: VehicleType, readyFor: number, inside: boolean) {
    // Once the bend clears, let the longest-waiting lane go first so a
    // steady stream of cars cannot hold a trailer through multiple greens.
    return cars.some(
      (other) =>
        other.route.movement === 'left' &&
        (other.reserved || other.front > stop || other.readyFor > readyFor) &&
        other.front - other.length < other.route.bendEnd + 0.6 &&
        (inside ? turnsConflict(other.type, type) : turnsConflict(type, other.type)),
    )
  }

  function step(
    dt: number,
    greenSeconds: number,
    blocked?: (type: VehicleType, readyFor: number) => boolean,
  ) {
    arrival -= dt
    if (arrival <= 0) {
      arrival += 1.6 - meanWait * Math.log(1 - Math.random())
      arrive()
    }
    let leader: Driver | undefined
    for (const car of cars) {
      let limit = car.cruise
      let boundary = Infinity
      if (leader) {
        boundary = leader.front - leader.length - car.gap
        const space = Math.max(0, boundary - car.front)
        // Reserve the desired headway plus any extra braking distance the
        // follower needs compared with the vehicle ahead.
        const buffer = braking * car.headway
        const safe = Math.sqrt(buffer ** 2 + leader.speed ** 2 + 2 * braking * space) - buffer
        limit = Math.min(limit, safe)
      }
      const distance = stop - car.front
      const tooLate = greenSeconds < 3 && (car.speed < 1 || distance > car.speed * (greenSeconds - 0.3))
      const closed = greenSeconds <= 0 || tooLate
      let yielding = false
      if (blocked && car.route.movement === 'left' && distance >= 0 && (!leader || leader.front > stop)) {
        // Claim the bend before reaching braking distance. Once committed,
        // keep priority through the turn, even when the signal changes.
        const approaching = distance <= car.speed ** 2 / (2 * braking) + 1
        if (approaching) car.readyFor += dt
        if (closed) car.reserved = false
        else if (!car.reserved) {
          yielding = blocked(car.type, car.readyFor)
          if (!yielding && approaching) car.reserved = true
        }
      }
      if (distance >= 0 && (closed || yielding)) {
        boundary = Math.min(boundary, Math.max(car.front, car.stoppingPoint))
        limit = Math.min(limit, Math.sqrt(2 * braking * Math.max(0, car.stoppingPoint - car.front)))
      }
      if (limit < 0.1) car.wait = car.reaction
      else car.wait = Math.max(0, car.wait - dt)
      car.speed = car.wait > 0 ? 0 : Math.min(limit, car.speed + car.acceleration * dt)
      car.front = Math.min(boundary, car.front + car.speed * dt)
      leader = car
    }
    while (cars.length && cars[0].front - cars[0].length >= cars[0].route.finish) {
      fleet.leave(cars.shift()!)
    }
  }

  function draw() {
    let queued = 0
    for (const car of cars) {
      placeVehicle(car, car.route)
      if (car.speed < 0.5 && car.front <= stop) queued++
    }
    return queued
  }

  function canYield(crossingEnd: number) {
    return cars.every(
      (car) =>
        car.front - car.length > crossingEnd ||
        car.front + car.speed ** 2 / (2 * braking) <= car.stoppingPoint,
    )
  }

  function occupiedUntil(end: number, movement?: Route['movement']) {
    return cars.some((car) => (!movement || car.route.movement === movement) && car.front > stop && car.front - car.length < end)
  }

  function admitCar() {
    if (arrive(true)) arrival = Math.max(1.6, arrival)
  }

  return { step, draw, canYield, occupiedUntil, admitCar, blocksTurn }
}
