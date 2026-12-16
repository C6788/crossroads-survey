import { locate, nextGreen } from '../survey/motion'
import type { Direction, Survey } from '../survey/types'
export const signal = ({ windows, segments }: Survey, time: number) => locate(time, windows, segments)
export function waitFor({ windows, segments }: Survey, dir: Direction, time: number) {
  return nextGreen(dir, time, windows, segments)
}
export const lightNames = { green: '绿灯', amber: '黄灯', red: '全红' }
