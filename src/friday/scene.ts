import type { Lights } from '../intersection/frame.ts'
import { bearings } from '../survey/types.ts'
import { createPlayer, sample, signalAt, type Friday } from './replay.ts'

// Both views use one player. The source owns the survey clock and the
// decoded tracks; the intersection only needs the currently visible poses.
export function createFridayPlayback(source: Friday) {
  const play = createPlayer(source)
  const lamps = new Map<string, Lights>()
  return (data: Friday, time: number, selected: number | null) => {
    const frame = play(data, time)
    const phase = signalAt(data, time)
    if (!phase) return { ...frame, lights: null, trace: undefined }
    const key = phase.dir + phase.light + phase.walk
    let lights = lamps.get(key)
    if (!lights) {
      const state = {} as Lights
      bearings.forEach((dir, i) => {
        const light = phase.dir === dir ? phase.light : 'red'
        state[dir] = {
          left: light,
          straight: light,
          walkIn: phase.walk[2 * i] === '1',
          walkOut: phase.walk[2 * i + 1] === '1',
        }
      })
      lamps.set(key, state)
      lights = state
    }
    const v = selected == null ? undefined : frame.visible.find((actor) => actor.index === selected)
    const trace = v ? (t: number) => sample(v.track, t - v.agent.start) : undefined
    return { ...frame, lights, trace }
  }
}
