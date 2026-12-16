import {
  directions,
  mean,
  round,
  clock,
  percentile,
  classes,
  moves,
  type Observation,
  type Survey,
} from './types'
export * from './types'
declare const __SURVEY__: string
export const survey: Survey = JSON.parse(__SURVEY__)
export const { rows, manual, queues, segments, windows } = survey
export const num = (n: number) => n.toLocaleString('en-US')
export const fmt = (v: number | null | undefined, d = 2) =>
  v == null || !Number.isFinite(v) ? '未记录' : v.toFixed(d)
export const percent = (n: number, total: number) => (total ? ((100 * n) / total).toFixed(2) + '%' : '未记录')
export const arm = (d: string) => 'arm' + (directions.findIndex((x) => x === d) + 1)
export function summarize(data: Observation[]) {
  const timed = data.filter((r) => r.travel != null)
  const travel = mean(timed.map((r) => r.travel!))
  const speeds = timed.map((r) => r.speed!)
  const known = data.filter((r) => r.turn !== null).length
  return {
    volume: data.length,
    known,
    coverage: percent(known, data.length),
    n: timed.length,
    travel,
    speed: 180 / travel,
    delay: mean(timed.map((r) => r.delay!)),
    avg: mean(speeds),
    median: percentile(speeds, 0.5),
    min: Math.min(...speeds),
    max: Math.max(...speeds),
    classes: classes.map((c) => data.filter((r) => r.cls === c).length),
    turns: [...moves, null].map((t) => data.filter((r) => r.turn === t).length),
  }
}
export function intervals(data: Observation[], minutes: number, from = 0, until = 3600) {
  const span = 60 * minutes
  return Array.from({ length: Math.ceil((until - from) / span) }, (_, i) => {
    const start = from + i * span,
      end = Math.min(until, start + span)
    const group = data.filter((v) => v.time >= start && v.time < end)
    return {
      start,
      end,
      label: clock(start).slice(0, 5),
      n: group.length,
      dirs: directions.map((d) => group.filter((r) => r.dir === d).length),
    }
  })
}
export const totals = summarize(rows)
export const byDir = directions.map((dir) => ({ dir, ...summarize(rows.filter((r) => r.dir === dir)) }))
export const peak = intervals(rows, 15).reduce((a, b) => (a.n >= b.n ? a : b))
export const phf = round(rows.length / (4 * peak.n))
export const longest = queues.reduce((a, b) => (a.max > b.max ? a : b))
export function download(name: string, body: string) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', body], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}
export function exportTable(name: string, data: (string | number | null)[][]) {
  download(
    name,
    data
      .map((row) => row.map((cell) => '"' + String(cell ?? '未记录').replaceAll('"', '""') + '"').join(','))
      .join('\r\n'),
  )
}
