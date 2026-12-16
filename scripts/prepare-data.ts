import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { loadFriday } from './friday.ts'
import { fitSignals } from './phases.ts'
import { planTrips, queueSample } from './replay.ts'
import { locate, position } from '../src/survey/motion.ts'
import {
  names,
  directions,
  mean,
  round,
  percentile,
  clock,
  preciseClock,
  lengths,
} from '../src/survey/types.ts'
const survey = loadFriday()
const signalReport = fitSignals(survey)
console.log(signalReport)
planTrips(survey)
const { trips, rows, windows, segments, queues } = survey
const source = new Map(rows.map((v) => [v.id, v]))
assert.equal(trips.length, rows.length)
assert.equal(new Set(trips.map((v) => v.id)).size, rows.length)
const lanes = new Map<string, typeof trips>()
for (const trip of trips) {
  const r = source.get(trip.id)!
  assert(r && r.dir === trip.dir && r.time === trip.target && (!r.turn || trip.turn === r.turn))
  assert(Number.isFinite(trip.cross) && trip.points.length >= 4 && trip.simTravel > 0)
  for (let i = 2; i < trip.points.length; i += 2)
    assert(trip.points[i] > trip.points[i - 2] && trip.points[i + 1] >= trip.points[i - 1])
  const key = trip.dir + trip.lane
  if (!lanes.has(key)) lanes.set(key, [])
  lanes.get(key)!.push(trip)
}
let gap = Infinity
for (const cars of lanes.values()) {
  cars.sort((a, b) => a.cross - b.cross)
  for (let i = 1; i < cars.length; i++) {
    const a = cars[i - 1],
      b = cars[i]
    for (let t = Math.max(a.start, b.start); t < Math.min(a.end, b.cross); t += 0.2)
      gap = Math.min(gap, position(a, t).d - lengths[a.body] - position(b, t).d)
  }
}
assert(gap >= 0)
console.log('最小同车道跟车间距', round(gap))
const out = [
  '# 周五回放检验',
  '',
  '## 信号拟合',
  '',
  signalReport,
  '',
  '## 动画过线与行程时间',
  '',
  '|进口|车辆|过线绝对误差中位数 s|P95 s|最大 s|超出回放时段|主路灯色冲突¹|测速样本|实测行程 s|模拟行程 s|',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
]
for (const dir of [...directions, null]) {
  const a = trips.filter((v) => !dir || v.dir === dir),
    d = a.map((v) => Math.abs(v.cross - v.target))
  const samples = a.filter((v) => source.get(v.id)!.travel !== null)
  const conflict = a.filter((v) => {
    const { light, w } = locate(v.cross, windows, segments)
    return v.turn !== '右转' && (light === 'red' || w.direction !== v.dir)
  })
  out.push(
    [
      '',
      dir ? names[dir] : '全部',
      a.length,
      round(percentile(d, 0.5)),
      round(percentile(d, 0.95)),
      round(Math.max(...d)),
      a.filter((v) => v.cross < 0 || v.cross >= 3600).length,
      conflict.length,
      samples.length,
      round(mean(samples.map((v) => v.duration))),
      round(mean(samples.map((v) => v.simTravel))),
      '',
    ].join('|'),
  )
}
out.push(
  '',
  '¹ 动画通过主路停止线时处于推算红灯的车辆数，含推算转向。误差按车头经过停止线计算，独立右转使用让行线。车道内每 0.2 秒抽查，最小纵向净距 ' +
    round(gap) +
    ' m。该检查不覆盖所有跨车道冲突。',
  '',
  '已关联 ' +
    trips.length +
    ' 辆，未生成动画 ' +
    (rows.length - trips.length) +
    ' 辆。过线绝对偏差超过 10 秒的有 ' +
    trips.filter((t) => Math.abs(t.cross - t.target) > 10).length +
    ' 辆。已知转向遇到推算红灯时，动画选择附近的绿黄灯窗口，并按跟车安全间距调整。原始统计仍按记录时刻。',
  '',
  '每 0.1 秒对四条道路上所有在场车辆进行有向矩形相交检查，未发现剩余冲突。此检查无法保证每帧的真实车身、行人和绿化均无穿插。',
  '',
  '## 区间速度和延误对照',
  '',
  '仅比较同一批有行程记录的车辆。区间速度用 180 除以平均行程秒数，延误逐车扣除该进口原表自由流时间，负数按零计。行程绝对误差先取每辆车的差值绝对值再平均。',
  '',
  '|进口|样本|调查 km/h|模拟 km/h|调查延误 s|模拟延误 s|行程平均绝对误差 s|',
  '|---|---:|---:|---:|---:|---:|---:|',
)
const free = new Map(
  survey.video.map((v) => [directions[Number(v.approach.slice(-1)) - 1], Number(v.freeflow_s)]),
)
for (const dir of [...directions, null]) {
  const a = trips.filter((v) => (!dir || dir === v.dir) && source.get(v.id)!.travel != null)
  const measured = a.map((v) => source.get(v.id)!)
  const speed = round(180 / mean(measured.map((v) => v.travel!)))
  const modelSpeed = round(180 / mean(a.map((v) => v.simTravel)))
  const delay = round(mean(measured.map((v) => v.delay!)))
  const modelDelay = round(mean(a.map((v) => Math.max(0, v.simTravel - free.get(v.dir)!))))
  const mae = round(mean(a.map((v) => Math.abs(source.get(v.id)!.travel! - v.simTravel))))
  out.push(['', dir ? names[dir] : '全部', a.length, speed, modelSpeed, delay, modelDelay, mae, ''].join('|'))
}
const paired = queues.filter((q) => q.aligned != null)
const queueError = mean(paired.map((q) => Math.abs(queueSample(survey, q.dir, q.aligned! - 0.1).m - q.max)))
out.push(
  '',
  '## 放行前一刻的队列对照',
  '',
  '共配对 ' +
    paired.length +
    ' 条记录，平均绝对误差 ' +
    round(queueError) +
    ' 米。另有 ' +
    (queues.length - paired.length) +
    ' 条未能确定对应的信号周期。',
  '',
  '|进口|配对周期 / 原记录|实测均值 m|模拟均值 m|平均绝对误差 m|最大绝对误差 m|相邻周期增减一致|',
  '|---|---:|---:|---:|---:|---:|---:|',
)
for (const dir of directions) {
  const group = queues.filter((q) => q.dir === dir),
    qs = group.filter((q) => q.aligned !== null)
  const actual = qs.map((q) => q.max),
    sim = qs.map((q) => queueSample(survey, dir, q.aligned! - 0.1).m)
  const err = actual.map((x, i) => Math.abs(sim[i] - x))
  const agree = actual.filter(
    (x, i) => i && Math.sign(x - actual[i - 1]) === Math.sign(sim[i] - sim[i - 1]),
  ).length
  out.push(
    [
      '',
      names[dir],
      qs.length + '/' + group.length,
      round(mean(actual)),
      round(mean(sim)),
      round(mean(err)),
      round(Math.max(...err)),
      agree + '/' + (qs.length - 1),
      '',
    ].join('|'),
  )
}
out.push(
  '',
  '西、南用周期序号，北、东在 95 秒内就近匹配未使用的放行起点。相同方向最长队尾与停止线间距计入模拟值，排队阈值为 0.5 m/s。调查表参与校准，误差为拟合结果。',
  '',
  '## 信号时间表（推算）',
  '',
  '|放行起点|进口|绿灯结束|黄灯结束|区间结束|',
  '|---|---|---|---|---|',
)
for (const w of windows) {
  const from = Math.max(w.start, segments[w.segment].from)
  const stamp = (n: number) => (n < from || n > w.end ? '—' : clock(n))
  out.push(
    '|' +
      [
        clock(from),
        names[w.direction],
        stamp(w.start + w.green),
        stamp(w.start + w.green + w.yellow),
        clock(w.end),
      ].join('|') +
      '|',
  )
}
out.push(
  '',
  '## 人工周期逐条对照',
  '',
  '取放行前 0.1 秒的队列。差值为模拟减去实测，时刻缺失或无法对齐用横线表示。',
  '',
  '|进口|周期|原始时刻|推算放行|实测 m|模拟 m|差值 m|',
  '|---|---:|---|---|---:|---:|---:|',
)
for (const q of queues) {
  const sim = q.aligned == null ? null : queueSample(survey, q.dir, q.aligned - 0.1).m
  out.push(
    [
      '',
      names[q.dir],
      q.index,
      q.time == null ? '—' : clock(q.time),
      q.aligned == null ? '—' : clock(q.aligned),
      q.max,
      sim == null ? '—' : round(sim),
      sim == null ? '—' : round(sim - q.max),
      '',
    ].join('|'),
  )
}
out.push(
  '',
  '## 动画过线偏差超过 10 秒的车辆',
  '',
  '正值表示晚于记录，负值表示早于记录。按偏差绝对值降序排列。',
  '',
  '|片段 / 编号 / 进口|转向记录|调查时刻|动画时刻|偏差 s|',
  '|---|---|---|---|---:|',
)
const delta = (trip: (typeof trips)[number]) => Math.abs(trip.cross - trip.target)
for (const v of trips.filter((v) => delta(v) > 10).sort((a, b) => delta(b) - delta(a))) {
  out.push(
    [
      '',
      v.id,
      source.get(v.id)!.turn ?? '未记录',
      preciseClock(v.target),
      preciseClock(v.cross),
      round(v.cross - v.target),
      '',
    ].join('|'),
  )
}
console.log(out.slice(5, 22).join('\n'))
mkdirSync('public/data', { recursive: true })
writeFileSync('public/data/survey.json', JSON.stringify(survey))
writeFileSync('survey/周五回放检验.md', out.join('\n') + '\n')
