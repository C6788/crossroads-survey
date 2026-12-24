// Adapter for a normalized series of SUMO observations. The caller supplies
// the network-specific lane and signal mapping. No simulator or service is
// loaded by the homepage.
import { bearings } from '../survey/types.ts'
import {
  pedestrianSize,
  type IntersectionFrame,
  type BodySize,
  type Lights,
  type Motion,
  type Paint,
  type Placement,
  type RenderActor,
  type VehicleBody,
} from './frame.ts'
import { chassis, wheelbase } from './wheels.ts'

export type SumoObject = {
  id: string
  x: number
  y: number
  angle: number
  speed: number
  acceleration?: number
  lane?: string
  breakBefore?: boolean
} & ({ body: 'walk' } | { body: VehicleBody; length: number; width: number; paint?: Paint })

export interface SumoReplay {
  version: 1
  network: string
  step: number
  frames: { time: number; objects: SumoObject[]; lights: Lights }[]
}

export interface Registration {
  network: string
  // Return the front bumper (pedestrian centre) in display metres and radians.
  // For nonmatching roads this is where the caller remaps lanes and turns.
  project: (row: SumoObject) => Placement
}

// Use only after checking that the source lane geometry matches the scene.
// Standard FCD x/y in metres, heading clockwise from north. In our scene
// the north approach is at -X and the east approach at +Y.
export function alignedNetwork(network: string, origin: { x: number; y: number }): Registration {
  return {
    network,
    project(row) {
      return { x: origin.y - row.y, y: row.x - origin.x, yaw: Math.PI - (row.angle * Math.PI) / 180 }
    },
  }
}

interface SimActor extends RenderActor {
  lane?: string
  acceleration: number | null
}

interface Keyframe extends SimActor {
  time: number
}

function placement(row: SumoObject, map: Registration, size: BodySize) {
  const { x, y, yaw } = map.project(row)
  if (![x, y, yaw].every(Number.isFinite)) throw Error('路网映射坐标无效 ' + row.id)
  const shift = row.body === 'walk' ? 0 : size[0] / 2
  return { x: x - shift * Math.cos(yaw), y: y - shift * Math.sin(yaw), yaw }
}

function motion(p: Placement, row: SumoObject, prior?: Motion): Motion {
  if (!prior)
    return {
      ...p,
      speed: row.speed,
      initialYaw: p.yaw,
      curvature: 0,
      travelled: 0,
      frontTravel: 0,
      rearTravel: 0,
      frontTurn: 0,
    }
  const diff = p.yaw - prior.yaw
  const delta = Math.atan2(Math.sin(diff), Math.cos(diff))
  const ds = Math.hypot(p.x - prior.x, p.y - prior.y)
  const body = row.body
  const scale = body === 'walk' ? 1 : row.length / chassis[body].length
  const base = body === 'walk' ? 0 : wheelbase(body) * scale
  const rear =
    body === 'walk' ? ds : Math.sqrt(Math.max(0, ds * ds - (chassis[body].rear * scale * delta) ** 2))
  const front = ds ? Math.hypot(rear, base * delta) : 0
  return {
    ...p,
    yaw: prior.yaw + delta,
    initialYaw: prior.initialYaw,
    speed: row.speed,
    travelled: prior.travelled + ds,
    curvature: rear > 0.01 ? delta / rear : prior.curvature,
    frontTravel: prior.frontTravel + front,
    rearTravel: prior.rearTravel + rear,
    frontTurn: prior.frontTurn + (front ? (delta * rear) / front : 0),
  }
}

function preceding(frames: { time: number }[], t: number) {
  let lo = 0,
    hi = frames.length
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1
    if (frames[mid].time <= t) lo = mid
    else hi = mid
  }
  return lo
}

function at(track: Keyframe[], t: number): SimActor {
  const i = preceding(track, t)
  const a = track[i],
    b = track[i + 1]
  if (!b || t <= a.time) return a
  const f = (t - a.time) / (b.time - a.time)
  const mix = (x: number, y: number) => x + (y - x) * f
  const pose = { ...a.pose }
  for (const key of Object.keys(pose) as (keyof Motion)[]) pose[key] = mix(a.pose[key], b.pose[key])
  const acceleration =
    a.acceleration !== null && b.acceleration !== null ? mix(a.acceleration, b.acceleration) : null
  return { index: a.index, agent: a.agent, size: a.size, lane: a.lane, pose, acceleration }
}

function checkLights(lights: Lights) {
  for (const dir of bearings) {
    const arm = lights?.[dir]
    if (
      !arm ||
      ![arm.left, arm.straight].every((v) => ['green', 'red', 'amber'].includes(v)) ||
      typeof arm.walkIn !== 'boolean' ||
      typeof arm.walkOut !== 'boolean'
    ) {
      throw Error('缺少主路或行人信号 ' + dir)
    }
  }
}

export function createSumoPlayback(replay: SumoReplay, map: Registration) {
  if (replay.version !== 1 || !replay.network || replay.network !== map.network)
    throw Error('SUMO 版本或路网映射不匹配')
  if (!Number.isFinite(replay.step) || replay.step <= 0 || !replay.frames.length)
    throw Error('无效的 SUMO 时间轴')
  const frames = replay.frames
  const tracks: Keyframe[][] = []
  const active: number[][] = []
  let previous = new Map<string, Keyframe>()
  for (const [i, frame] of frames.entries()) {
    const t = frame.time
    if (!Number.isFinite(t) || (i && t <= frames[i - 1].time)) throw Error('SUMO 时间须严格递增')
    if (i && t - frames[i - 1].time > replay.step * 1.5) previous.clear()
    checkLights(frame.lights)
    const seen = new Map<string, Keyframe>()
    const indices: number[] = []
    for (const row of frame.objects) {
      if (!row.id || seen.has(row.id)) throw Error('SUMO 帧内标识缺失或重复 ' + row.id)
      const size: BodySize = row.body === 'walk' ? pedestrianSize : [row.length, row.width]
      if (
        ![row.x, row.y, row.angle, row.speed].every(Number.isFinite) ||
        row.speed < 0 ||
        (row.acceleration !== undefined && !Number.isFinite(row.acceleration)) ||
        !size.every((v) => Number.isFinite(v) && v > 0) ||
        (row.body !== 'walk' && !Object.hasOwn(chassis, row.body))
      )
        throw Error('SUMO 对象数据无效 ' + row.id)
      const prev = row.breakBefore ? undefined : previous.get(row.id)
      if (prev && (prev.agent.body !== row.body || prev.size[0] !== size[0] || prev.size[1] !== size[1]))
        throw Error('SUMO 对象车型或尺寸发生变化 ' + row.id)
      const index = prev?.index ?? tracks.length
      const agent = prev?.agent ?? {
        id: row.id,
        start: t,
        body: row.body,
        paint: row.body === 'walk' ? undefined : row.paint,
      }
      const pose = motion(placement(row, map, size), row, prev?.pose)
      const key = {
        time: t,
        index,
        agent,
        pose,
        size,
        lane: row.lane,
        acceleration: row.acceleration ?? null,
      }
      if (!prev) tracks.push([])
      tracks[index].push(key)
      indices.push(index)
      seen.set(row.id, key)
    }
    active.push(indices)
    previous = seen
  }
  return (time: number, selected: number | null = null) => {
    if (!Number.isFinite(time) || time < frames[0].time || time > frames[frames.length - 1].time)
      throw Error('请求时间超出 SUMO 轨迹范围')
    const i = preceding(frames, time)
    // Never draw a chord through a teleport, despawn or missing simulation step.
    const indices = time - frames[i].time >= replay.step * 1.5 ? [] : active[i]
    const visible = indices.map((id) => at(tracks[id], time))
    const trace =
      selected !== null && indices.includes(selected)
        ? (t: number) => at(tracks[selected], t).pose
        : undefined
    return { time, visible, lights: frames[i].lights, queues: [], trace } satisfies IntersectionFrame
  }
}
