import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { activeAt, position, queueAt, locate } from '../src/survey/motion.ts'
import { order, inHour, percentile, type Survey } from '../src/survey/types.ts'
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
