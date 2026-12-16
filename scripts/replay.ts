import { conflicts } from './conflicts.ts'
import { approaches } from '../src/scene/lanes.ts'
import { routeFor } from '../src/scene/routes.ts'
import {
  bearings,
  lengths,
  moves,
  round,
  inHour,
  mean,
  type Direction,
  type Trip,
  type Survey,
  type Body,
  type Observation,
  type Turn,
} from '../src/survey/types.ts'
import { locate, position, queueAt, activeAt } from '../src/survey/motion.ts'

function randomFor(id: string) {
  let s = 139
  for (const x of id) s = (s * 31 + x.charCodeAt(0)) % 2147483647
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}
function model(r: Observation, turn: Turn, random: number): Body {
  switch (r.cls) {
    case '公交车':
      return 'bus'
    case '货车':
      return turn === '直行' && random < 0.19 ? 'semi' : turn === '直行' && random < 0.6 ? 'boxTruck' : 'dump'
    case '面包/小货':
      return 'van'
    case '摩托车/电动车':
      return 'bike'
    case '三轮车':
      return 'trike'
    case '带篷三轮':
      return 'covered'
    default:
      return 'car'
  }
}
const clamp = (x: number, l: number, h: number) => Math.min(h, Math.max(l, x))
function pool(rows: Observation[], r: Observation) {
  for (const radius of [150, 450]) {
    const local = rows.filter((o) => Math.abs(o.time - r.time) <= radius && o.cls === r.cls)
    if (local.length >= 5) return local
  }
  return rows
}
function draw<T>(a: T[], random: () => number) {
  return a[Math.floor(random() * a.length)]
}
type Slot = { from: number; to: number; queue: (number | null)[] }
function slots(s: Survey, dir: Direction) {
  return s.windows
    .filter((w) => w.direction === dir)
    .map((w) => ({
      from: Math.max(s.segments[w.segment].from, w.start),
      to: Math.min(w.end - 0.55, w.start + w.green + w.yellow - 1.65),
      queue: s.queues.find((q) => q.dir === dir && q.aligned === w.start)?.values || [],
    }))
    .filter((w) => w.from < w.to)
}
function nearest(list: Slot[], t: number) {
  return list.reduce((a, b) =>
    Math.abs(clamp(t, a.from, a.to) - t) <= Math.abs(clamp(t, b.from, b.to) - t) ? a : b,
  )
}
function service(s: Survey, dir: Direction, tuning: Map<number, number>) {
  const road = approaches[bearings.indexOf(dir)],
    windows = slots(s, dir)
  const rows = s.rows.filter((v) => v.dir === dir),
    turns = rows.filter((r) => r.turn),
    speeds = rows.filter((r) => r.travel)
  const lanes = Array.from({ length: road.lanes.length + 1 }, () => [] as Trip[])
  const estimated = new Set<string>()
  // Manual samples constrain only missing main-road durations, never measured observations.
  const manual = s.manual.filter((v) => v.dir === dir && inHour(v.time))
  for (const row of rows) {
    const rand = randomFor(row.id)
    const phase = nearest(windows, row.time)
    const weight = tuning.get(phase.from) ?? 0
    const wait = clamp(row.time, phase.from, phase.to) - row.time
    // Unknown movements outside the signal wave can use the bypass.
    let turn = row.turn
    if (!turn) {
      const candidates = pool(turns, row)
      const main = candidates.filter((v) => v.turn !== '右转' && v.turn !== '掉头')
      turn = Math.abs(wait) > 4 ? '右转' : draw(main.length ? main : candidates, rand).turn!
      // Leave room for the known left turns on the west's single turn lane.
      if (
        turn === '左转' &&
        road.left === 1 &&
        lanes[0].some((c) => c.cross >= Math.max(phase.from, row.time - 2.4))
      )
        turn = '直行'
    }
    const body = model(row, turn, rand())
    const time = row.time
    const bypass = turn === '右转'
    const desired = bypass ? time : clamp(time, phase.from + 1.15, phase.to)
    const choices = bypass
      ? [road.lanes.length]
      : road.lanes
          .filter((l) =>
            turn === '掉头'
              ? l.index === 0
              : turn === '左转'
                ? l.marking !== 'straight'
                : l.marking !== 'left',
          )
          .map((l) => l.index)
    const movement = turn === '掉头' ? 1 : moves.indexOf(turn)
    const queue = phase.queue[movement]
    const options = choices
      .map((i) => {
        const lane = lanes[i],
          tail = lane.at(-1)
        const next = tail
          ? tail.cross + Math.max(0.96, (lengths[tail.body] + 2.05) / (bypass ? 6.6 : 8.4))
          : -Infinity
        const wave = lane.filter((v) => v.cross >= phase.from - 1)
        const used = wave.reduce((sum, v) => sum + lengths[v.body] + 2, 0)
        // Keep more vehicles on one lane where surveyors observed a long queue.
        const hasDelay = row.travel && row.travel > 18
        const arrival = time - (row.travel ?? 0)
        const tailArrival = tail ? tail.cross - tail.duration : -Infinity
        const pressure = hasDelay ? clamp((tailArrival + 1.2 - arrival) * 0.09, 0, 4) : 0
        const priority =
          queue &&
          used < queue &&
          i === choices[0] &&
          desired - phase.from < 39 &&
          (!hasDelay || dir === 'S' || dir === 'N')
            ? dir === 'S' || dir === 'N'
              ? 1.5
              : 1
            : 0
        const space = hasDelay && used > 42 ? 2 : 0
        // Compare several concentration levels for the longest observed lane.
        const favor = queue && i === choices[0] && used < queue && desired - phase.from < 40 ? weight : 0
        return {
          i,
          next,
          score:
            Math.max(0, next - desired) +
            wave.length * 0.075 +
            rand() * 0.16 -
            priority +
            space +
            pressure -
            favor,
        }
      })
      .sort((a, b) => a.score - b.score)
    let { i, next } = options[0]
    let cross = Math.max(next, desired)
    if (!bypass && cross > phase.to) {
      // Backfill a tight platoon into available green instead of shifting a full cycle.
      const group = lanes[i].filter((v) => v.cross >= phase.from)
      const excess = cross - phase.to
      if (group.length && group[0].cross > phase.from + excess) {
        group.forEach((v) => (v.cross = round(v.cross - excess)))
        cross = phase.to
      }
    }
    let duration = row.travel ?? draw(pool(speeds, row), rand).travel!
    if (!row.travel) {
      estimated.add(row.id)
      if (bypass) duration = clamp(duration, 6.5, 13)
      else {
        if (queue) duration = clamp(0.5 * duration + 0.5 * (queue * 0.73 + 8), 6, 145)
        const same = manual.filter((v) => v.turn === turn)
        if (same.length >= 5 && duration > 10)
          duration = 0.9 * duration + 0.1 * mean(same.map((v) => v.travel))
      }
    }
    lanes[i].push({
      id: row.id,
      dir,
      turn,
      body,
      lane: i,
      paint: Math.floor(rand() * 10),
      target: time,
      cross: round(cross),
      duration,
      start: 0,
      end: 0,
      points: [],
      simTravel: 0,
    })
  }
  return { lanes, windows, estimated }
}

// Sample a bounded acceleration/braking profile, constrained by the preceding
// vehicle. Compress nearly linear stretches while retaining stops and crossings.
function trajectory(car: Trip, leader: Trip | undefined, stopGap: number, queued: number) {
  const { cross, duration, turn } = car
  const bypass = turn === '右转'
  const route = routeFor(car.dir, car.lane, turn)
  const cruise = bypass ? 6.6 : 8.4
  const accel = lengths[car.body] > 7 ? 1.75 : 2.5
  const brake = 3.2
  const q = clamp(queued, 0.85, 45)
  const stopped = duration > 10
  const launch = Math.min(cruise / accel, Math.sqrt((2 * q) / accel))
  const roll = Math.max(0, q - (cruise * cruise) / (2 * accel)) / cruise
  const release = cross - launch - roll
  const approach = clamp(50 / Math.min(duration, 5), 8, 14)
  const brakeTime = approach / brake
  const remaining = Math.max(0, 50 - q)
  const braking =
    remaining >= (approach * brakeTime) / 2
      ? remaining / approach + brakeTime / 2
      : Math.sqrt((2 * remaining) / brake)
  const halt = Math.min(release, cross - duration + braking)
  const fast = clamp(50 / duration, 5.2, 13)
  const blend = (t: number, v: number) => {
    const delta = cruise - v
    const secs = Math.abs(delta) / 2.3
    return t >= secs ? cruise * t - (delta * secs) / 2 : v * t + Math.sign(delta) * 1.15 * t * t
  }
  function path(t: number) {
    const u = t - cross
    if (!stopped) return u <= 0 ? fast * u : blend(u, fast)
    if (t < halt) {
      const left = halt - t
      return -q - (left < brakeTime ? (brake * left * left) / 2 : approach * (left - brakeTime / 2))
    }
    const x = Math.max(0, t - release)
    return -q + (x < cruise / accel ? 0.5 * accel * x * x : cruise * (x - cruise / accel / 2))
  }
  const begin = Math.floor(Math.min(halt - 30, cross - 45, leader ? leader.cross - 40 : Infinity))
  const finish = route.finish - route.stop + lengths[car.body]
  let first = 0,
    at50 = NaN,
    at0 = NaN
  let last = -1e6,
    prev = -1e6
  const points: number[] = []
  for (let tick = begin * 5; tick < (cross + 70) * 5; tick++) {
    const t = tick / 5
    let d = path(t)
    if (leader) {
      const bound =
        (t > leader.end ? leader.points.at(-1)! + (t - leader.end) * cruise : position(leader, t).d) -
        lengths[leader.body] -
        stopGap
      // Differentiable minimum smooths the transition into car following.
      const width = d < -22 ? Math.min(26, 4 + (-22 - d) * 0.6) : 4
      d = Math.min(d, bound) - Math.max(0, width - Math.abs(d - bound)) ** 2 / (4 * width)
    }
    d = round(Math.max(d, last))
    if (d >= -50 && last < -50) at50 = t - (0.2 * (d + 50)) / (d - last)
    if (d >= 0 && last < 0) at0 = t - (0.2 * d) / (d - last)
    if (d >= -205) {
      if (!points.length) first = t
      const n = points.length
      if (
        n >= 4 &&
        Math.abs(d - last - (last - prev)) < 0.001 &&
        Math.abs(d - last - (0.2 * (last - points[n - 3])) / (points[n - 2] - points[n - 4])) < 0.001
      )
        points.splice(n - 2)
      points.push(t, d)
    }
    prev = last
    last = d
    if (d > finish + 1) break
  }
  if (!Number.isFinite(at50 + at0)) throw Error('轨迹未完成 ' + car.id)
  car.points = points
  car.start = first
  car.end = points.at(-2)!
  car.cross = round(at0)
  car.simTravel = round(at0 - at50)
}

function schedule(
  s: Survey,
  dir: Direction,
  tuning: Map<number, number>,
  shifts = new Map<string, number>(),
) {
  const result: Trip[] = []

  const { lanes, windows, estimated } = service(s, dir, tuning)
  for (const lane of lanes) {
    let queued = 0,
      prev: Trip | undefined
    for (const car of lane) {
      const slot = nearest(windows, car.cross)
      car.cross = round(car.cross + (shifts.get(car.id) ?? 0))
      const idx = car.turn === '掉头' ? 1 : moves.indexOf(car.turn)
      const reference = slot.queue[idx]
      const weight = tuning.get(slot.from) ?? 0
      const gap = reference
        ? clamp((dir === 'W' ? 0.75 : 1.7) + reference / 92 + weight * 0.38, 1.1, 3.45)
        : 1.45
      if (!prev || prev.cross < slot.from - 1 || car.cross - car.duration > slot.from + 5) queued = 0
      if (prev)
        car.cross = Math.max(
          car.cross,
          prev.cross + Math.max(0.92, (lengths[prev.body] + gap + 0.45) / (car.turn === '右转' ? 6.6 : 8.4)),
        )
      const anticipates = reference && queued < reference && estimated.has(car.id) && car.turn !== '右转'
      if (anticipates) car.duration = Math.max(car.duration, car.cross - slot.from + 9)
      // Where upstream time is missing, do not block a measured follower
      // whose entry to the 50 m section was earlier than the sampled guess.
      if (estimated.has(car.id) && car.turn !== '右转') {
        const follower = lane
          .slice(lane.indexOf(car) + 1)
          .find((v) => !estimated.has(v.id) && v.cross <= slot.to)
        if (follower)
          car.duration = Math.max(car.duration, car.cross - follower.cross + follower.duration + 1.2)
      }
      trajectory(car, prev, gap, queued + 0.9)
      if (car.duration > 10) queued += lengths[car.body] + gap
      prev = car
    }
    result.push(...lane)
  }
  return result
}
// A common kernel across lanes smooths velocity changes without changing the
// ordering of a platoon. Re-measure the crossings on the smoothed paths.
function smooth(car: Trip) {
  const start = Math.round(car.start * 5),
    end = Math.round(car.end * 5)
  const poly: number[] = []
  let sum = 0,
    up = 0
  const distance = (i: number) => position(car, i / 5).d
  const radius = 8
  for (let i = start - radius; i < start + radius; i++) sum += distance(i)
  for (let i = start; i <= end; i++) {
    sum += distance(i + radius)
    const d = round(sum / (radius * 2 + 1))
    sum -= distance(i - radius)
    const n = poly.length
    if (
      n >= 4 &&
      Math.abs(d - poly[n - 1] - (poly[n - 1] - poly[n - 3]) / (i - 1 - Math.round(poly[n - 4] * 5))) < 0.007
    )
      poly.splice(n - 2)
    poly.push(i / 5, d)
  }
  car.points = poly
  for (let i = 2; i < poly.length; i += 2) {
    const a = poly[i - 1],
      b = poly[i + 1]
    const at = (s: number) => poly[i - 2] + ((poly[i] - poly[i - 2]) * (s - a)) / (b - a)
    if (a < -50 && b >= -50) up = at(-50)
    if (a < 0 && b >= 0) {
      car.cross = round(at(0))
      car.simTravel = round(at(0) - up)
      break
    }
  }
}
function calibrate(s: Survey) {
  const tuning = new Map<number, number>()
  for (const dir of bearings) {
    const scores = new Map<number, number>()
    const qs = s.queues.filter((q) => q.dir === dir && q.aligned != null)
    const known = new Set(s.rows.filter((r) => r.travel).map((r) => r.id))
    for (const weight of [0, -1.2, 1.5, 3, 5.5]) {
      const cars = schedule(s, dir, new Map(qs.map((q) => [q.aligned!, weight])))
      for (const q of qs) {
        const t = q.aligned!
        const subset = cars.filter((v) => v.cross >= t && v.cross < t + 60)
        if (!subset.length) continue
        const simulated = queueAt(subset, t - 0.1)[bearings.indexOf(dir)]
        const error = Math.abs(q.max - simulated.m)
        const overrun = subset.filter(
          (v) => v.turn !== '右转' && locate(v.cross, s.windows, s.segments).light === 'red',
        ).length
        const score =
          error +
          overrun * 120 +
          subset.reduce(
            (sum, v) =>
              sum +
              0.15 * Math.abs(v.cross - v.target) +
              (known.has(v.id) ? 0.035 * Math.abs(v.simTravel - v.duration) : 0),
            0,
          )
        if (score < (scores.get(t) ?? Infinity)) {
          scores.set(t, score)
          tuning.set(t, weight)
        }
      }
    }
  }
  return tuning
}
export function planTrips(s: Survey, shifts = new Map<string, number>(), pass = 0, tuning = calibrate(s)) {
  s.trips = bearings.flatMap((dir) => schedule(s, dir, tuning, shifts))
  s.trips.forEach(smooth)
  s.trips.sort((a, b) => a.start - b.start)
  s.snapshots = Array.from({ length: 361 }, (_, i) =>
    s.trips.flatMap((r, j) => (r.start < (i + 1) * 10 && r.end >= i * 10 ? [j] : [])),
  )
  const blocked = conflicts(s)
  if (blocked.length && pass < 6) {
    for (const [, later] of blocked) shifts.set(later.id, (shifts.get(later.id) ?? 0) + 1.45)
    planTrips(s, shifts, pass + 1, tuning)
  } else if (blocked.length) throw Error('无法消解交叉路径冲突 ' + blocked.length)
}
export function queueSample(s: Survey, dir: Direction, t: number) {
  return queueAt(activeAt(s, t), t).find((v) => v.dir === dir)!
}
