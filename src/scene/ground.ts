import { CanvasTexture, SRGBColorSpace } from 'three'
import { approaches, edge, refugeLength, zebraOffset, zebraWidth, type Approach } from './lanes'
import { bend, cornerEdge, giveWay, radius, slipCrossing, slipPose, slipWidth } from './slip'

export function randomSource(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}

// Coordinates on the drawing surface correspond to the x/z plane in metres.
export function groundMap(roads = approaches) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 2048
  const g = canvas.getContext('2d')!
  const rand = randomSource(188)
  g.translate(1024, 1024)
  g.scale(1024 / edge, 1024 / edge)
  function rect(color: string, x: number, z: number, w: number, d: number, r = 0) {
    g.fillStyle = color
    g.beginPath()
    g.roundRect(x, z, w, d, r)
    g.fill()
  }
  function line(color: string, width: number, d: string) {
    stroke(new Path2D(d), color, width)
  }
  const white = '#fffcf3'
  const halfPi = Math.PI / 2
  const innerRadius = radius + slipWidth / 2
  const laneEdge = cornerEdge
  const stripe = 0.16
  function stroke(path: Path2D, color: string, width: number) {
    g.strokeStyle = color
    g.lineWidth = width
    g.stroke(path)
  }
  function rightTurn() {
    g.save()
    g.beginPath()
    const clipEdge = laneEdge - stripe / 2
    g.rect(-edge, clipEdge, edge - clipEdge, edge - clipEdge)
    g.clip()
    const road = new Path2D()
    road.moveTo(-edge, bend - radius)
    road.arc(-bend, bend, radius, -halfPi, 0)
    road.lineTo(radius - bend, edge)
    // Paved sidewalk outside the turn and asphalt on the main-road side.
    stroke(road, '#f0eddc', slipWidth + 6.4)
    stroke(road, '#cfcdc6', slipWidth + 5.9)
    g.setLineDash([0.04, 1.18])
    stroke(road, '#b8b6b0', slipWidth + 5.8)
    g.setLineDash([])
    const inside = new Path2D(road)
    inside.lineTo(0, edge)
    inside.lineTo(0, 0)
    inside.lineTo(-edge, 0)
    g.fillStyle = '#575b62'
    g.fill(inside)
    rect('#686b73', -17.8, 0, 17.8, 17.8)
    stroke(road, '#44494f', slipWidth + 0.38)
    stroke(road, white, slipWidth + stripe)
    stroke(road, '#61656b', slipWidth - stripe)
    // Arrow, give-way line and short zebra crossing perpendicular to the arc.
    const onLane = (s: number, draw: () => void) => {
      const { x, z, angle } = slipPose(s)
      g.save()
      g.translate(x, z)
      g.rotate(angle)
      draw()
      g.restore()
    }
    onLane(5.8, () => {
      g.fillStyle = white
      g.fill(new Path2D('M-2 -.4H-.6L.86 .31L1.08 -.27L2.36 .95L.44 1.06L.69 .6L-.65 -.04H-2Z'))
    })
    onLane(slipCrossing, () => {
      for (let i = -3; i <= 3; i++) rect(white, -1.57, i * 0.47 - 0.13, 3.14, 0.26)
    })
    onLane(giveWay, () => {
      for (const x of [-0.28, 0]) rect(white, x, -1.92, 0.12, 3.84)
    })
    g.restore()
  }

  // Each rounded nose touches the straight lane and the slip-road arc.
  // Centre distance R + r, transverse offset R - r, so the run is 2√(Rr).
  const noseRadius = 1.2
  const run = 2 * Math.sqrt(innerRadius * noseRadius)
  const nose = bend - run
  const angle = Math.atan2(run, innerRadius - noseRadius)
  const corner = 19
  const island = new Path2D()
  island.moveTo(-nose, laneEdge)
  island.arc(-corner, corner, corner - laneEdge, -halfPi, 0)
  island.arc(-laneEdge - noseRadius, nose, noseRadius, 0, Math.PI - angle)
  island.arc(-bend, bend, innerRadius, -angle, angle - halfPi, true)
  island.arc(-nose, laneEdge + noseRadius, noseRadius, halfPi + angle, 3 * halfPi)
  island.closePath()

  const taper = new Path2D()
  taper.arc(-bend, bend, innerRadius, -halfPi, angle - halfPi)
  taper.arc(-nose, laneEdge + noseRadius, noseRadius, halfPi + angle, 3 * halfPi)
  taper.closePath()
  const planting = new Path2D(
    'M-25.55 10.65H-18.1Q-17.35 10.65 -17.5 11.45L-18.3 15.36Q-18.5 16.16 -19.25 15.62Q-22.3 13.06 -25.8 11.56Q-26.55 11.08 -25.55 10.65Z',
  )
  function drawIsland() {
    g.fillStyle = '#cccac2'
    g.fill(island)
    stroke(island, white, stripe)
    for (let side = 0; side < 2; side++) {
      g.save()
      if (side) g.transform(0, -1, -1, 0, 0, 0)
      g.fillStyle = '#88a957'
      stroke(planting, '#efe9d4', 0.32)
      g.fill(planting)
      rect(white, -edge, laneEdge - stripe / 2, edge - nose, stripe)
      g.clip(taper)
      for (let x = -bend + 3.5; x < -nose; x += 1.5) {
        line(white, stripe, 'M' + x + ' ' + laneEdge + 'l3 3')
      }
      g.restore()
    }
  }
  function arrow(x: number, z: number, movement: 'left' | 'straight' | 'shared') {
    g.save()
    g.translate(x, z)
    g.fillStyle = white
    if (movement === 'left') {
      line(white, 0.32, 'M-2 0H0.65Q1.4 0 1.4 -.78')
      g.fill(new Path2D('M.66 -.61L1.4 -1.43L2.14 -.61Z'))
    }
    if (movement === 'shared') {
      line(white, 0.32, 'M-1.8 0Q-.65 0 -.65 -.8')
      g.fill(new Path2D('M-1.35 -.62L-.65 -1.43L.05 -.62Z'))
    }
    if (movement !== 'left') {
      rect(white, -2, -0.14, 3.2, 0.28)
      g.fill(new Path2D('M0.4 -0.65L2.3 0L0.4 0.65Z'))
    }
    g.restore()
  }

  function drawApproach(road: Approach) {
    const { halfWidth, stop, inboundStart, outboundStart, medianWidth, lanes, outbound, laneWidth } = road
    const length = edge - stop
    const asphalt = halfWidth - stripe / 2
    rect('#575b62', -edge, -asphalt, length + 0.4, 2 * asphalt)
    const divider = (z: number, incoming: boolean) => {
      const solid = incoming ? 9 : 0
      if (solid) rect(white, -stop - solid, z - 0.07, solid, 0.14)
      for (let s = stop + solid + 1.6; s < edge; s += 4.7) rect(white, -s - 2.4, z - 0.07, 2.4, 0.14)
    }
    for (const lane of lanes) {
      if (lane.index > 0) divider(lane.center - laneWidth / 2, true)
      arrow(-edge + 3.1, lane.center, lane.marking)
      arrow(-stop - 8, lane.center, lane.marking)
    }
    for (let i = 1; i < outbound - 1; i++) {
      const z = -outboundStart - i * laneWidth
      divider(z, false)
    }
    // Extend the planted median into a flush refuge between the two zebras.
    for (const z of [-outboundStart, inboundStart]) rect('#ffcf5d', -edge, z - 0.07, length, 0.14)
    rect('#e9e6d5', -edge - 4, -outboundStart + 0.22, length + 3.65, medianWidth - 0.44, 0.85)
    rect('#80a655', -edge - 4, -outboundStart + 0.51, length + 3.35, medianWidth - 1.02, 0.65)
    rect(white, -stop, inboundStart, 0.46, halfWidth - inboundStart)
    const x = zebraOffset - stop
    const z = road.medianCenter
    rect('#f7f1da', x - refugeLength / 2, z - medianWidth / 2, refugeLength, medianWidth, 0.65)
    rect('#c8c6bb', x - refugeLength / 2 + 0.16, z - medianWidth / 2 + 0.16,
      refugeLength - 0.32, medianWidth - 0.32, 0.5)
    for (const side of [-1, 1]) {
      const curb = z + side * medianWidth / 2
      const span = halfWidth - side * curb
      const count = Math.round(span / 0.95)
      for (let j = 0; j < count; j++) {
        const center = curb + side * (j + 0.5) * span / count
        rect(white, x - zebraWidth / 2, center - 0.255, zebraWidth, 0.51)
      }
      // Tactile paving marks the two independent waiting lines.
      for (let j = 0; j < 8; j++)
        rect('#ffbf46', x - zebraWidth / 2 + j * zebraWidth / 8,
          curb - side * 0.47 - 0.24, zebraWidth / 8 - 0.035, 0.48)
    }
  }

  rect('#686b73', -edge, -edge, 2 * edge, 2 * edge)
  for (const { dx, dz, direction } of roads) {
    g.save()
    g.translate(dx, dz)
    rect(direction === 'E' ? '#91b560' : '#a6c569', 16.5, 16.5, edge, edge)
    for (let s = 0; s < 420; s++) {
      const x = 18 + rand() * (edge - dx - 18),
        z = 18 + rand() * (edge - dz - 18)
      rect(rand() > 0.5 ? '#739c4335' : '#f4ed8844', x, z, 0.12 + rand() * 0.5, 0.2)
    }
    g.restore()
    g.rotate(halfPi)
  }
  // Footpaths across the campus lawns.
  const { dx: shiftX, dz: shiftZ } = roads[0]
  const paths = [
    [-shiftX, -shiftZ, 'M-27 -14C-24 -30 -31 -30 -28 -52'],
    [shiftX, shiftZ, 'M29 15C24 28 34 32 29 52'],
    [shiftX, shiftZ, 'M15 26C25 26 26 26 29 31'],
    [-shiftX, shiftZ, 'M-46 25Q-24 24 -24 52'],
    [-shiftX, shiftZ, 'M-20 20L-30 30'],
  ] as const
  for (const [x, z, p] of paths) {
    g.save()
    g.translate(x, z)
    line('#96a38a', 3.85, p)
    line('#edeada', 3.65, p)
    line('#c9c7bd', 3.18, p)
    g.restore()
  }
  rect('#edeada', -31.5 - shiftX, -33.55 - shiftZ, 4, 4.1)
  for (const road of roads) {
    g.save()
    g.translate(-road.dx, road.dz)
    rightTurn()
    drawIsland()
    g.restore()
    drawApproach(road)
    g.rotate(halfPi)
  }
  // Court, key areas, centre line and free throw arcs.
  g.save()
  g.translate(4.3 + shiftX, -3.8 - shiftZ)
  g.scale(0.9, 0.9)
  rect('#307770', 19, -38, 24, 15, 0.45)
  rect('#e69160', 19.6, -32.7, 4.7, 4.4)
  rect('#e69160', 37.7, -32.7, 4.7, 4.4)
  line('#f7f5dc', 0.13, 'M19.6 -37.4H42.4V-23.6H19.6ZM31 -37.4V-23.6')
  for (const x of [24.3, 31, 37.7]) {
    g.beginPath()
    g.arc(x, -30.5, 1.78, 0, Math.PI * 2)
    g.stroke()
  }
  line(
    white,
    0.13,
    'M19.6 -36.5C29.7 -36.5 29.7 -24.5 19.6 -24.5 M42.4 -36.5C32.3 -36.5 32.3 -24.5 42.4 -24.5',
  )
  g.restore()
  const pixels = g.getImageData(0, 0, 2048, 2048)
  for (let i = 0; i < pixels.data.length; i += 4) {
    const noise = rand() * 17 - 8.5
    for (let k = 0; k < 3; k++) pixels.data[i + k] += noise
  }
  g.putImageData(pixels, 0, 0)
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  map.anisotropy = 8
  return map
}
