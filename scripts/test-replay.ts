import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { activeAt, position, queueAt, locate } from '../src/survey/motion.ts'
import { order, inHour, percentile, type Survey } from '../src/survey/types.ts'
import { approaches, limit } from '../src/scene/lanes.ts'
import { conflicts } from './conflicts.ts'

const s: Survey = JSON.parse(readFileSync('public/data/survey.json', 'utf8'))
const { rows, trips, segments, windows } = s
assert.equal(s.cut, 3010)
assert(!Object.keys(s.raw).some((f) => f.includes('周日')))
assert.equal(s.extra.length + s.crossings.filter((r) => r.travel != null).length, 1584)
assert.equal(s.queues.filter((q) => q.aligned != null).length, 82)
assert.equal(rows.filter((r) => r.turn === null).length, 1142)
assert.deepEqual(
  segments.map((r) => r.cycle),
  [165, 180, 180],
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
assert.equal(valid.filter((r) => Math.floor(r.time / 30) % 5 === 2).length, 256)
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
