<script setup lang="ts">
import type { ScanPreflight as Preflight, RegisteredProject, StorageInfo } from '../../shared'
import { Database, Download, FolderPlus, Settings2 } from '@lucide/vue'
import { ElMessage } from 'element-plus'
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useResource } from '../composables/resource'
import { useWorkbench } from '../composables/workbench'
import { apiResponse, download, errorMessage, post, request } from '../services/api'
import FilterSelect from './FilterSelect.vue'
import ScanPreflight from './ScanPreflight.vue'
import BackupSettings from './SettingsView/components/BackupSettings.vue'
import EditorSettings from './SettingsView/components/EditorSettings.vue'
import StatusPane from './StatusPane.vue'

type LocalInfo = StorageInfo & { exportDirectory: string, aiConfigured: boolean }
const { project, prefix, projects, overview, scanBusy, update } = useWorkbench()
const route = useRoute()
const router = useRouter()
const storage = useResource(signal => request<LocalInfo>('/storage', { signal }))
const name = ref('')
const directory = ref('')
const checkDirectory = ref('')
const draftCheck = useResource(signal => checkDirectory.value ? post<Preflight>('/projects/preflight', { directory: checkDirectory.value }, signal) : undefined)
const preflight = computed(() => project.value
  ? overview.value.value?.preflight
  : draftCheck.loading.value || draftCheck.error.value ? undefined : draftCheck.value.value)
watch([directory, project], ([path, id], _, cleanup) => {
  checkDirectory.value = ''
  if (!id && path.trim()) {
    const timer = setTimeout(() => {
      checkDirectory.value = path.trim()
    }, 300)
    cleanup(() => clearTimeout(timer))
  }
})
const excludes = ref('')
const mode = ref<StorageInfo['mode']>('sqlite')
const fileDirectory = ref('')
const active = ref('')
const projectHint = computed(() => active.value ? `${active.value}完成后可以修改项目配置。` : scanBusy.value ? '项目正在扫描或排队，任务结束后可以修改配置。' : undefined)
const error = ref('')
const modes = [['sqlite', 'SQLite'], ['files', '本地文件']] as const
const backingUp = ref(false)
const storageHint = computed(() => {
  if (active.value || backingUp.value)
    return '当前操作完成后可切换存储。'
  const current = storage.value.value
  if (current?.mode === mode.value && (mode.value === 'sqlite' || current.fileDirectory === fileDirectory.value.trim()))
    return '已在使用此存储。更改模式或文件库目录后可切换。'
  return undefined
})
const registration = computed(() => projects.value.value?.projects.find(entry => entry.id === project.value))
const info = computed(() => overview.value.value?.info)
const modelPanel = ref<HTMLElement>()
let modelLocated = false

// On narrow screens both requests can add content above the model panel.
watch([() => route.hash, modelPanel, () => storage.loading.value || overview.loading.value], ([hash, panel, loading]) => {
  if (hash !== '#ai-model') {
    modelLocated = false
  }
  else if (panel && !loading && !modelLocated) {
    panel.scrollIntoView()
    modelLocated = true
  }
}, { flush: 'post' })
watch([() => registration.value?.id, () => registration.value?.name, () => registration.value?.excludes.join('\n')], () => {
  const record = registration.value
  name.value = record?.name ?? ''
  directory.value = record?.directory ?? ''
  excludes.value = record?.excludes.join('\n') ?? ''
}, { immediate: true })
watch(storage.value, (value) => {
  mode.value = value?.mode ?? 'sqlite'
  fileDirectory.value = value?.fileDirectory ?? ''
}, { immediate: true })

async function execute(label: string, work: () => Promise<void>) {
  active.value = label
  error.value = ''
  try {
    await work()
  }
  catch (cause) {
    error.value = errorMessage(cause)
  }
  finally {
    active.value = ''
  }
}
function register() {
  const editing = Boolean(project.value)
  void execute(editing ? '保存项目设置' : '添加项目', async () => {
    const result = await post<RegisteredProject>(editing ? `${prefix.value}/settings` : '/projects', { name: name.value, directory: directory.value, excludes: excludes.value.split(/[，,\n]/).map(item => item.trim()).filter(Boolean) })
    update()
    if (!editing)
      await router.push({ name: 'overview', params: { project: result.id } })
    ElMessage.success(editing ? '项目配置已保存。可在扫描与诊断中刷新索引。' : '项目已添加。请核对扫描范围后执行全量扫描。')
  })
}
function switchStorage() {
  void execute('迁移示例并校验', async () => {
    const path = fileDirectory.value.trim()
    const current = storage.value.value
    const result = await post<StorageInfo>('/storage', { mode: mode.value, path: path && path !== current?.fileDirectory ? path : undefined })
    storage.refresh()
    update()
    ElMessage.success(`已验证 ${result.count} 条示例及完整版本历史。`)
  })
}
function restored() {
  update()
  storage.refresh()
}
async function manifest() {
  await execute('导出 Manifest', async () => {
    const response = await apiResponse(`${prefix.value}/manifest`)
    download(await response.blob(), 'component-manifest.json')
  })
}
const modelExample = [
  'COMPONENT_INTELLIGENCE_AI_API_FORMAT=openai-responses',
  'COMPONENT_INTELLIGENCE_AI_MODEL=<model>',
  'COMPONENT_INTELLIGENCE_AI_API_KEY=<api-key>',
].join('\n')
</script>

<template>
  <header class="page-head">
    <div>
      <div class="eyebrow">
        <Settings2 :size="16" /> 本地工作区
      </div><h1>{{ project ? '项目配置' : '项目管理' }}</h1><p>{{ project ? '设置扫描范围并查看已识别的 TypeScript 配置。' : '登记工作区内的前端项目，分开管理知识索引和示例。' }}</p>
    </div>
    <button v-if="info" type="button" class="button" @click="manifest">
      <Download :size="15" /> 导出 Manifest
    </button>
  </header>
  <p v-if="error" class="inline-error" role="alert">
    {{ error }}
  </p>
  <p v-if="active" class="muted" role="status">
    {{ active }}…
  </p>
  <div class="detail-grid settings-grid">
    <section class="panel section">
      <h2>{{ project ? '扫描范围' : '登记项目' }}</h2>
      <form class="asset-form" @submit.prevent="register">
        <label class="asset-label">项目名称<input v-model="name" placeholder="默认使用目录名称"></label>
        <label v-if="!project" class="asset-label">项目目录<input v-model="directory" placeholder="例如 packages/components 或 ." required></label>
        <div v-else>
          <small>项目目录</small><p><code>{{ directory }}</code></p>
        </div>
        <p v-if="!preflight" class="muted">
          工作区根目录 <code>{{ projects.value.value?.root }}</code>。使用共享依赖时，授权包含依赖的仓库根目录，项目目录填写组件子包的相对路径。
        </p>
        <p v-if="!project && draftCheck.error.value" class="inline-error" role="alert">
          {{ draftCheck.error.value }}
        </p>
        <ScanPreflight :check="preflight" />
        <label class="asset-label">附加排除目录<textarea v-model="excludes" rows="3" placeholder="例如 generated 或 src/legacy，每行一个目录" /></label>
        <div class="chips">
          <span class="muted">默认排除</span><code v-for="item in projects.value.value?.excludedDirectories" :key="item" class="chip">{{ item }}</code><code class="chip">.*</code>
        </div>
        <p class="muted">
          发现规则按 Vue SFC 或静态组件声明识别 TS、JS、TSX、JSX，使用 TypeScript 配置和公开导出解析组件。
        </p>
        <span class="control-wrap" :title="projectHint"><button type="submit" class="button primary" :disabled="Boolean(projectHint)"><FolderPlus :size="16" />{{ project ? '保存项目配置' : '添加项目' }}</button></span>
      </form>
      <template v-if="project && info">
        <h2>索引与 TypeScript</h2>
        <div class="chips">
          <span class="pill success">{{ info.framework.name }} {{ info.framework.versionRange ?? '' }}</span><span class="pill">TypeScript {{ info.extraction.typescriptVersion }}</span><span class="pill">{{ info.project.files }} 个源码输入</span>
        </div>
        <p><small>索引指纹</small> <code>{{ info.extraction.fingerprint }}</code></p>
        <div v-for="configuration in info.project.configurations" :key="configuration.path" class="definition-row">
          <strong><code>{{ configuration.path }}</code></strong><small>baseUrl · {{ configuration.baseUrl ?? '未配置' }}</small><code v-for="(paths, alias) in configuration.aliases" :key="alias">{{ alias }} → {{ paths.join('、') }}</code>
        </div>
        <p v-if="!info.project.configurations.length" class="empty-line">
          没有识别到 tsconfig 或 jsconfig。
        </p>
      </template>
      <RouterLink v-else-if="project" class="button" :to="{ name: 'scan', params: { project } }">
        打开扫描与诊断
      </RouterLink>
      <template v-else>
        <h2>已登记项目</h2><ul class="line-list">
          <li v-for="entry in projects.value.value?.projects" :key="entry.id">
            <div>
              <RouterLink :to="{ name: 'overview', params: { project: entry.id } }">
                {{ entry.name }}
              </RouterLink><small><code>{{ entry.directory }}</code></small>
            </div><span class="pill" :class="entry.indexed ? 'success' : ''">{{ entry.indexed ? '已索引' : '待扫描' }}</span>
          </li>
        </ul>
      </template>
    </section>
    <div class="settings-aside">
      <section class="panel section">
        <h2><Database :size="16" /> 示例存储</h2>
        <StatusPane v-if="storage.error.value" title="无法读取存储配置" :message="storage.error.value" error />
        <template v-else-if="storage.value.value">
          <p>当前使用 <strong>{{ storage.value.value.mode === 'sqlite' ? 'SQLite' : '本地文件' }}</strong> · {{ storage.value.value.count }} 条示例</p>
          <div class="asset-label">
            存储模式
            <FilterSelect v-model="mode" label="存储模式" :options="modes" />
          </div>
          <label v-if="mode === 'files'" class="asset-label">文件库目录<input v-model="fileDirectory" placeholder="服务已授权的目录"></label>
          <small>SQLite <code>{{ storage.value.value.sqlitePath }}</code></small><small>导出目录 <code>{{ storage.value.value.exportDirectory }}</code></small>
          <div class="actions">
            <span class="control-wrap" :title="storageHint"><button type="button" class="button" :disabled="Boolean(storageHint)" @click="switchStorage">校验并切换存储</button></span>
          </div>
        </template>
      </section>
      <BackupSettings v-if="storage.value.value" :busy="Boolean(active)" @pending="backingUp = $event" @restored="restored" />
      <section id="ai-model" ref="modelPanel" class="panel section" aria-labelledby="ai-model-title">
        <h2 id="ai-model-title">
          AI 模型
        </h2>
        <span class="pill" :class="storage.value.value?.aiConfigured ? 'success' : ''">{{ storage.value.value?.aiConfigured ? '服务端已配置' : '尚未配置' }}</span>
        <p>由本地服务读取服务商配置。先扫描项目即可使用知识浏览和示例管理。</p>
        <details>
          <summary>查看本地接入环境变量</summary>
          <pre class="settings-code"><code>{{ modelExample }}</code></pre>
        </details>
      </section>
      <EditorSettings />
    </div>
  </div>
</template>
