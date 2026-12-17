import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decode, dirs, displayLane, phaseAt, type Example } from '../src/control/replay.ts'
import { approaches } from '../src/scene/lanes.ts'
import { routeFor } from '../src/scene/routes.ts'
import { activeAt, position } from '../src/survey/motion.ts'

const examples: Example[] = JSON.parse(
  readFileSync(new URL('../src/control/examples.json', import.meta.url), 'utf8'),
)
assert.equal(examples.length, 12)
// Entry index 1 is the outermost through lane. Display indices start at the median.
const display = { W: [4,3,2,1], N: [3,1], E: [6,5,3], S: [4,2] }
const left = { W: 0, N: 0, E: 1, S: 0 }
for (const d of dirs) {
  const road = approaches.find(a => a.direction === d)!
  const mapped = display[d].map((_, i) => displayLane(d, '直行', i+1))
  assert.deepEqual(mapped, display[d])
  assert(mapped.every(i => road.lanes[i].marking !== 'left'))
  assert.equal(road.straight - new Set(mapped).size, d === 'W' ? 0 : 1)
  assert.equal(displayLane(d, '左转', mapped.length+1), left[d])
  assert.equal(routeFor(d, displayLane(d, '右转', 0), '右转').name, 'right-turn')
}
let frames = 0
let shared: Example | undefined
for (const ex of examples) {
  const r = ex.result
  const pair = await decode(ex)
  if (pair.base === pair.plan) shared = ex
  assert.deepEqual(pair.base.frames[0], pair.plan.frames[0])
  for (const key of ['base', 'plan'] as const) {
    const scene = pair[key]
    let elapsed = r.start
    let wait = 0
    for (const [a, b] of scene.lights) {
      assert.equal(a, elapsed)
      assert(b > a)
      elapsed = b
    }
    assert.equal(elapsed, r.finish)
    for (const [i, frame] of scene.frames.entries()) {
      if (i > 0) wait += frame.slice(0, 4).reduce((a, b) => a + b)
      assert.equal(frame[4], wait)
      if (i === r.end - r.start) {
        assert.equal(wait, r[key].metrics.wait)
        assert.equal(frame[5], r[key].metrics.passed)
      }
    }
    frames += scene.frames.length
    for (const trip of scene.trips) {
      const road = approaches.find(a => a.direction === trip.dir)!
      assert(road.lanes[trip.lane])
      assert.equal(trip.turn, ['左转', '直行', '右转'][Number(trip.id[1]) - 1])
      const t = (trip.start + trip.end) / 2
      assert(activeAt(scene, t).includes(trip))
      assert(Number.isFinite(position(trip, t).d))
    }
  }
}

// The west arm moves from yellow to an extra five seconds of green at 11:35.
const example = examples.find(x => x.result.seed === 78000005 && x.result.end === 780)!
const pair = await decode(example)
assert.deepEqual(phaseAt(pair.base.lights, 695), [695, 698, 'W', 'y'])
assert.equal(phaseAt(pair.base.lights, 698)[3], 'r')
assert.deepEqual(phaseAt(pair.plan.lights, 695).slice(1), [700, 'W', 'g'])
assert.equal(phaseAt(pair.plan.lights, 700)[3], 'y')
const frame = pair.plan.frames[695 - example.result.start]
assert.deepEqual(Object.fromEntries(dirs.map((d, i) => [d, frame[i]])), { W: 0, N: 11, E: 2, S: 4 })
assert.equal(example.result.target_saved, 250)
assert.equal(example.result.saved, 135)
await assert.rejects(decode({ ...example, tracks: examples[0].tracks }), /不匹配/)
const mismatched = structuredClone(example)
mismatched.result.plan.samples[0][1]++
await assert.rejects(decode(mismatched), /不匹配/)
const switched = structuredClone(example)
switched.result.plan.spans = switched.result.base.spans
await assert.rejects(decode(switched), /信号配时与车辆轨迹不匹配/)
const reverse = structuredClone(example)
reverse.result.base.spans = reverse.result.plan.spans
await assert.rejects(decode(reverse), /信号配时与车辆轨迹不匹配/)
assert(shared, 'test data must include a plan sharing the baseline trajectory')
for (const key of ['samples', 'missing', 'window', 'recovery', 'per-arm', 'extra', 'delta']) {
  const bad = structuredClone(shared)
  const p = bad.result.plan
  if (key === 'samples') p.samples[0][1] += 10
  if (key === 'missing') p.samples.pop()
  if (key === 'window') p.metrics.passed++
  if (key === 'recovery') p.with_recovery.wait++
  if (key === 'per-arm') p.metrics.arms[1]++
  if (key === 'extra') p.metrics.aged++
  if (key === 'delta') bad.result.target_saved++
  await assert.rejects(decode(bad), /不匹配/, key)
}
assert.equal(frames, 9384)
console.log('智能配时核验通过 ·', examples.length, '组对照，', frames, '帧，含黄灯、全红与错配拒绝')
