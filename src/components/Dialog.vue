<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { X } from 'lucide-vue-next'
defineProps<{ title: string }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
onMounted(() => dialog.value?.showModal())
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="modal-title"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
  >
    <div class="modal-inner">
      <div class="heading">
        <h2 id="modal-title">{{ title }}</h2>
        <button class="icon-btn" aria-label="关闭" @click="emit('close')"><X /></button>
      </div>
      <slot />
    </div>
  </dialog>
</template>
