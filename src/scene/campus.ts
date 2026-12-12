import { CubicBezierCurve, MathUtils, QuadraticBezierCurve, Vector2 } from 'three'
import { approaches, edge } from './lanes'
import { bend, radius, slipWidth } from './slip'

type Point = { x: number; z: number }
type Pair = [number, number]
export type Activity =
  | { kind: 'sit'; yaw: number; seconds: number }
  | { kind: 'shoot'; yaw: number; seconds: number; range: number; interval: number }
export type ParkPoint = Point & {
  visit?: () => ParkPoint[] | undefined
  activity?: Activity
  release?: () => void
}

const { dx, dz } = approaches[0]
function world([x, z]: Pair): Point {
  return { x: x + Math.sign(x) * dx, z: z + Math.sign(z) * dz }
}

export const benches = [
  { x: -34, z: 34, rotated: false },
  { x: -32, z: -19, rotated: false },
  { x: -21, z: -30, rotated: true },
  { x: 24, z: 24, rotated: false },
  { x: 33, z: 25, rotated: true },
]
export const hoops = [22.1, 42.3] as const
const courtEntry = world([21.4, -28.7])
const pavementRadius = radius - slipWidth / 2 - 1.78
const vec = (x: number, z: number) => new Vector2(x, z)
const onMap = (p: Vector2) => world([p.x, p.y])

function closest(points: Point[], target: Point) {
  let best = 0
  for (let i = 1; i < points.length; i++) {
    if (Math.hypot(points[i].x - target.x, points[i].z - target.z) <
        Math.hypot(points[best].x - target.x, points[best].z - target.z)) best = i
  }
  return best
}

// Join the painted walk where it meets the curved sidewalk. Parts of the
// original lawn curves extend under the road texture and cannot be walked.
function sidewalkArc(sx: number, sz: number, endAngle: number) {
  const length = Math.abs(endAngle - Math.PI / 4) * pavementRadius
  const steps = Math.ceil(length)
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = MathUtils.lerp(Math.PI / 4, endAngle, steps ? i / steps : 0)
    return world([sx * (bend - pavementRadius * Math.cos(a)), sz * (bend - pavementRadius * Math.sin(a))])
  })
}
function joinSidewalk(curve: Vector2[]) {
  const start = curve.findIndex((p) => Math.hypot(bend - Math.abs(p.x), bend - Math.abs(p.y)) <= pavementRadius)
  const p = curve[start]
  const angle = Math.atan2(bend - Math.abs(p.y), bend - Math.abs(p.x))
  return [...sidewalkArc(Math.sign(p.x), Math.sign(p.y), angle), ...curve.slice(start).map(onMap)]
}

// Coordinates are the original Bézier control points in groundMap().
const west = new QuadraticBezierCurve(vec(-46, 25), vec(-24, 24), vec(-24, 52)).getPoints(64).map(onMap)
const diagonal = joinSidewalk(Array.from({ length: 21 }, (_, i) => vec(-20 - i / 2, 20 + i / 2)))
const westFork = closest(west, diagonal[diagonal.length - 1])
const north = new CubicBezierCurve(vec(-27, -14), vec(-24, -30), vec(-38, -30), vec(-35, -52))
const south = new CubicBezierCurve(vec(29, 15), vec(24, 28), vec(34, 32), vec(29, 52)).getPoints(64)
const southBranch = new CubicBezierCurve(vec(15, 26), vec(25, 26), vec(26, 26), vec(29, 31))
const southFork = closest(south.map(onMap), world([29, 31]))

// The court has an open end facing the existing sidewalk.
const courtSidewalk = [...sidewalkArc(1, -1, 0), world([bend - pavementRadius, -edge - 1.4 + dz])]
const courtStop = closest(courtSidewalk, courtEntry)
const courtJunction = courtSidewalk[courtStop]
const routes = [
  [[...diagonal, ...west.slice(westFork)], [...diagonal, ...west.slice(0, westFork + 1).reverse()]],
  [joinSidewalk(north.getPoints(64))],
  [courtSidewalk],
  [joinSidewalk(south), [...joinSidewalk(southBranch.getPoints(32)), ...south.slice(southFork).map(onMap)]],
]

const seatsByCorner = [[0], [1, 2], [], [3, 4]]
const trails = routes.map((options, corner) => options.map((spine) => {
  const stops = seatsByCorner[corner].map((bench) => {
    const { x, z, rotated } = benches[bench]
    const seat = world([x, z])
    const front = { x: seat.x - (rotated ? 1.15 : 0), z: seat.z - (rotated ? 0 : 1.15) }
    const index = closest(spine, front)
    return { bench, seat, front, index, yaw: rotated ? -Math.PI / 2 : Math.PI }
  })
  return { spine, stops }
}))

export function createParkRoutes() {
  const seats = new Set<number>()
  // Each half has three separated shooting areas. A place stays booked
  // from entry until the returning player is physically outside the court.
  const occupied = new Set<number>()
  function play() {
    const free = [0, 1, 2, 3, 4, 5].filter((slot) => !occupied.has(slot))
    if (!free.length) return
    const leftCount = [...occupied].filter((slot) => slot < 3).length
    const rightCount = occupied.size - leftCount
    const choices = free.filter((slot) => leftCount === rightCount || (slot < 3) === (leftCount < rightCount))
    const slot = choices[MathUtils.randInt(0, choices.length - 1)]
    occupied.add(slot)
    const left = slot < 3
    const spot = world([
      (left ? 27 : 37.4) + MathUtils.randFloat(-1.4, 1.4),
      -35 + (slot % 3) * 3.75 + MathUtils.randFloat(-0.65, 0.65),
    ])
    const hoop = world([left ? hoops[0] + 0.37 : hoops[1] - 0.37, -31.25])
    const interval = MathUtils.randFloat(3.2, 4.6)
    const shoot: Activity = {
      kind: 'shoot', yaw: Math.atan2(hoop.x - spot.x, hoop.z - spot.z),
      range: Math.hypot(hoop.x - spot.x, hoop.z - spot.z),
      seconds: interval * MathUtils.randInt(4, 9), interval,
    }
    return [
      courtEntry,
      { ...spot, activity: shoot },
      courtEntry,
      { ...courtJunction, release: () => occupied.delete(slot) },
    ]
  }
  return (corner: number, entering: boolean): ParkPoint[] => {
    const options = trails[corner]
    const { spine, stops } = options[MathUtils.randInt(0, options.length - 1)]
    // Keep people walking opposite ways on opposite sides of the paved path.
    const offset = entering ? -0.42 : 0.42
    const path: ParkPoint[] = spine.map((p, i) => {
      const before = spine[Math.max(i - 1, 0)]
      const after = spine[Math.min(i + 1, spine.length - 1)]
      const dx = after.x - before.x, dz = after.z - before.z
      const scale = offset / Math.hypot(dx, dz)
      return { x: p.x - dz * scale, z: p.z + dx * scale }
    })
    for (const stop of stops) {
      path[stop.index].visit = () => {
        if (seats.has(stop.bench) || Math.random() > 0.52) return
        seats.add(stop.bench)
        const activity: Activity = { kind: 'sit', seconds: MathUtils.randFloat(7, 21), yaw: stop.yaw }
        return [
          stop.front,
          { ...stop.seat, activity },
          { ...stop.front, release: () => seats.delete(stop.bench) },
          spine[stop.index],
        ]
      }
    }
    if (corner === 2) path[courtStop].visit = () => Math.random() < 0.9 ? play() : undefined
    return entering ? path.reverse() : path
  }
}
