import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { span } from './replay-parts.ts'
import type { Friday } from '../src/friday/replay.ts'

export function loadFridayReplay(files?: Map<string, string>) {
  const data: Friday = JSON.parse(gunzipSync(readFileSync('survey/friday/video.json.gz')).toString())
  if (
    data.version !== 'L5-camera-1' ||
    data.step !== 1 ||
    data.stride !== 12 ||
    data.agents.length !== data.tracks.length
  )
    throw Error('周五回放数据不完整')
  for (const [file, expected] of Object.entries(data.inputs)) {
    const digest = createHash('sha256').update(readFileSync(file)).digest('hex')
    if (digest !== expected) throw Error(file + ' 已变化，请运行 npm run tracks:friday')
  }
  if (!files) return data
  const urls: string[] = []
  for (let from = 0; from < 3600; from += span) {
    // Complete tracks keep heading and interpolation identical on both sides of a seek.
    const chunk: Record<number, string> = {}
    data.agents.forEach((agent, i) => {
      if (agent.start * data.step <= from + span && agent.end * data.step > from) chunk[i] = data.tracks[i]
    })
    const json = JSON.stringify(chunk)
    const hash = createHash('sha256').update(json).digest('hex').slice(0, 16)
    const url = 'assets/replay-friday-' + hash + '.json'
    files.set(url, json)
    urls.push(url)
  }
  return { ...data, tracks: [], stream: { span, urls } }
}
