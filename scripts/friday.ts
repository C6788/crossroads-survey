import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import assert from 'node:assert/strict'
import {
  directions,
  classes,
  moves,
  inHour,
  round,
  type Raw,
  type Observation,
  type Survey,
  type Turn,
} from '../src/survey/types.ts'

export function loadFriday(): Survey {
  const root = process.env.SURVEY_ROOT || join(homedir(), 'Desktop', '交通调查分析结果_v2')
  const day = '周五12-11',
    l5 = day + '/L5_当日总数据/'
  const raw: Record<string, string> = {}
  for (const folder of [day, l5.slice(0, -1), '排队长度', '排队延误']) {
    for (const file of readdirSync(join(root, folder))
      .filter((n) => n.endsWith('.csv') && !n.includes('周日'))
      .sort()) {
      const path = folder + '/' + file
      raw[path] = readFileSync(join(root, path), 'utf8').replace(/^\uFEFF/, '')
    }
  }
  function table(path: string): Raw[] {
    const [header, ...lines] = raw[path + '.csv'].trimEnd().split(/\r?\n/)
    const keys = header.split(',')
    return lines.map((line, i) => {
      const cells = Array.from(
        (line + ',').matchAll(/(?:"((?:[^"]|"")*)"|([^",]*)),/g),
        (m) => m[1]?.replaceAll('""', '"') ?? m[2],
      )
      assert.equal(cells.length, keys.length, path + ' 行 ' + (i + 2))
      return Object.fromEntries(keys.map((k, j) => [k, cells[j]]))
    })
  }
  function dir(a: string) {
    assert.match(a, /^arm[1-4]$/)
    return directions[+a[3] - 1]
  }
  function time(t: string) {
    return t
      ? t
          .slice(-8)
          .split(':')
          .reduce((s, x) => s * 60 + Number(x), 0) - 61200
      : null
  }
  const id = (r: Raw) => [r.subview, r.track_id, r.line || r.arm_in || r.approach].join('/')
  const key = (r: Raw) => [r.clip, r.track_id, r.line || r.arm_in || r.approach].join('/')
  function index(path: string) {
    const records = table(l5 + path)
    const map = new Map(records.map((r) => [key(r), r]))
    assert.equal(map.size, records.length, path + ' 重复键')
    return map
  }
  const turns = index('turn_detail'),
    trips = index('delay_per_vehicle')
  const video = table(l5 + 'delay_summary'),
    crossings = table(l5 + 'crossings')
  const offsets: Record<string, number> = {}
  for (const v of ['L5A', 'L5B']) {
    const diffs = crossings
      .filter((r) => r.subview === v)
      .map((r) => time(r.t_abs)! - Math.floor(+r.t_video))
      .sort((a, b) => a - b)
    offsets[v] = diffs[Math.floor(diffs.length / 2)]
  }
  function record(r: Raw, extra = false): Observation {
    const d = dir(r.line || r.approach),
      incoming = r.dir === '驶入'
    const t = incoming ? turns.get(key(r)) : undefined
    const m = extra ? r : incoming ? trips.get(key(r)) : undefined
    if (t) {
      assert.equal(t.cls, r.cls)
      turns.delete(key(r))
    }
    if (m) {
      assert.equal(m.cls, r.cls)
      if (!extra) trips.delete(key(r))
    }
    const travel = m ? +m.travel_time_s : null
    const free = +video.find((v) => dir(v.approach) === d)!.freeflow_s
    const sec = offsets[r.subview] + Number(r.t_video ?? r.t_stop)
    assert(Math.abs(sec - time(r.t_abs)!) < 1.01)
    return {
      id: id(r),
      dir: d,
      time: round(sec),
      cls: r.cls,
      status: r.dir || '未匹配',
      turn: (t?.turn as Turn) ?? null,
      out: t ? dir(t.arm_out) : null,
      travel,
      delay: travel === null ? null : round(Math.max(0, travel - free)),
      speed: travel ? 180 / travel : null,
      up: m ? round(offsets[m.subview] + Number(m.t_up)) : null,
      x: +r.X || 0,
      y: +r.Y || 0,
    }
  }
  const all = crossings.map((r) => record(r)).sort((a, b) => a.time - b.time)
  const incoming = all.filter((r) => r.status === '驶入')
  const rows = incoming.filter((r) => inHour(r.time))
  const extra = Array.from(trips.values(), (r) => record(r, true))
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
  assert.deepEqual(
    [all.length, all.filter((r) => inHour(r.time)).length, extra.length, turns.size],
    [3310, 3264, 5, 0],
  )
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
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length)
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
