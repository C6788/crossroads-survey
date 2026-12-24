// Read the same dimensions that draw the original homepage, in metres.
import { approaches, zebraOffset, zebraWidth } from '../../src/scene/lanes.ts'
import { arcLength, slipPose, bend } from '../../src/scene/slip.ts'

const geometry = {}
for (const road of approaches) {
  const { direction, halfWidth, throughStart, lanes, stop, dx, dz } = road
  // L5 indexes lanes from the outside. Friday's downstream lanes have
  // different widths, so distribute their centres over the paved exit.
  const sign = direction === 'E' || direction === 'S' ? 1 : -1
  const fromLocal = (x, z) => {
    const longitudinal = (direction === 'E' || direction === 'N' ? 1 : -1) * (-x + dx)
    const lateral = sign * (z + dz)
    return direction === 'E' || direction === 'W' ? [longitudinal, lateral] : [lateral, longitudinal]
  }
  // Include both straight tangents. Extrapolating the last arc segment
  // would pull a vehicle sideways as it travels down the exit road.
  const arc = Array.from({ length: 101 }, (_, i) => (i * arcLength) / 100)
  const slip = [-200, ...arc, arcLength + 200].map((distance) => {
    const { x, z } = slipPose(distance)
    return fromLocal(x, z)
  })
  const exitCount = { N: 4, S: 3, E: 4, W: 5 }[direction]
  geometry[direction] = {
    inbound: lanes.map((lane) => sign * lane.center).reverse(),
    outbound: Array.from(
      { length: exitCount },
      (_, i) => -sign * (halfWidth - ((i + 0.5) * (halfWidth - throughStart)) / exitCount),
    ),
    stop,
    slip,
    center: fromLocal(-bend, bend),
    zebra: stop - zebraOffset,
    width: zebraWidth,
    borders: [-sign * halfWidth, -sign * throughStart, sign * road.inboundStart, sign * halfWidth].sort(
      (a, b) => a - b,
    ),
  }
}
console.log(JSON.stringify(geometry))
