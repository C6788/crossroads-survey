import type { QueueMinutes } from './analysis'
import type { Friday } from './replay'
import replay from 'virtual:friday-replay'
export const friday: Friday & { queueMinutes: QueueMinutes } = JSON.parse(replay)
