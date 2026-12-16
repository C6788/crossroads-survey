import { approaches, type Approach } from '../src/scene/lanes.ts'
import { routeFor } from '../src/scene/routes.ts'
import { position } from '../src/survey/motion.ts'
import { lengths, round, type SundaySurvey, type Trip, type Turn } from '../src/survey/types.ts'
import { conflicts } from './conflicts.ts'
import { draw, indexTrips, model, pool, randomFor } from './replay.ts'

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
type Wave = { open: number; close: number; prior: number }
type Driver = {
  car: Trip
  wave: Wave
  up: number | null // measured or shifted passage at -50 m
  arrival: number // unconstrained arrival at the upstream end (-200 m)
  speed: number
  gap: number
  lag: number
  setback: number
  yieldFor: number
  choices: number[]
}

function legalLanes(road: Approach, turn: Turn) {
  if (turn === '右转') return [road.lanes.length]
  if (turn === '掉头') return [0]
  return road.lanes.filter((l) => l.marking !== (turn === '直行' ? 'left' : 'straight')).map((l) => l.index)
}

// Use observed movements and the local mix for missing turns. Never change a survey row.
function demand(s: SundaySurvey, road: Approach) {
  const rows = [...s.rows, ...s.estimated]
    .filter((r) => r.dir === road.direction)
    .sort((a, b) => a.time - b.time)
  const known = rows.filter((r) => r.status === '驶入' && r.turn)
  const waves = s.windows
    .filter((w) => w.direction === road.direction)
    .map((w, i, all) => {
      const prev = all[i - 1]
      return {
        open: Math.max(w.start, s.segments[w.segment].from),
        close: Math.min(w.end, w.start + w.green + w.yellow) - 0.35,
        prior: prev ? Math.min(prev.end, prev.start + prev.green + prev.yellow) : w.start - 110,
      }
    })
  const groups = new Map<string, Driver[]>()
  let lastLeft = -Infinity,
    lastRight = -Infinity
  for (const row of rows) {
    const random = randomFor(row.id)
    const distance = (w: Wave) => Math.abs(row.time - clamp(row.time, w.open, w.close))
    const wave = waves.reduce((a, b) => (distance(a) <= distance(b) ? a : b))
    let turn = row.turn
    if (!turn) {
      const local = pool(known, row).filter((r) => r.turn === '直行' || r.turn === '左转')
      turn = distance(wave) > 4 || !local.length ? '右转' : draw(local, random).turn!
      if (turn === '左转' && road.left + road.sharedCount === 1 && row.time - lastLeft < 2.4) turn = '直行'
    }
    if (turn === '左转' || turn === '掉头') lastLeft = row.time
    const body = model(row, turn, random())
    const bypass = turn === '右转'
    const cruise = bypass ? 7 : turn === '直行' ? 13 : turn === '左转' ? 8 : 5.5
    const speed = cruise * (0.98 + random() * 0.04)
    const car: Trip = {
      id: row.id,
      dir: row.dir,
      turn,
      body,
      lane: -1,
      paint: Math.floor(random() * 10),
      target: row.time,
      duration: row.travel ?? 0,
      start: 0,
      end: 0,
      cross: 0,
      simTravel: 0,
      points: [],
    }
    const key = wave.open + (bypass ? 'right' : turn === '直行' ? 'straight' : 'left')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push({
      car,
      wave,
      up: row.up,
      arrival: 0,
      speed,
      gap: 1.55 + random() * 0.4,
      lag: 1.2 + random() * 0.06,
      setback: 0.85 + random() * 0.6,
      yieldFor:
        bypass && row.travel && row.travel > 16 && row.time - lastRight >= 11
          ? clamp(row.travel - 9, 7, 11)
          : 0,
      choices: legalLanes(road, turn),
    })
    if (bypass) lastRight = row.time
  }
  for (const group of groups.values()) {
    // Early departures can come from the preceding red. Distribute missing arrivals over
    // that interval by flow rank. A long measured trip influences only its own vehicle.
    const { open, prior, close } = group[0].wave
    const width =
      group[0].car.turn === '直行' ? road.straight - road.sharedCount : road.left + road.sharedCount
    const red = open - prior
    const queuedShare = red / (close - prior)
    // Two seconds per vehicle is a planning estimate. Keep the shared lane
    // available for turning traffic when estimating through-lane capacity.
    const demandRatio = (group.length * 2) / (width * (close - open))
    let waiting = 0
    for (const [i, v] of group.entries()) {
      const { car } = v
      if (car.turn === '直行' && demandRatio < 0.85) {
        const pace = car.duration && car.duration < 8 ? clamp(50 / car.duration, 9.5, 12) : 10.8
        v.speed *= pace / 13
        v.lag += 0.14
      }
      const speed = v.speed
      const random = randomFor('arrival/' + car.id)
      const free = 50 / speed
      if (car.turn === '右转') {
        v.arrival = car.target - 200 / speed - (v.yieldFor ? v.yieldFor + 2 : 0)
        continue
      }
      // Reserve clearance before the end of the phase. This bounds the
      // proposed arrival, never the car position or its speed near the line.
      const remaining = (group.length - i - 1) / width
      const clearance = car.turn === '直行' ? (road.sharedCount ? 2.8 : 2.25) : car.turn === '掉头' ? 6 : 2.8
      const target = Math.min(car.target, close - clearance - remaining * (car.turn === '直行' ? 1.93 : 2.3))
      const rank = (i + 0.1 + random() * 0.8) / group.length
      const early = target < open + 3.5 + (i / width) * 2.15
      let upstream = target - free
      // Ignore an incompatible upstream timestamp when the estimated queue
      // would have cleared well before the observed crossing.
      if (v.up !== null) {
        if (v.up < open - free && v.up < target - free - 3 && target < open + 16 + (waiting / width) * 1.75)
          upstream = v.up
      } else if (early && rank < queuedShare) {
        upstream = prior + red * (rank / queuedShare)
      }
      if (upstream < open - free) waiting++
      v.arrival = clamp(upstream, prior + 1, close - free - 0.5) - 150 / speed
    }
  }
  return [...groups.values()].flat().sort((a, b) => a.arrival - b.arrival)
}

function rankLanes(driver: Driver, lanes: Trip[][]) {
  const random = randomFor('lane/' + driver.car.id)
  const t = driver.arrival
  const scores = driver.choices.map((i) => {
    const lane = lanes[i]
    let load = 0
    for (let j = lane.length - 1; j >= 0 && lane[j].cross > t; j--) {
      const car = lane[j]
      const { d, speed } = position(car, Math.max(t, car.start))
      load += (lengths[car.body] + 1.7) * (speed < 1 ? 1 : 0.7)
      if (d < -175) load += 8
    }
    const tail = lane.at(-1)
    const eta = Math.max(t + 200 / driver.speed, driver.wave.open + 1)
    const wait = tail
      ? Math.max(0, tail.cross + driver.lag + (lengths[tail.body] + driver.gap) / driver.speed - eta)
      : 0
    return { i, load: load + 6 * wait + random() * 8 }
  })
  return scores.sort((a, b) => a.load - b.load).map((item) => item.i)
}

// Advance the front bumper in 0.1 s steps. Follow the leader's delayed position
// so the moving clearance grows with speed and collapses to gap only at rest.
function drive(v: Driver, leader: Trip | undefined) {
  const { car, gap, lag, setback, speed, wave } = v
  const route = routeFor(car.dir, car.lane, car.turn)
  const finish = route.finish - route.stop + lengths[car.body] + 1
  const bypass = car.turn === '右转'
  const release = bypass ? (v.yieldFor ? car.target - 1 : -Infinity) : wave.open + 0.25
  const accel = lengths[car.body] > 7 ? 2.1 : 2.9
  const brake = 3.2
  const start = Math.floor((v.arrival - 5) * 10)
  let d = -200 + (start / 10 - v.arrival) * speed
  let velocity = speed,
    up = NaN
  const points: number[] = []
  for (let k = start + 1; k < (wave.close + 400) * 10; k++) {
    const t = k / 10
    let limit = t < release ? -setback : Infinity
    let stop = limit
    if (leader && t - lag < leader.end && (leader.turn === car.turn || d < 0)) {
      const ahead = position(leader, t - lag)
      const bound = ahead.d - lengths[leader.body] - gap
      limit = Math.min(limit, bound)
      stop = Math.min(stop, bound + ahead.speed ** 2 / (2 * brake))
    }
    // Keep enough braking distance after the step, including the half-step of travel.
    const safe =
      Math.sqrt(Math.max(0, (0.05 * brake) ** 2 + 2 * brake * (stop - d - 0.05 * velocity))) - 0.05 * brake
    const cruise = d > 38 ? 13 : speed
    const next = Math.max(0, Math.min(cruise, velocity + 0.1 * accel, safe))
    const x = Math.min(limit, d + 0.05 * (next + velocity))
    const at = (line: number) => t - (0.1 * (x - line)) / (x - d)
    if (d < -50 && x >= -50) up = at(-50)
    if (d < 0 && x >= 0) {
      car.cross = round(at(0))
      car.simTravel = round(at(0) - up)
    }
    velocity = d < -205 ? speed : Math.max(0, Math.min(next, (x - d) * 10 + 0.05 * accel))
    d = x
    if (d < -205) continue
    // Merge constant-speed steps before rounding distances for offline playback.
    const n = points.length
    if (
      n >= 4 &&
      Math.abs(
        d - points[n - 1] - (points[n - 1] - points[n - 3]) / (k - 1 - Math.round(points[n - 4] * 10)),
      ) < 0.0001
    )
      points.splice(n - 2)
    points.push(t, d)
    if (d > finish) break
  }
  if (!car.simTravel || d <= finish) throw Error('未完成轨迹 ' + car.id)
  car.points = points
  car.start = points[0]
  car.end = points.at(-2)!
}

function simulate(s: SundaySurvey, excluded: Map<string, Set<number>>) {
  s.trips = []
  for (const road of approaches) {
    const lanes = Array.from({ length: road.inbound }, () => [] as Trip[])
    for (const driver of demand(s, road)) {
      const { car } = driver
      for (const i of rankLanes(driver, lanes)) {
        if (excluded.get(car.id)?.has(i)) continue
        car.lane = i
        drive(driver, lanes[i].at(-1))
        if (car.turn === '右转' || car.cross <= driver.wave.close) break
      }
      lanes[car.lane].push(car)
      if (!car.duration) car.duration = car.simTravel
      s.trips.push(car)
      if (car.turn !== '右转' && (car.cross > driver.wave.close || car.cross < driver.wave.open))
        throw Error('未在放行窗口内通过 ' + car.id)
    }
  }
  for (const trip of s.trips) trip.points = trip.points.map(round)
  indexTrips(s)
}

// Vehicles on different lanes can still overlap on bends. Re-run lane selection
// for the larger body first, without holding any moving vehicle at a green light.
export function planSundayTrips(s: SundaySurvey) {
  const excluded = new Map<string, Set<number>>()
  while (true) {
    simulate(s, excluded)
    const pairs = conflicts(s)
    if (!pairs.length) return
    for (const pair of pairs) {
      const options = pair.sort((a, b) => lengths[b.body] - lengths[a.body])
      const car = options.find((v) => {
        const road = approaches.find((r) => r.direction === v.dir)!
        return legalLanes(road, v.turn).some((i) => i !== v.lane && !excluded.get(v.id)?.has(i))
      })
      if (!car) throw Error('无法避让 ' + pair.map((v) => v.id).join(' / '))
      if (!excluded.has(car.id)) excluded.set(car.id, new Set())
      excluded.get(car.id)!.add(car.lane)
    }
  }
}
