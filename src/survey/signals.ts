import { order, type Direction, type Segment, type Observation, type Survey } from './types.ts'
import { locate } from './motion.ts'

// Original clocks in seconds from 17:00. Each pedestrian chart has its own time origin.
export const crosswalks = ['东进东出', '西进西出', '南进', '南出', '北进', '北出']
const originalPlans = [
  {
    name: '第二轮',
    cycle: 165,
    motor: 904,
    green: [36, 39, 26, 40],
    red: [2, 4, 2, 4],
    walk: 990,
    bars: [
      [[0, 26]],
      [[33, 73]],
      [
        [0, 26],
        [79, 115],
      ],
      [[33, 160]],
      [
        [0, 26],
        [78, 165],
      ],
      [
        [32, 72],
        [120, 159],
      ],
    ],
  },
  {
    name: '第三轮',
    cycle: 165,
    motor: 1894,
    green: [36, 47, 26, 32],
    red: [2, 4, 2, 4],
    walk: 1823,
    bars: [
      [[0, 26]],
      [[33, 65]],
      [
        [0, 27],
        [71, 107],
      ],
      [[33, 160]],
      [
        [0, 26],
        [70, 165],
      ],
      [
        [32, 64],
        [112, 159],
      ],
    ],
  },
  {
    name: '第四轮',
    cycle: 180,
    motor: 2749,
    green: [54, 42, 29, 32],
    red: [1, 5, 1, 4],
    walk: 2705,
    bars: [
      [[150, 180]],
      [[7, 38]],
      [
        [44, 98],
        [152, 180],
      ],
      [[7, 146]],
      [[42, 179]],
      [
        [5, 36],
        [102, 144],
      ],
    ],
  },
]
// The source charts label the south halves in reverse. Swap entire intervals,
// including split greens, once for both the display and the replay.
export const plans = originalPlans.map(({ bars: originalBars, ...plan }) => {
  const bars = originalBars.slice()
  bars[2] = originalBars[3]
  bars[3] = originalBars[2]
  return { ...plan, originalBars, bars }
})
export const mod = (t: number, c: number) => ((t % c) + c) % c
export function makeSegments(change: number, cut: number): Segment[] {
  const ends = [change, 2443, cut, 3600]
  return ends.map((until, i) => {
    const plan = Math.min(i, 2),
      shift = i === 3 ? -41 : 54
    return makeSegment(plan, shift, ends[i - 1] ?? 0, until)
  })
}
export function makeSegment(plan: number, shift: number, from: number, until: number): Segment {
  const { motor, cycle, green, red } = plans[plan]
  return {
    plan,
    shift,
    from,
    until,
    cycle,
    offset: mod(motor + shift, cycle),
    phases: order.map((direction, j) => ({ direction, green: green[j], yellow: 3, allRed: red[j] })),
  }
}
export function pedestrianLeft(s: Segment, t: number, d: Direction, out: boolean) {
  const p = plans[s.plan]
  const row = d === 'E' ? 0 : d === 'W' ? 1 : (d === 'S' ? 2 : 4) + Number(out)
  const bars = p.bars[row],
    phase = mod(t - s.shift - p.walk, s.cycle)
  for (const [a, b] of bars)
    if (phase >= a && phase < b) {
      const extra = b === s.cycle && bars[0][0] === 0 ? bars[0][1] : 0
      return Math.min(s.until - t, b + extra - phase)
    }
  return 0
}
export const controlled = (r: Observation) => r.turn === '直行' || r.turn === '左转'
export function deviation(s: Survey, r: Observation) {
  const { w, light } = locate(r.time, s.windows, s.segments)
  if (w.direction === r.dir && light !== 'red') return 0
  let best = Infinity
  for (const x of s.windows)
    if (x.direction === r.dir) {
      const a = Math.max(s.segments[x.segment].from, x.start),
        b = Math.min(x.end, x.start + x.green + x.yellow)
      const delta = r.time < a ? r.time - a : r.time - b + 1e-8
      if (b > a && Math.abs(delta) < Math.abs(best)) best = delta
    }
  return best
}
export function compliance(s: Survey, d?: Direction) {
  const records = s.rows.filter((r) => controlled(r) && (!d || r.dir === d))
  const good = records.filter((r) => deviation(s, r) === 0).length
  return { good, total: records.length, rate: (100 * good) / records.length }
}

export function walkRemaining(s: Survey, t: number, d: Direction, out: boolean) {
  const { w } = locate(t, s.windows, s.segments)
  return pedestrianLeft(s.segments[w.segment], t, d, out)
}
