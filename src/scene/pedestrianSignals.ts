import * as T from 'three'
import { refugeLength, zebraOffset, zebraWidth, type Approach } from './lanes'
import { Model } from './models'

const lens = new T.CircleGeometry(0.37, 24)
const dark = '#36414b'

function figure(walking: boolean) {
  const head = new T.Shape()
  head.absarc(walking ? 0.07 : 0, 0.29, 0.085, 0, 2 * Math.PI, false)
  const outline = walking
    ? [
        [0.1, 0.17], [0.18, 0.04], [0.29, 0], [0.26, -0.08], [0.12, -0.03],
        [0.06, 0.03], [0.04, -0.05], [0.16, -0.15], [0.23, -0.35], [0.13, -0.38],
        [0.06, -0.21], [-0.04, -0.15], [-0.12, -0.29], [-0.28, -0.35], [-0.32, -0.27],
        [-0.19, -0.2], [-0.12, -0.04], [-0.08, 0.07], [-0.16, 0.03], [-0.21, -0.08],
        [-0.29, -0.05], [-0.23, 0.11], [-0.03, 0.19],
      ]
    : [
        [-0.1, 0.18], [0.1, 0.18], [0.18, 0.11], [0.18, -0.09], [0.11, -0.09],
        [0.11, -0.37], [0.02, -0.37], [0.02, -0.1], [-0.02, -0.1], [-0.02, -0.37],
        [-0.11, -0.37], [-0.11, -0.09], [-0.18, -0.09], [-0.18, 0.11],
      ]
  const body = new T.Shape(outline.map(([x, y]) => new T.Vector2(x, y)))
  return new T.ShapeGeometry([head, body], 8).toNonIndexed()
}

// Friday can release the two walking directions independently. The
// survey replay still uses the same state for both ends of a crossing.
function signalPair(arm: T.Group, road: Approach, side: number) {
  const stop = new T.MeshBasicMaterial({ color: '#ff392b' })
  const walk = new T.MeshBasicMaterial({ color: dark })
  const housing = new Model()
  housing.add(0, 1.1, 0, 0.16, 2.2, 0.16, '#50565a')
  housing.add(0, 0.17, 0, 0.32, 0.34, 0.32, '#39414a')
  housing.add(0, 2.8, 0, 0.92, 1.74, 0.28, '#171e29')
  const head = new T.Group()
  head.name = side > 0 ? 'inbound-crosswalk' : 'outbound-crosswalk'
  for (const material of [stop, walk]) {
    const lamp = new T.Mesh(lens, material)
    lamp.position.set(0, material === stop ? 3.205 : 2.395, 0.145)
    head.add(lamp)
    const icon = figure(material === walk)
    housing.add(0, lamp.position.y, 0.15, 0.75, 0.75, 1, '#121922', 0, icon)
  }
  head.add(housing.mesh())
  const refuge = head.clone()
  const refugeStop = stop.clone(), refugeWalk = walk.clone()
  for (const child of refuge.children) {
    if (!(child instanceof T.Mesh)) continue
    if (child.material === stop) child.material = refugeStop
    else if (child.material === walk) child.material = refugeWalk
  }
  const x = zebraOffset - road.stop
  head.position.set(x - zebraWidth / 2 - 0.42, 0, side * (road.halfWidth + 1.15))
  head.rotation.y = side > 0 ? Math.PI : 0
  // Opposite corners keep the walking lanes clear of both posts.
  refuge.position.set(x + side * (refugeLength / 2 - 0.6), 0, road.medianCenter + side * (road.medianWidth / 2 - 0.64))
  refuge.rotation.y = side > 0 ? 0 : Math.PI
  arm.add(head, refuge)

  return (open: boolean, clearing: boolean, opposite = open) => {
    stop.color.set(open || clearing ? dark : '#ff392b')
    walk.color.set(open ? '#19f786' : clearing ? '#08724b' : dark)
    refugeStop.color.set(opposite || clearing ? dark : '#ff392b')
    refugeWalk.color.set(opposite ? '#19f786' : clearing ? '#08724b' : dark)
  }
}

export function addPedestrianSignals(arm: T.Group, road: Approach) {
  return { inbound: signalPair(arm, road, 1), outbound: signalPair(arm, road, -1) }
}
