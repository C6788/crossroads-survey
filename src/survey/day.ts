import { computed, ref, shallowRef } from 'vue'
import type { SundaySurvey } from './types'

const sunday = shallowRef<SundaySurvey>()
export const isSunday = ref(false)
export const loadingSunday = ref(false)
export const sundayError = ref(false)
export const sundayReplay = computed(() => isSunday.value ? sunday.value ?? null : null)

export async function selectSunday() {
  if (loadingSunday.value) return
  loadingSunday.value = true
  sundayError.value = false
  try {
    sunday.value ??= (await import('./sundayData')).readSunday()
    isSunday.value = true
  } catch (error) {
    console.error(error)
    sundayError.value = true
  } finally {
    loadingSunday.value = false
  }
}
