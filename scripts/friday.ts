import { readTables, readVideo, dir, time } from './observations.ts'
import assert from 'node:assert/strict'
import {
  directions,
  classes,
  moves,
  inHour,
  type Observation,
  type Survey,
  type Turn,
} from '../src/survey/types.ts'

export function loadFriday(): Survey {
  const day = '周五12-11',
    l5 = day + '/L5_当日总数据/'
  const { raw, table } = readTables([day, l5.slice(0, -1), '排队长度', '排队延误'])
  const { rows, all, incoming, extra, video, offsets } = readVideo(table, l5, (crossings) => {
    const offsets: Record<string, number> = {}
    for (const v of ['L5A', 'L5B']) {
      const diffs = crossings
        .filter((r) => r.subview === v)
        .map((r) => time(r.t_abs)! - Math.floor(+r.t_video))
        .sort((a, b) => a - b)
      offsets[v] = diffs[Math.floor(diffs.length / 2)]
    }
    return offsets
  })
  const manual = table('排队延误/排队延误_全部').map((r) => ({
    dir: dir(r.进口道),
    id: r.记录编号,
    time: time(r.调查时间),
    cls: r.车型,
    turn: r.流向 as Turn,
    travel: +r.通过断面时间_s,
    delay: +r.延误_s,
    speed: +r.平均速度_kmh,
    source: r.数据来源,
  }))
  const queues = table('排队长度/排队长度_全部').map((r) => ({
    dir: dir(r.进口道),
    index: +r.周期序号,
    time: time(r.时间),
    aligned: null,
    max: +r.最大排队长度_m,
    values: moves.slice(0, 3).map((m) => (r[m + '排队长度_m'] ? +r[m + '排队长度_m'] : null)),
    source: r.数据来源,
  }))
  const counts = (a: Observation[]) => [
    a.length,
    a.filter((r) => r.turn).length,
    a.filter((r) => r.travel).length,
    a.filter((r) => r.travel && r.turn).length,
  ]
  assert.deepEqual(counts(incoming), [3282, 2121, 1579, 955])
  assert.deepEqual(counts(rows), [3236, 2094, 1578, 954])
  assert.deepEqual([all.length, all.filter((r) => inHour(r.time)).length, extra.length], [3310, 3264, 5])
  assert.deepEqual([manual.length, manual.filter((r) => inHour(r.time)).length, queues.length], [102, 94, 85])
  assert.deepEqual(
    directions.map((d) => rows.filter((r) => r.dir === d).length),
    [1186, 666, 902, 482],
  )
  assert.deepEqual(
    classes.map((c) => rows.filter((r) => r.cls === c).length),
    [2353, 587, 203, 62, 25, 5, 1],
  )
  assert.deepEqual(
    moves.map((c) => rows.filter((r) => r.turn === c).length),
    [1029, 507, 547, 11],
  )
  console.log('数据核对通过', counts(rows), '人工延误', manual.length, '排队', queues.length, '分段', offsets)
  return {
    date: '2026-12-11',
    cut: offsets.L5B,
    rows,
    crossings: all,
    extra,
    manual,
    queues,
    combined: table('排队延误/周五延误汇总'),
    video,
    speeds: table(day + '/平均速度_汇总'),
    segments: [],
    windows: [],
    trips: [],
    snapshots: [],
    people: [],
    yields: [],
    raw,
  }
}
