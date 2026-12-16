import assert from 'node:assert/strict'
import { readTables, readVideo, time } from './observations.ts'
import { timeline } from './phases.ts'
import { controlled, makeSegment, mod, plans } from '../src/survey/signals.ts'
import { order, round, type Observation, type Segment, type SundaySurvey } from '../src/survey/types.ts'
import { planSundayTrips } from './sunday-motion.ts'
import { planPeople } from './people.ts'

// Keep chart order and durations. Find one shared motor/pedestrian clock correction per group.
function fitBlock(plan: number, rows: Observation[]) {
  const sample = rows.filter(controlled)
  const { motor, cycle, green, red } = plans[plan]
  let elapsed = 0
  const starts = order.map((_, i) => {
    const start = elapsed
    elapsed += green[i] + 3 + red[i]
    return start
  })
  const trials = Array.from({ length: cycle }, (_, j) => {
    const shift = j - Math.floor(cycle / 2)
    const hits = sample.filter((r) => {
      const i = order.indexOf(r.dir)
      return mod(r.time - motor - shift - starts[i], cycle) < green[i] + 3
    }).length
    return { hits, shift }
  })
  const best = trials.sort((a, b) => b.hits - a.hits || Math.abs(a.shift) - Math.abs(b.shift))[0]
  console.log('周日 L' + (plan + 1), '校时', best.shift, '秒，直左命中', best.hits + '/' + sample.length)
  return makeSegment(plan, best.shift, 0, 3600)
}

export function loadSunday(): SundaySurvey {
  const day = '周日12-06',
    folder = day + '/当日总数据'
  const { raw, table } = readTables([day, folder])
  const { all, rows, video, extra } = readVideo(table, folder + '/', (crossings) => {
    // t_abs is truncated to seconds. Intersect the possible start times of each clip.
    const clips = [...new Set(crossings.map((r) => r.clip))]
    assert.equal(clips.length, 9)
    return Object.fromEntries(
      clips.map((clip) => {
        const bounds = crossings.filter((r) => r.clip === clip).map((r) => time(r.t_abs)! - +r.t_video)
        const low = Math.max(...bounds),
          high = Math.min(...bounds) + 1
        assert(low <= high + 0.01 && high - low < 0.1)
        return [clip, round(low)]
      }),
    )
  })
  assert.deepEqual(
    [
      all.length,
      rows.length,
      rows.filter((r) => r.turn).length,
      rows.filter((r) => r.travel).length,
      extra.length,
    ],
    [2232, 2136, 1870, 879, 1],
  )
  const blocks = ['L1', 'L2', 'L3'].map((name, i) => {
    const from = i * 1200
    // Include the final recorded second even if the last detection is outbound.
    const last = all.filter((r) => r.time >= from && r.time < from + 1200).at(-1)!
    return { name, from, until: Math.floor(last.time) + 1 }
  })
  const groups = blocks.map((b) => rows.filter((r) => r.time >= b.from && r.time < b.until))
  const [first, second, third] = groups.map((group, i) => fitBlock(i, group))
  // L1 and L2 clocks differ by almost half a cycle. Distribute the correction across
  // the missing phases, so we never jump over a direction or shorten amber/all-red.
  const start = timeline([first]).find((w) => w.start >= blocks[0].until)!
  const end = timeline([second])
    .filter((w) => w.direction === start.direction && w.start <= blocks[1].from)
    .at(-1)!
  first.until = start.start
  second.from = end.start
  const n = Math.ceil((second.from - first.until) / second.cycle)
  const trim = n * second.cycle - (second.from - first.until)
  const bridge: Segment[] = []
  let t = first.until
  for (let j = 1; j <= n * order.length; j++) {
    const shift = second.shift + trim - Math.round((trim * j) / (n * order.length))
    const part = makeSegment(second.plan, shift, t, 3600)
    const w = timeline([part])[0]
    assert(w.start + w.green - t >= 10)
    t = part.until = w.end
    bridge.push(part)
  }
  assert.equal(t, second.from)
  // L2 and L3 already line up within two seconds at the west phase.
  const west = timeline([second]).find((w) => w.direction === 'W' && w.start >= blocks[1].until)!
  second.until = third.from = west.start
  assert(third.from < blocks[2].from)
  const segments = [first, ...bridge, second, third]
  const windows = timeline(segments)
  assert(
    windows.every((w, i) => !i || w.direction === order[(order.indexOf(windows[i - 1].direction) + 1) % 4]),
  )
  const estimated: Observation[] = []
  function add(r: Observation, time: number) {
    estimated.push({
      ...r,
      id: 'fit/' + time + '/' + r.id,
      time,
      status: '推算',
      up: r.up === null ? null : round(r.up + time - r.time),
    })
  }
  for (const [i, block] of blocks.entries()) {
    const { cycle, from, until } = [first, second, third][i]
    // Reuse adjacent platoons a whole number of cycles away, keeping their spacing and vehicle mix.
    for (const [a, b] of [
      [from, block.from],
      [block.until, until],
    ]) {
      if (a >= b) continue
      const delta = Math.ceil((b - a) / cycle) * cycle * (a < block.from ? -1 : 1)
      for (const r of groups[i]) {
        const t = round(r.time + delta)
        if (t < a || t >= b) continue
        add(r, t)
      }
    }
  }
  // Use successive fully observed phases, from L1 before the midpoint and L2 after.
  for (const [j, part] of bridge.entries()) {
    const w = timeline([part])[0]
    const k = j - bridge.length / 2
    const i = k < 0 ? 0 : 1
    const refs = windows.filter(
      (v) => v.direction === w.direction && v.start >= blocks[i].from && v.end <= blocks[i].until,
    )
    const ref = refs.at(Math.floor(k / order.length))!
    for (const r of groups[i]) {
      if (r.time < ref.start || r.time >= ref.end) continue
      const ratio = (r.time - ref.start) / (ref.end - ref.start)
      add(r, round(part.from + ratio * (part.until - part.from)))
    }
  }
  estimated.sort((a, b) => a.time - b.time)
  const s: SundaySurvey = {
    date: '2026-12-06',
    cut: blocks[1].from,
    blocks,
    estimated,
    raw,
    rows,
    crossings: all,
    video,
    extra,
    speeds: table(day + '/平均速度_汇总'),
    manual: [],
    queues: [],
    combined: [],
    segments,
    windows,
    trips: [],
    snapshots: [],
    people: [],
    yields: [],
  }
  planSundayTrips(s)
  planPeople(s)
  return s
}
