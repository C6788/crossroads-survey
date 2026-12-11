import { phases, starts } from '../survey'

// Keep the phase boundaries in thirds of a second so fractional greens and
// clearance intervals never accumulate rounding errors across a cycle.
const ticksPerSecond = 3
let endTick = 0
const playback = phases.map(({ green, yellow, allRed }) => {
  const start = endTick
  const greenEnd = start + green * 2
  const yellowEnd = greenEnd + yellow * ticksPerSecond
  endTick = yellowEnd + allRed * 2
  return { start, greenEnd, yellowEnd, end: endTick }
})
export const demoCycle = endTick / ticksPerSecond

export function signal(time: number) {
  // Allow for floating-point drift at exact 1/3-second boundaries.
  const tick = Math.floor(time * ticksPerSecond + 1e-9) % endTick
  const index = playback.findIndex((p) => tick < p.end)
  const p = playback[index]
  const light = tick < p.greenEnd ? 'green' : tick < p.yellowEnd ? 'amber' : 'red'
  const until = light === 'green' ? p.greenEnd : light === 'amber' ? p.yellowEnd : p.end
  // The time of day tracks the observation, the countdown tracks playback.
  const yellowTicks = Math.max(0, Math.min(tick, p.yellowEnd) - p.greenEnd)
  const observed = starts[index] + (tick - p.start - yellowTicks) / 2 + yellowTicks / ticksPerSecond
  return { tick, index, light, left: Math.ceil((until - tick) / ticksPerSecond), observed } as const
}

export const demoPhases = playback.map((p) => ({
  start: p.start / ticksPerSecond,
  green: (p.greenEnd - p.start) / ticksPerSecond,
}))
