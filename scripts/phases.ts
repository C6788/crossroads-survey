import {
  clock,
  order,
  names,
  round,
  type Observation,
  type Survey,
  type Segment,
} from '../src/survey/types.ts'
import assert from 'node:assert/strict'

const mod = (x: number, p: number) => ((x % p) + p) % p
// Search integer periods and boundaries near the two survey plans. The yellow
// and clearance durations are assumptions, not observations of the lamps.
function fit(rows: Observation[], from: number, until: number, base: number, locked = false): Segment {
  const green = base === 165 ? [36, 39, 26, 40] : [54, 42, 29, 32]
  const red = base === 165 ? [2, 4, 2, 4] : [1, 5, 1, 4]
  let best = -Infinity,
    choice!: Segment
  const train = rows.filter((r) => r.time >= from && r.time < until)
  for (let cycle = base - 4; cycle <= base + 4; cycle++) {
    const counts = order.map(() => new Int32Array(cycle * 2 + 1))
    for (const v of train) counts[order.indexOf(v.dir)][(Math.floor(v.time) % cycle) + 1]++
    for (const line of counts) {
      for (let i = 1; i <= cycle; i++) line[i + cycle] = line[i]
      for (let i = 1; i <= 2 * cycle; i++) line[i] += line[i - 1]
    }
    for (let a = -4; a <= 4; a += 2)
      for (let b = -4; b <= 4; b += 2)
        for (let c = -4; c <= 4; c += 2) {
          const deltas = [a, b - a, c - b, cycle - base - c]
          if (deltas.some((v) => Math.abs(v) > 6)) continue
          const durations = green.map((g, i) => g + deltas[i])
          const penalty = deltas.reduce((s, n) => s + Math.abs(n), 0) * 0.35 + Math.abs(cycle - base) * 1.2
          for (let offset = 0; offset < cycle; offset++) {
            if (locked && offset !== from % cycle) continue
            let hit = 0,
              t = offset
            for (let d = 0; d < 4; d++) {
              hit += counts[d][t + durations[d] + 3] - counts[d][t]
              t += durations[d] + 3 + red[d]
            }
            const score = hit - penalty
            if (score > best) {
              best = score
              choice = {
                from,
                until,
                cycle,
                offset,
                phases: order.map((direction, i) => ({
                  direction,
                  green: durations[i],
                  yellow: 3,
                  allRed: red[i],
                })),
              }
            }
          }
        }
  }
  return choice
}

export function fitSignals(s: Survey) {
  const sample = s.rows.filter((r) => r.turn === '直行' || r.turn === '左转')
  assert.equal(sample.length, 1536)
  // Hold out contiguous 30-second blocks, including one per partial cycle.
  const test = (r: Observation) => Math.floor(r.time / 30) % 5 === 2
  const learn = sample.filter((r) => !test(r))
  const first = fit(learn, 0, 2400, 165)
  const change = first.offset + Math.round((2400 - first.offset) / first.cycle) * first.cycle
  first.until = change
  const second = fit(learn, change, s.cut, 180, true)
  const third = fit(learn, s.cut, 3600, 180)
  s.segments = [first, second, third]
  s.windows = []
  s.segments.forEach(({ from, until, cycle, offset, phases }, segment) => {
    let t = from - mod(from - offset, cycle)
    while (t < until) {
      for (const p of phases) {
        const end = t + p.green + p.yellow + p.allRed
        if (t < until && end > from) s.windows.push({ ...p, start: t, end: Math.min(end, until), segment })
        t = end
      }
    }
  })
  // At the clip seam, only the second clip's clock applies after the cut.
  const matches = (r: Observation) =>
    s.windows.some(
      (w) =>
        r.time >= s.segments[w.segment].from &&
        w.direction === r.dir &&
        r.time >= w.start &&
        r.time < Math.min(w.end, w.start + w.green + w.yellow),
    )
  function rate(records: Observation[]) {
    const good = records.filter(matches).length
    return records.length
      ? good + '/' + records.length + '（' + round((good * 100) / records.length) + '%）'
      : '无样本'
  }
  const lines = [
    '| 时间段 | 周期 | 东、西、北、南绿灯秒数 | 东进口起点偏移¹ | 全样本 | 留出验证 |',
    '|---|---:|---|---:|---|---|',
  ]
  for (const g of s.segments) {
    const a = sample.filter((r) => r.time >= g.from && r.time < g.until)
    lines.push(
      [
        '',
        clock(g.from) + '–' + clock(g.until),
        g.cycle,
        g.phases.map((p) => p.green).join(' / '),
        g.offset,
        rate(a),
        rate(a.filter(test)),
        '',
      ].join('|'),
    )
  }
  lines.push(
    '',
    '¹ 从 17:00:00 加上偏移秒数，再加整数个周期。17:50:10 为片段拼接，单独校准起点，未补造缺失视频。',
    '',
    '以已知直行和左转过线是否落在该方向绿灯或黄灯内为命中条件。每 150 秒留出第 61 至 90 秒，验证样本不参与搜索。以 165、180 秒配时为先验，搜索周期 ±4 秒、相位边界 ±4 秒与秒级偏移，轻度惩罚配时偏离。按首段最接近 17:40 的整周期边界换档。黄灯按 3 秒，全红按候选方案。候选方案参考过全量数据，留出结果仅作内部检验，并非对实际灯色的独立验证。',
    '',
    '| 方向 | 全样本 | 留出验证 |',
    '|---|---|---|',
  )
  for (const dir of [...order, null]) {
    const a = sample.filter((r) => !dir || r.dir === dir)
    lines.push('|' + (dir ? names[dir] : '整体') + '|' + rate(a) + '|' + rate(a.filter(test)) + '|')
  }
  const seen = new Set<number>()
  for (const q of s.queues) {
    const valid = s.windows.filter(
      (w) => w.direction === q.dir && w.start >= s.segments[w.segment].from && w.start < 3600,
    )
    const ref = q.time
    const nearest =
      ref === null
        ? valid[q.index - 1]
        : valid
            .filter((w) => !seen.has(w.start) && Math.abs(w.start - ref) <= 95)
            .sort((a, b) => Math.abs(a.start - ref) - Math.abs(b.start - ref))[0]
    q.aligned = nearest?.start ?? null
    if (nearest) seen.add(nearest.start)
  }
  return lines.join('\n')
}
