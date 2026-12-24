<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { createIntersectionRenderer } from './renderer'

const props = defineProps<{
  view: 'classic' | 'r2'
  queueLabel?: string
  description?: string
}>()

const surface = ref<HTMLElement>()
let renderer: ReturnType<typeof createIntersectionRenderer> | undefined

// The parent may keep both views mounted. Allocate WebGL only when a view
// becomes visible. The caller drives the clock and can reuse the same frame.
function initialize(labels?: HTMLElement[], tail?: HTMLElement) {
  if (renderer) return renderer
  const el = surface.value
  if (!el?.clientWidth || !el.clientHeight) throw Error('请在路口视图可见后初始化')
  const common = { labels, tail, queueLabel: props.queueLabel }
  renderer = createIntersectionRenderer(
    el instanceof HTMLCanvasElement
      ? { ...common, view: 'classic', canvas: el }
      : { ...common, view: 'r2', host: el, description: props.description },
  )
  return renderer
}

onBeforeUnmount(() => renderer?.dispose())
defineExpose({ initialize, surface, clearBlur: () => renderer?.clearBlur() })
</script>

<template>
  <component :is="view === 'classic' ? 'canvas' : 'div'" ref="surface" :aria-label="description" />
</template>
