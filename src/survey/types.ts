export type Direction = 'E' | 'S' | 'W' | 'N'
export const bearings: Direction[] = ['N', 'E', 'S', 'W']
export const directions: Direction[] = ['E', 'S', 'W', 'N']
export const order: Direction[] = ['W', 'E', 'S', 'N']
export const moves = ['直行', '左转', '右转', '掉头'] as const
export type Turn = (typeof moves)[number]
export const names = { E: '东进口', W: '西进口', S: '南进口', N: '北进口' }
export const classes = ['小客车', '货车', '面包/小货', '公交车', '摩托车/电动车', '三轮车', '带篷三轮']
export const lengths = {
  car: 4.05,
  van: 5.2,
  bus: 8.3,
  dump: 7.8,
  boxTruck: 11.2,
  semi: 15.6,
  trike: 3.15,
  bike: 1.95,
  covered: 3.15,
}
export type Body = keyof typeof lengths
export interface Phase {
  direction: Direction
  green: number
  yellow: number
  allRed: number
}
export interface Segment {
  plan: number
  shift: number
  from: number
  until: number
  cycle: number
  offset: number
  phases: Phase[]
}
export interface Window extends Phase {
  start: number
  end: number
  segment: number
}
export interface Observation {
  id: string
  dir: Direction
  time: number
  cls: string
  status: string
  turn: Turn | null
  out: Direction | null
  travel: number | null
  delay: number | null
  speed: number | null
  up: number | null
  x: number
  y: number
}
export interface Queue {
  dir: Direction
  index: number
  time: number | null
  aligned: number | null
  max: number
  values: (number | null)[]
  source: string
}
export interface Sample {
  dir: Direction
  id: string
  time: number | null
  cls: string
  turn: Turn
  travel: number
  delay: number
  speed: number
  source: string
}
export interface Trip {
  id: string
  dir: Direction
  turn: Turn
  body: Body
  lane: number
  paint: number
  target: number
  cross: number
  duration: number
  start: number
  end: number
  points: number[]
  simTravel: number
}
export type Raw = Record<string, string>
export interface PedTrip {
  start: number
  end: number
  paint: number
  points: number[]
  actions: { start: number; action: import('../scene/campus.ts').Activity }[]
}
export interface YieldEvent {
  id: string
  dir: Direction
  start: number
  end: number
  walkers: number[]
}
export interface Survey {
  stream?: {
    span: number
    urls: string[]
    stops?: { dir: Direction; cross: number; seconds: number }[]
    queues?: Record<string, number[]>
  }
  people: PedTrip[]
  yields: YieldEvent[]
  date: string
  cut: number
  crossings: Observation[]
  rows: Observation[]
  extra: Observation[]
  manual: Sample[]
  queues: Queue[]
  combined: Raw[]
  video: Raw[]
  speeds: Raw[]
  segments: Segment[]
  windows: Window[]
  trips: Trip[]
  snapshots: number[][]
  raw: Record<string, string>
}
export function clock(sec: number) {
  const n = 17 * 3600 + Math.floor(sec)
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':')
}
export function preciseClock(sec: number) {
  return clock(sec) + '.' + String(Math.round((sec - Math.floor(sec)) * 100)).padStart(2, '0')
}
export const inHour = (n: number | null): n is number => n !== null && n >= 0 && n < 3600
export function percentile(data: number[], q: number) {
  const a = [...data].sort((x, y) => x - y),
    i = (a.length - 1) * q
  return a.length ? a[Math.floor(i)] + (a[Math.ceil(i)] - a[Math.floor(i)]) * (i % 1) : NaN
}
export const mean = (a: number[]) => (a.length ? a.reduce((s, n) => s + n, 0) / a.length : NaN)
export const round = (x: number) => Math.round(x * 100) / 100

export interface SundaySurvey extends Survey {
  blocks: { name: string; from: number; until: number }[]
  estimated: Observation[]
}
