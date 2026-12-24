import * as T from 'three'
import { routeFor, type Route } from './routes'
import type { Trip } from '../survey/types'
import { Model } from './models'
import { position } from '../survey/motion'
import {
  bounds,
  hitchFromNose,
  steerAxle,
  trailerAxle,
  vehicle,
  vehicleLengths,
  type VehicleType,
} from './vehicles'

const palette = [
  '#f9f8ef',
  '#e2e8e8',
  '#e3b22f',
  '#5596dd',
  '#404650',
  '#fcf9ed',
  '#b13e2b',
  '#c6cecf',
  '#fafdfa',
  '#485362',
]
export const paintOptions: Record<VehicleType, string[]> = {
  car: palette,
  bike: palette,
  covered: palette,
  bus: ['#289599'],
  van: ['#4374ab', '#c15636'],
  dump: ['#1c9e78', '#d88c24', '#3479ae', '#c75234'],
  boxTruck: ['#b94e59', '#969d9f', '#4473a6', '#dad9d1', '#338b8b'],
  semi: ['#c73431', '#35629b', '#35816a', '#da802d'],
  trike: ['#a52338', '#326ea5', '#33836e', '#d48923'],
}

type Pose = { x: number; z: number; angle: number }
type Driver = { mesh: T.Mesh; front: number; length: number; type: VehicleType }
function heading(from: Pose, to: Pose) {
  return Math.atan2(from.z - to.z, to.x - from.x)
}

function placeVehicle(car: Driver, route: Route) {
  const { mesh, front, length, type } = car
  const center = front - length / 2
  if (type === 'semi') {
    // Both bodies share the pin. Tracking separate axles along the path
    // lets the tractor lead into a turn and the trailer straighten later.
    const at = front - 0.05 - hitchFromNose
    const pin = route.pose(at)
    const cab = heading(pin, route.pose(at + steerAxle))
    const trailer = heading(route.pose(at - trailerAxle), pin)
    mesh.position.set(pin.x, 0, pin.z)
    mesh.rotation.y = cab
    mesh.children[0].rotation.y = trailer - cab
  } else if (type === 'boxTruck' && route.movement !== 'straight') {
    // A rigid box spans a chord between its axle groups, keeping both
    // overhangs inside the turning envelope.
    const rear = route.pose(center - 3.9)
    const nose = route.pose(center + 3.9)
    mesh.position.set((rear.x + nose.x) / 2, 0, (rear.z + nose.z) / 2)
    mesh.rotation.y = heading(rear, nose)
  } else {
    const { x, z, angle } = route.pose(center)
    mesh.position.set(x, 0, z)
    mesh.rotation.y = angle
  }
}

export function createFleet() {
  const pool = new Map<string, T.Mesh[]>()
  const routes = new Map<string, Route>()
  const present = new Map<Trip, T.Mesh>()
  function draw(trips: Trip[], groups: T.Group[], time: number, scale: number) {
    const active = new Set(trips)
    for (const [c, mesh] of present) {
      if (!active.has(c)) {
        mesh.visible = false
        present.delete(c)
      }
    }
    for (const c of trips) {
      const key = c.dir + c.lane + c.turn
      if (!routes.has(key)) routes.set(key, routeFor(c.dir, c.lane, c.turn))
      const route = routes.get(key)!
      const front = route.stop + position(c, time).d
      const type = c.body,
        length = vehicleLengths[type],
        paints = paintOptions[type],
        color = paints[c.paint % paints.length]
      const low = scale < 0.45 && Math.abs(front) > 63
      const name = type + color + (low ? '-low' : '')
      let mesh = present.get(c)
      if (mesh && mesh.name !== name) {
        mesh.visible = false
        mesh = undefined
      }
      if (!mesh) {
        const allocated = pool.get(name) ?? []
        mesh = allocated.find((m) => !m.visible) ?? allocated[0]?.clone()
        if (!mesh && low && type !== 'semi') {
          const m = new Model()
          m.add(0, 0.77, 0, length, 1.3, length > 5 ? 2.3 : length < 4 ? 1 : 1.86, color)
          m.add(0, 1.53, 0, length * 0.62, 0.37, length > 5 ? 2.1 : 1.45, '#566472')
          mesh = m.mesh()
          if (!Array.isArray(mesh.material)) mesh.material.clippingPlanes = bounds
        }
        mesh ??= vehicle(color, type)
        if (!allocated.includes(mesh)) {
          allocated.push(mesh)
          pool.set(name, allocated)
        }
        mesh.visible = true
        mesh.name = name
        groups.find((g) => g.name === c.dir)!.add(mesh)
        present.set(c, mesh)
      }
      placeVehicle({ mesh, front, length, type }, route)
    }
  }
  return { draw }
}
