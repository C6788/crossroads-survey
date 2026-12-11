import type { Direction, Observation, Survey } from './types'
declare const __SURVEY__: Survey
export const survey = __SURVEY__
export const { rows } = survey
export const phases = survey.phases.map((p) => ({ ...p, seconds: p.green + p.yellow + p.allRed }))
export const bearings: Direction[] = ['N', 'E', 'S', 'W']
export const directions: Direction[] = ['E', 'W', 'S', 'N']
export const names = { E: '东进口', W: '西进口', S: '南进口', N: '北进口' }
export const numerals = ['一', '二', '三', '四']
export const phaseName = (i: number) => '相位' + numerals[i]
const routes = { W: '西→东', E: '东→西', S: '南→北', N: '北→南' }
export const phaseLabel = (i: number) => routes[phases[i].direction]
export const phaseIndex = (dir: Direction) => phases.findIndex((p) => p.direction === dir)
export const cycle = phases.reduce((s, p) => s + p.seconds, 0)
export const starts = phases.map((_, i) => phases.slice(0, i).reduce((s, p) => s + p.seconds, 0))
const startSeconds = survey.phaseStart.split(':').reduce((s, part) => s * 60 + Number(part), 0)
export function observationTime(offset: number) {
  const total = startSeconds + Math.floor(offset)
  return [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}
export function summary(data: Observation[]) {
  const volume = data.reduce((s, r) => s + r.volume, 0)
  const delay = data.reduce((s, r) => s + r.delay * r.volume, 0) / (volume || 1)
  const queue = Math.max(...data.map((r) => r.queue))
  return { volume, delay, queue }
}
export const totals = summary(rows)
export const byDirection = directions.map((dir) => ({
  dir,
  ...summary(rows.filter((r) => r.direction === dir)),
}))
export const byTime = [...new Set(rows.map((r) => r.period))].map((period) => ({
  period,
  ...summary(rows.filter((r) => r.period === period)),
}))
export const peak = byTime.reduce((a, b) => (a.volume >= b.volume ? a : b))
export const saturation = peak.volume / survey.hourlyCapacity
export const longest = byDirection.reduce((a, b) => (a.queue >= b.queue ? a : b))
export const slowest = byDirection.reduce((a, b) => (a.delay >= b.delay ? a : b))
export const num = (n: number) => n.toLocaleString('en-US')
export function flowStatus(row: Observation) {
  return row.delay >= 45 ? '拥堵' : row.delay >= 38 ? '缓行' : '正常'
}
export function exportRows(data: Observation[]) {
  const sheet = [
    [
      '观测时段',
      '进口方向',
      '信号相位',
      '最大排队长度(m)',
      '平均延误(s)',
      '车流量(辆/h)',
      '状态',
      '数据类型',
    ],
    ...data.map((r) => [
      r.period,
      names[r.direction],
      phaseName(phaseIndex(r.direction)),
      r.queue.toFixed(1),
      r.delay.toFixed(1),
      r.volume,
      flowStatus(r),
      survey.example ? '示例数据' : '调查数据',
    ]),
  ]
  const csv = sheet.map((row) => row.join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download =
    '十字路口交通调查-' +
    (survey.example ? '示例-' : '') +
    (data.length === rows.length ? '全部方向' : names[data[0].direction]) +
    '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}
