import assert from 'node:assert/strict'
import { createFridayPlayback } from '../src/friday/scene.ts'
import { loadFridayReplay } from './friday-parts.ts'
import {
  createPlayer,
  decode,
  sample,
  nextGreen,
  quality,
  signalAt,
  type Motor,
  type Walker,
} from '../src/friday/replay.ts'
import { intersectionRoads } from '../src/intersection/roads.ts'
import { chassis, wheelPose } from '../src/intersection/wheels.ts'
import { approaches } from '../src/scene/lanes.ts'

const data = loadFridayReplay()
const cars = data.agents.filter((a): a is Motor => a.body !== 'walk')
const people = data.agents.filter((a): a is Walker => a.body === 'walk')
const close = (actual: number, expected: number, tol = 0.001) =>
  assert.ok(Math.abs(actual - expected) <= tol, actual + ' ≠ ' + expected)
assert.equal(data.version, 'L5-video-2')
assert.equal(data.stride, 12)
assert.deepEqual(
  Object.keys(data.evidence)
    .filter((x) => x.endsWith('.parquet'))
    .sort(),
  ['tracks/pedestrian_tracks.parquet', 'tracks/vehicle_tracks.parquet'],
)
assert.ok(Object.keys(data.inputs).every((x) => !x.startsWith('simulation/')))
assert.equal(data.report.motorSamples, 2543422)
assert.equal(data.report.walkSamples, 68834)
assert.equal(data.report.exitMatches, 30)
assert.equal(data.report.linkCandidates, 85)
assert.equal(data.report.links, 58)
assert.equal(data.report.linkedSamples, 6009)
assert.equal(data.report.contextSamples, 40621)
assert.equal(data.report.longerWalks, 244)
const outletIds = cars.flatMap((a) => (a.continuation ? [a.continuation] : []))
assert.equal(outletIds.length, data.report.links)
assert.equal(new Set(outletIds).size, outletIds.length)
assert.ok(cars.every((a) => !outletIds.includes(a.id)))
const rights = cars.filter((a) => a.gate !== null && a.release !== null && a.turn === 'right')
assert.equal(rights.filter((a) => !a.stopEstimated && a.stopped === 0).length, 543)
assert.equal(rights.filter((a) => !a.stopEstimated && a.stopped > 0).length, 122)
assert.equal(rights.filter((a) => a.stopEstimated).length, 92)
assert.equal(rights.filter((a) => a.stopEstimated && a.stopped > 0).length, 32)
const through = new Map<string, number>()
for (const a of people) {
  for (const key of new Set([a.id, a.legs[0].journey])) {
    assert.ok(a.start >= (through.get(key) ?? 0), 'duplicate person or raw walk ' + key)
    through.set(key, a.end)
  }
}
assert.equal(cars.length, 3855)
assert.equal(new Set(cars.map((a) => a.id)).size, 3855)
const inbound = cars.filter((a) => a.gate !== null)
assert.equal(inbound.length, 3436)
assert.equal(cars.filter((a) => a.release !== null).length, 3419)
assert.equal(inbound.filter((a) => a.release !== null).length, 3000)
assert.equal(inbound.filter((a) => !a.filled).length, 2915)
assert.equal(inbound.filter((a) => a.filled && a.src === 'B').length, 301)
assert.equal(inbound.filter((a) => a.src === 'C').length, 220)
assert.equal(new Set(people.map((a) => a.id)).size, 261)
assert.equal(people.flatMap((a) => a.legs).filter((l) => l.kind === 'main').length, 154)
assert.equal(people.flatMap((a) => a.legs).filter((l) => l.kind === 'slip').length, 167)
assert.equal(approaches.find((r) => r.direction === 'E')!.left, 3, 'keep the other surveys unchanged')
for (const r of intersectionRoads) {
  const opposite = intersectionRoads.find((x) => x.direction === r.throughFrom)!
  close(r.laneWidth, 3.2)
  close(r.inboundStart + r.outboundStart, r.medianWidth)
  close(r.halfWidth - r.outboundStart, (r.outbound - 1) * 3.2)
  assert.equal(r.straight, opposite.outbound - 1)
  for (const lane of r.lanes.slice(r.left)) {
    close(lane.center, opposite.outboundStart + (lane.index - r.left + 0.5) * 3.2)
    close(lane.center, lane.straightExit)
  }
}
assert.deepEqual(
  intersectionRoads
    .find((r) => r.direction === 'W')!
    .lanes.slice(1)
    .map((l) => +l.center.toFixed(1)),
  [8, 11.2, 14.4, 17.6],
)

let frames = 0,
  linked = 0,
  recovered = 0
for (const [i, a] of data.agents.entries()) {
  const track = decode(data.tracks[i], a)
  assert.ok(a.start >= 0 && a.start < a.end && a.end <= 3600)
  if (a.id.startsWith('L5A')) assert.ok(a.end <= 3010)
  else assert.ok(a.start >= 3010)
  frames += track.time.length
  for (let k = 0; k < a.points; k++) {
    assert.ok(Number.isFinite(track.east[k]) && Number.isFinite(track.north[k]))
    assert.ok(Math.max(Math.abs(track.x[k]), Math.abs(track.y[k])) < 227)
    assert.ok(track.speed[k] >= 0 && track.speed[k] < 35)
    if (!k) continue
    const ds = track.travelled[k] - track.travelled[k - 1],
      dt = track.time[k] - track.time[k - 1]
    assert.ok(ds >= 0 && ds / dt < 32, a.id + ' excessive position jump ' + ds / dt)
    if (a.body !== 'walk')
      assert.ok(Math.abs(track.yaw[k] - track.yaw[k - 1]) < 0.42, a.id + ' heading discontinuity')
  }
  if (a.body === 'walk') continue
  if (!a.stopEstimated && a.gate !== null && a.release !== null) {
    // Do not count a queue still upstream of the survey gate. With repeated
    // waits the driving time between the first and last pause is excluded.
    const lo = a.gate - a.start
    const hi = a.release - a.start
    const total = a.stopSpans.reduce(
      (sum, [start, end]) => sum + Math.max(0, Math.min(hi, end) - Math.max(lo, start)),
      0,
    )
    close(total, a.stopped, 0.002)
  }
  if (a.turn === 'right' && a.gate !== null && a.release !== null) {
    let frozen = 0,
      waiting = false
    for (const [begin, end] of a.stopSpans) {
      if (a.start + begin >= a.gate) close(sample(track, begin).travelled, sample(track, end).travelled, 0.1)
    }
    for (let k = 1; k < a.points; k++) {
      const t = a.start + track.time[k]
      if (t < a.gate || t > a.release) continue
      waiting ||= sample(track, track.time[k]).stopped
      if (a.stopped === 0 && !a.stopEstimated) {
        const ds = track.travelled[k] - track.travelled[k - 1]
        frozen = ds < 0.001 ? frozen + track.time[k] - track.time[k - 1] : 0
        assert.ok(frozen < 1, a.id + ' artificial wait')
      }
    }
    assert.equal(waiting, a.stopped > 0, 'inconsistent stop ' + a.id)
  }
  assert.equal(
    track.quality.some((q) => q & quality.linkedOutlet),
    !!a.continuation,
  )
  if (track.quality.some((q) => q & quality.estimatedCrossing)) {
    assert.equal(a.release, null, 'an estimated passage must not count as an observed release')
    assert.equal(a.src, 'B')
    assert.ok(track.distance.at(-1)! < 0)
    recovered++
  }
  if (track.quality.some((q) => q & quality.partialTrack)) assert.equal(a.release, null)
  if (a.release !== null && a.gate !== null) {
    assert.ok(a.release >= a.gate)
    linked++
  }
}
assert.equal(linked, 3000)
assert.equal(recovered, data.report.exitMatches)
assert.ok(frames > 500000 && frames < data.report.motorSamples)
const get = createPlayer(data)
function observe(id: string, time: number) {
  const v = get(data, time).visible.find((item) => item.agent.id === id)
  assert.ok(v, id + ' missing at ' + time)
  return v
}
// Independent observations from frame 216 of the raw vehicle Parquet and
// a crossing frame from the pedestrian file. Units here are metres/seconds.
const car = observe('L5A-V000110', 9.001667)
close(car.pose.speed, 6.60749, 0.06)
close(car.pose.accel!, -2.218, 0.08)
close(car.pose.heading!, 57.342, 0.5)
close(car.pose.east, -28.215, 0.09)
close(car.pose.north, -31.944, 0.09)
close(car.pose.distance, 14.54, 0.15)
assert.equal(car.pose.lane, 4)
const ped = observe('L5A-P000153', 69.76)
close(ped.pose.speed, 1.564, 0.08)
close(ped.pose.heading!, 148.51, 1.5)
close(ped.pose.east, 11.45, 0.12)
close(ped.pose.north, 21.85, 0.12)
// The same pedestrian was visible well before and after the marked legs.
const pre = observe('L5A-P000153', 5)
assert.equal(pre.index, ped.index)
assert.ok(pre.pose.quality & quality.footway)
assert.ok(observe('L5A-P000153', 89).pose.quality & quality.footway)
assert.ok(!get(data, 90).visible.some((x) => x.index === ped.index))
const original = observe('L5A-V007150', 1953)
assert.equal((original.agent as Motor).stopped, 0)
assert.equal(original.pose.stopped, false)
assert.ok(original.pose.speed < 0.5)
assert.ok(observe('L5A-V007150', 1954).pose.travelled > original.pose.travelled + 0.12)
const joined = observe('L5A-V007150', 1970)
assert.equal(joined.index, original.index)
assert.equal((joined.agent as Motor).continuation, 'L5A-V007151')
assert.ok(joined.pose.quality & quality.linkedOutlet)
assert.ok(!get(data, 1980).visible.some((a) => a.index === joined.index))
// A different right turn has a measured pause during a pedestrian crossing.
const waiting = observe('L5A-V001646', 480)
assert.equal(waiting.pose.stopped, true)
assert.equal((waiting.agent as Motor).stopped, 1.75)
assert.equal((waiting.agent as Motor).stopEstimated, false)
close(waiting.pose.travelled, observe('L5A-V001646', 481).pose.travelled)
assert.equal(observe('L5A-P003991', 480).agent.body, 'walk')
// Multiple stops with real progress in between, even inside one second.
const resumed = observe('L5A-V002607', 743.98)
assert.equal((resumed.agent as Motor).stopSpans.length, 2)
assert.equal(observe('L5A-V002607', 743.6).pose.stopped, true)
assert.equal(resumed.pose.stopped, false)
assert.equal(observe('L5A-V002607', 744.4).pose.stopped, true)
assert.ok(observe('L5A-V002607', 744.15).pose.travelled > resumed.pose.travelled)
assert.equal((observe('L5A-V000406', 120).agent as Motor).stopEstimated, true)
assert.equal(observe('L5A-V000406', 120).pose.stopped, true)
const show = createFridayPlayback(data)
const screen = show(data, 1970, joined.index)
assert.deepEqual(screen.trace!(1965), observe('L5A-V007150', 1965).pose)
assert.equal(show(data, 0, null).lights.W.straight, 'green')
assert.equal(show(data, 9.7, null).lights.E.left, 'green')
assert.equal(observe('L5A-V010650', 2540).pose.lane, 5)
assert.equal(observe('L5A-V010650', 2634).pose.lane, 4)
// Both vehicles enter from the west in the same lane.
// The car moves over before reaching the far zebra. The truck stays straight.
close(observe('L5A-V001431', 474).pose.x, 11.2, 0.08)
close(observe('L5A-V001431', 479).pose.x, 8, 0.12)
close(observe('L5A-V001623', 479).pose.x, 11.2, 0.12)
const busA = observe('L5A-V001011', 355).pose
const busB = observe('L5A-V001148', 355).pose
assert.ok(Math.abs(busA.y - busB.y) > data.sizes.bus[1])
assert.ok(Math.abs(busA.yaw) < 0.06 && Math.abs(busB.yaw) < 0.06)
const beyond = observe('L5A-V003178', 936.5)
assert.ok(beyond.pose.quality & quality.estimatedCrossing)
assert.ok(beyond.pose.distance < -75 && beyond.pose.speed > 10)
const partial = observe('L5B-V002874', 3228)
assert.ok(partial.pose.quality & quality.partialTrack)
assert.ok(partial.pose.distance < -20)
const paused = observe('L5A-V000110', 30)
const later = observe('L5A-V000110', 60)
close(paused.pose.travelled, later.pose.travelled)
assert.equal(paused.pose.heading, null)
const tire = (v: typeof car, side = 0) => wheelPose(v.pose, 'car', side, true)
close(tire(paused).roll, tire(later).roll)
const next = observe('L5A-V000110', 9.1)
close((tire(car).roll - tire(next).roll) * chassis.car.radius, next.pose.travelled - car.pose.travelled)
const turn = observe('L5A-V000007', 30)
assert.ok(tire(turn).steer > 0.035 && tire(turn, -0.7).steer > tire(turn, 0.7).steer)
const turning = observe('L5A-V000007', 32)
const revolved = (side: number) => tire(turn, side).roll - tire(turning, side).roll
assert.ok(revolved(0.7) > revolved(-0.7), 'outside wheel must roll farther on a left turn')
assert.equal(wheelPose(turn.pose, 'car', 0, false).steer, 0)
assert.deepEqual(observe('L5A-V000110', 9.001667).pose, car.pose)
assert.deepEqual(sample(car.track, 9.001667 - car.agent.start), car.pose)
assert.equal(get(data, 2112).cars, 63)
assert.equal(get(data, 2112).people, 14)
assert.equal(get(data, 2775).people, 6)
assert.ok(get(data, 3600).visible.length > 0)
assert.ok(get(data, 3009.999).visible.length > 0)
assert.ok(get(data, 3009.999).visible.every((v) => v.agent.id.startsWith('L5A-')))
assert.ok(get(data, 3010).visible.every((v) => v.agent.id.startsWith('L5B-')))
assert.equal(data.signals.length, 398)
for (const [t, dir, light, left] of [
  [0, 'W', 'green', 5],
  [4.7, 'W', 'amber', 3],
  [7.7, 'W', 'red', 2],
  [9.7, 'E', 'green', 47],
  [56.7, 'E', 'amber', 3],
  [3008, 'W', 'green', 2],
  [3010, 'S', 'green', 17],
  [3600, 'N', 'green', 0],
] as const) {
  const p = signalAt(data, t)
  assert.deepEqual([p.dir, p.light, p.left], [dir, light, left])
}
close(nextGreen(data, 0, 'E'), 9.626667)
assert.equal(nextGreen(data, 10, 'E'), 0)
for (const phase of data.signals) assert.match(phase.walk, /^[01]{8}$/)

const files = new Map<string, string>()
const stream = loadFridayReplay(files)
const { span, urls } = stream.stream!
assert.equal(urls.length, 30)
assert.equal(stream.tracks.length, 0)
for (const [i, url] of urls.entries()) {
  const tracks = Object.assign([] as string[], JSON.parse(files.get(url)!))
  const part = { ...stream, tracks }
  const partPlayer = createPlayer(part)
  data.agents.forEach((a, k) => {
    if (a.start <= (i + 1) * span && a.end > i * span) assert.equal(tracks[k], data.tracks[k])
  })
  for (const offset of [0, 0.1, span / 2, span - 0.1, span]) {
    const t = i * span + offset,
      whole = get(data, t),
      partial = partPlayer(part, t)
    assert.deepEqual(partial.queues, whole.queues)
    const record = ({ index, pose, gap }: typeof car) => ({ index, pose, gap })
    assert.deepEqual(partial.visible.map(record), whole.visible.map(record))
  }
}
console.log(
  '周五原始视频核验通过，3855 个机动车标识、261 个行人标识、' +
    frames +
    ' 个关键帧、四向车道对齐、停车与滚动、信号和 30 个分段。',
)
