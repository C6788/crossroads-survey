import { segments, windows } from '../survey'
import { locate, nextGreen } from '../survey/motion'
import type { Direction } from '../survey/types'
export const signal = (time: number) => locate(time, windows, segments)
export function waitFor(dir: Direction, time: number) {
  return nextGreen(dir, time, windows, segments)
}
export const lightNames = { green: '绿灯', amber: '黄灯', red: '全红' }
