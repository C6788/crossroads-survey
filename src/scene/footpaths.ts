import { random, integer, unit } from './peopleRandom.ts'
import { createParkRoutes, type ParkPoint } from './campus.ts'
import { MathUtils } from 'three'
import { approaches, edge, zebraOffset, type CrossingHalf } from './lanes.ts'
import { arcLength, bend, slipCrossing, slipPose, slipWidth } from './slip.ts'

const sign = () => (unit() < 0.5 ? -1 : 1)
const outside = edge + 0.8
const turns = approaches.map((_, i) => {
  const c = Math.round(Math.cos((i * Math.PI) / 2))
  const s = Math.round(Math.sin((i * Math.PI) / 2))
  return (x: number, z: number) => ({ x: c * x - s * z, z: s * x + c * z })
})

type Track = { arm: number; side: number; offset: number; reserved: boolean }
export type Crossing =
  | { kind: 'main'; track: Track; half: CrossingHalf }
  | { kind: 'slip'; arm: number; side: number }
export type Waypoint = ParkPoint & { crossing?: Crossing }

// Follow the same arc and straight tangents as the pavement in ground.ts.
function pavement(i: number, s: number, offset: number) {
  const { x, z, angle } = slipPose(s)
  const road = approaches[i]
  return turns[i](x - road.dx - offset * Math.sin(angle), z + road.dz + offset * Math.cos(angle))
}

function sidewalk(path: Waypoint[], i: number, side: number, entering: boolean, crossing: boolean) {
  const { dx, dz } = approaches[i]
  const end = side > 0 ? bend + dx - outside : arcLength + outside - dz - bend
  const corner = slipCrossing - (crossing ? side * 2.1 : 0)
  const start = entering ? end : corner
  const finish = entering ? corner : end
  const offset = slipWidth / 2 + 1.78 + (entering ? side : -side) * 0.48 + random(-0.08, 0.08)
  const count = Math.ceil(Math.abs(finish - start) / 1.65)
  for (let j = entering || crossing ? 0 : 1; j <= count; j++) {
    path.push(pavement(i, MathUtils.lerp(start, finish, j / count), offset))
  }
}

function slip(path: Waypoint[], i: number, side: number) {
  const { x, z, angle } = slipPose(slipCrossing)
  const along = side * random(0.52, 0.77)
  const curb = (offset: number) =>
    turns[i](
      x - approaches[i].dx + along * Math.cos(angle) - offset * Math.sin(angle),
      z + approaches[i].dz + along * Math.sin(angle) + offset * Math.cos(angle),
    )
  const outer = curb(slipWidth / 2 + 0.53)
  const inner = curb(-slipWidth / 2 - 1.55)
  path.push(side > 0 ? inner : outer, {
    ...(side > 0 ? outer : inner),
    crossing: { kind: 'slip', arm: i, side },
  })
}

function curbDistance(arm: number) {
  return approaches[arm].halfWidth + 2.5
}

export function crossingLength(arm: number, half: CrossingHalf) {
  const middle = approaches[arm].medianCenter
  return curbDistance(arm) + (half === 'inbound' ? -middle : middle)
}

function crossStreet(path: Waypoint[], track: Track) {
  const { arm, side, offset } = track
  const road = approaches[arm]
  const x = zebraOffset - road.stop + offset
  const z = side * curbDistance(arm)
  // Keep the same walking lane reserved until the far curb, including
  // any time spent waiting at the median.
  path.push(
    turns[arm](x, z),
    {
      ...turns[arm](x, road.medianCenter),
      crossing: { kind: 'main', track, half: side > 0 ? 'inbound' : 'outbound' },
    },
    {
      ...turns[arm](x, -z),
      crossing: { kind: 'main', track, half: side > 0 ? 'outbound' : 'inbound' },
      release: () => {
        track.reserved = false
      },
    },
  )
}

export function createFootpaths() {
  // Reserve distinct waiting places on the narrow islands. Each crossing
  // links corner i to i+1. Continuing in the same sense cannot double back.
  const park = createParkRoutes()
  const tracks = approaches.flatMap((_, arm) =>
    [-1, 1].flatMap((side) =>
      [0.43, 1.27].map((distance) => ({ arm, side, offset: side * distance, reserved: false })),
    ),
  )
  let reserve = new Set<number>()
  function book(corner: number, side: number, priority = false) {
    const arm = side > 0 ? corner : (corner + 3) % 4
    const free = tracks.filter((t) => t.arm === arm && t.side === side && !t.reserved)
    if (!free.length) return
    if (!priority && free.length === 1 && reserve.has(arm)) return
    const track = free[integer(0, free.length - 1)]
    track.reserved = true
    return track
  }

  return (corner: number, entrance: number, priority = false, reserved = new Set<number>()) => {
    reserve = reserved
    const path: Waypoint[] = []
    const side = sign()
    const first =
      priority || unit() < 0.58 ? (book(corner, side, priority) ?? book(corner, -side, priority)) : undefined
    if (entrance === 0) path.push(...park(corner, true))
    else sidewalk(path, corner, entrance, true, !!first)
    if (!first) {
      if (entrance && unit() < 0.45) path.push(...park(corner, false))
      else sidewalk(path, corner, entrance ? -entrance : sign(), false, false)
      return path
    }
    slip(path, corner, -1)
    crossStreet(path, first)
    corner = (corner + first.side + 4) % 4
    const second = !priority && unit() < 0.22 && book(corner, first.side)
    if (second) {
      crossStreet(path, second)
      corner = (corner + second.side + 4) % 4
    }
    slip(path, corner, 1)
    if (!priority && unit() < 0.4) path.push(...park(corner, false))
    else sidewalk(path, corner, sign(), false, true)
    return path
  }
}
