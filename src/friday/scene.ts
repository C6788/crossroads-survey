import * as T from 'three'
import { createRoadStage } from '../scene/stage'
import { signalArms } from '../scene/traffic'
import { bearings } from '../survey/types'
import { createPlayer, signalAt, type Friday, type Frame } from './replay'
import { actors } from './actors'
import { fridayRoads } from './roads'
import { createHighlight, pick, type Highlight } from './inspect'
import { createR2View } from './r2'

function traffic(scene: T.Scene, source: Friday) {
  const drawActors = actors(scene, source)
  const marker = createHighlight(scene, source)
  const arms = signalArms(scene, false, fridayRoads)
  let lastState = ''
  return (frame: Frame, highlight: Highlight) => {
    drawActors(frame)
    const item = frame.visible.find((v) => v.index === highlight.index)
    marker(item, frame.time)
    const phase = signalAt(source, frame.time)
    const key = phase.dir + phase.light + phase.walk
    if (lastState !== key) {
      lastState = key
      arms.forEach(({ heads, pedestrian }, i) => {
        for (const light of heads) light(phase.dir === bearings[i] ? phase.light : 'red')
        pedestrian!.inbound(phase.walk[i * 2] === '1', false)
        pedestrian!.outbound(phase.walk[i * 2 + 1] === '1', false)
      })
    }
    return highlight.follow && item ? item.pose : null
  }
}

export function createClassicStage(
  canvas: HTMLCanvasElement,
  labels: HTMLElement[],
  tail: HTMLElement,
  source: Friday,
) {
  const sample = createPlayer(source)
  let update: ReturnType<typeof traffic>
  const stage = createRoadStage<Frame, Frame['queues'][number]>(
    canvas,
    labels,
    tail,
    (scene) => {
      update = traffic(scene, source)
      return (_, __, frame) => frame.queues
    },
    { longView: true, roads: fridayRoads },
  )
  return {
    ...stage,
    draw(time: number, dt: number, data: Friday, highlight: Highlight) {
      const frame = sample(data, time)
      stage.track(update(frame, highlight))
      stage.draw(time, dt, frame)
      return frame
    },
    hit(frame: Frame, x: number, y: number, touch = false) {
      return pick(stage.camera, canvas, source, frame, x, y, touch)
    },
  }
}

export function createFridayStage(
  host: HTMLElement,
  labels: HTMLElement[],
  tail: HTMLElement,
  source: Friday,
) {
  const sample = createPlayer(source)
  const stage = createR2View(host, labels, tail)
  const update = traffic(stage.scene, source)
  return {
    ...stage,
    draw(time: number, dt: number, data: Friday, highlight: Highlight) {
      const frame = sample(data, time)
      stage.track(update(frame, highlight))
      stage.draw(dt, frame)
      return frame
    },
    hit(frame: Frame, x: number, y: number, touch = false) {
      const index = pick(stage.camera, host, source, frame, x, y, touch)
      if (index === null || !stage.cropped()) return index
      const p = frame.visible.find((v) => v.index === index)?.pose
      return p && Math.max(Math.abs(p.x), Math.abs(p.y)) <= 116 ? index : null
    },
  }
}
