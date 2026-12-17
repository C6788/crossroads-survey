import { bearings, lengths, type Trip, type Direction, type Window, type Segment } from './types.ts'
export function locate(t: number, windows: Window[], segments: Segment[]) {
  let l = 0,
    h = windows.length - 1
  while (l < h) {
    const m = (l + h) >> 1
    if (t < windows[m].end) h = m
    else l = m + 1
  }
  const w = windows[l],
    g = w.start + w.green,
    y = g + w.yellow
  const light: 'green' | 'amber' | 'red' = t < g ? 'green' : t < y ? 'amber' : 'red'
  const until = Math.min(light === 'green' ? g : light === 'amber' ? y : w.end, segments[w.segment].until)
  return { w, index: l, light, left: Math.max(0, Math.ceil(until - t)) } as const
}
// Alternating time and front-bumper position in metres relative to the stop line.
export function position(trip: Trip, t: number) {
  const p = trip.points
  let a = 0,
    b = p.length / 2 - 1
  while (a + 1 < b) {
    const i = (a + b) >> 1
    if (p[2 * i] > t) b = i
    else a = i
  }
  const speed = (p[2 * b + 1] - p[2 * a + 1]) / (p[2 * b] - p[2 * a])
  return { d: p[2 * a + 1] + (t - p[2 * a]) * speed, speed }
}
// Integrate the same low-speed threshold as the live queue, clipping warm-up
// time and segments straddling the upstream boundary or stop line.
export function stoppedSeconds(trip: Trip) {
  let seconds = 0
  const p = trip.points
  for (let i = 2; i < p.length && p[i - 1] < 0; i += 2) {
    const start = p[i - 2],
      end = p[i],
      from = p[i - 1],
      to = p[i + 1]
    const speed = (to - from) / (end - start)
    if (speed >= 0.5 || to < -200) continue
    const enter = from < -200 ? start + (-200 - from) / speed : start
    const leave = to > 0 ? start - from / speed : end
    seconds += Math.max(0, leave - Math.max(0, enter))
  }
  return seconds
}

export function queueAt(trips: Trip[], t: number) {
  const counts = bearings.map((dir) => ({
    dir,
    present: 0,
    n: 0,
    m: 0,
    tail: null as Trip | null,
    byTurn: [0, 0, 0],
  }))
  for (const trip of trips) {
    if (t < trip.start || t > trip.cross) continue
    const { d, speed } = position(trip, t)
    const q = counts[bearings.indexOf(trip.dir)]
    if (d >= -200 && d <= 0) q.present++
    if (speed >= 0.5 || d > 0) continue
    const i = trip.turn === '直行' ? 0 : trip.turn === '右转' ? 2 : 1
    const m = Math.min(200, lengths[trip.body] - d)
    q.n++
    if (m > q.m) q.tail = trip
    q.m = Math.max(q.m, m)
    q.byTurn[i] = Math.max(q.byTurn[i], m)
  }
  return counts
}
export function activeAt(s: { snapshots: number[][]; trips: Trip[] }, t: number) {
  return (s.snapshots[Math.floor(t / 10)] || [])
    .map((i) => s.trips[i])
    .filter((r) => t >= r.start && t <= r.end)
}
export function nextGreen(dir: Direction, t: number, windows: Window[], segments: Segment[]) {
  const w = windows.find((w) => w.direction === dir && Math.min(w.end, w.start + w.green) > t)
  return w ? Math.max(0, Math.max(w.start, segments[w.segment].from) - t) : Infinity
}

// Preserve input order and include vehicles ending exactly on a bucket boundary.
export function tripSnapshots(trips: Trip[], finish: number) {
  const snapshots: number[][] = Array.from({ length: Math.floor(finish / 10) + 1 }, () => [])
  trips.forEach((trip, i) => {
    const last = Math.min(snapshots.length - 1, Math.floor(trip.end / 10))
    for (let t = Math.max(0, Math.floor(trip.start / 10)); t <= last; t++) snapshots[t].push(i)
  })
  return snapshots
}
