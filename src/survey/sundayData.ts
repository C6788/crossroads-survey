import type { SundaySurvey } from './types'

declare const __SUNDAY__: string
export function readSunday(): SundaySurvey {
  return JSON.parse(__SUNDAY__)
}
