import { createHash } from 'node:crypto'
import { activeAt, queueAt, stoppedSeconds } from '../src/survey/motion.ts'
import { directions, round, type Survey } from '../src/survey/types.ts'

export const span = 120

export function splitReplay(source: Survey, files: Map<string, string>) {
  const { trips, people } = source
  const urls: string[] = []
  for (let from = 0; from < 3600; from += span) {
    // Keep entire paths for every actor crossing the interval, including 18:00.
    const overlaps = (p: { start: number; end: number }) =>
      p.end >= from && (p.start < from + span || (from + span === 3600 && p.start === 3600))
    const json = JSON.stringify({ trips: trips.filter(overlaps), people: people.filter(overlaps) })
    const hash = createHash('sha256').update(json).digest('hex').slice(0, 16)
    const path = 'assets/replay-' + hash + '.json'
    files.set(path, json)
    urls.push(path)
  }
  const stream: NonNullable<Survey['stream']> = { span, urls }
  if ('estimated' in source) {
    stream.stops = trips.map(t => ({ dir: t.dir, cross: t.cross, seconds: stoppedSeconds(t) }))
    stream.queues = Object.fromEntries(directions.map(d => [d, Array(60).fill(0)]))
    for (let t = 0; t < 3600; t++) {
      for (const q of queueAt(activeAt(source, t), t)) {
        const series = stream.queues[q.dir], i = Math.floor(t / 60)
        series[i] = Math.max(series[i], round(q.m))
      }
    }
  }
  // Original CSVs remain in the offline file. Only Sunday exposes individual CSV downloads online.
  return { ...source, stream, trips: [], people: [], snapshots: [], crossings: [],
    raw: 'estimated' in source ? source.raw : {} }
}
