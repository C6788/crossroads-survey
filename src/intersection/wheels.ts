import type { VehicleBody as CarBody, Motion } from './frame.ts'

// Visual chassis dimensions in metres. The video does not measure wheel radius
// or the steering rack. These dimensions drive both animation and the inspector.
export const chassis = {
  car: { length: 4.12, radius: 0.36, width: 0.23, front: 1.24, rear: -1.24, axles: [1.24, -1.24] },
  van: { length: 4.85, radius: 0.39, width: 0.25, front: 1.54, rear: -1.54, axles: [1.54, -1.54] },
  truck: { length: 6.65, radius: 0.5, width: 0.34, front: 2.38, rear: -1.86, axles: [2.38, -1.32, -2.4] },
  bus: { length: 10.4, radius: 0.47, width: 0.32, front: 3.54, rear: -3.54, axles: [3.54, -3.54] },
}
export const wheelbase = (body: CarBody) => chassis[body].front - chassis[body].rear

export function steering(curvature: number, wheelbase: number, sideOffset = 0) {
  // Ackermann angles for the two front wheels. A positive turn is left.
  const angle = Math.atan2(wheelbase * curvature, 1 + sideOffset * curvature)
  return Math.max(-0.72, Math.min(0.72, angle))
}
export const steerDegrees = (curvature: number, base: number) => (steering(curvature, base) * 180) / Math.PI

export function runningGear(body: CarBody | 'walk', distance: Float64Array, tangent: Float64Array) {
  const n = distance.length,
    curvature = new Float64Array(n)
  if (body === 'walk')
    return { yaw: tangent, curvature, frontTravel: distance, rearTravel: distance, frontTurn: curvature }
  const yaw = new Float64Array(n),
    frontTravel = new Float64Array(n),
    rearTravel = new Float64Array(n),
    frontTurn = new Float64Array(n)
  const base = wheelbase(body),
    rear = -chassis[body].rear
  // The tracked point is the body centre. Face the chassis so its rear
  // axle follows the bend without a lateral slide. Integrate only over
  // measured displacement, once per track. It is independent of FPS.
  let angle = tangent[0],
    back = 0,
    front = 0,
    turn = 0
  yaw[0] = angle
  for (let i = 1; i < n; i++) {
    const step = distance[i] - distance[i - 1]
    const pieces = Math.ceil(step / 0.45)
    for (let j = 0; j < pieces; j++) {
      const ds = step / pieces
      const path = tangent[i - 1] + ((tangent[i] - tangent[i - 1]) * (j + 0.5)) / pieces
      const next = path - 2 * Math.atan(Math.tan((path - angle) / 2) * Math.exp(-ds / rear))
      const delta = next - angle
      const forward = ds * Math.cos(path - (angle + next) * 0.5)
      const frontStep = Math.hypot(forward, base * delta)
      back += forward
      front += frontStep
      turn += (delta * forward) / frontStep
      angle = next
    }
    yaw[i] = angle
    frontTravel[i] = front
    rearTravel[i] = back
    frontTurn[i] = turn
    curvature[i] = Math.tan(tangent[i] - angle) / rear
  }
  return { yaw, curvature, frontTravel, rearTravel, frontTurn }
}

export function wheelPose(pose: Motion, body: CarBody, offset: number, front: boolean, scale = 1) {
  const steer = front ? steering(pose.curvature, wheelbase(body) * scale, offset) : 0
  const distance = front
    ? pose.frontTravel + offset * pose.frontTurn
    : pose.rearTravel + offset * (pose.yaw - pose.initialYaw)
  return { steer, roll: -distance / chassis[body].radius }
}
