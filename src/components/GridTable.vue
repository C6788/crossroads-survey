<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Download, ChevronLeft, ChevronRight, Play } from 'lucide-vue-next'
import { exportTable, inHour } from '../survey'
type Cell = string | number | null
const props = defineProps<{
  title: string
  head: string[]
  data: Cell[][]
  times?: (number | null)[]
  simulated?: (number | null)[]
  size?: number
}>()
const col = ref(-1),
  asc = ref(1),
  page = ref(1)
const limit = computed(() => props.size || 12)
const sorted = computed(() => {
  const i = col.value
  const list = props.data.map((v, j) => ({ v, t: props.times?.[j], sim: props.simulated?.[j] }))
  if (i < 0) return list
  return list.sort((a, b) => {
    const x = a.v[i],
      y = b.v[i]
    if (x == null || y == null) return x === y ? 0 : x == null ? 1 : -1
    return (
      asc.value *
      (Number.isFinite(+x) && Number.isFinite(+y)
        ? +x - +y
        : typeof x === 'string' && typeof y === 'string' && x.endsWith('%') && y.endsWith('%')
          ? parseFloat(x) - parseFloat(y)
          : String(x).localeCompare(String(y), 'zh', { numeric: true }))
    )
  })
})
const total = computed(() => Math.max(1, Math.ceil(sorted.value.length / limit.value)))
const display = computed(() => sorted.value.slice((page.value - 1) * limit.value, page.value * limit.value))
watch(
  () => props.data,
  () => {
    page.value = 1
  },
)
watch(
  () => props.title,
  () => {
    col.value = -1
  },
)
function sort(i: number) {
  asc.value = col.value === i ? -asc.value : 1
  col.value = i
  page.value = 1
}
</script>
<template>
  <section class="grid">
    <div class="heading">
      <h3>
        {{ title }} <small>共 {{ data.length }} 条</small>
      </h3>
      <button
        class="export"
        :disabled="!data.length"
        @click="exportTable('周五-' + title, [head, ...sorted.map((r) => r.v)])"
      >
        <Download />导出 CSV
      </button>
    </div>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th v-if="times">定位</th>
            <th v-for="(key, i) in head" :key="i">
              <button @click="sort(i)">{{ key }} {{ col === i ? (asc === 1 ? '↑' : '↓') : '↕' }}</button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="({ v, t, sim }, i) in display" :key="i">
            <td v-if="times">
              <RouterLink
                v-if="t != null && inHour(t)"
                :to="{ path: '/', query: { t } }"
                title="在三维路口查看此时刻"
                ><Play /> 回放</RouterLink
              ><span v-else>—</span>
              <RouterLink
                v-if="sim != null && t != null && Math.abs(sim - t) > 0.5"
                style="margin-left: 0.65em"
                :to="{ path: '/', query: { t: sim } }"
                title="查看动画车头实际过线时刻"
                >动画过线</RouterLink
              >
            </td>
            <td v-for="(cell, j) in v" :key="j" :class="{ missing: cell == null }">{{ cell ?? '未记录' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!data.length">没有符合当前筛选条件的记录。</p>
    <div v-if="total > 1" class="pager">
      <button class="icon-btn" aria-label="上一页" :disabled="page === 1" @click="page--">
        <ChevronLeft />
      </button>
      <select v-model.number="page" aria-label="跳到页">
        <option v-for="n in total" :key="n" :value="n">{{ n }}</option>
      </select>
      / {{ total }}
      <button class="icon-btn" aria-label="下一页" :disabled="page === total" @click="page++">
        <ChevronRight />
      </button>
    </div>
  </section>
</template>
<style scoped>
.grid {
  margin-top: 1.25rem;
  min-width: 0;
}
h3 small {
  color: var(--muted);
  font-size: 0.78em;
  font-weight: 400;
  margin-left: 0.4rem;
}
.scroll {
  overflow: auto;
  margin-top: 0.68rem;
  border-radius: 10px;
  border: 1px solid #edf0f1;
}
table {
  border-collapse: collapse;
  width: 100%;
  white-space: nowrap;
  font-size: 0.88rem;
  font-variant-numeric: tabular-nums;
}
th,
td {
  text-align: left;
  padding: 0.76em 1em;
}
th {
  background: #f5f7f8;
  color: #52606b;
  font-weight: 550;
}
td {
  border-top: 1px solid #eff1f1;
}
tr:hover {
  background: #f4fbff;
}
a,
.export {
  color: #117dc3;
  display: inline-flex;
  align-items: center;
  font-size: 0.94em;
  white-space: nowrap;
}
a svg {
  width: 0.95em;
  margin-right: 0.3em;
}
.missing,
p {
  color: #828892;
}
p {
  padding: 1.2rem;
}
.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.64em;
  margin-top: 1em;
  font-size: 0.9em;
}
</style>
