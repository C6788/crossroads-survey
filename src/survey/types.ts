export type Direction = 'E' | 'S' | 'W' | 'N'
export interface Phase {
  direction: Direction
  green: number
  yellow: number
  allRed: number
}
export interface Observation {
  period: string
  direction: Direction
  volume: number
  queue: number
  delay: number
}
export interface Survey {
  example: boolean
  hourlyCapacity: number
  phaseStart: string
  phases: Phase[]
  rows: Observation[]
}
