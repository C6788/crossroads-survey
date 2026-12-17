import { computed, ref } from 'vue'
import { survey as friday, type SundaySurvey } from './index'

declare const __SUNDAY__: string
export const isSunday = ref(false)
// Home and analysis share the selected day. Parse Sunday only on first use.
const sunday = computed<SundaySurvey>(() => JSON.parse(__SUNDAY__))
export const homeReplay = computed(() => (isSunday.value ? sunday.value : friday))
export const sundayReplay = computed(() => (isSunday.value ? sunday.value : null))
