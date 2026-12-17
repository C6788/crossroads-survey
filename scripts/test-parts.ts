import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { splitReplay, span } from './replay-parts.ts'
import { activeAt, queueAt, stoppedSeconds, tripSnapshots } from '../src/survey/motion.ts'
import { round, type Survey } from '../src/survey/types.ts'

for (const name of ['survey', 'sunday']) {
  const original: Survey = JSON.parse(readFileSync('public/data/' + name + '.json', 'utf8'))
  const files = new Map<string, string>()
  const { stream } = splitReplay(original, files)
  assert.equal(stream.urls.length, 3600 / span)
  const queues: Record<string, number[]> = {}
  for (const [i, url] of stream.urls.entries()) {
    const part: Survey = JSON.parse(files.get(url)!)
    part.snapshots = tripSnapshots(part.trips, 3600)
    const from = i * span, to = from + span
    // Check the complete original paths and their order, including straddlers.
    const overlaps = (p: { start: number; end: number }) => p.end >= from && (to === 3600 ? p.start <= to : p.start < to)
    assert.deepEqual(part.trips, original.trips.filter(overlaps))
    assert.deepEqual(part.people, original.people.filter(overlaps))
    for (let t = from; t < to || t === 3600; t++) {
      const actual = activeAt(part, t)
      assert.deepEqual(actual.map(x => x.id), activeAt(original, t).map(x => x.id))
      if (stream.queues && t < 3600) for (const q of queueAt(actual, t)) {
        const row = queues[q.dir] ??= Array(60).fill(0)
        const m = Math.floor(t / 60)
        row[m] = Math.max(row[m], round(q.m))
      }
    }
  }
  if (name === 'sunday') {
    assert.deepEqual(stream.queues, queues)
    assert.deepEqual(stream.stops?.map(v => v.seconds), original.trips.map(stoppedSeconds))
  }
  console.log(name, '30 段回放轨迹、跨段顺序和逐秒车辆核验通过')
}
