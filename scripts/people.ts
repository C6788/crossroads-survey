import { bearings, lengths, round, type Survey, type YieldEvent, type PedTrip } from '../src/survey/types.ts'
import { position, activeAt } from '../src/survey/motion.ts'
import { walkRemaining } from '../src/survey/signals.ts'
import { integer, random, seedPeople } from '../src/scene/peopleRandom.ts'
import { createFootpaths, type Waypoint } from '../src/scene/footpaths.ts'
import { box } from './conflicts.ts'
import { approaches, zebraOffset, zebraWidth } from '../src/scene/lanes.ts'

// South outbound traffic is already straight where it reaches this zebra.
// A late vehicle can still be inside the junction when the walk signal starts.
export function southExitOccupancy(s: Survey) {
  const road = approaches[bearings.indexOf('S')]
  const center = road.stop - zebraOffset
  const intervals: { from: number; to: number; id: string }[] = []
  for (const v of s.trips) {
    if (
      !(
        (v.dir === 'E' && v.turn === '左转') ||
        (v.dir === 'N' && v.turn === '直行') ||
        (v.dir === 'S' && v.turn === '掉头')
      )
    )
      continue
    const reach = (lengths[v.body] + zebraWidth) / 2
    let entry = -1
    for (let k = Math.max(0, Math.floor(v.cross * 100)); k <= Math.min(360000, Math.ceil(v.end * 100)); k++) {
      const t = k / 100
      const { x, z } = box(v, position(v, t).d)
      if (z >= road.throughStart && z <= road.halfWidth && Math.abs(x - center) < reach) {
        if (entry < 0) entry = t
      } else if (entry >= 0) {
        intervals.push({ from: entry, to: t, id: v.id })
        break
      }
    }
    if (entry >= 0 && intervals.at(-1)?.id !== v.id) intervals.push({ from: entry, to: 3600, id: v.id })
  }
  return intervals
}

function stops(s: Survey) {
  const events: YieldEvent[] = []
  for (const car of s.trips) {
    if (car.turn !== '右转') continue
    let first = -1
    for (let k = Math.max(0, Math.ceil(car.start * 10)); k <= Math.ceil(car.cross * 10); k++) {
      const { d, speed } = position(car, k / 10)
      if (d >= -3 && d < 0 && speed < 0.5) {
        if (first < 0) first = k
      } else if (first >= 0) {
        if (k - first >= 60)
          events.push({ id: car.id, dir: car.dir, start: first / 10, end: k / 10, walkers: [] })
        first = -1
      }
    }
  }
  return events.sort((a, b) => a.start - b.start)
}

type Rect = ReturnType<typeof box>
function carFrames(s: Survey) {
  return Array.from({ length: 36001 }, (_, k) => {
    const t = k / 10,
      frame: Rect[] = []
    for (const v of activeAt(s, t)) {
      const { d } = position(v, t)
      if (d >= -8 && d < 110) frame.push(box(v, d))
    }
    return frame
  })
}

function safe(frames: Rect[][], a: Waypoint, b: Waypoint, start: number, end: number) {
  for (let i = Math.max(0, Math.ceil(start * 10)); i <= Math.min(36000, Math.floor(end * 10)); i++) {
    const f = (i / 10 - start) / (end - start || 1)
    const x = a.x + (b.x - a.x) * f,
      z = a.z + (b.z - a.z) * f
    for (const car of frames[i]) {
      const dx = x - car.x,
        dz = z - car.z
      if (
        Math.abs(dx * car.u + dz * car.v) < car.l + 0.48 &&
        Math.abs(dz * car.u - dx * car.v) < car.w + 0.42
      )
        return false
    }
  }
  return true
}
const length = (a: Waypoint, b: Waypoint) => Math.hypot(a.x - b.x, a.z - b.z)

export function planPeople(s: Survey) {
  seedPeople(117)
  const frames = carFrames(s)
  const route = createFootpaths()
  const exitTraffic = southExitOccupancy(s)
  const slots = bearings.map(() => [[], []] as number[][])
  const release: { time: number; free: () => void }[] = []
  const booked = new Map<string, number>()
  s.yields = stops(s)
  const starts: { time: number; corner: number; side: number; event?: YieldEvent; at?: number }[] = []
  for (const event of s.yields) {
    const times = [event.start + 0.4]
    if (event.end - event.start >= 9) times.push(event.end - 4.3)
    for (const at of times)
      starts.push({ time: at - 26, corner: bearings.indexOf(event.dir), side: -1, event, at })
  }
  for (let t = -105; t < 3600; t += random(1, 2.5))
    starts.push({ time: t, corner: integer(0, 3), side: integer(-1, 1) })
  for (const { time, corner, side, event, at } of starts.sort((a, b) => a.time - b.time)) {
    for (let i = release.length - 1; i >= 0; i--) if (release[i].time <= time) release.splice(i, 1)[0].free()
    // For a long wait choose an available island track before regular arrivals.
    const reserved = new Set<number>()
    for (const e of s.yields)
      if (e.start > time && e.start - time < 230) {
        const j = bearings.indexOf(e.dir)
        reserved.add(j)
        reserved.add((j + 3) % 4)
      }
    const path = route(corner, side, !!event, reserved)
    const first = path.findIndex((w) => w.crossing?.kind === 'slip')
    if (event && first < 1) continue
    const pace = event ? 1.62 : random(1.22, 1.65)
    let t = event
      ? at! - 0.45 - path.slice(1, first).reduce((sum, b, i) => sum + length(path[i], b), 0) / pace
      : time
    let distance = 0
    const trip: PedTrip = { start: round(t), end: 0, paint: integer(0, 6), points: [], actions: [] }
    const point = (w: Waypoint) => {
      if (trip.points.length && trip.points[trip.points.length - 4] >= round(t)) return
      trip.points.push(round(t), round(w.x), round(w.z), round(distance))
    }
    point(path[0])
    let accept = true
    const used: { slot: number[]; t: number }[] = []
    const holds: typeof release = []
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1],
        b = path[i],
        c = b.crossing
      const step = length(a, b),
        duration = step / (c ? pace + 0.12 : pace)
      if (c) {
        const arrival = t
        t = event && i === first ? at! : t + random(0.25, 0.85)
        const slip = c.kind === 'slip' ? slots[c.arm][c.side > 0 ? 1 : 0] : null
        while (t < 3600) {
          if (c.kind === 'main') {
            const dir = bearings[c.track.arm],
              out = c.half === 'outbound'
            if (walkRemaining(s, t, dir, out) < duration + 0.3) {
              t += 0.25
              continue
            }
            if (dir === 'S' && out) {
              // Keep this half clear for the full crossing and a short reaction margin.
              const blocker = exitTraffic.find((v) => v.from < t + duration + 0.3 && v.to + 0.3 > t)
              if (blocker) {
                t = blocker.to + 0.3
                continue
              }
            }
          }
          if ((!slip || slip.every((u) => Math.abs(u - t) >= 1.85)) && safe(frames, a, b, t, t + duration))
            break
          t += 0.25
        }
        if (event && i === first && t + duration > event.end + 0.05) {
          accept = false
          break
        }
        if (slip) used.push({ slot: slip, t })
        if (t >= 3600) {
          t = 3600
          point(a)
          break
        }
        if (!safe(frames, a, a, arrival, t)) {
          accept = false
          break
        }
        point(a)
      }
      t += duration
      distance += step
      point(b)
      const visit = b.visit?.()
      if (visit) path.splice(i + 1, 0, ...visit)
      if (b.activity) {
        trip.actions.push({ start: round(t), action: b.activity })
        t += b.activity.seconds
        point(b)
      }
      if (b.release) holds.push({ time: t, free: b.release })
    }
    trip.end = round(t)
    const key = corner + '-' + side
    if (!event && (booked.get(key) ?? -Infinity) > trip.start) accept = false
    if (!accept || trip.end <= 0 || trip.points.length < 8 || !clearTrip(frames, trip)) {
      for (const w of path) w.release?.()
      continue
    }
    // Keep any unreached tracks reserved through the last frame.
    release.push(...holds)
    booked.set(key, trip.start + 2.2)
    for (const u of used) u.slot.push(u.t)
    if (event) event.walkers.push(s.people.length)
    s.people.push(trip)
  }
  console.log(
    '行人',
    s.people.length,
    '右转礼让',
    s.yields.map((x) => [x.id, x.walkers.length]),
  )
}

// Recheck the final rounded coordinates, including approaches, waiting and departures.
function clearTrip(frames: Rect[][], { points: p }: PedTrip) {
  for (let i = 4; i < p.length; i += 4) {
    const a = { x: p[i - 3], z: p[i - 2] },
      b = { x: p[i + 1], z: p[i + 2] }
    if (!safe(frames, a, b, p[i - 4], p[i])) return false
  }
  return true
}
export function pedestrianConflicts(s: Survey) {
  const frames = carFrames(s)
  return s.people.filter((trip) => !clearTrip(frames, trip))
}
