import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { activeAt, position, queueAt, locate, stoppedSeconds } from '../src/survey/motion.ts'
import { order, inHour, lengths, percentile, type Survey } from '../src/survey/types.ts'
import { approaches, limit, zebraOffset, zebraWidth } from '../src/scene/lanes.ts'
import { pedestrianConflicts, southExitOccupancy } from './people.ts'
import { plans, pedestrianLeft, walkRemaining, compliance } from '../src/survey/signals.ts'
import { conflicts } from './conflicts.ts'

const s: Survey = JSON.parse(readFileSync('public/data/survey.json', 'utf8'))
const { rows, trips, segments, windows } = s
assert.equal(s.cut, 3010)
assert(!Object.keys(s.raw).some((f) => f.includes('周日')))
assert.equal(s.extra.length + s.crossings.filter((r) => r.travel != null).length, 1584)
assert.equal(s.queues.filter((q) => q.aligned != null).length, 83)
assert.equal(rows.filter((r) => r.turn === null).length, 1142)
assert.deepEqual(
  segments.map((r) => r.cycle),
  [165, 165, 180, 180],
)
for (const segment of segments) {
  assert.deepEqual(
    segment.phases.map((p) => p.direction),
    order,
  )
  assert.equal(
    segment.phases.reduce((t, p) => t + p.green + p.yellow + p.allRed, 0),
    segment.cycle,
  )
}
for (const r of approaches) assert.equal(limit(r) - r.stop, 200)
for (let t = 0; t < 3600; t++) {
  const { w, left } = locate(t, windows, segments)
  assert(t >= Math.max(w.start, segments[w.segment].from) && t < w.end && left > 0)
}
const known = rows.filter((v) => v.turn === '直行' || v.turn === '左转')
const allowed = (t: number, d: string) => {
  const { w, light } = locate(t, windows, segments)
  return w.direction === d && light !== 'red'
}
const valid = known.filter((r) => allowed(r.time, r.dir))
assert.equal(valid.length, 1453)
assert.equal(valid.filter((r) => Math.floor(r.time / 30) % 5 === 2).length, 255)
const obs = new Map(rows.map((v) => [v.id, v]))
for (const v of trips) {
  const r = obs.get(v.id)!
  assert(inHour(v.cross))
  if (r.travel != null) assert.equal(v.duration, r.travel)
  assert(v.turn === '右转' || allowed(v.cross, v.dir))
  assert(Math.abs(position(v, v.cross).d) < 0.1)
  assert(Math.abs(position(v, v.cross - v.simTravel).d + 50) < 0.2)
  assert(activeAt(s, v.cross).includes(v))
}
assert(
  percentile(
    trips.map((t) => Math.abs(t.target - t.cross)),
    0.5,
  ) <= 2,
)
assert.deepEqual(conflicts(s), [])
assert.deepEqual(
  segments.map((v) => v.from),
  [0, 1453, 2443, 3010],
)
assert.deepEqual(order, ['W', 'E', 'S', 'N'])
assert.deepEqual(
  order.map((d) => compliance(s, d).good),
  [674, 434, 66, 279],
)
assert.deepEqual(
  order.map((d) => rows.filter((r) => r.dir === d).length),
  [902, 1186, 666, 482],
)
assert.deepEqual(
  trips
    .filter((v) => v.turn === '掉头')
    .map((v) => v.id)
    .sort(),
  rows
    .filter((r) => r.turn === '掉头')
    .map((v) => v.id)
    .sort(),
)
assert.equal(s.yields.length, 13)
for (const e of s.yields) {
  const v = trips.find((t) => t.id === e.id)!
  assert(v.turn === '右转' && e.end <= v.cross && e.walkers.length >= 1)
  for (const index of e.walkers) {
    const p = s.people[index].points
    let walked = 0
    for (let i = 4; i < p.length; i += 4)
      if (p[i - 4] >= e.start && p[i] <= e.end) walked += p[i + 3] - p[i - 1]
    assert(walked > 6)
  }
}
assert.deepEqual(pedestrianConflicts(s), [])
const exitTraffic = southExitOccupancy(s)
const late = exitTraffic.filter(
  ({ from, to }) => walkRemaining(s, from, 'S', true) > 0 || walkRemaining(s, to - 0.01, 'S', true) > 0,
)
assert.equal(late.length, 21)
assert.equal(late.filter((v) => obs.get(v.id)?.dir === 'E').length, 16)
assert.equal(late.filter((v) => obs.get(v.id)?.dir === 'N').length, 5)
// Check the final, rounded waypoint times in both directions between refuge and curb.
const south = approaches.find((r) => r.direction === 'S')!
let crossings = 0
for (const { points: p } of s.people)
  for (let i = 0; i + 7 < p.length; i += 4) {
    const [a, x, z, , b, u, v] = p.slice(i, i + 7)
    if (Math.abs(x - (south.stop - zebraOffset)) > zebraWidth / 2 || x !== u) continue
    const curb = south.halfWidth + 2.5,
      refuge = -south.medianCenter
    if (Math.abs(Math.min(z, v) - refuge) > 0.01 || Math.abs(Math.max(z, v) - curb) > 0.01) continue
    assert(!exitTraffic.some((car) => car.from < b && car.to > a), '南出未清空 ' + a)
    crossings++
  }
assert(crossings > 0)
console.log('南出清空车辆', late.length, '实际模拟过街', crossings, '次，无同时占用')
for (const p of s.people) for (let j = 4; j < p.points.length; j += 4) assert(p.points[j] > p.points[j - 4])
for (const [i, p] of plans.entries()) {
  const g = segments[i]
  for (const [j, d] of (['E', 'W', 'S', 'S', 'N', 'N'] as const).entries()) {
    for (let t = 0; t < p.cycle; t++) {
      const actual = pedestrianLeft(g, p.walk + g.shift + t, d, j === 3 || j === 5)
      assert.equal(
        actual > 0,
        p.originalBars[[0, 1, 3, 2, 4, 5][j]].some(([a, b]) => t >= a && t < b),
      )
    }
  }
  assert.equal(locate(p.motor + g.shift, windows, segments).w.direction, 'W')
}
// The second round originally marked 17:17:25 in the replay as a south inbound green.
assert.equal(walkRemaining(s, 1045, 'S', false), 0)
assert.equal(walkRemaining(s, 1045, 'S', true), 25)
assert.equal(walkRemaining(s, 1045, 'E', false), 25)
assert.equal(walkRemaining(s, 1077, 'S', false), 127)
assert.equal(walkRemaining(s, 1077, 'S', true), 0)
// Check all four segments, including the splice, against conflicting green and amber.
for (let t = 0; t < 3600; t++) {
  const { w, light } = locate(t, windows, segments)
  if (light === 'red') continue
  if (w.direction === 'S') assert.equal(walkRemaining(s, t, 'S', false), 0)
  if (w.direction === 'E' || w.direction === 'N') assert.equal(walkRemaining(s, t, 'S', true), 0)
}
assert(
  percentile(
    trips.map((v) => Math.abs(v.cross - v.target)),
    0.95,
  ) <= 2,
)
const check = (t: number) => {
  const active = activeAt(s, t)
  assert.deepEqual(
    active.map((a) => a.id),
    trips.filter((v) => v.start <= t && v.end >= t).map((a) => a.id),
  )
  return [
    queueAt(active, t).map((q) => [q.dir, q.n, q.m]),
    active.map((v) => position(v, t)),
    locate(t, windows, segments),
  ]
}
const first = check(2113.9)
for (let n = 3600; n >= 0; n -= 10) check(n)
for (const t of [2443.9, 2444, 3010, 3009.9, 3599.99, 0]) check(t)
assert.deepEqual(first, check(2113.9))
console.log('回放核验通过 · 逐车记录、50 米行程、信号、交叉路径、361 个快照与跨片段跳转')

// Sunday is a separate replay: keep fitted vehicles out of the observed sample.
const sun: import('../src/survey/types.ts').SundaySurvey = JSON.parse(
  readFileSync('public/data/sunday.json', 'utf8'),
)
assert.deepEqual(
  sun.blocks.map((b) => [b.from, b.until]),
  [
    [0, 766],
    [1200, 2171],
    [2400, 3361],
  ],
)
assert.deepEqual(
  sun.blocks.map((b) => sun.rows.filter((r) => r.time >= b.from && r.time < b.until).length),
  [768, 850, 518],
)
assert.deepEqual(
  order.map((d) => sun.rows.filter((r) => r.dir === d).length),
  [515, 754, 520, 347],
)
assert.equal(sun.manual.length + sun.queues.length, 0)
assert(sun.rows.every((r) => r.status === '驶入'))
assert(Object.keys(sun.raw).every((f) => f.startsWith('周日12-06/')))
assert.deepEqual(
  sun.blocks.map((b) => sun.segments[locate(b.from, sun.windows, sun.segments).w.segment].cycle),
  [165, 165, 180],
)
assert(sun.windows.every((w, i) => w.direction === order[i % 4]))
assert.equal(sun.estimated.length, 650)
const observed = sun.trips.filter((t) => !t.id.startsWith('fit/'))
const errors = observed.map((t) => Math.abs(t.target - t.cross))
assert(percentile(errors, 0.5) < 0.5 && percentile(errors, 0.95) < 20)
console.log(
  '周日视频过线绝对误差（秒）',
  [0.5, 0.95, 1].map((q) => percentile(errors, q).toFixed(2)),
)
assert(
  sun.estimated.every(
    (r) => r.status === '推算' && !sun.blocks.some((b) => r.time >= b.from && r.time < b.until),
  ),
)
for (const [i, b] of sun.blocks.entries())
  assert(sun.estimated.some((r) => r.time >= b.until && r.time < (sun.blocks[i + 1]?.from ?? 3600)))
const replayRows = [...sun.rows, ...sun.estimated]
const byId = new Map(replayRows.map((r) => [r.id, r]))
assert.equal(byId.size, replayRows.length)
assert.equal(sun.trips.length, byId.size)
assert.equal(new Set(sun.trips.map((t) => t.id)).size, byId.size)
for (const trip of sun.trips) {
  const source = byId.get(trip.id)!
  assert.equal(trip.target, source.time)
  assert.equal(trip.dir, source.dir)
  if (source.turn) assert.equal(trip.turn, source.turn)
  if (source.travel != null) assert.equal(trip.duration, source.travel)
  const { w, light } = locate(trip.cross, sun.windows, sun.segments)
  assert(trip.turn === '右转' || (w.direction === trip.dir && light !== 'red'))
  assert(inHour(trip.cross) && trip.simTravel > 0)
  assert(Math.abs(position(trip, trip.cross).d) < 0.1)
  assert(activeAt(sun, trip.cross).includes(trip))
}
for (let t = 0; t < 3600; t++) {
  const { w, left, light } = locate(t, sun.windows, sun.segments)
  assert(left > 0 && w.start <= t && t < w.end)
  if (light !== 'red' && w.direction === 'S') assert.equal(walkRemaining(sun, t, 'S', false), 0)
  if (light !== 'red' && (w.direction === 'E' || w.direction === 'N'))
    assert.equal(walkRemaining(sun, t, 'S', true), 0)
}
for (const t of [0, 765.9, 766, 1200, 2171, 2400, 3361, 3599.9, 3600]) {
  const cars = activeAt(sun, t)
  assert.deepEqual(
    cars.map((v) => v.id),
    sun.trips.filter((v) => v.start <= t && v.end >= t).map((v) => v.id),
  )
  assert(queueAt(cars, t).every((q) => q.present >= 0 && q.m >= 0 && q.m <= 200))
}
// Test the trajectories users see, including interpolated positions between keyframes.
const laneTrips = new Map<string, typeof sun.trips>()
for (const car of sun.trips) {
  const road = approaches.find((r) => r.direction === car.dir)!
  const lane = road.lanes[car.lane]
  if (car.turn === '右转') assert.equal(car.lane, road.lanes.length)
  else if (car.turn === '掉头') assert.equal(car.lane, 0)
  else assert(lane && lane.marking !== (car.turn === '直行' ? 'left' : 'straight'))
  const key = car.dir + car.lane
  if (!laneTrips.has(key)) laneTrips.set(key, [])
  laneTrips.get(key)!.push(car)
  for (let i = 2; i < car.points.length; i += 2) {
    assert(car.points[i] > car.points[i - 2] && car.points[i + 1] >= car.points[i - 1], car.id)
  }
}
let clearGreen = 0,
  heads = 0,
  minGap = Infinity
for (const cars of laneTrips.values()) {
  cars.sort((a, b) => a.cross - b.cross)
  for (const [i, car] of cars.entries()) {
    const prev = cars[i - 1]
    const up = car.cross - car.simTravel
    const { w } = locate(up, sun.windows, sun.segments)
    const clear =
      car.turn === '直行' &&
      up >= 0 &&
      w.direction === car.dir &&
      car.cross <= Math.min(w.start + w.green, w.end) &&
      (!prev || prev.cross <= up - 3)
    if (clear) clearGreen++
    let low = Infinity,
      high = 0
    for (let tick = Math.ceil(Math.max(0, car.start) * 10); tick < car.cross * 10; tick++) {
      const t = tick / 10
      const { d, speed } = position(car, t)
      if (d < -200) continue
      if (clear && d >= -50) {
        low = Math.min(low, speed)
        high = Math.max(high, speed)
      }
      if (prev && t <= prev.end) {
        const gap = position(prev, t).d - lengths[prev.body] - d
        minGap = Math.min(minGap, gap)
        // The follower must still be behind the leader's rear as it was 1.2 s ago.
        assert(position(prev, t - 1.2).d - lengths[prev.body] - d >= 1.49, car.id)
      }
      if (
        car.turn === '右转' ||
        speed >= 0.01 ||
        position(car, t - 1).speed >= 0.1 ||
        position(car, t + 1).speed >= 0.1
      )
        continue
      if (!prev || prev.cross < t) {
        assert(-d >= 0.8 && -d <= 1.5, '首车停车距离 ' + car.id)
        heads++
      } else if (position(prev, t).speed < 0.01) {
        const gap = position(prev, t).d - lengths[prev.body] - d
        assert(gap >= 1.5 && gap <= 2, '停车净距 ' + car.id)
      }
    }
    if (clear) assert(low > 5 && high - low < 1.2, '绿灯空道减速 ' + car.id)
  }
}
assert(clearGreen > 100 && heads > 0 && minGap >= 1.5)
console.log('周日全程绿灯且前方畅通', clearGreen, '辆，最小净距', minGap.toFixed(2), '米')
const southQueues = [2, 3, 4].map(
  (lane) =>
    activeAt(sun, 2801).filter(
      (v) => v.dir === 'S' && v.lane === lane && v.cross > 2801 && position(v, 2801).speed < 0.5,
    ).length,
)
assert(Math.min(...southQueues) > 0 && Math.max(...southQueues) - Math.min(...southQueues) <= 3)
console.log('17:46:41 南进口直行三车道', southQueues)
for (const id of ['DJI_0010.MOV/12645/arm3', 'DJI_0010.MOV/19600/arm1']) {
  const car = sun.trips.find((v) => v.id === id)!
  assert.equal(car.turn, '直行')
  assert.equal(stoppedSeconds(car), 0)
}
assert.equal(stoppedSeconds({ ...sun.trips[0], points: [-5, -5, 2, -5, 3, -1, 7, -1, 8, 1] }), 6)
assert(sun.yields.length > 0 && sun.yields.every((e) => e.walkers.length > 0))
assert(sun.yields.every((e) => sun.trips.some((t) => t.id === e.id && t.turn === '右转' && e.end <= t.cross)))
assert.deepEqual(conflicts(sun), [])
assert.deepEqual(pedestrianConflicts(sun), [])
console.log(
  '周日回放核验通过 · 视频驶入',
  sun.rows.length,
  '推算',
  sun.estimated.length,
  '动画',
  sun.trips.length,
)
