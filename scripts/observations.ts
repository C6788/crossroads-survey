import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import assert from 'node:assert/strict'
import { directions, inHour, round, type Raw, type Observation, type Turn } from '../src/survey/types.ts'

export function readTables(folders: string[]) {
  const desktop = join(homedir(), 'Desktop', '交通调查分析结果_v2')
  const root = process.env.SURVEY_ROOT || (existsSync(desktop) ? desktop : 'survey/raw/交通调查分析结果_v2')
  const raw: Record<string, string> = {}
  for (const folder of folders) {
    for (const file of readdirSync(join(root, folder))
      .filter((n) => n.endsWith('.csv') && !(folder === '排队延误' && n.includes('周日')))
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
  return { raw, table }
}

export function dir(a: string) {
  assert.match(a, /^arm[1-4]$/)
  return directions[+a[3] - 1]
}
export function time(t: string) {
  return t
    ? t
        .slice(-8)
        .split(':')
        .reduce((s, x) => s * 60 + Number(x), 0) - 61200
    : null
}

export function readVideo(
  table: (name: string) => Raw[],
  folder: string,
  calibrate: (crossings: Raw[]) => Record<string, number>,
) {
  const key = (r: Raw) => [r.clip, r.track_id, r.line || r.arm_in || r.approach].join('/')
  function index(path: string) {
    const records = table(folder + path)
    const map = new Map(records.map((r) => [key(r), r]))
    assert.equal(map.size, records.length, path + ' 重复键')
    return map
  }
  const turns = index('turn_detail'),
    trips = index('delay_per_vehicle')
  const video = table(folder + 'delay_summary'),
    crossings = table(folder + 'crossings')
  const offsets = calibrate(crossings)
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
    const sec = offsets[r.subview || r.clip] + Number(r.t_video ?? r.t_stop)
    assert(Math.abs(sec - time(r.t_abs)!) < 1.01)
    return {
      id: [r.subview || r.clip, r.track_id, r.line || r.approach].join('/'),
      dir: d,
      time: round(sec),
      cls: r.cls,
      status: r.dir || '未匹配',
      turn: (t?.turn as Turn) ?? null,
      out: t ? dir(t.arm_out) : null,
      travel,
      delay: travel === null ? null : round(Math.max(0, travel - free)),
      speed: travel ? 180 / travel : null,
      up: m ? round(offsets[m.subview || m.clip] + Number(m.t_up)) : null,
      x: +r.X || 0,
      y: +r.Y || 0,
    }
  }
  const all = crossings.map((r) => record(r)).sort((a, b) => a.time - b.time)
  const incoming = all.filter((r) => r.status === '驶入')
  const rows = incoming.filter((r) => inHour(r.time))
  const extra = Array.from(trips.values(), (r) => record(r, true))
  assert.equal(turns.size, 0)
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length)
  return { rows, all, incoming, extra, video, offsets }
}
