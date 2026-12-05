<script setup lang="ts">
import type { EditorId } from '@moluoxixi/open-in-editor/preferences'
import type { EditorPreferences } from '../../../../shared'
import { ArrowDown, ArrowUp, ExternalLink, X } from '@lucide/vue'
import { defaultEditorOrder, editorIds } from '@moluoxixi/open-in-editor/preferences'
import { ElMessage } from 'element-plus'
import { computed, ref, shallowRef } from 'vue'
import { useResource } from '../../../composables/resource'
import { errorMessage, post, request } from '../../../services/api'
import { editorNames } from '../../../services/editors'
import FilterSelect from '../../FilterSelect.vue'
import StatusPane from '../../StatusPane.vue'

const settings = useResource(signal => request<EditorPreferences>('/editor-settings', { signal }))
const draft = shallowRef<EditorId[]>()
const saving = ref(false)
const error = ref('')
const order = computed(() => draft.value ?? settings.value.value?.order ?? [])
const available = computed(() => editorIds.filter(editor => !order.value.includes(editor)).map(editor => [editor, editorNames[editor]] as const))
const dirty = computed(() => order.value.join() !== settings.value.value?.order.join())

function move(index: number, offset: number) {
  const next = [...order.value]
  const [editor] = next.splice(index, 1)
  next.splice(index + offset, 0, editor)
  draft.value = next
}

function add(editor: EditorId | '') {
  if (editor)
    draft.value = [...order.value, editor]
}

async function save() {
  saving.value = true
  error.value = ''
  const pending = draft.value
  try {
    settings.value.value = await post<EditorPreferences>('/editor-settings', { order: order.value })
    if (draft.value === pending)
      draft.value = undefined
    ElMessage.success('编辑器跳转策略已保存。')
  }
  catch (cause) {
    error.value = errorMessage(cause)
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <section id="editor-settings" class="panel section" aria-labelledby="editor-settings-title">
    <h2 id="editor-settings-title">
      <ExternalLink :size="16" aria-hidden="true" /> 源码跳转
    </h2>
    <StatusPane v-if="settings.error.value" title="无法读取编辑器设置" :message="settings.error.value" error />
    <StatusPane v-else-if="!settings.value.value" title="正在读取编辑器设置" busy />
    <template v-else>
      <p>从源码位置打开文件时，按以下顺序尝试本机编辑器。</p>
      <ol class="line-list editor-order" aria-label="编辑器优先顺序">
        <li v-for="(editor, index) in order" :key="editor">
          <span class="editor-name"><small>{{ index + 1 }}</small>{{ editorNames[editor] }}</span>
          <div class="editor-actions">
            <span class="control-wrap" :title="index === 0 ? '已经是第一顺位。' : undefined"><button type="button" class="icon-button" :disabled="index === 0" :aria-label="`上移 ${editorNames[editor]}`" @click="move(index, -1)"><ArrowUp :size="15" aria-hidden="true" /></button></span>
            <span class="control-wrap" :title="index === order.length - 1 ? '已经是最后一项。' : undefined"><button type="button" class="icon-button" :disabled="index === order.length - 1" :aria-label="`下移 ${editorNames[editor]}`" @click="move(index, 1)"><ArrowDown :size="15" aria-hidden="true" /></button></span>
            <span class="control-wrap" :title="order.length === 1 ? '请至少保留一个编辑器。添加其他编辑器后即可移除。' : undefined"><button type="button" class="icon-button" :disabled="order.length === 1" :aria-label="`移除 ${editorNames[editor]}`" @click="draft = order.filter(item => item !== editor)"><X :size="15" aria-hidden="true" /></button></span>
          </div>
        </li>
      </ol>
      <p v-if="error" class="inline-error" role="alert">
        {{ error }}
      </p>
      <div class="actions editor-settings-actions">
        <FilterSelect v-if="available.length" label="添加编辑器" all="添加编辑器" model-value="" :options="available" @update:model-value="add" />
        <button type="button" class="button" @click="draft = [...defaultEditorOrder]">
          恢复默认顺序
        </button>
        <span class="control-wrap" :title="saving ? '正在保存，请稍候。' : !dirty ? '调整顺序后可以保存。' : undefined"><button type="button" class="button primary" :disabled="saving || !dirty" @click="save">{{ saving ? '正在保存…' : '保存跳转策略' }}</button></span>
      </div>
    </template>
  </section>
</template>

<style scoped>
.editor-order { border: 1px solid var(--line); border-radius: 6px; }
.editor-order li { padding: 4px 8px 4px 12px; }
.editor-name, .editor-actions { display: flex; align-items: center; gap: 4px; }
.editor-name { gap: 10px; overflow-wrap: anywhere; }
.editor-name small { flex: none; color: var(--muted); font-family: var(--mono); }
.editor-actions .icon-button { min-width: 29px; min-height: 30px; }
.editor-settings-actions .ci-filter-select { --filter-width: 120px; }
</style>
