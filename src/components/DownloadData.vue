<script setup lang="ts">
import { ref } from 'vue'
import { Download, FileArchive, X } from 'lucide-vue-next'
import { archives, release, tag } from '../downloads.json'

const panel = ref<HTMLElement>()
const local = location.protocol === 'file:'
const base = local ? './下载数据/' : `${release}/download/${tag}/`

function positionPanel(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  panel.value?.style.setProperty('--anchor-top', rect.bottom + 10 + 'px')
  panel.value?.style.setProperty('--anchor-right', window.innerWidth - rect.right + 'px')
}
</script>

<template>
  <button class="download-data" type="button" popovertarget="friday-downloads" @click="positionPanel">
    <Download :size="17" /><span>下载数据</span>
  </button>
  <Teleport to="body">
    <aside id="friday-downloads" ref="panel" popover="auto" class="download-panel" aria-label="数据下载">
      <div class="heading">
        <strong>周五路口三维复现数据</strong>
        <button class="icon-btn" type="button" aria-label="关闭数据下载" @click="panel?.hidePopover()"><X /></button>
      </div>
      <p>两版均按相机时间统计，附字段说明。17:49:16 至 17:50:51 缺测约 95 秒。</p>
      <a v-for="file in archives" :key="file.filename" class="archive"
         :href="base + file.filename" :download="file.filename">
        <FileArchive :size="22" aria-hidden="true" />
        <span>
          <b>{{ file.label }}</b>
          <small>ZIP · {{ (file.bytes / 1e6).toFixed(1) }} MB</small>
          <span class="description">{{ file.description }}</span>
        </span>
        <Download :size="18" aria-hidden="true" />
      </a>
      <p v-if="local" class="local-note">
        离线下载使用网页旁的「下载数据」文件夹。若缺少文件，可
        <a :href="`${release}/tag/${tag}`" target="_blank" rel="noopener">前往 GitHub 下载</a>。
      </p>
    </aside>
  </Teleport>
</template>

<style scoped>
.download-panel {
  position: fixed;
  inset: auto;
  top: min(var(--anchor-top), max(12px, 100dvh - 340px));
  right: clamp(12px, var(--anchor-right), 100vw - 396px);
  margin: 0;
  width: min(384px, calc(100vw - 24px));
  max-height: calc(100dvh - 24px);
  overflow: auto;
  padding: 12px 16px 16px;
  border: 1px solid var(--edge);
  border-radius: 14px;
  box-shadow: 0 8px 32px #392f1b26;
  color: inherit;
  background: white;
  font-size: 14px;
}
.heading strong { font-size: 16px; }
.download-panel p, .description {
  color: var(--muted);
  font-size: 13px;
  line-height: 1.55;
}
.download-panel p { margin: 2px 0 12px; }
.archive {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 10px;
  align-items: center;
  border-radius: 10px;
  color: #086dae;
  background: var(--light);
  padding: 12px;
  margin-top: 8px;
}
.archive:hover, .archive:focus-visible { background: #d4edff; }
.archive b { font-size: 15px; }
.archive small { margin-left: 10px; white-space: nowrap; }
.description { display: block; margin-top: 3px; }
.download-panel .local-note { margin: 12px 0 0; }
.local-note a { color: #086dae; text-decoration: underline; }
</style>
