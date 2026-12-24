import type * as T from 'three'
import type { Direction } from '../survey/types'
export function createSceneRenderer(options: {
  viewport: HTMLElement
  sceneHost: HTMLElement
  embeddedModel: string[]
  initialView: string
}): {
  scene: T.Scene
  camera: T.OrthographicCamera
  renderer: T.WebGLRenderer
  canvas: HTMLCanvasElement
  cam: { tx: number; tz: number; yaw: number; tilt: number; span: number }
  resize(): void
  updateCamera(): void
  renderFrame(): void
  dispose(): void
  updateSignals(info: { lit: Record<Direction, 'green' | 'yellow' | 'red'> }): void
}
