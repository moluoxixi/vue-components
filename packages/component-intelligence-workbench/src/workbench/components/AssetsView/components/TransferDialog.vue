<script setup lang="ts">
import type { ComponentPage, ImportPreview, ImportStrategy, TransferInput } from '../../../../shared'
import { ElDialog, ElMessage } from 'element-plus'
import { ref, shallowRef, watch } from 'vue'
import { useResource } from '../../../composables/resource'
import { useWorkbench } from '../../../composables/workbench'
import { errorMessage, params, post } from '../../../services/api'
import { readTransferFiles } from '../../../services/transfer'
import 'element-plus/es/components/dialog/style/css'
import 'element-plus/es/components/overlay/style/css'

const opened = defineModel<boolean>({ required: true })
const { prefix, query, indexed, update } = useWorkbench()
const pending = ref(false)
const error = ref('')
const input = shallowRef<TransferInput>()
const preview = shallowRef<ImportPreview>()
const strategy = ref<ImportStrategy>('skip')
const confirmation = ref(false)
const associations = ref<Record<string, string[]>>({})
const search = ref('')
const components = useResource(signal => opened.value && indexed.value ? query<ComponentPage>(`components?${params({ q: search.value, limit: 100 })}`, signal) : undefined)
watch(opened, (value) => {
  if (!value) {
    input.value = undefined
    preview.value = undefined
    confirmation.value = false
    strategy.value = 'skip'
    error.value = ''
  }
})
async function choose(event: Event, asSource = false) {
  const element = event.target as HTMLInputElement
  const files = [...(element.files ?? [])]
  element.value = ''
  if (!files.length)
    return
  pending.value = true
  error.value = ''
  preview.value = undefined
  associations.value = {}
  try {
    const data = await readTransferFiles(files)
    if (asSource && data.format !== 'source')
      throw new Error('请选择源码目录，或选择 Vue、TSX、JSX、TypeScript 及静态资源文件。')
    input.value = data
    preview.value = await post<ImportPreview>(`${prefix.value}/assets/preview`, { input: data })
  }
  catch (cause) {
    error.value = errorMessage(cause)
  }
  finally {
    pending.value = false
  }
}
async function commit() {
  if (!preview.value || !input.value || (strategy.value === 'overwrite' && !confirmation.value))
    return
  pending.value = true
  error.value = ''
  try {
    const result = await post<{ added: number, versioned: number, overwritten: number, skipped: number }>(`${prefix.value}/assets/import`, { input: input.value, fingerprint: preview.value.fingerprint, strategy: strategy.value, associations: associations.value })
    update()
    ElMessage.success(`导入完成。新增 ${result.added}，新版本 ${result.versioned}，覆盖 ${result.overwritten}，跳过 ${result.skipped}。`)
    opened.value = false
  }
  catch (cause) {
    error.value = errorMessage(cause)
  }
  finally {
    pending.value = false
  }
}
</script>

<template>
  <ElDialog v-model="opened" title="导入示例" width="min(720px, 94vw)" :close-on-click-modal="false">
    <div class="section transfer-dialog">
      <p>支持 Component Intelligence JSON、ZIP、单个源码文件和多文件源码目录。导入只读取数据与源码。</p>
      <div class="input-grid">
        <label>选择示例包或源码<input type="file" multiple aria-label="导入示例文件" @change="choose($event)"></label><label>选择源码目录<input type="file" webkitdirectory multiple aria-label="导入源码目录" @change="choose($event, true)"></label>
      </div>
      <p v-if="pending" role="status">
        正在处理文件…
      </p>
      <p v-if="error" class="inline-error" role="alert">
        {{ error }}
      </p>
      <template v-if="preview">
        <h3>导入预检</h3>
        <div class="chips">
          <span class="chip">{{ preview.files }} 个文件</span><span class="chip">{{ preview.examples }} 条示例</span><span class="chip">{{ preview.added }} 新增</span><span class="chip">{{ preview.duplicates }} 重复</span><span class="chip">{{ preview.conflicts }} 冲突</span>
        </div>
        <p v-if="preview.unknown.length" class="inline-error">
          识别不到 {{ preview.unknown.length }} 个附加条目。{{ preview.unknown.slice(0, 5).join('、') }}
        </p>
        <div class="transfer-entries">
          <details v-for="(item, index) in preview.items" :key="index" class="definition-row">
            <summary>{{ item.name }} · {{ { new: '新增', conflict: '冲突', duplicate: '重复' }[item.status] }}<span v-if="item.missing.length"> · 缺失 {{ item.missing.length }} 个组件</span><span v-else-if="item.unidentified"> · 待关联</span></summary>
            <p v-if="item.missing.length">
              缺失组件 ID：<code>{{ item.missing.join('、') }}</code>
            </p>
            <p v-if="item.componentIds.length && !item.missing.length">
              <code>{{ item.componentIds.join('、') }}</code>
            </p>
            <label v-if="indexed">查找关联组件<input v-model="search" type="search" placeholder="按组件名称搜索"></label>
            <label v-if="indexed">指定导入后的关联组件<select v-model="associations[index]" multiple size="4"><option v-for="component in components.value.value?.items" :key="component.id" :value="component.id">{{ component.name }}</option></select></label>
            <button v-if="associations[index]" type="button" class="subtle" @click="delete associations[index]">
              沿用原关联
            </button>
          </details>
        </div>
        <label>重复与冲突的处理方式<select v-model="strategy"><option value="skip">跳过，保留现有版本</option><option value="version">冲突作为新版本</option><option value="new">作为新示例导入</option><option value="overwrite">覆盖冲突示例</option></select></label>
        <label v-if="strategy === 'overwrite'" class="check-control"><input v-model="confirmation" type="checkbox"> 确认用导入版本历史覆盖冲突示例</label>
      </template>
    </div>
    <template #footer>
      <button type="button" class="button" @click="opened = false">
        取消
      </button>
      <span class="control-wrap" :title="pending ? '等待当前操作完成。' : !preview?.examples ? '请选择文件并完成预检。' : strategy === 'overwrite' && !confirmation ? '勾选覆盖确认后可以导入。' : undefined"><button type="button" class="button primary" :disabled="pending || !preview?.examples || (strategy === 'overwrite' && !confirmation)" @click="commit">确认导入</button></span>
    </template>
  </ElDialog>
</template>
