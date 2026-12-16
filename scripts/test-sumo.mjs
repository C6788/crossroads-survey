import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildSchemeDataModel,
  getSignalInfo,
  sampleNetworkMetrics,
  sampleVehicle,
} from '../src/sumo/parser.js'

const replay = JSON.parse(readFileSync(new URL('../src/sumo/data/four-rounds.json', import.meta.url)))
assert.equal(replay.defaultScheme, 'r4')
assert.deepEqual(replay.schemes.map(s => s.id), ['r1', 'r2', 'r3', 'r4'])

// 原版四轮回放的时长、轨迹样本总数与第 130 秒的在途车辆及信号。
const expected = [
  [1024, 86208, 87, 'N_green'],
  [947, 86423, 88, 'N_green'],
  [1024, 86208, 87, 'N_green'],
  [935, 83491, 83, 'S_green'],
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
  for (const vehicle of model.vehicles) {
    const point = sampleVehicle(model, vehicle, (vehicle.t0 + vehicle.tEnd) / 2, {})
    assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y))
    assert.equal(sampleVehicle(model, vehicle, vehicle.tEnd + model.dt, {}), null)
  }
}
console.log('SUMO 四轮回放核验通过 · 时长、车辆、轨迹、信号与在途统计')
