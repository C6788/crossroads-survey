import { computed, ref, shallowReactive, type ComputedRef } from 'vue'
import { tripSnapshots } from './motion'
import type { SundaySurvey } from './types'
import type { Friday } from '../friday/replay'
type Playback = SundaySurvey | Friday

export function createBuffer(source: ComputedRef<Playback>) {
  const cache = shallowReactive(new Map<string, Playback>())
  const buffered = computed(() => source.value.stream?.urls.map(url => cache.has(url)))
  const waiting = ref(!!source.value.stream)
  const failed = ref(false)
  let target = ''
  let request: AbortController | undefined
  let loading = ''
  let attempts = 0
  let retryAt = 0
  let blocked = ''

  function cancel() {
    request?.abort()
    request = undefined
    loading = ''
    target = ''
    blocked = ''
    retry()
  }

  function retry() {
    failed.value = false
    attempts = retryAt = 0
  }

  async function load(url: string, data: Playback) {
    const controller = new AbortController()
    request = controller
    loading = url
    const timer = setTimeout(() => controller.abort(), 20000)
    try {
      const response = await fetch(url, { signal: controller.signal })
      if (!response.ok) throw new Error(String(response.status))
      const part = await response.json()
      if (request !== controller) return
      if ('agents' in data) {
        const tracks = Object.assign([] as string[], part)
        const stream = data.stream!
        const start = stream.urls.indexOf(url) * stream.span
        data.agents.forEach((agent, i) => {
          if (agent.start * data.step <= start + stream.span && agent.end * data.step > start &&
              typeof tracks[i] !== 'string') throw new Error('周五轨迹丢失')
        })
        cache.set(url, { ...data, tracks })
      } else {
        const { trips, people } = part
        if (!Array.isArray(trips) || !Array.isArray(people)) throw new Error('无效的回放数据')
        cache.set(url, { ...data, trips, people, snapshots: tripSnapshots(trips, 3600) })
      }
      retry()
    } catch {
      if (request !== controller) return
      if (target !== url) blocked = url
      else if (++attempts >= 3) failed.value = true
      else retryAt = performance.now() + attempts * 700
    } finally {
      clearTimeout(timer)
      if (request === controller) {
        loading = ''
        request = undefined
      }
    }
  }

  // Called by the playback clock. Only the selected interval may advance it.
  function at(t: number, speed: number) {
    const data = source.value
    const stream = data.stream
    if (!stream) return data
    const { urls, span } = stream
    const index = Math.min(urls.length - 1, Math.floor(t / span))
    const url = urls[index]
    if (target !== url) {
      if (loading !== url) cancel()
      target = url
      blocked = ''
      retry()
    }
    const current = cache.get(url)
    waiting.value = !current
    if (!current) {
      if (!loading && !failed.value && performance.now() >= retryAt) void load(url, data)
      return
    }
    if (!loading) {
      // Five minutes at normal speed, growing to twenty at maximum speed.
      const end = Math.floor((t + Math.min(1200, 300 + (speed - 1) * 25)) / span)
      for (let i = index + 1; i <= end && i < urls.length; i++) {
        const path = urls[i]
        if (cache.has(path)) continue
        if (path !== blocked) void load(path, data)
        break
      }
    }
    return current
  }

  return { at, buffered, waiting, failed, cancel, retry }
}
