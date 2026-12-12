import * as T from 'three'
import { zebraOffset, zebraWidth, type Approach } from './lanes'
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

// The two ends share the same materials so a crossing changes as a unit.
export function addPedestrianSignals(arm: T.Group, road: Approach) {
  const stop = new T.MeshBasicMaterial({ color: '#ff392b' })
  const walk = new T.MeshBasicMaterial({ color: dark })
  const housing = new Model()
  housing.add(0, 1.1, 0, 0.16, 2.2, 0.16, '#50565a')
  housing.add(0, 0.17, 0, 0.32, 0.34, 0.32, '#39414a')
  housing.add(0, 2.8, 0, 0.92, 1.74, 0.28, '#171e29')
  const head = new T.Group()
  head.name = 'main-crosswalk'
  for (const material of [stop, walk]) {
    const lamp = new T.Mesh(lens, material)
    lamp.position.set(0, material === stop ? 3.205 : 2.395, 0.145)
    head.add(lamp)
    const icon = figure(material === walk)
    housing.add(0, lamp.position.y, 0.15, 0.75, 0.75, 1, '#121922', 0, icon)
  }
  head.add(housing.mesh())
  const opposite = head.clone()
  const x = zebraOffset - road.stop - zebraWidth / 2 - 0.42
  const z = road.halfWidth + 1.15
  // Both faces point across the zebra toward the opposite curb.
  head.position.set(x, 0, z)
  head.rotation.y = Math.PI
  opposite.position.set(x, 0, -z)
  arm.add(head, opposite)

  return (open: boolean, clearing: boolean) => {
    stop.color.set(open || clearing ? dark : '#ff392b')
    walk.color.set(open ? '#19f786' : clearing ? '#08724b' : dark)
  }
}
