import * as T from 'three'
import { randomSource } from './ground'
import { boundaryPlanes, Model } from './models'

const wheel = new T.CylinderGeometry(0.5, 0.5, 1, 10).toNonIndexed()
wheel.rotateX(Math.PI / 2)

import { lengths as vehicleLengths } from '../survey/types'
import { approaches, limit } from './lanes'
export { vehicleLengths }
export const bounds = boundaryPlanes.map((plane, i) => {
  const copy = plane.clone()
  copy.constant = limit(approaches[i < 2 ? 0 : 1])
  return copy
})
export type VehicleType = keyof typeof vehicleLengths
type HeavyTruck = 'dump' | 'boxTruck' | 'semi'

// The tractor and trailer both rotate about the kingpin. Distances in metres.
export const hitchFromNose = 4.05
export const steerAxle = hitchFromNose - 1.08
export const trailerAxle = vehicleLengths.semi - hitchFromNose - 1.35

export function isHeavyTruck(type: VehicleType): type is HeavyTruck {
  return type === 'dump' || type === 'boxTruck' || type === 'semi'
}

function standardVehicle(model: Model, color: string, type: 'bus' | 'van' | 'car', bodyOnly: boolean) {
  const add = model.add.bind(model)
  const bus = type === 'bus',
    van = type === 'van'
  const len = vehicleLengths[type]
  const w = bus || van ? 2.24 : 1.9
  const glass = '#354452'
  add(0, 0.42, 0, len - 0.32, 0.39, w - 0.22, '#292c31')
  add(0, 0.78, 0, len, 0.65, w, color)
  if (bus) {
    add(0, 1.81, 0, len, 1.42, w, '#e6efe9')
    add(0, 1.95, 0, len + 0.04, 0.9, w + 0.04, glass)
    for (let i = -3.8; i <= 4; i += 1.1) add(i, 1.92, 0, 0.105, 0.98, w + 0.06, '#242c31')
    add(0, 2.48, 0, len, 0.21, w, '#e1ecec')
    add(-1, 2.64, 0, 2.34, 0.15, 1.41, '#99acb4')
  } else if (van) {
    add(-0.86, 1.61, 0, 3.47, 2.2, w, color)
    add(1.8, 1.33, 0, 1.5, 1.45, w, '#f2eee4')
    add(1.82, 1.69, 0, 1.51, 0.55, w + 0.04, glass)
    add(-0.86, 2.75, 0, 3.5, 0.1, w, color)
  } else {
    add(-0.22, 1.31, 0, 2.52, 0.53, 1.76, glass)
    add(-0.21, 1.6, 0, 2.08, 0.14, 1.76, color)
    add(-0.16, 1.33, 0, 0.14, 0.51, 1.79, color)
    for (const x of [-1.46, 1.02]) add(x, 1.32, 0, 0.09, 0.52, 1.81, color)
    add(1.72, 1.12, 0, 0.56, 0.07, w - 0.11, color)
  }
  for (const s of [-1, 1]) {
    add(len / 2, 0.78, s * (w / 2 - 0.29), 0.08, 0.27, 0.42, '#ffefb2')
    add(-len / 2, 0.81, s * (w / 2 - 0.29), 0.09, 0.24, 0.42, '#f44632')
    if (bodyOnly) continue
    for (const along of [-1, 1]) {
      const x = along * (len / 2 - 0.84)
      add(x, 0.426, s * w * 0.465, 0.8, 0.8, 0.24, '#21212a', 0, wheel)
      add(x, 0.426, s * (w * 0.465 + 0.13), 0.37, 0.37, 0.06, '#b8babc', 0, wheel)
    }
  }
}

function truckCab(model: Model, front: number, type: HeavyTruck, paint: string) {
  const add = model.add.bind(model)
  const highRoof = type === 'semi'
  const x = front - 1.19
  const trim = type === 'dump' ? '#d9e3e0' : '#363e49'
  add(x, 1.49, 0, 2.32, 1.14, 2.3, paint)
  add(x - 0.04, 2.19, 0, 2.19, 0.9, 2.28, '#344854')
  add(x - 0.9, 2.21, 0, 0.53, 0.95, 2.32, paint)
  add(x - 0.05, 2.72, 0, 2.23, 0.24, 2.33, paint)
  add(front - 0.15, 2.58, 0, 0.28, 0.09, 2.3, '#222f3c')
  add(front - 0.15, 0.81, 0, 0.3, 0.43, 2.31, trim)
  add(front - 0.02, 1.31, 0, 0.06, 0.55, 1.65, '#25323b')
  add(front + 0.01, 0.73, 0, 0.04, 0.16, 0.46, '#efb548')
  for (const y of [1.12, 1.31, 1.5]) add(front, y, 0, 0.05, 0.045, 1.65, '#b4c3ca')
  for (const s of [-1, 1]) {
    add(front - 0.17, 2.17, s * 1.12, 0.14, 0.91, 0.09, paint)
    add(x - 0.2, 2.17, s * 1.14, 0.085, 0.93, 0.06, paint)
    add(front - 0.39, 2.13, s * 1.21, 0.21, 0.36, 0.13, '#222936')
    add(front, 0.92, s * 0.84, 0.07, 0.23, 0.45, '#fff3c6')
    add(x, 1.69, s * 1.159, 2.31, highRoof ? 0.24 : 0.08, 0.04, '#efede4')
    add(x, 1.08, s * 1.12, 1.57, 0.13, 0.22, trim)
  }
  if (type === 'dump') return
  add(x - 0.19, 2.98, 0, 1.82, 0.36, 2.2, paint)
  if (highRoof) {
    add(x - 0.22, 3.18, 0, 1.58, 0.12, 2.08, paint)
    for (const z of [-0.72, -0.24, 0.24, 0.72]) {
      add(front - 0.36, 3, z, 0.24, 0.24, 0.2, '#fff3cd', Math.PI / 2, wheel)
    }
  }
}

function sandLoad(model: Model, rear: number, end: number, paint: string) {
  const random = randomSource(new T.Color(paint).getHex() + 1)
  const soil = new T.Color('#a67c50')
  const rows: T.Vector3[][] = []
  // The edges meet the inside walls below the rail. Two uneven crests rise above it.
  const columns = 10
  const strips = 5
  for (let i = 0; i <= columns; i++) {
    const row: T.Vector3[] = []
    rows.push(row)
    for (let j = 0; j <= strips; j++) {
      const u = (i + (i > 0 && i < columns ? (random() - 0.5) * 0.5 : 0)) / columns
      const v = (j + (j > 0 && j < strips ? (random() - 0.5) * 0.5 : 0)) / strips
      const taper = Math.min(1, u * 5, (1 - u) * 5)
      const ridge = 0.51 + 0.09 * Math.sin(u * 8)
      const slope = v < ridge ? v / ridge : (1 - v) / (1 - ridge)
      const crest = 0.66 + 0.15 * Math.cos((u - 0.23) * 12)
      const height = 2.45 + taper * slope * crest + (random() - 0.5) * 0.09
      row.push(new T.Vector3(T.MathUtils.lerp(rear + 0.17, end - 0.17, u), height, (v - 0.5) * 2.07))
    }
  }
  function face(a: T.Vector3, b: T.Vector3, c: T.Vector3) {
    const shade = soil.clone().multiplyScalar(0.91 + random() * 0.18)
    for (const point of [a, b, c]) {
      model.vertices.push(point.x, point.y, point.z)
      model.colors.push(shade.r, shade.g, shade.b)
    }
  }
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < strips; j++) {
      const a = rows[i][j],
        b = rows[i][j + 1]
      const c = rows[i + 1][j],
        d = rows[i + 1][j + 1]
      face(a, b, c)
      face(b, d, c)
    }
  }
}

function tipperBed(model: Model, rear: number, end: number, paint: string) {
  const add = model.add.bind(model)
  const x = (rear + end) / 2
  const length = end - rear
  const base = new T.Color(paint)
  const rail = base.clone().lerp(new T.Color('#fff6df'), 0.13).getStyle()
  add(x, 1.16, 0, length, 0.22, 2.36, base.multiplyScalar(0.42).getStyle())
  add(rear + 0.09, 1.89, 0, 0.18, 1.64, 2.38, paint)
  add(end - 0.09, 2.17, 0, 0.18, 2.24, 2.4, paint)
  add(end + 0.37, 3.23, 0, 1.12, 0.16, 2.42, paint)
  sandLoad(model, rear, end, paint)
  for (const s of [-1, 1]) {
    add(x, 1.86, s * 1.11, length, 1.52, 0.17, paint)
    for (let i = 0; i <= 5; i++) {
      add(rear + 0.1 + ((length - 0.2) * i) / 5, 1.92, s * 1.2, 0.12, 1.42, 0.08, rail)
    }
    for (const y of [1.23, 1.87, 2.61]) add(x, y, s * 1.17, length, 0.12, 0.19, rail)
    add(x + 0.85, 0.69, s * 1.06, 1.74, 0.42, 0.2, '#af3731')
  }
}

function cargoBox(model: Model, rear: number, end: number, paint: string) {
  const add = model.add.bind(model)
  const x = (rear + end) / 2
  const length = end - rear
  const rib = new T.Color(paint).multiplyScalar(0.77).getStyle()
  add(x, 2.23, 0, length, 2.2, 2.4, paint)
  for (let at = rear + 0.26; at < end - 0.2; at += 0.48) {
    add(at, 2.23, 0, 0.09, 2.08, 2.44, rib)
    add(at, 3.33, 0, 0.09, 0.04, 2.14, rib)
  }
  for (const s of [-1, 1]) {
    add(x, 3.31, s * 1.17, length, 0.1, 0.1, paint)
    add(x, 1.16, s * 1.2, length, 0.1, 0.08, '#e7dfcb')
    for (let at = rear + 0.3; at < end; at += 0.91) {
      add(at, 1.16, s * 1.24, 0.43, 0.1, 0.03, '#c94230')
    }
    add(rear - 0.02, 2.25, s * 0.46, 0.06, 2.04, 0.08, '#bbc0c0')
    add(rear, 2.23, s * 1.17, 0.1, 2.23, 0.12, rib)
  }
  add(rear - 0.02, 2.23, 0, 0.06, 2.17, 0.05, '#4c4242')
}

function axles(model: Model, positions: number[], hub = '#c2c6c8') {
  for (const x of positions) {
    for (const s of [-1, 1]) {
      model.add(x, 0.52, s * 1.035, 1.04, 1.04, 0.38, '#21252d', 0, wheel)
      model.add(x, 0.52, s * 1.23, 0.57, 0.57, 0.07, hub, 0, wheel)
      model.add(x, 0.52, s * 1.265, 0.3, 0.3, 0.04, '#424850', 0, wheel)
    }
  }
}

function tractorTrailer(tractor: Model, paint: string) {
  truckCab(tractor, hitchFromNose, 'semi', paint)
  tractor.add(1.28, 0.77, 0, 5.32, 0.36, 1.94, '#323740')
  tractor.add(0, 1, 0, 0.9, 0.19, 1.4, '#1e262b')
  axles(tractor, [steerAxle, 0.69, -0.57])

  const trailer = new Model()
  const rear = hitchFromNose - vehicleLengths.semi
  const end = 0.45
  const center = (rear + end) / 2
  const shade = new T.Color(paint).multiplyScalar(0.76).getStyle()
  trailer.add(center, 1.09, 0, end - rear, 0.14, 2.43, '#3b4049')
  trailer.add(-6.55, 0.88, 0, 9.68, 0.35, 1.94, '#323740')
  cargoBox(trailer, rear + 0.17, center - 0.08, shade)
  cargoBox(trailer, center + 0.08, end, paint)
  axles(trailer, [-trailerAxle, -trailerAxle + 1.29, -trailerAxle + 2.58])
  for (const s of [-1, 1]) {
    trailer.add(-4.1, 0.71, s * 0.99, 2.96, 0.65, 0.36, '#a7b2b5')
    trailer.add(-4.1, 0.57, s * 1.19, 3.08, 0.12, 0.08, '#363d45')
    trailer.add(rear + 0.08, 0.83, s * 0.89, 0.18, 0.21, 0.49, '#fc5937')
  }
  const body = trailer.mesh()
  body.name = 'trailer'
  body.material.clippingPlanes = bounds
  return body
}

function truck(model: Model, type: 'dump' | 'boxTruck', paint: string, bodyOnly: boolean) {
  const add = model.add.bind(model)
  const front = vehicleLengths[type] / 2
  const rear = -front
  const dump = type === 'dump'
  add(0, 0.87, 0, 2 * front - 0.24, 0.42, 1.95, dump ? '#9a3831' : '#323740')
  truckCab(model, front, type, type === 'boxTruck' ? '#83919c' : paint)
  if (dump) {
    tipperBed(model, rear + 0.08, front - 2.54, paint)
  } else {
    cargoBox(model, rear + 0.16, front - 2.62, paint)
  }
  const positions = [front - 1.08, rear + 1.08, rear + 2.37]
  if (!dump) positions.push(front - 3.36)
  if (!bodyOnly) axles(model, positions, dump ? '#b53633' : undefined)
  for (const s of [-1, 1]) {
    if (!dump) {
      add(-0.14, 0.71, s * 0.99, 2.96, 0.65, 0.36, '#a7b2b5')
      add(-0.14, 0.57, s * 1.19, 3.08, 0.12, 0.08, '#363d45')
    }
    add(rear + 0.08, 0.83, s * 0.89, 0.18, 0.21, 0.49, '#fc5937')
  }
}

const pail = new T.CylinderGeometry(0.5, 0.43, 1, 12).toNonIndexed()

function tricycleCargo(model: Model) {
  const add = model.add.bind(model)
  // Two parcels and a lidded pail sit on the bed at y = 0.73.
  add(-0.37, 1.1, -0.18, 0.7, 0.74, 0.64, '#c48a50')
  add(-0.37, 1.1, -0.18, 0.705, 0.746, 0.095, '#efd09a')
  add(-0.22, 1.474, -0.36, 0.21, 0.01, 0.13, '#fff4d9')
  add(-1.08, 0.99, -0.22, 0.54, 0.52, 0.47, '#e1b77c', 0.14)
  add(-1.08, 0.99, -0.22, 0.08, 0.526, 0.475, '#a57649', 0.14)
  add(-0.88, 1.01, 0.3, 0.45, 0.56, 0.45, '#50a5af', 0, pail)
  add(-0.88, 1.31, 0.3, 0.48, 0.06, 0.48, '#e4e8d9', 0, pail)
}

function tricycle(model: Model, paint: string) {
  const add = model.add.bind(model)
  add(-0.14, 0.39, 0, 2.42, 0.19, 0.48, '#373538')
  add(-0.69, 0.64, 0, 1.75, 0.18, 1.34, new T.Color(paint).multiplyScalar(0.52).getStyle())
  tricycleCargo(model)
  for (const s of [-1, 1]) {
    add(-0.69, 0.92, s * 0.62, 1.75, 0.54, 0.1, paint)
    add(-0.69, 1.3, s * 0.62, 1.75, 0.06, 0.07, paint)
    for (const x of [-1.51, -0.78, 0.12]) add(x, 1.21, s * 0.62, 0.07, 0.21, 0.07, paint)
    add(-0.68, 0.92, s * 0.68, 0.73, 0.085, 0.03, '#efe1ba')
    add(0.61, 0.66, s * 0.2, 0.17, 0.48, 0.17, '#31394a')
    add(0.75, 1.16, s * 0.25, 0.57, 0.14, 0.14, '#547794')
  }
  add(-1.52, 0.92, 0, 0.11, 0.52, 1.28, paint)
  add(0.12, 0.96, 0, 0.1, 0.68, 1.27, paint)
  add(0.12, 1.47, 0, 0.08, 0.07, 1.25, paint)
  for (const z of [-0.58, 0.58]) add(0.12, 1.37, z, 0.08, 0.25, 0.08, paint)
  add(0.77, 0.8, 0, 0.87, 0.33, 0.34, paint)
  add(1.17, 0.71, 0, 0.12, 0.81, 0.2, '#aebfc8')
  add(1.04, 1.15, 0, 0.11, 0.1, 0.82, '#252c34')
  add(1.26, 1.07, 0, 0.27, 0.27, 0.21, '#fff5cb', Math.PI / 2, wheel)
  // A single front fork and two rear wheels support the open cargo bed.
  for (const z of [-0.58, 0, 0.58]) {
    const x = z === 0 ? 1.24 : -0.85
    add(x, 0.33, z, 0.66, 0.66, 0.18, '#22262b', 0, wheel)
    add(x, 0.33, z, 0.35, 0.35, 0.21, '#bcc4c8', 0, wheel)
  }
  add(0.43, 1.1, 0, 0.4, 0.59, 0.47, '#426787')
  add(0.48, 1.53, 0, 0.34, 0.33, 0.34, '#e2a87a')
  add(0.44, 1.68, 0, 0.47, 0.22, 0.45, '#ffca4f')
  add(0.64, 1.58, 0, 0.05, 0.11, 0.34, '#343c43')
}

export function vehicle(color: string, type: VehicleType, bodyOnly = false) {
  const model = new Model()
  let trailer: T.Mesh | undefined
  if (type === 'semi') trailer = tractorTrailer(model, color)
  else if (type === 'boxTruck' || type === 'dump') truck(model, type, color, bodyOnly)
  else if (type === 'trike' || type === 'covered') {
    tricycle(model, color)
    if (type === 'covered') {
      for (const x of [-1.4, 0.82])
        for (const z of [-0.6, 0.6]) model.add(x, 1.6, z, 0.065, 1.44, 0.065, '#475462')
      model.add(-0.29, 2.33, 0, 2.47, 0.12, 1.46, color)
      model.add(-1.42, 1.82, 0, 0.07, 0.86, 1.23, color)
    }
  } else if (type === 'bike') {
    for (const x of [-0.64, 0.64]) {
      model.add(x, 0.3, 0, 0.6, 0.6, 0.15, '#292e37', 0, wheel)
      model.add(x, 0.3, 0, 0.36, 0.36, 0.17, '#bcc2c7', 0, wheel)
    }
    model.add(0, 0.4, 0, 1.23, 0.17, 0.4, color)
    model.add(0.55, 0.75, 0, 0.14, 0.76, 0.38, color)
    model.add(0.49, 1.12, 0, 0.1, 0.09, 0.69, '#242730')
    model.add(-0.29, 0.64, 0, 0.69, 0.27, 0.46, '#363638')
    model.add(-0.14, 1.07, 0, 0.32, 0.61, 0.43, '#326998')
    for (const side of [-1, 1]) {
      model.add(0.15, 1.15, 0.24 * side, 0.62, 0.12, 0.11, '#326998')
      model.add(0.08, 0.68, 0.21 * side, 0.16, 0.44, 0.13, '#343946')
    }
    model.add(-0.09, 1.47, 0, 0.28, 0.31, 0.29, '#e8b086')
    model.add(-0.1, 1.59, 0, 0.39, 0.23, 0.38, '#ffbe3b')
  } else standardVehicle(model, color, type, bodyOnly)
  const car = model.mesh()
  if (trailer) car.add(trailer)
  car.material.clippingPlanes = bounds
  car.userData.vehicleType = type
  return car
}
