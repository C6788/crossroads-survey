import { planPeople } from './people.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { loadSunday } from './sunday.ts'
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
planPeople(survey)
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
const errors = trips.map((v) => Math.abs(v.cross - v.target))
const turns = trips.filter((v) => v.turn === '掉头')
const out = [
  '# 周五回放检验',
  '',
  '## 与优化前版本 c25aef7 对照',
  '',
  '按确认后的方向比较，arm1 至 arm4 依次对应东、南、西、北。旧版标为北的 arm2 现标为南。12 月 6 日的配时图用于周五回放，不能证明周五实际灯色。',
  '',
  '旧版直左命中 1453/1536，留出命中 256/270。新版分进口结果见下表。旧版过线误差中位数 0.13 秒、P95 1.78 秒，新版为 ' +
    round(percentile(errors, 0.5)) +
    ' 秒和 ' +
    round(percentile(errors, 0.95)) +
    ' 秒。旧版模拟平均行程 37.82 秒、区间速度 4.76 km/h、平均延误 31.25 秒。排队配对 82 条，平均绝对误差 12.29 米。新旧版配对周期略有差别。',
  '',
  '## 信号拟合',
  '',
  signalReport,
  '',
  '南进口 34 条未命中中，21 条行程不足 10 秒，2 条为 10 至 15 秒，11 条没有行程。无法据此判定误识别或实际闯灯。西进口较旧版少命中 2 条，南进口多命中 2 条。',
  '',
  '## 行人配时与独立右转',
  '',
  '12 月 6 日的三轮行人图按各自起点和机动车图使用相同校时量。经方向复核，三轮均交换南进与南出的整段行人配时，其他方向与机动车配时不变。第二轮回放 17:17:25 至 17:17:50 为南进红灯、南出绿灯。各轮原图可在网页「信号配时 → 行人」展开对照。南出按 0.01 秒间隔检查车身占用。行人等车尾驶离且过街期间有足够空隙再起步，前后各预留 0.3 秒。',
  '',
  '车头在让行线前 3 米内、低于 0.5 米/秒持续 6 秒以上的独立右转等待共 ' +
    survey.yields.length +
    ' 次。其中 ' +
    survey.yields.filter((e) => e.walkers.length).length +
    ' 次安排了模拟行人。在最终坐标上每 0.1 秒用带余量的车身矩形核查行人路径。行人出现与右转等待原因均为动画推算，不改变车辆原始记录。',
  '',
  '|车辆|进口|等待开始|等待结束|秒|模拟过街人数|',
  '|---|---|---|---|---:|---:|',
  ...survey.yields.map((e) =>
    [
      '',
      e.id,
      names[e.dir],
      preciseClock(e.start),
      preciseClock(e.end),
      round(e.end - e.start),
      e.walkers.length,
      '',
    ].join('|'),
  ),
  '',
  '## 掉头记录',
  '',
  '共 ' + turns.length + ' 条，均来自原始转向识别。未知转向不生成掉头，轨迹为模拟。识别是否准确仍需查视频。',
  '',
  '|车辆|进口|车型|调查过线|动画过线|',
  '|---|---|---|---|---|',
  ...turns.map((v) =>
    ['', v.id, names[v.dir], source.get(v.id)!.cls, preciseClock(v.target), preciseClock(v.cross), ''].join(
      '|',
    ),
  ),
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
  '东、北用周期序号，南、西按原始时钟与校时后还原的放行起点在 95 秒内按序配对，先最大化配对数再最小化总时差。相同方向最长队尾与停止线间距计入模拟值，排队阈值为 0.5 m/s。调查表参与校准，误差为拟合结果。',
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
console.log('过线误差 P95', round(percentile(errors, 0.95)), '队列平均绝对误差', round(queueError))
mkdirSync('public/data', { recursive: true })
const sunday = loadSunday()
writeFileSync('public/data/survey.json', JSON.stringify(survey))
writeFileSync('public/data/sunday.json', JSON.stringify(sunday))
writeFileSync('survey/周五回放检验.md', out.join('\n') + '\n')
