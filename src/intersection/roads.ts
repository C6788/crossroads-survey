// Friday uses the markings in TrafficVision's road_geometry.json. Both the
// video projection and the WebGL scene consume this exact metre-scale layout.
import { bearings, type Direction } from '../survey/types.ts'
import { cornerEdge, bend, slipCrossing, slipWidth, radius } from '../scene/slip.ts'
import { zebraOffset, zebraWidth, type Approach } from '../scene/lanes.ts'

const laneWidth = 3.2
const sections = {
  E: { left: 2, straight: 5, halfWidth: 19.2 },
  W: { left: 1, straight: 4, halfWidth: 19.2 },
  N: { left: 1, straight: 3, halfWidth: 14.4 },
  S: { left: 2, straight: 3, halfWidth: 14.4 },
}
const start = (arm: Direction) => sections[arm].halfWidth - sections[arm].straight * laneWidth

export const intersectionRoads: Approach[] = bearings.map((direction, i) => {
  const { left, straight, halfWidth } = sections[direction]
  const rightFrom = bearings[(i + 1) % 4]
  const throughFrom = bearings[(i + 2) % 4]
  const cross = sections[rightFrom]
  const throughStart = start(direction)
  const inboundStart = throughStart - left * laneWidth
  // The opposing arm determines the outbound centre lines. Give the extra
  // space to the planted median, never taper a through lane at the stop bar.
  const outboundStart = start(throughFrom)
  const dx = cross.halfWidth - cornerEdge
  const dz = halfWidth - cornerEdge
  const lanes = Array.from({ length: left + straight }, (_, index) => {
    const shared = (direction === 'N' || direction === 'S') && index === left
    const marking = index < left ? 'left' : shared ? 'shared' : 'straight'
    const center = inboundStart + (index + 0.5) * laneWidth
    const leftExit = start(bearings[(i + 3) % 4]) + (index + 0.5) * laneWidth
    return { index, marking, center, leftExit, straightExit: center } as const
  })
  return {
    direction,
    left,
    straight,
    halfWidth,
    laneWidth,
    throughStart,
    inboundStart,
    outboundStart,
    medianWidth: inboundStart + outboundStart,
    medianCenter: (inboundStart - outboundStart) / 2,
    throughFrom,
    rightFrom,
    inbound: lanes.length + 1,
    outbound: sections[throughFrom].straight + 1,
    lanes,
    sharedCount: lanes.filter((l) => l.marking === 'shared').length,
    dx,
    dz,
    stop: 18.2 + dx,
  }
})

export const layout = {
  roads: intersectionRoads,
  bend,
  radius,
  slipWidth,
  slipCrossing,
  zebraOffset,
  zebraWidth,
}
