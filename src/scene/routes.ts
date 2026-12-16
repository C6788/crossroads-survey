import { approaches, limit, zebraOffset, zebraWidth, type Approach, type Lane } from './lanes.ts'
import { arcLength, bend, giveWay, slipPose, cornerEdge } from './slip.ts'
import { bearings, type Direction, type Turn } from '../survey/types.ts'
function mainRoute(road: Approach, lane: Lane, movement: 'left' | 'straight' | 'uturn') {
  // Left turns end tangent to separate receiving lanes. Progress is
  // arc length, so spacing and speed also hold through the bend.
  const cz = -road.halfWidth - 1.8
  const r = lane.center - cz
  const cx = lane.leftExit - r
  const turnLength = (r * Math.PI) / 2
  // Align with the opposite lane between the two crossings, with zero
  // lateral slope at both ends even when the two arms have different widths.
  const span = 2 * (road.stop - zebraOffset - zebraWidth / 2)
  const shift = lane.straightExit - lane.center
  const uStart = -road.stop + 11
  const radius = (lane.center + road.throughStart + (road.outbound - 1.5) * road.laneWidth) / 2
  function pose(x: number) {
    if (movement === 'uturn') {
      const arc = Math.min(Math.PI, Math.max(0, (x - uStart) / radius))
      const run = x - uStart
      return {
        x: uStart + Math.min(0, run) + radius * Math.sin(arc) - Math.max(0, run - Math.PI * radius),
        z: lane.center - radius * (1 - Math.cos(arc)),
        angle: arc,
      }
    }
    if (movement === 'straight') {
      const t = Math.min(1, Math.max(0, x / span + 0.5))
      const z = lane.center + shift * t * t * (3 - 2 * t)
      const angle = -Math.atan((6 * shift * t * (1 - t)) / span)
      return { x, z, angle }
    }
    const distance = x - cx
    if (distance <= 0) return { x, z: lane.center, angle: 0 }
    if (distance >= turnLength)
      return { x: lane.leftExit, z: cz - (distance - turnLength), angle: Math.PI / 2 }
    const angle = distance / r
    return { x: cx + r * Math.sin(angle), z: cz + r * Math.cos(angle), angle }
  }
  return {
    name: movement + '-' + (lane.index + 1),
    movement,
    outer: lane.index === road.lanes.length - 1,
    entry: -limit(road),
    stop: -road.stop,
    finish:
      movement === 'uturn'
        ? 2 * uStart + Math.PI * radius + limit(road)
        : movement === 'left'
          ? cx + turnLength + cz + road.halfWidth - cornerEdge + 218.2
          : limit(road),
    bendEnd: cx + turnLength,
    pose,
  } as const
}

function rightRoute(road: Approach) {
  return {
    name: 'right-turn',
    movement: 'right',
    outer: true,
    entry: bend + road.dx - limit(road),
    stop: giveWay - 0.5,
    finish: arcLength + limit(approaches[(bearings.indexOf(road.direction) + 3) % 4]) - road.dz - bend,
    bendEnd: arcLength,
    pose(distance: number) {
      const { x, z, angle } = slipPose(distance)
      return { x: x - road.dx, z: z + road.dz, angle: -angle }
    },
  } as const
}

export function routeFor(dir: Direction, lane: number, turn: Turn) {
  const road = approaches[bearings.indexOf(dir)]
  return turn === '右转'
    ? rightRoute(road)
    : mainRoute(road, road.lanes[lane], turn === '掉头' ? 'uturn' : turn === '左转' ? 'left' : 'straight')
}
export type Route = ReturnType<typeof routeFor>
