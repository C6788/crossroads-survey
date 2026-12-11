<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { bearings } from '../survey'
import type { Phase } from '../survey/types'
const props = defineProps<{ phase: Phase }>()
const diagram = ref<HTMLCanvasElement>()
onMounted(() => {
  const c = diagram.value!.getContext('2d')!
  c.translate(180, 100)
  c.scale(1, 0.57)
  c.rotate(Math.PI / 4)
  for (let i = 0; i < 4; i++) {
    c.rotate(Math.PI / 2)
    c.fillStyle = '#b4b6b3'
    c.fillRect(-145, -54, 146, 108)
    c.fillStyle = '#686d73'
    c.fillRect(-143, -47, 144, 94)
  }
  for (let i = 0; i < 4; i++) {
    c.fillStyle = '#ffcd57'
    c.fillRect(-143, -2, 80, 4)
    c.fillStyle = 'white'
    for (let x = -138; x < -70; x += 18) {
      c.fillRect(x, -25, 10, 2)
      c.fillRect(x, 23, 10, 2)
    }
    for (let y = -43; y < 44; y += 8) c.fillRect(-63, y, 14, 4)
    if (props.phase.direction === bearings[i]) {
      c.strokeStyle = '#50e887'
      c.fillStyle = '#50e887'
      c.lineWidth = 10
      c.lineCap = 'round'
      c.stroke(new Path2D('M-118 12H-37 Q12 12 12 -37 V-107 M-118 36H101'))
      c.fill(new Path2D('M-3 -105L12 -130L27 -105Z M99 21L124 36L99 51Z'))
    } else {
      c.fillStyle = '#ff6863'
      c.fillRect(-81, 4, 10, 39)
    }
    c.rotate(Math.PI / 2)
  }
})
</script>
<template><canvas ref="diagram" width="360" height="200" aria-hidden="true"></canvas></template>
<style scoped>
canvas {
  width: 100%;
  display: block;
  filter: drop-shadow(0 3px 1px #544f4533);
}
</style>
