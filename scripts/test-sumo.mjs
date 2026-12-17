import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildSchemeDataModel,
  getSignalInfo,
  sampleNetworkMetrics,
  sampleVehicle,
  validateTrafficCompliance,
} from '../src/sumo/parser.js'

const replay = JSON.parse(readFileSync(new URL('../src/sumo/data/four-rounds.json', import.meta.url)))
assert.equal(replay.defaultScheme, 'r4')
assert.deepEqual(replay.schemes.map(s => s.id), ['r1', 'r2', 'r3', 'r4'])

// 四轮可视化(3) 的时长、样本总数和第 130 秒的在途车辆与信号。
const expected = [
  [1201, 109668, 93, 'N_green'],
  [1201, 113849, 93, 'N_green'],
  [1201, 109668, 93, 'N_green'],
  [1125, 111073, 91, 'S_green'],
]
for (const [i, scheme] of replay.schemes.entries()) {
  const model = buildSchemeDataModel(replay, scheme)
  const [duration, samples, active, phase] = expected[i]
  assert.ok(model.validation.ok)
  assert.equal(model.durationStats.effectiveDuration, duration)
  assert.equal(model.vehicleById.size, 772)
  assert.equal(model.dv.byteLength, samples * model.stride)
  assert.equal(model.vehicles.reduce((sum, v) => sum + v.n, 0), samples)
  assert.equal(sampleNetworkMetrics(model, 130).activeAll, active)
  assert.equal(getSignalInfo(scheme, 130).phase.name, phase)
  const report = validateTrafficCompliance(model)
  assert.ok(report.ok, JSON.stringify(report))
  assert.equal(report.minClearGap, scheme.stats.minSameLaneGap)
  assert.equal(model.collisions.length, scheme.stats.collisionEvents)
  for (const vehicle of model.vehicles) {
    const point = sampleVehicle(model, vehicle, (vehicle.t0 + vehicle.tEnd) / 2, {})
    assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y))
    const offset = [2.48, 4.65, 6, 4.65][vehicle.typeCode]
    const heading = point.angle * Math.PI / 180
    assert.ok(Math.abs(point.x - point.centerX - offset * Math.sin(heading)) < 1e-9)
    assert.ok(Math.abs(point.y - point.centerY - offset * Math.cos(heading)) < 1e-9)
    assert.equal(sampleVehicle(model, vehicle, vehicle.tEnd + model.dt, {}), null)
  }
}

// 独立页的半秒帧，分别覆盖跨越正北、右转匝道和长车出弯。
const fourth = buildSchemeDataModel(replay, replay.schemes[3])
for (const [id, time, x, y, angle, yawRate] of [
  ['veh_0016', 115.5, 9.652633, 29.245970, 357.185278, 9.208240],
  ['veh_0097', 127.5, 22.593030, -28.392584, 11.919705, 15.357526],
  ['veh_0544', 659.5, -22.136114, 6.329632, 285.954171, -20.266460],
]) {
  const sample = sampleVehicle(fourth, fourth.vehicleById.get(id), time)
  for (const [key, value] of Object.entries({ x, y, angle, yawRate }))
    assert.ok(Math.abs(sample[key] - value) < 1e-5, `${id} @ ${time}s: ${key}`)
}
console.log('SUMO 四轮回放核验通过 · 时长、轨迹、信号、在途统计、车身定位和转弯插值')
