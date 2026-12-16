import { bearings, lengths, type Trip, type Survey } from '../src/survey/types.ts'
import { activeAt, position } from '../src/survey/motion.ts'
import { routeFor } from '../src/scene/routes.ts'

// Oriented rectangles in world space, with a small buffer for sampling.
export function box(trip: Trip, d: number) {
  const path = routeFor(trip.dir, trip.lane, trip.turn)
  const L = lengths[trip.body]
  const p = path.pose(path.stop + d - L / 2)
  const angle = (-bearings.indexOf(trip.dir) * Math.PI) / 2
  const x = p.x * Math.cos(angle) + p.z * Math.sin(angle),
    z = -p.x * Math.sin(angle) + p.z * Math.cos(angle)
  const u = Math.cos(angle + p.angle),
    v = -Math.sin(angle + p.angle)
  const l = L / 2 + 0.16,
    w = (L > 5 ? 1.23 : L < 4 ? 0.7 : 0.96) + 0.06
  return { trip, x, z, u, v, l, w }
}
type Box = ReturnType<typeof box>
function overlap(a: Box, b: Box) {
  const dx = b.x - a.x,
    dz = b.z - a.z
  const c = Math.abs(a.u * b.u + a.v * b.v),
    s = Math.abs(a.u * b.v - a.v * b.u)
  return (
    Math.abs(dx * a.u + dz * a.v) < a.l + b.l * c + b.w * s &&
    Math.abs(dx * a.v - dz * a.u) < a.w + b.w * c + b.l * s
  )
}
export function conflicts(s: Survey) {
  const collisions = new Map<string, [Trip, Trip]>()
  for (let i = 0; i < 36000; i++) {
    const t = i / 10
    const cars: Box[] = []
    for (const v of activeAt(s, t)) {
      const d = position(v, t).d
      const a = box(v, d)
      for (const b of cars) {
        if (Math.abs(a.x - b.x) > 17 || Math.abs(a.z - b.z) > 17) continue
        if (overlap(a, b) && overlap(b, a)) {
          const earlier = a.trip.cross < b.trip.cross ? a : b
          const later = earlier === a ? b : a
          collisions.set(earlier.trip.id + ' ' + later.trip.id, [earlier.trip, later.trip])
        }
      }
      cars.push(a)
    }
  }
  return Array.from(collisions.values())
}
