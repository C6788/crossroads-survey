import type * as T from 'three'
import type { PedTrip } from '../survey/types'
import { pedestrian } from './models'

const shirts = ['#f6b13b', '#c94733', '#f3eee2', '#3882ae', '#389675', '#6560a4', '#de7552']

export function createWalkers(scene: T.Scene) {
  const pool = shirts.map(() => [] as ReturnType<typeof pedestrian>[])
  const cache = new WeakMap<PedTrip[], PedTrip[][]>()
  return (time: number, people: PedTrip[]) => {
    let snapshots = cache.get(people)
    if (!snapshots) {
      snapshots = Array.from({ length: 361 }, (_, k) =>
        people.filter((p) => p.start < k * 10 + 10 && p.end >= k * 10),
      )
      cache.set(people, snapshots)
    }
    const used = shirts.map(() => 0)
    for (const trip of snapshots[Math.floor(time / 10)] ?? []) {
      if (time < trip.start || time >= trip.end) continue
      const { points: p, paint } = trip
      const i = used[paint]++
      if (!pool[paint][i]) {
        const model = pedestrian(shirts[paint])
        model.person.name = 'pedestrian'
        scene.add(model.person)
        pool[paint].push(model)
      }
      const { person, stride, activity } = pool[paint][i]
      person.visible = true
      let j = 0
      while (j + 8 < p.length && p[j + 4] <= time) j += 4
      const f = (time - p[j]) / (p[j + 4] - p[j])
      const dx = p[j + 5] - p[j + 1],
        dz = p[j + 6] - p[j + 2]
      person.position.set(p[j + 1] + f * dx, 0, p[j + 2] + f * dz)
      const idle = p[j + 3] === p[j + 7]
      const k = idle && j + 8 < p.length ? j + 4 : idle && j > 0 ? j - 4 : j
      person.rotation.y = Math.atan2(p[k + 5] - p[k + 1], p[k + 6] - p[k + 2])
      stride(idle ? 0 : p[j + 3] + f * (p[j + 7] - p[j + 3]))
      for (const a of trip.actions)
        if (time >= a.start && time < a.start + a.action.seconds) activity(a.action, time - a.start)
    }
    pool.forEach((list, i) => {
      for (let j = used[i]; j < list.length; j++) list[j].person.visible = false
    })
  }
}
