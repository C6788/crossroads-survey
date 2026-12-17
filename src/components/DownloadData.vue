<script setup lang="ts">
import { ref } from 'vue'
import { Download, FileArchive, X } from 'lucide-vue-next'
import archives from '../downloads.json'

const panel = ref<HTMLElement>()

// 离线包只在点击时解码。每块长度是 4 的倍数，可独立解码，避免创建整包的二进制字符串。
function zipBlob(base64: string) {
  const chunks: BlobPart[] = []
  const size = 256 * 1024
  for (let i = 0; i < base64.length; i += size) {
    const raw = atob(base64.slice(i, i + size))
    const bytes = new Uint8Array(raw.length)
    for (let j = 0; j < raw.length; j++) bytes[j] = raw.charCodeAt(j)
    chunks.push(bytes)
  }
  return new Blob(chunks, { type: 'application/zip' })
}

function download({ id, filename }: (typeof archives)[number]) {
  const data = document.getElementById('archive-' + id)?.textContent
  const link = document.createElement('a')
  link.download = filename
  link.href = data
    ? URL.createObjectURL(zipBlob(data))
    : './downloads/' + encodeURIComponent(filename)
  document.body.append(link)
  link.click()
  link.remove()
  if (data) setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

function downloadAll(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  archives.forEach(download)
  if (panel.value) {
    panel.value.style.top = rect.bottom + 10 + 'px'
    panel.value.style.setProperty('--anchor-right', window.innerWidth - rect.right + 'px')
    panel.value.showPopover()
  }
}
</script>

<template>
  <button class="download-data" type="button" aria-label="下载数据" title="下载两份调查数据 ZIP" @click="downloadAll">
    <Download :size="17" /><span>下载数据</span>
  </button>
  <Teleport to="body">
    <aside ref="panel" popover="auto" class="download-panel" aria-label="数据下载">
      <div class="heading">
        <strong role="status">已请求下载两个压缩包</strong>
        <button class="icon-btn" aria-label="关闭下载提示" @click="panel?.hidePopover()"><X /></button>
      </div>
      <p>若只收到一份，可点击下方文件单独下载。</p>
      <button v-for="file in archives" :key="file.id" class="archive" :title="file.filename" @click="download(file)">
        <FileArchive />{{ file.label }}<small>ZIP</small>
      </button>
    </aside>
  </Teleport>
</template>

<style scoped>
.download-panel {
  position: fixed;
  inset: auto;
  right: clamp(12px, var(--anchor-right), 100vw - 342px);
  margin: 0;
  width: min(330px, calc(100vw - 24px));
  max-height: 60vh;
  padding: 12px 16px 16px;
  border: 1px solid var(--edge);
  border-radius: 14px;
  box-shadow: 0 8px 32px #392f1b26;
  color: inherit;
  background: white;
  font-size: 14px;
}
.download-panel p {
  color: var(--muted);
  font-size: 13px;
  line-height: 1.6;
  margin: 4px 0 10px;
}
.archive {
  width: 100%;
  justify-content: flex-start;
  border-radius: 8px;
  color: #086dae;
  background: var(--light);
  padding: 10px;
  margin-top: 6px;
}
.archive:hover { background: #d4edff; }
.archive small { margin-left: auto; }
</style>
