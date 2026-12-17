import { computed } from 'vue'
import { directions, intervals, round, summarize } from './index'
import { homeReplay, sundayReplay } from './homeReplay'
import { activeAt, queueAt } from './motion'

export const analysis = computed(() => {
  const { rows: original, queues, video, manual } = homeReplay.value
  // Only reclassify for analysis. Preserve the source records and replay.
  const rows = original.map(r => r.turn === '掉头' ? { ...r, turn: null } : r)
  const sunday = sundayReplay.value
  const minutes = intervals(rows, 1).map(bin => {
    const seconds = sunday ? sunday.blocks.reduce((n, b) =>
      n + Math.max(0, Math.min(bin.end, b.until) - Math.max(bin.start, b.from)), 0) : 60
    return { ...bin, seconds }
  })
  const byDir = directions.map(dir => ({
    dir, ...summarize(rows.filter(r => r.dir === dir)),
  }))
  // Keep the observed Friday cycles separate from Sunday replay minute maxima.
  const queueLabels = sunday ? minutes.map(m => m.label)
    : Array.from({length: Math.max(...queues.map(q => q.index))}, (_, i) => String(i + 1))
  const lengths = new Map(directions.map(dir => [dir, queueLabels.map((_, i) =>
    sunday ? 0 : queues.find(q => q.dir === dir && q.index === i + 1)?.max ?? null
  )]))
  if (sunday?.stream?.queues) {
    for (const d of directions) lengths.set(d, sunday.stream.queues[d])
  } else if (sunday) {
    for (let t = 0; t < 3600; t++) {
      const minute = Math.floor(t / 60)
      for (const q of queueAt(activeAt(sunday, t), t)) {
        const series = lengths.get(q.dir)!
        series[minute] = Math.max(series[minute] ?? 0, round(q.m))
      }
    }
  }
  const maxima = byDir.map(g => Math.max(...lengths.get(g.dir)!.map(v => v ?? 0)))
  return {
    rows, video, manual, minutes, byDir, queueLabels, lengths,
    longest: Math.max(...maxima),
    totals: summarize(rows),
    peak: sunday ? null : Math.max(...intervals(rows, 15).map(b => b.n)),
  }
})
