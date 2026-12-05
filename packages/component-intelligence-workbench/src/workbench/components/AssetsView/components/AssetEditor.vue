<script setup lang="ts">
import type { AssetDetails, ComponentPage, ComponentSummary, ExampleDraft, ExportFormat, ValidationResult } from '../../../../shared'
import { ArrowLeft, Check, Download, History, Pencil, Plus, Save, Sparkles, Star, Trash2 } from '@lucide/vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, ref, shallowRef, toRaw, watch, watchEffect } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, RouterLink, useRoute, useRouter } from 'vue-router'
import { useFilters, useResource } from '../../../composables/resource'
import { useWorkbench } from '../../../composables/workbench'
import { assetStatusNames, dateLabel, errorMessage, impactNames, params, post, request } from '../../../services/api'
import { assetExportOptions, downloadFile, exportAssets, readFiles } from '../../../services/transfer'
import CodeBlock from '../../CodeBlock.vue'
import FilterSelect from '../../FilterSelect.vue'
import StatusPane from '../../StatusPane.vue'
import ComponentPicker from './ComponentPicker.vue'
import 'element-plus/es/components/message-box/style/css'

const props = defineProps<{ id: string, sourceComponent?: Pick<ComponentSummary, 'id' | 'name'> }>()
const route = useRoute()
const router = useRouter()
const { project, prefix, query, revision, update, openAssistant, context, indexed, assetSeed, overview, setDelivery } = useWorkbench()
const filters = useFilters()
const newAsset = computed(() => props.id === 'new')
const editing = computed(() => newAsset.value || filters.value('mode') === 'edit')
const payload = useResource((signal) => {
  void revision.value
  return newAsset.value ? undefined : query<AssetDetails>(`assets/${props.id}`, signal)
})
const asset = computed(() => payload.value.value?.asset)
const latest = computed(() => asset.value?.versions.at(-1))
const version = computed(() => asset.value?.versions.find(item => item.id === filters.value('version')) ?? latest.value)
const draft = ref<ExampleDraft>()
const note = ref('')
const baseline = shallowRef('')
const editingBase = shallowRef<{ expected?: string, base?: string }>()
const selectedFile = ref('')
const fileName = ref('')
const confirmation = ref('')
const checking = shallowRef<ValidationResult>()
const pending = ref('')
const error = ref('')
const selectedComponent = ref('')
const compareFrom = ref('')
const compareTo = ref('')
const exportFormat = ref<ExportFormat>('zip')
const exportTo = ref('')
const dirty = computed(() => editing.value && Boolean(draft.value) && JSON.stringify([draft.value, note.value]) !== baseline.value)
const generated = computed(() => {
  const seed = assetSeed.value
  return editing.value && seed?.project === project.value && (seed.target?.id ?? 'new') === props.id ? seed.generated : undefined
})
const sourceNames = { manual: '手动编辑', ai: 'AI 生成', import: '导入', restore: '恢复历史', validation: '重新校验' }
const componentOptions = useResource(signal => indexed.value ? query<ComponentPage>(`components?${params({ limit: 100 })}`, signal) : undefined)
const activeFiles = computed(() => editing.value ? draft.value?.files : version.value?.draft.files)
const file = computed(() => activeFiles.value?.find(file => file.path === selectedFile.value) ?? activeFiles.value?.[0])
const compareVersions = computed(() => [asset.value?.versions.find(item => item.id === compareFrom.value), asset.value?.versions.find(item => item.id === compareTo.value)] as const)
const compareFiles = computed(() => [...new Set(compareVersions.value.flatMap(item => item?.draft.files.map(file => file.path) ?? []))].sort())
const comparePath = ref('')
const difference = computed(() => {
  const [from, to] = compareVersions.value.map(item => item?.draft.files.find(file => file.path === (comparePath.value || compareFiles.value[0])))
  if (from?.content === to?.content && from?.encoding === to?.encoding)
    return { mode: 'unchanged' as const }
  if (from?.encoding === 'base64' || to?.encoding === 'base64')
    return { mode: 'binary' as const }
  const before = from?.content.split('\n') ?? []
  const after = to?.content.split('\n') ?? []
  let start = 0
  while (start < Math.min(before.length, after.length) && before[start] === after[start])
    start++
  let end = 0
  while (end < Math.min(before.length - start, after.length - start) && before[before.length - end - 1] === after[after.length - end - 1])
    end++
  const remove = before.slice(start, before.length - end).map(line => `- ${line}`)
  const add = after.slice(start, after.length - end).map(line => `+ ${line}`)
  return { mode: 'text' as const, code: [`@@ L${start + 1} @@`, ...remove, ...add].join('\n') }
})

function initDraft() {
  const prior = version.value?.draft
  const base = generated.value?.draft ?? prior
  if (!base)
    return
  draft.value = structuredClone(toRaw(base))
  if (prior && generated.value) {
    draft.value.category = prior.category
    draft.value.favorite = prior.favorite
    draft.value.tags = [...new Set([...prior.tags, ...draft.value.tags])].slice(0, 40)
  }
  note.value = ''
  selectedFile.value = draft.value.files[0]?.path ?? ''
  checking.value = generated.value?.validation
  editingBase.value = { expected: latest.value?.id, base: version.value?.id }
  baseline.value = JSON.stringify([draft.value, note.value])
}
watch([editing, () => version.value?.id, generated], ([edit], prior) => {
  if (edit && (!draft.value || (!prior?.[0] || !dirty.value)))
    initDraft()
}, { immediate: true })
watch(() => latest.value?.id, () => {
  if (!asset.value)
    return
  compareFrom.value = asset.value.versions.at(-2)?.id ?? asset.value.versions[0].id
  compareTo.value = latest.value!.id
}, { immediate: true })
watchEffect(() => {
  context.value = asset.value ? { asset: { id: asset.value.id, version: version.value?.id }, label: version.value?.draft.name } : {}
})
watch(() => route.query.mode, (next) => {
  if (next !== 'edit' && !newAsset.value) {
    draft.value = undefined
    checking.value = undefined
  }
})

async function allowedToLeave() {
  if (!dirty.value)
    return true
  try {
    await ElMessageBox.confirm('当前编辑尚未保存。确定要放弃修改吗？', '离开示例编辑', { confirmButtonText: '放弃修改', cancelButtonText: '继续编辑', type: 'warning' })
    baseline.value = JSON.stringify([draft.value, note.value])
    return true
  }
  catch {
    return false
  }
}
onBeforeRouteLeave(allowedToLeave)
onBeforeRouteUpdate((to, from) => (to.params.asset !== from.params.asset || to.query.component !== from.query.component || (from.query.mode === 'edit' && to.query.mode !== 'edit')) ? allowedToLeave() : true)

async function operation(label: string, run: () => Promise<void>) {
  pending.value = label
  error.value = ''
  try {
    await run()
  }
  catch (cause) {
    error.value = errorMessage(cause)
  }
  finally {
    pending.value = ''
  }
}

function setText(key: 'tags' | 'dependencies', value: string) {
  if (draft.value)
    draft.value[key] = [...new Set(value.split(/[，,\n]/).map(item => item.trim()).filter(Boolean))]
}

function addFile() {
  if (!draft.value || !fileName.value.trim())
    return
  const path = fileName.value.trim()
  if (draft.value.files.some(item => item.path === path)) {
    error.value = '已经有同名文件。'
    return
  }
  draft.value.files.push({ path, encoding: 'utf8', content: '' })
  selectedFile.value = path
  fileName.value = ''
}
function addFiles(event: Event) {
  const input = event.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  input.value = ''
  if (!files.length)
    return
  void operation('读取文件', async () => {
    const next = await readFiles(files)
    if (next.some(file => draft.value!.files.some(item => file.path === item.path)))
      throw new Error('已存在同名文件。可先移除旧文件再导入。')
    if (draft.value!.files.length + next.length > 64)
      throw new Error('每条示例最多 64 个文件。')
    draft.value!.files.push(...next)
    selectedFile.value = next[0].path
  })
}
function removeFile(path: string) {
  if (draft.value && draft.value.files.length > 1)
    draft.value.files = draft.value.files.filter(item => item.path !== path)
}
function addComponent() {
  if (draft.value && selectedComponent.value && !draft.value.componentIds.includes(selectedComponent.value))
    draft.value.componentIds.push(selectedComponent.value)
  selectedComponent.value = ''
}

function save() {
  if (!draft.value)
    return
  void operation('正在保存', async () => {
    const result = await post<AssetDetails>(`${prefix.value}/assets`, { id: asset.value?.id, ...editingBase.value, draft: draft.value, note: note.value, token: generated.value?.token })
    baseline.value = JSON.stringify([draft.value, note.value])
    update()
    await router.replace({ name: 'assets', params: { project: project.value, asset: result.asset.id }, query: { component: props.sourceComponent?.id } })
    assetSeed.value = undefined
    ElMessage.success(`已保存 v${result.asset.versions.at(-1)!.number}`)
  })
}
function check() {
  void operation('正在校验', async () => {
    if (editing.value && draft.value) {
      const result = await post<{ validation: ValidationResult, componentIds: string[], dependencies: string[] }>(`${prefix.value}/assets/check`, draft.value)
      checking.value = result.validation
      for (const id of result.componentIds) {
        if (!draft.value.componentIds.includes(id))
          draft.value.componentIds.push(id)
      }
    }
    else if (asset.value && latest.value) {
      await post(`${prefix.value}/assets/${asset.value.id}/validate`, { expected: latest.value.id })
      update()
      filters.set('version', '')
      ElMessage.success('新校验结果已保存为版本。')
    }
  })
}
function restore(id: string) {
  void operation('恢复历史版本', async () => {
    await post(`${prefix.value}/assets/${props.id}/restore`, { expected: latest.value!.id, version: id })
    update()
    filters.set('version', '')
    ElMessage.success('历史代码已恢复并保存为新版本。')
  })
}
async function remove() {
  if (!asset.value || confirmation.value !== asset.value.id)
    return
  await operation('删除示例', async () => {
    await request(`${prefix.value}/assets/${props.id}`, { method: 'DELETE', body: JSON.stringify({ expected: latest.value!.id }) })
    update()
    await router.push({ name: 'assets', params: { project: project.value, asset: '' } })
    ElMessage.success('已删除示例')
  })
}
function favorite() {
  if (!latest.value)
    return
  const active = latest.value
  void operation('更新收藏', async () => {
    await post(`${prefix.value}/assets`, { id: props.id, expected: active.id, draft: { ...active.draft, favorite: !active.draft.favorite }, note: active.draft.favorite ? '取消收藏' : '收藏示例' })
    update()
  })
}
function exportCurrent() {
  void operation('正在导出', async () => {
    const path = await exportAssets(prefix.value, exportFormat.value, [props.id], exportTo.value.trim() || undefined)
    ElMessage.success(path ? `已保存到 ${path}` : '已导出当前示例')
  })
}
const currentValidation = computed(() => editing.value ? checking.value : version.value?.validation)
const providedVersion = computed(() => overview.value.value?.delivery.exampleVersions[props.id])
const deliveryHint = computed(() => pending.value || (!indexed.value || !version.value?.draft.componentIds.length ? '可先扫描项目，并给此版本关联公开组件。' : undefined))
function changeDelivery(event: Event) {
  const input = event.target as HTMLInputElement
  const current = version.value
  if (!current)
    return
  void operation('正在保存文档示例设置', async () => {
    try {
      await setDelivery({ kind: 'example', id: props.id, version: input.checked ? current.id : null })
    }
    finally {
      input.checked = providedVersion.value === current.id
    }
  })
}
const importedValidation = computed(() => !editing.value && Boolean(asset.value?.importedFrom && currentValidation.value?.at
  && currentValidation.value.at <= asset.value.importedFrom.importedAt && asset.value.importedFrom.format !== 'source'))
</script>

<template>
  <RouterLink v-if="props.sourceComponent" class="back-link" :to="{ name: 'components', params: { project, component: props.sourceComponent.id } }">
    <ArrowLeft :size="16" /> 返回 {{ props.sourceComponent.name }}
  </RouterLink>
  <RouterLink v-else class="back-link" :to="{ name: 'assets', params: { project, asset: '' }, query: { ...$route.query, mode: undefined, version: undefined } }">
    <ArrowLeft :size="16" /> 示例列表
  </RouterLink>
  <header class="page-head">
    <div>
      <h1>{{ newAsset ? '保存 AI 示例' : version?.draft.name ?? '示例详情' }}</h1>
      <p v-if="newAsset && !props.sourceComponent && filters.value('component')" role="status">
        当前索引中未找到所选组件，可以在下方手动关联。
      </p>
      <p v-if="version?.draft.description">
        {{ version.draft.description }}
      </p><div v-if="version" class="chips">
        <span class="pill">v{{ version.number }}</span><span class="pill">{{ sourceNames[version.source] }}</span><span v-if="payload.value.value" class="pill" :class="payload.value.value.impact === 'current' ? 'success' : 'partial'">{{ impactNames[payload.value.value.impact] }}</span>
        <label v-if="!editing" class="check-control control-wrap" :title="deliveryHint">
          <input type="checkbox" :checked="providedVersion === version.id" :disabled="Boolean(deliveryHint)" @change="changeDelivery"> 将此版本提供给文档
        </label>
      </div>
    </div>
    <div v-if="asset || newAsset" class="actions">
      <template v-if="editing">
        <span class="control-wrap" :title="pending || (!draft?.name.trim() ? '填写示例名称后可以保存。' : undefined)"><button type="button" class="button primary" :disabled="Boolean(pending || !draft?.name.trim())" @click="save"><Save :size="16" /> {{ newAsset ? '保存示例' : '保存新版本' }}</button></span>
        <button v-if="!newAsset" type="button" class="button" @click="filters.set('mode', '')">
          取消编辑
        </button>
      </template>
      <template v-else-if="asset && latest">
        <span class="control-wrap" :title="pending || undefined"><button type="button" class="icon-button" :aria-label="latest.draft.favorite ? '取消收藏' : '收藏示例'" :aria-pressed="latest.draft.favorite" :disabled="Boolean(pending)" @click="favorite"><Star :size="17" /></button></span>
        <span class="control-wrap" :title="!indexed ? '先扫描项目以查询组件知识。' : undefined"><button type="button" class="button assistant-button" :disabled="!indexed" @click="openAssistant({ asset: { id: asset.id, version: version?.id }, label: version?.draft.name })"><Sparkles :size="16" /> 继续 AI 修改</button></span>
        <button type="button" class="button primary" @click="filters.set('mode', 'edit')">
          <Pencil :size="15" />{{ version?.id === latest.id ? '编辑' : '从此版本编辑' }}
        </button>
      </template>
    </div>
  </header>
  <p v-if="error" class="inline-error" role="alert">
    {{ error }}
  </p>
  <p v-if="pending" class="muted" role="status">
    {{ pending }}…
  </p>
  <StatusPane v-if="payload.error.value && !newAsset" title="无法读取示例" :message="payload.error.value" error />
  <StatusPane v-else-if="!asset && !newAsset && payload.loading.value" title="正在加载示例版本" busy />
  <div v-else class="detail-grid">
    <section class="panel section">
      <template v-if="editing && draft">
        <div class="input-grid">
          <label>示例名称<input v-model="draft.name" maxlength="180" placeholder="输入示例名称"></label><label>分类<input v-model="draft.category" placeholder="例如 表格和表单"></label>
        </div>
        <label class="asset-label">描述<textarea v-model="draft.description" rows="3" placeholder="说明示例用途" /></label>
        <div class="input-grid">
          <label>标签<input :value="draft.tags.join(', ')" placeholder="用逗号分隔" @change="setText('tags', ($event.target as HTMLInputElement).value)"></label><label>依赖<input :value="draft.dependencies.join(', ')" placeholder="用逗号分隔" @change="setText('dependencies', ($event.target as HTMLInputElement).value)"></label>
        </div>
      </template>
      <div class="section-title">
        <h2>示例文件</h2><label v-if="editing" class="button file-picker"><Plus :size="15" /> 添加本地文件<input type="file" multiple aria-label="添加本地文件" @change="addFiles"></label>
      </div>
      <div v-if="activeFiles?.length" class="file-tabs" aria-label="示例文件">
        <button v-for="item in activeFiles" :key="item.path" type="button" class="chip" :class="{ 'type-chip': file?.path === item.path }" :aria-pressed="file?.path === item.path" @click="selectedFile = item.path">
          <code>{{ item.path }}</code>
        </button>
      </div>
      <div v-if="file && editing && file.encoding === 'utf8'" :key="file.path" class="source-editor">
        <label class="sr-only" :for="`source-${file.path}`">编辑 {{ file.path }}</label><textarea :id="`source-${file.path}`" v-model="file.content" rows="14" spellcheck="false" autocapitalize="off" autocomplete="off" />
      </div>
      <CodeBlock v-else-if="file?.encoding === 'utf8'" :code="file.content" :label="file.path" />
      <p v-else-if="file" class="empty-line">
        二进制资源可以随源码导出。
      </p>
      <div v-if="file" class="actions">
        <button type="button" class="button" @click="downloadFile(file)">
          <Download :size="15" /> 下载当前文件
        </button><span v-if="editing && draft" class="control-wrap" :title="draft.files.length <= 1 ? '示例至少需要保留一个文件。' : undefined"><button type="button" class="button danger" :disabled="draft.files.length <= 1" @click="removeFile(file.path)">移除此文件</button></span>
      </div>
      <div v-if="editing" class="actions">
        <input v-model="fileName" aria-label="新增文件路径" placeholder="例如 types.ts 或 assets/data.json" @keyup.enter="addFile"><span class="control-wrap" :title="!fileName.trim() ? '输入相对文件路径后可以创建。' : undefined"><button type="button" class="button" :disabled="!fileName.trim()" @click="addFile"><Plus :size="15" /> 新建文件</button></span>
      </div>
      <label v-if="editing && !newAsset" class="asset-label">版本说明<input v-model="note" maxlength="500" placeholder="记录此次调整"></label>
      <div v-if="currentValidation" class="definition-row">
        <h3>代码验证</h3><div class="chips">
          <span class="pill" :class="currentValidation.state === 'passed' ? 'success' : currentValidation.state === 'failed' ? 'error' : 'partial'">{{ assetStatusNames[currentValidation.state] }}</span><small v-if="currentValidation.at">{{ dateLabel(currentValidation.at) }}</small>
          <span v-if="importedValidation" class="pill warning" title="此记录来自导入包。可用当前索引重新校验。">导入包记录</span>
        </div><ul v-if="currentValidation.issues.length" class="line-list">
          <li v-for="(issue, index) in currentValidation.issues" :key="index">
            <div><strong>{{ issue.message }}</strong><small>{{ issue.code }} {{ issue.path }}{{ issue.line ? `:${issue.line}` : '' }}</small></div><span class="pill" :class="issue.severity">{{ issue.severity === 'error' ? '错误' : '警告' }}</span>
          </li>
        </ul>
      </div>
      <span class="control-wrap" :title="pending || undefined"><button type="button" class="button" :disabled="Boolean(pending)" @click="check"><Check :size="16" />{{ editing ? '检查当前代码' : '重新校验' }}</button></span>
    </section>
    <aside class="panel section">
      <h2>关联组件与依据</h2>
      <ul class="line-list">
        <li v-for="key in (editing ? draft : version?.draft)?.componentIds" :key="key">
          <RouterLink :to="{ name: 'components', params: { project, component: key } }">
            <code>{{ props.sourceComponent?.id === key ? props.sourceComponent.name : componentOptions.value.value?.items.find(item => item.id === key)?.name ?? key }}</code>
          </RouterLink><button v-if="editing && draft" type="button" class="subtle" :aria-label="`移除关联组件 ${key}`" @click="draft.componentIds = draft.componentIds.filter(id => id !== key)">
            移除
          </button>
        </li>
      </ul>
      <p v-if="!(editing ? draft : version?.draft)?.componentIds.length" class="empty-line">
        尚未关联组件
      </p>
      <template v-if="editing && indexed">
        <div class="actions">
          <ComponentPicker v-model="selectedComponent" label="选择要添加的组件" empty-label="选择组件" />
          <span class="control-wrap" :title="!selectedComponent ? '选择组件后可以添加。' : undefined"><button type="button" class="button" :disabled="!selectedComponent" @click="addComponent">添加关联</button></span>
        </div>
      </template>
      <details v-if="version?.basis || generated" class="definition-row">
        <summary>Manifest 知识依据</summary><code>{{ version?.basis?.fingerprint ?? generated?.fingerprint }}</code><small v-if="version?.basis">Schema {{ version.basis.schemaVersion }}</small><p v-if="payload.value.value?.changed.length">
          已变更：{{ payload.value.value.changed.join('、') }}
        </p><p v-if="payload.value.value?.missing.length">
          缺失：{{ payload.value.value.missing.join('、') }}
        </p>
      </details>
      <template v-if="asset && !editing">
        <div v-if="version?.prompt || version?.model || asset.importedFrom" class="definition-row">
          <h3>来源</h3><p v-if="version?.prompt">
            {{ version.prompt }}
          </p><small v-if="version?.model">{{ version.model.profile }} / {{ version.model.model }}</small><small v-if="asset.importedFrom">导入自 {{ asset.importedFrom.filename }} · {{ dateLabel(asset.importedFrom.importedAt) }} · 来源待核实</small>
        </div>
        <h2><History :size="16" /> 版本历史</h2>
        <ul class="line-list">
          <li v-for="item in [...asset.versions].reverse()" :key="item.id">
            <div>
              <button type="button" class="subtle" :aria-current="version?.id === item.id ? 'true' : undefined" @click="filters.set('version', item.id)">
                v{{ item.number }} · {{ sourceNames[item.source] }}{{ item.note ? ` · ${item.note}` : '' }}
              </button><small>{{ dateLabel(item.createdAt) }}</small>
            </div><button v-if="item.id === version?.id && item.id !== latest?.id" type="button" class="button" @click="restore(item.id)">
              恢复此版本
            </button>
          </li>
        </ul>
        <details v-if="asset.versions.length > 1" class="definition-row">
          <summary>比较两个版本</summary><div class="input-grid">
            <label>旧版本<select v-model="compareFrom"><option v-for="item in asset.versions" :key="item.id" :value="item.id">v{{ item.number }}</option></select></label><label>新版本<select v-model="compareTo"><option v-for="item in asset.versions" :key="item.id" :value="item.id">v{{ item.number }}</option></select></label>
          </div><label class="asset-label">比较文件<select v-model="comparePath"><option value="">第一个文件</option><option v-for="path in compareFiles" :key="path">{{ path }}</option></select></label><CodeBlock v-if="difference.mode === 'text'" :code="difference.code" label="差异（- 删除，+ 新增）" /><p v-else class="empty-line">
            {{ difference.mode === 'binary' ? '二进制资源有变化。请下载两个版本比较。' : '此文件内容一致。' }}
          </p>
        </details>
        <details class="definition-row">
          <summary>导出与删除</summary><div class="actions">
            <FilterSelect v-model="exportFormat" label="导出格式" :options="assetExportOptions" /><input v-model="exportTo" aria-label="本地导出子目录" placeholder="留空则下载，或填写子目录"><span class="control-wrap" :title="pending || undefined"><button type="button" class="button" :disabled="Boolean(pending)" @click="exportCurrent"><Download :size="15" /> 导出</button></span>
          </div>
          <button v-if="!confirmation" type="button" class="button danger" @click="confirmation = asset.id">
            <Trash2 :size="15" /> 删除示例
          </button><div v-else class="actions">
            <span>删除会移除此示例及版本记录。</span><button type="button" class="button danger" @click="remove">
              确认删除
            </button><button type="button" class="button" @click="confirmation = ''">
              取消
            </button>
          </div>
        </details>
      </template>
    </aside>
  </div>
</template>
