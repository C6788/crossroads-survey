import { computed } from 'vue'
import { classes, directions, intervals, round, summarize, arm } from './index'
import { sundayReplay } from './day'
import { activeAt, queueAt } from './motion'
import { friday } from '../friday/source'
import { cameraAnalysis } from '../friday/analysis'

const camera = computed(() => cameraAnalysis(friday))

export const analysis = computed(() => {
  const sunday = sundayReplay.value
  if (!sunday) return camera.value

  // Sunday retains its original direction categories and full-clip LOS.
  const rows = sunday.rows.map(r => r.turn === '掉头' ? { ...r, turn: null } : r)
  const minutes = intervals(rows, 1).map(bin => {
    const seconds = sunday.blocks.reduce((n, b) =>
      n + Math.max(0, Math.min(bin.end, b.until) - Math.max(bin.start, b.from)), 0)
    return { ...bin, seconds }
  })
  const byDir = directions.map(dir => ({
    dir, ...summarize(rows.filter(r => r.dir === dir)),
    los: sunday.video.find(r => r.approach === arm(dir))!.LOS,
  }))
  const lengths = new Map(directions.map(dir => [dir, new Array<number>(60).fill(0)]))
  if (sunday.stream?.queues) {
    for (const d of directions) lengths.set(d, sunday.stream.queues[d])
  } else {
    for (let t = 0; t < 3600; t++) {
      const minute = Math.floor(t / 60)
      for (const q of queueAt(activeAt(sunday, t), t)) {
        const series = lengths.get(q.dir)!
        series[minute] = Math.max(series[minute], round(q.m))
      }
    }
  }
  return {
    camera: false as const,
    rows, minutes, byDir, lengths, classNames: classes,
    longest: Math.max(...Array.from(lengths.values()).flat()),
    totals: summarize(rows),
    peak: null,
  }
})
