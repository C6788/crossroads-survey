import { bearings } from '../survey/types.ts'
import type { Direction } from '../survey/types'
import { cornerEdge } from './slip.ts'

// Each approach also has one separate right-turn lane outside the island.
const counts: Record<Direction, { left: number; straight: number }> = {
  E: { left: 3, straight: 4 },
  W: { left: 1, straight: 4 },
  N: { left: 1, straight: 3 },
  S: { left: 2, straight: 3 },
}
export const medianWidth = 3.2
export const zebraOffset = 3.045
export const zebraWidth = 3.45
export const refugeLength = zebraWidth + 2.4
export type CrossingHalf = 'inbound' | 'outbound'

// Keep the existing road edges and slip lanes. Share the space outside
// the fixed median equally among the lanes on each arm.
const sections = bearings.map((direction, i) => {
  const { left, straight } = counts[direction]
  const opposite = counts[bearings[(i + 2) % 4]]
  const halfWidth = 0.5 + (straight + Math.max(left, opposite.left) / 2) * 3.2
  const laneWidth = (2 * halfWidth - medianWidth) / (left + straight + opposite.straight)
  const throughStart = halfWidth - straight * laneWidth
  const inboundStart = throughStart - left * laneWidth
  const medianCenter = (inboundStart - throughStart) / 2
  return {
    direction,
    left,
    straight,
    laneWidth,
    throughStart,
    outboundStart: throughStart,
    medianWidth,
    inboundStart,
    medianCenter,
    halfWidth,
    throughFrom: bearings[(i + 2) % 4],
    inbound: left + straight + 1,
    outbound: opposite.straight + 1,
  }
})

export const approaches = sections.map((road, i) => {
  const cross = sections[(i + 1) % 4]
  const opposite = sections[(i + 2) % 4]
  const dx = cross.halfWidth - cornerEdge
  const dz = road.halfWidth - cornerEdge
  const lanes = Array.from({ length: road.left + road.straight }, (_, index) => {
    const shared = road.direction === 'N' && index === 1
    const marking = index < road.left ? 'left' : shared ? 'shared' : 'straight'
    const center = road.inboundStart + (index + 0.5) * road.laneWidth
    const straightExit = opposite.throughStart + (index - road.left + 0.5) * opposite.laneWidth
    // Left turns enter separate inner lanes of the next road. The outer
    // receiving lane is reserved for the independent right turn.
    const leftExit = cross.throughStart + (index + 0.5) * cross.laneWidth
    return { index, marking, center, leftExit, straightExit } as const
  })
  const sharedCount = lanes.filter((lane) => lane.marking === 'shared').length
  return { ...road, lanes, sharedCount, dx, dz, stop: 18.2 + dx, rightFrom: cross.direction }
})
export type Approach = (typeof approaches)[number]
export type Lane = Approach['lanes'][number]
export const edge = Math.ceil(44 + Math.max(...approaches.map((road) => road.dx)))

export const limit = (road: Approach) => road.stop + 200
