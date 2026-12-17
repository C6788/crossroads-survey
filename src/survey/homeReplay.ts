import { computed } from 'vue'
import { survey as friday } from './index'
import { isSunday, sundayReplay } from './day'

export { isSunday, sundayReplay }
export const homeReplay = computed(() => sundayReplay.value ?? friday)
