<script setup lang="ts">
import type { DocumentationExample } from '../../../../../packages/component-intelligence-workbench/src/shared/services/documentation-feed'
import { useData } from 'vitepress'
import { computed, reactive } from 'vue'

const props = defineProps<{ payload: string }>()
const { lang } = useData()
const english = computed(() => lang.value.startsWith('en'))
const opened = reactive(new Set<string>())
const selected = reactive<Record<string, string>>({})
const examples = computed(() => {
  const bytes = Uint8Array.from(atob(props.payload), char => char.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes)) as DocumentationExample[]
})
const rows = computed(() => examples.value.map(example => ({
  ...example,
  file: example.files.find(file => file.path === selected[example.id]) ?? example.files[0],
})))
const imageTypes = new Map([['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['webp', 'image/webp'], ['gif', 'image/gif']])

function toggle(id: string, event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open)
    opened.add(id)
  else
    opened.delete(id)
}

function imageUrl(file: DocumentationExample['files'][number]) {
  const mime = imageTypes.get(file.path.split('.').at(-1)?.toLowerCase() ?? '')
  return mime && file.encoding === 'base64' ? `data:${mime};base64,${file.content}` : undefined
}

function downloadFile(file: DocumentationExample['files'][number]) {
  const data = file.encoding === 'base64' ? Uint8Array.from(atob(file.content), char => char.charCodeAt(0)) : file.content
  const url = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }))
  const link = document.createElement('a')
  link.href = url
  link.download = file.path.split('/').at(-1) || 'example'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
</script>

<template>
  <div class="workbench-examples">
    <details v-for="example in rows" :key="example.id" @toggle="toggle(example.id, $event)">
      <summary>{{ example.name }} <small>v{{ example.version }}</small></summary>
      <div v-if="opened.has(example.id)" class="example-body">
        <p v-if="example.description">
          {{ example.description }}
        </p>
        <div class="example-toolbar">
          <select v-if="example.files.length > 1" :aria-label="english ? 'Example files' : '示例文件'" :value="example.file.path" @change="selected[example.id] = ($event.target as HTMLSelectElement).value">
            <option v-for="file in example.files" :key="file.path" :value="file.path">
              {{ file.path }}
            </option>
          </select>
          <code v-else>{{ example.file.path }}</code>
          <button type="button" @click="downloadFile(example.file)">
            {{ english ? 'Download file' : '下载文件' }}
          </button>
        </div>
        <pre v-if="example.file.encoding === 'utf8'" tabindex="0"><code>{{ example.file.content }}</code></pre>
        <img v-else-if="imageUrl(example.file)" :src="imageUrl(example.file)" :alt="example.file.path" loading="lazy">
        <p v-else>
          {{ english ? 'Resource available for download.' : '可下载此资源文件。' }}
        </p>
      </div>
    </details>
  </div>
</template>

<style scoped>
.workbench-examples details { margin-block: 8px; border: 1px solid var(--vp-c-divider); border-radius: 7px; }
.workbench-examples summary { padding: 12px 14px; cursor: pointer; font-weight: 600; overflow-wrap: anywhere; }
.workbench-examples small { margin-inline-start: 5px; color: var(--vp-c-text-2); font-weight: 400; }
.example-body { padding: 0 14px 14px; }
.example-body p { margin-block: 0 10px; overflow-wrap: anywhere; }
.example-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.example-toolbar :is(button, select) { min-height: 34px; max-width: 100%; padding: 4px 8px; border: 1px solid var(--vp-c-divider); border-radius: 5px; }
.example-toolbar button { color: var(--vp-c-brand-1); }
.example-body pre { max-height: 350px; margin-block: 9px 0; padding: 12px; overflow: auto; border-radius: 5px; background: var(--vp-c-bg-soft); }
.example-body pre code { padding: 0; color: var(--vp-c-text-1); background: none; }
.example-body img { display: block; max-height: 380px; max-width: 100%; margin-top: 9px; object-fit: contain; }
</style>
