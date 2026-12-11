import { existsSync } from 'node:fs'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import type { Survey } from '../src/survey/types.ts'

const real = existsSync('survey/raw/survey.json')
const input = real ? 'survey/raw/survey.json' : 'survey/example/survey.json'
const [observations, plan] = await Promise.all([
  readFile(input, 'utf8'),
  readFile('survey/phase-plan.json', 'utf8'),
])
const survey: Survey = { ...JSON.parse(observations), ...JSON.parse(plan), example: !real }
if (!Number.isFinite(survey.hourlyCapacity) || survey.hourlyCapacity <= 0) throw Error('请核对小时通行能力。')
if (!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(survey.phaseStart)) throw Error('请核对信号周期起始时刻。')
const approaches = new Set<string>()
for (const p of survey.phases) {
  if (
    !['W', 'E', 'S', 'N'].includes(p.direction) ||
    ![p.green, p.yellow, p.allRed].every((n) => Number.isInteger(n) && n > 0)
  )
    throw Error('请核对相位进口、绿灯、黄灯及全红时长。')
  approaches.add(p.direction)
}
if (approaches.size !== 4 || survey.phases.length !== 4)
  throw Error('四个进口各需一个直行和左转同步放行的相位。')
const seen = new Set()
const periods = new Set()
for (const [i, row] of survey.rows.entries()) {
  const key = row.period + row.direction
  if (
    !/^\d\d:\d\d – \d\d:\d\d$/.test(row.period) ||
    !['N', 'S', 'E', 'W'].includes(row.direction) ||
    seen.has(key) ||
    ![row.volume, row.queue, row.delay].every((n) => Number.isFinite(n) && n >= 0) ||
    !Number.isInteger(row.volume)
  )
    throw Error('请核对记录 ' + (i + 1) + ' 的时段、方向和数值，缺测不能填零。')
  seen.add(key)
  periods.add(row.period)
}
if (periods.size === 0 || periods.size * 4 !== seen.size) throw Error('每个时段应包含四个进口的记录。')
await mkdir('public/data', { recursive: true })
await writeFile('public/data/survey.json', JSON.stringify(survey, null, 2) + '\n')
console.log(input, survey.rows.length, '条分方向记录')
