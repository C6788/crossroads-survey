import { computed, ref } from 'vue'
import { survey as friday, type SundaySurvey } from './index'

declare const __SUNDAY__: string
export const isSunday = ref(false)
// Keep the Friday data/analysis views independent and parse the second replay only on first use.
const sunday = computed<SundaySurvey>(() => JSON.parse(__SUNDAY__))
export const homeReplay = computed(() => (isSunday.value ? sunday.value : friday))
export const sundayReplay = computed(() => (isSunday.value ? sunday.value : null))
