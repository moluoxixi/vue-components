<script setup lang="ts">
import type { ImportPreview, ImportStrategy, TransferInput } from '../../../../shared'
import { ElDialog, ElMessage } from 'element-plus'
import { computed, ref, shallowRef, watch } from 'vue'
import { useWorkbench } from '../../../composables/workbench'
import { errorMessage, post } from '../../../services/api'
import { readTransferFiles } from '../../../services/transfer'
import FilterSelect from '../../FilterSelect.vue'
import ComponentAssociations from './ComponentAssociations.vue'
import 'element-plus/es/components/dialog/style/css'
import 'element-plus/es/components/overlay/style/css'

const opened = defineModel<boolean>({ required: true })
const { prefix, indexed, update } = useWorkbench()
const pending = ref(false)
const error = ref('')
const input = shallowRef<TransferInput>()
const preview = shallowRef<ImportPreview>()
const strategy = ref<ImportStrategy>('skip')
const confirmation = ref(false)
const associations = ref<Record<string, string[]>>({})
const expanded = ref(new Set<number>())
const strategyOptions = [
  ['skip', '跳过，保留现有版本'],
  ['version', '冲突作为新版本'],
  ['new', '作为新示例导入'],
  ['overwrite', '覆盖冲突示例'],
] as const
let selection = 0
const ambiguityLabels = { 'multiple-targets': '已存在多条同名示例', 'shared-target': '多条输入指向同一示例' }
const ambiguous = computed(() => preview.value?.items.some(item => item.ambiguity))
const disabledReason = computed(() => {
  if (pending.value)
    return '等待当前操作完成。'
  if (!preview.value?.examples)
    return '请选择文件并完成预检。'
  if (ambiguous.value && (strategy.value === 'overwrite' || strategy.value === 'version'))
    return '同名示例无法一一匹配。请另存为新示例、跳过冲突或逐项解决后重新预检。'
  if (strategy.value === 'overwrite' && !confirmation.value)
    return '勾选覆盖确认后可以导入。'
  return undefined
})
watch(strategy, () => {
  confirmation.value = false
})
function toggleEntry(index: number, event: Event) {
  if (event.currentTarget instanceof HTMLDetailsElement && event.currentTarget.open)
    expanded.value.add(index)
  else
    expanded.value.delete(index)
}
watch(opened, (value) => {
  if (!value) {
    selection++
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
  if (!files.length || pending.value)
    return
  const current = ++selection
  pending.value = true
  error.value = ''
  input.value = undefined
  strategy.value = 'skip'
  confirmation.value = false
  preview.value = undefined
  associations.value = {}
  expanded.value.clear()
  try {
    const data = await readTransferFiles(files)
    if (asSource && data.format !== 'source')
      throw new Error('请选择源码目录，或选择 Vue、TSX、JSX、TypeScript 及静态资源文件。')
    const result = await post<ImportPreview>(`${prefix.value}/assets/preview`, { input: data })
    if (current === selection) {
      input.value = data
      preview.value = result
    }
  }
  catch (cause) {
    if (current === selection)
      error.value = errorMessage(cause)
  }
  finally {
    pending.value = false
  }
}
async function commit() {
  if (!preview.value || !input.value || disabledReason.value)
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
  <ElDialog v-model="opened" class="ci-project-dialog ci-transfer-dialog" title="导入示例" width="min(720px, 94vw)" :close-on-click-modal="false">
    <div class="section transfer-dialog">
      <p>支持 Component Intelligence JSON、ZIP、单个源码文件和多文件源码目录。导入只读取数据与源码。</p>
      <div class="input-grid control-wrap" :title="pending ? '当前操作完成后可重新选择文件或目录。' : undefined">
        <label>选择示例包或源码<input type="file" multiple aria-label="导入示例文件" :disabled="pending" @change="choose($event)"></label><label>选择源码目录<input type="file" webkitdirectory multiple aria-label="导入源码目录" :disabled="pending" @change="choose($event, true)"></label>
      </div>
      <p v-if="pending" role="status">
        正在处理文件…
      </p>
      <template v-if="preview">
        <h3>导入预检</h3>
        <div class="chips">
          <span class="chip">{{ preview.files }} 个文件</span><span class="chip">{{ preview.examples }} 条示例</span><span class="chip">{{ preview.added }} 新增</span><span class="chip">{{ preview.duplicates }} 重复</span><span class="chip">{{ preview.conflicts }} 冲突</span>
        </div>
        <p v-if="preview.unknown.length" class="inline-error">
          识别不到 {{ preview.unknown.length }} 个附加条目。{{ preview.unknown.slice(0, 5).join('、') }}
        </p>
        <p v-if="ambiguous" class="inline-error" role="alert">
          同名示例无法一一匹配，不能覆盖或追加版本。请选择「作为新示例导入」以保留每条历史，或跳过冲突、逐项解决后再导入。
        </p>
        <div class="transfer-entries">
          <details v-for="(item, index) in preview.items" :key="index" class="definition-row" @toggle="toggleEntry(index, $event)">
            <summary>
              {{ item.name }} · {{ { new: '新增', conflict: '冲突', duplicate: '重复' }[item.status] }}
              <span v-if="item.ambiguity"> · {{ ambiguityLabels[item.ambiguity] }}</span>
              <span v-if="associations[index]"> · 已指定 {{ associations[index].length }} 个组件</span>
              <span v-else-if="item.missing.length"> · 缺失 {{ item.missing.length }} 个组件</span>
              <span v-else-if="item.unidentified"> · 待关联</span>
            </summary>
            <p v-if="item.missing.length">
              原关联中缺失的组件 ID：<code>{{ item.missing.join('、') }}</code>
            </p>
            <template v-if="indexed && expanded.has(index)">
              <p>导入后的关联组件</p>
              <ComponentAssociations
                :ids="associations[index] ?? item.componentIds.filter(id => !item.missing.includes(id))"
                editable
                @update:ids="associations[index] = $event"
              />
            </template>
            <button v-if="associations[index]" type="button" class="subtle" @click="delete associations[index]">
              沿用原关联
            </button>
          </details>
        </div>
        <label>重复与冲突的处理方式<FilterSelect v-model="strategy" label="重复与冲突的处理方式" :options="strategyOptions" /></label>
        <label v-if="strategy === 'overwrite' && !ambiguous" class="check-control"><input v-model="confirmation" type="checkbox"> 确认用导入版本历史覆盖冲突示例</label>
      </template>
    </div>
    <template #footer>
      <p v-if="error" class="inline-error" role="alert">
        {{ error }}
      </p>
      <button type="button" class="button" @click="opened = false">
        取消
      </button>
      <span class="control-wrap" :title="disabledReason"><button type="button" class="button primary" :disabled="Boolean(disabledReason)" @click="commit">确认导入</button></span>
    </template>
  </ElDialog>
</template>
