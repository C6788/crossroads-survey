import {
  clock,
  order,
  names,
  round,
  type Survey,
  type Segment,
  type Observation,
  type Window,
} from '../src/survey/types.ts'
import { controlled, deviation, makeSegments, mod, plans } from '../src/survey/signals.ts'
import assert from 'node:assert/strict'

export function timeline(segments: Segment[]) {
  const windows: Window[] = []
  segments.forEach(({ from, until, cycle, offset, phases }, segment) => {
    let t = from - mod(from - offset, cycle)
    while (t < until) {
      for (const p of phases) {
        const end = t + p.green + p.yellow + p.allRed
        if (t < until && end > from) windows.push({ ...p, start: t, end: Math.min(end, until), segment })
        t = end
      }
    }
  })
  return windows
}
// Match chronologically, maximizing pairs first, then minimizing absolute clock error.
function pair(s: Survey) {
  for (const dir of order) {
    const qs = s.queues.filter((q) => q.dir === dir)
    const times = s.windows
      .filter((w) => w.direction === dir && w.start >= s.segments[w.segment].from)
      .map((w) => w.start)
    if (qs.every((q) => q.time === null)) {
      for (const q of qs) q.aligned = times[q.index - 1] ?? null
      continue
    }
    const cost = Array.from({ length: qs.length + 1 }, () => Array(times.length + 1).fill(0))
    const manual = times.map((t) => t - s.segments.find((g) => g.from <= t && g.until > t)!.shift)
    for (let i = 1; i <= qs.length; i++)
      for (let j = 1; j <= times.length; j++) {
        const delta = Math.abs((qs[i - 1].time ?? Infinity) - manual[j - 1])
        cost[i][j] = Math.max(
          cost[i - 1][j],
          cost[i][j - 1],
          delta <= 95 ? cost[i - 1][j - 1] + 5000 - delta : 0,
        )
      }
    let i = qs.length,
      j = times.length
    while (i && j) {
      if (cost[i][j] === cost[i - 1][j]) i--
      else if (cost[i][j] === cost[i][j - 1]) j--
      else qs[--i].aligned = times[--j]
    }
  }
}
export function fitSignals(s: Survey) {
  const sample = s.rows.filter(controlled)
  assert.equal(sample.length, 1536)
  const test = (r: Observation) => Math.floor(r.time / 30) % 5 === 2
  // A & B are 6 cycles apart. Score complete-cycle changes using only training rows.
  const trials = Array.from({ length: 6 }, (_, i) => {
    const change = 904 + 54 + (i + 1) * 165,
      segments = makeSegments(change, s.cut)
    const model = { ...s, segments, windows: timeline(segments) }
    const fit = sample.filter((r) => !test(r) && deviation(model, r) === 0)
    const score = fit.reduce((a, v) => a + 1 + ((v.travel ?? 0) > 15 ? 0.25 : 0), 0)
    return { change, score, segments, windows: model.windows }
  }).sort((a, b) => b.score - a.score || Math.abs(a.change - 1440) - Math.abs(b.change - 1440))
  const { segments, windows } = trials[0]
  s.segments = segments
  s.windows = windows
  pair(s)
  const rate = (a: Observation[]) => {
    const good = a.filter((r) => deviation(s, r) === 0).length
    return a.length ? good + '/' + a.length + '（' + round((100 * good) / a.length) + '%）' : '无样本'
  }
  const lines = [
    '12 月 6 日调查配时迁移至周五。三张机动车图和三张行人图各自按图上起点计时。L5A 加 54 秒，L5B 减 41 秒，拼接处重新校时。首尾与拼接相位可能截断。',
    '',
    '|回放区间|轮次|周期 s|西、东、南、北绿灯 s|过线命中|留出命中|',
    '|---|---|---:|---|---|---|',
  ]
  for (const g of segments) {
    const a = sample.filter((r) => r.time >= g.from && r.time < g.until)
    lines.push(
      [
        '',
        clock(g.from) + '–' + clock(g.until),
        plans[g.plan].name,
        g.cycle,
        g.phases.map((p) => p.green).join(' / '),
        rate(a),
        rate(a.filter(test)),
        '',
      ].join('|'),
    )
  }
  lines.push(
    '',
    '只检验直行和左转过线是否位于绿灯或黄灯。每 150 秒留出第 61 至 90 秒，内部对照无法证明周五真实灯色。仅搜索第二轮到第三轮的完整周期边界，每命中一辆计一分，50 米行程超过 15 秒的样本加 0.25 分，同分选最接近 17:24 的边界。第三轮到第四轮按两图间 3 个 165 秒和 2 个 180 秒周期衔接。',
    '',
    trials.map((t) => clock(t.change) + ' 得 ' + t.score + ' 分').join('，') + '。',
    '',
    '|进口|全样本|留出样本|行程超过15秒|',
    '|---|---|---|---|',
  )
  for (const dir of [...order, null]) {
    const a = sample.filter((r) => !dir || r.dir === dir)
    lines.push(
      [
        '',
        dir ? names[dir] : '整体',
        rate(a),
        rate(a.filter(test)),
        rate(a.filter((v) => v.travel != null && v.travel > 15)),
        '',
      ].join('|'),
    )
  }
  return lines.join('\n')
}
