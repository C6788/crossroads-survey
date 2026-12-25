import assert from 'node:assert/strict'
import {
  alignedNetwork,
  createSumoPlayback,
  type SumoObject,
  type SumoReplay,
} from '../src/intersection/sumo.ts'
import type { IntersectionFrame, Lights } from '../src/intersection/frame.ts'

const red = { left: 'red', straight: 'red', walkIn: false, walkOut: false } as const
const lights: Lights = {
  N: red,
  S: red,
  W: { ...red, straight: 'green' },
  E: { ...red, walkIn: true },
}
const map = alignedNetwork('road-test', { x: 100, y: 200 })
const car: SumoObject = {
  id: 'car-1',
  body: 'car',
  x: 100,
  y: 192,
  angle: 90,
  speed: 8,
  length: 5,
  width: 1.8,
  acceleration: 2,
  lane: 'W_in_4',
}
const person: SumoObject = { id: 'p1', body: 'walk', x: 120, y: 181, angle: 359, speed: 1 }
const replay: SumoReplay = {
  version: 1,
  network: map.network,
  step: 0.5,
  frames: [
    { time: 0, lights, objects: [car, person] },
    {
      time: 0.5,
      lights: { ...lights, W: red },
      objects: [
        { ...person, y: 181.5, angle: 1 },
        { ...car, x: 104, acceleration: 0 },
      ],
    },
    { time: 1, lights, objects: [] },
    { time: 1.5, lights, objects: [{ ...car, x: 145 }] },
    { time: 3, lights, objects: [{ ...car, x: 182 }] },
    { time: 3.5, lights, objects: [{ ...car, x: 90, breakBefore: true }] },
  ],
}
const playback = createSumoPlayback(replay, map)
const frame: IntersectionFrame = playback(0.25, 0)
const [vehicle, walk] = frame.visible
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-7, x + ' ≠ ' + y)
near(vehicle.pose.x, 8)
near(vehicle.pose.y, -0.5)
near(vehicle.pose.rearTravel, 2)
near(vehicle.pose.frontTravel, 2)
near(vehicle.pose.yaw, Math.PI / 2)
near(frame.trace!(0).y, -2.5)
near(walk.pose.x, 18.75)
near(walk.pose.y, 20)
near(Math.cos(walk.pose.yaw), -1)
assert.equal(playback(0.25).visible[0].lane, 'W_in_4')
assert.equal(playback(0.25).visible[0].acceleration, 1)
assert.equal(frame.lights?.W.straight, 'green')
assert.equal(playback(0.5).lights.W.straight, 'red')
assert.equal(playback(0.5).visible[1].index, 0)
assert.deepEqual(playback(1).visible, [])
assert.notEqual(playback(1.5).visible[0].index, vehicle.index)
assert.deepEqual(playback(2.5).visible, [])
near(playback(3).visible[0].pose.travelled, 0)
near(playback(3.25).visible[0].pose.y, 79.5)
near(playback(3.5).visible[0].pose.travelled, 0)
assert.deepEqual(playback(0.25).visible, frame.visible, 'seek must be deterministic')
assert.throws(() => playback(4), /时间/)
assert.throws(() => createSumoPlayback({ ...replay, network: 'unmapped' }, map), /路网/)
const first = replay.frames[0]
const invalid = (frame: typeof first) => () => createSumoPlayback({ ...replay, frames: [frame] }, map)
assert.throws(invalid({ ...first, objects: [car, car] }), /重复/)
assert.throws(invalid({ ...first, objects: [{ ...car, x: NaN }] }), /无效/)
assert.throws(invalid({ ...first, lights: {} as Lights }), /信号/)
assert.throws(() => createSumoPlayback({ ...replay, frames: [first, first] }, map), /递增/)
console.log('独立三维路口接口通过，含车辆参考点、行人、方位跨零、轮程、信号、缺帧与跳转。')
