<script setup lang="ts">
import type { WorkspaceArchive } from '@moluoxixi/config-form-model'
import type { UploadFile, UploadInstance } from 'element-plus'
import type { StorageAdapter, WorkspaceStorageMode, WorkspaceTransferPlan } from '../../../storage'
import { ArrowDownToLine, ArrowRight, Database, HardDrive, Upload } from '@lucide/vue'
import { validateWorkspaceArchive } from '@moluoxixi/config-form-model'
import { computed, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'
import WorkbenchCommandHint from '../../../components/WorkbenchCommandHint/index.vue'
import { downloadSourceFile } from '../../../project'
import { executeWorkspaceTransfer, openStorage, prepareWorkspaceTransfer, saveStorageConfiguration, useWorkspaceStorage, validateWorkspaceEndpoint } from '../../../storage'
import { useWorkbenchController, useWorkbenchUiStore } from '../../composables'

defineOptions({ name: 'WorkspaceStorageDialog' })

const storage = useWorkspaceStorage()
const controller = useWorkbenchController()
const ui = useWorkbenchUiStore()
const zh = computed(() => ui.localeId.value === 'zh-CN')
const selectedMode = ref<WorkspaceStorageMode>('local')
const selectedEndpoint = ref('')
const busy = ref(false)
const issue = ref('')
const complete = ref('')
const plan = shallowRef<WorkspaceTransferPlan>()
const replace = ref(false)
const restoringBackup = ref(false)
const backupUpload = useTemplateRef<UploadInstance>('backupUpload')
let target: StorageAdapter | undefined

const currentMode = computed(() => storage.configuration.value.mode)
const currentName = computed(() => modeName(currentMode.value))
const connectionChanged = computed(() => selectedEndpoint.value.trim() !== (storage.configuration.value.endpoint ?? ''))
const busyReason = computed(() => busy.value ? (zh.value ? '等待操作完成' : 'Wait for the current operation') : undefined)
const backupReason = computed(() => {
  if (busyReason.value || storage.adapter.value)
    return busyReason.value
  return zh.value ? '等待当前存储可用' : 'Wait for storage to become available'
})
const checkReason = computed(() => {
  if (!storage.adapter.value)
    return zh.value ? '恢复当前存储连接后可迁移。' : 'Reconnect the current storage before transferring.'
  if (selectedMode.value === 'database' && !selectedEndpoint.value.trim())
    return zh.value ? '输入数据库服务地址。' : 'Enter the database service address.'
  if (selectedMode.value === currentMode.value && !connectionChanged.value)
    return zh.value ? '选择新的存储模式或服务地址。' : 'Choose another storage mode or service address.'
  return undefined
})
const transferReason = computed(() => plan.value?.conflicts && !replace.value
  ? (zh.value ? '确认如何处理目标中的同 ID 数据。' : 'Confirm how to handle matching data in the target.')
  : undefined)
const stats = computed(() => {
  const counts = plan.value?.counts
  if (!counts)
    return []
  return [
    [zh.value ? '项目 / 页面' : 'Projects / pages', `${counts.projects} / ${counts.pages}`],
    [zh.value ? '模板' : 'Templates', counts.templates],
    [zh.value ? '会话 / 消息' : 'Chats / messages', `${counts.conversations} / ${counts.messages}`],
    [zh.value ? '资源记录' : 'Resource records', counts.resources],
    [zh.value ? '版本 / 草稿' : 'Versions / drafts', `${counts.versions} / ${counts.drafts}`],
    [zh.value ? '偏好' : 'Preferences', counts.preferences],
  ]
})

function modeName(mode: WorkspaceStorageMode): string {
  return mode === 'local' ? (zh.value ? '本地 · IndexedDB' : 'Local · IndexedDB') : (zh.value ? '数据库 · SQLite' : 'Database · SQLite')
}

function reloadWorkbench(): void {
  window.location.reload()
}

function resetPlan(): void {
  if (target && target !== storage.adapter.value)
    target.close()
  target = undefined
  plan.value = undefined
  replace.value = false
  restoringBackup.value = false
}

async function run(operation: () => Promise<void>): Promise<void> {
  if (busy.value)
    return
  issue.value = ''
  complete.value = ''
  busy.value = true
  try {
    await operation()
  }
  catch (error) {
    issue.value = error instanceof Error ? error.message : String(error)
  }
  finally {
    busy.value = false
  }
}

async function flushSource(): Promise<StorageAdapter> {
  const source = await storage.ensureStorage()
  if (controller.busy.value || (controller.dirty.value && !await controller.saveProject({ announce: false })))
    throw new Error(zh.value ? '请保存当前页面后重试。' : 'Save the current page and retry.')
  await storage.flush()
  return source
}

function reviewTarget(): Promise<void> {
  return run(async () => {
    resetPlan()
    const source = await flushSource()
    const address = selectedEndpoint.value.trim()
    const endpoint = address ? validateWorkspaceEndpoint(address) : undefined
    if (selectedMode.value === 'local' && currentMode.value === 'local') {
      if (endpoint) {
        const service = await openStorage({ mode: 'database', endpoint })
        service.close()
      }
      saveStorageConfiguration({ mode: 'local', endpoint })
      reloadWorkbench()
      return
    }
    target = await openStorage({ mode: selectedMode.value, endpoint })
    plan.value = await prepareWorkspaceTransfer(await source.exportArchive(), target)
  })
}

function transfer(): Promise<void> {
  return run(async () => {
    if (!target || !plan.value || transferReason.value)
      return
    const source = await flushSource()
    const counts = await executeWorkspaceTransfer(plan.value, target, {
      source: restoringBackup.value ? undefined : source,
      replaceConflicts: replace.value,
    })
    if (!restoringBackup.value) {
      const endpoint = selectedEndpoint.value.trim()
      saveStorageConfiguration({ mode: selectedMode.value, endpoint: endpoint ? validateWorkspaceEndpoint(endpoint) : undefined })
    }
    complete.value = zh.value ? `已校验 ${counts.projects} 个项目、${counts.pages} 个页面，正在重新打开工作台。` : `Verified ${counts.projects} projects and ${counts.pages} pages. Reopening the workbench.`
    reloadWorkbench()
  })
}

function download(archive: WorkspaceArchive): void {
  const filename = `configform-workspace-${new Date().toISOString().slice(0, 10)}.json`
  downloadSourceFile({
    file: { path: filename, kind: 'text', language: 'json', content: JSON.stringify(archive) },
    filename,
    mime: 'application/json',
  })
}

function backup(): Promise<void> {
  return run(async () => download(await (await flushSource()).exportArchive()))
}

function readBackup(upload: UploadFile): Promise<void> {
  const file = upload.raw
  backupUpload.value?.clearFiles()
  return run(async () => {
    if (!file)
      return
    if (file.size > 128 * 1024 * 1024)
      throw new Error(zh.value ? '备份文件超过 128 MiB。' : 'The backup exceeds 128 MiB.')
    resetPlan()
    const archive = await validateWorkspaceArchive(JSON.parse(await file.text()))
    target = await flushSource()
    plan.value = await prepareWorkspaceTransfer(archive, target)
    restoringBackup.value = true
  })
}

watch(storage.settingsOpen, (value) => {
  resetPlan()
  if (value) {
    selectedMode.value = currentMode.value
    selectedEndpoint.value = storage.configuration.value.endpoint ?? ''
    issue.value = ''
    complete.value = ''
  }
}, { immediate: true })
watch([selectedMode, selectedEndpoint], resetPlan)
onBeforeUnmount(resetPlan)
</script>

<template>
  <ElDialog
    v-model="storage.settingsOpen.value"
    :title="zh ? '工作区存储' : 'Workspace storage'"
    :close-on-click-modal="!busy"
    :close-on-press-escape="!busy"
    :show-close="!busy"
    width="min(620px, calc(100vw - 24px))"
    append-to="#workbench-overlays"
  >
    <div class="storage-settings grid gap-4">
      <div class="storage-settings__current flex items-center gap-2 p-3">
        <component :is="currentMode === 'local' ? HardDrive : Database" :size="18" aria-hidden="true" />
        <div>
          <strong>{{ currentName }}</strong>
          <p class="m-0 mt-1">
            {{ storage.adapter.value ? (zh ? '当前存储' : 'Current storage') : (zh ? '当前存储未连接' : 'Current storage disconnected') }}
          </p>
        </div>
        <ElButton v-if="!storage.adapter.value" size="small" @click="reloadWorkbench">
          {{ zh ? '重试连接' : 'Retry connection' }}
        </ElButton>
      </div>
      <div class="storage-settings__field grid gap-1">
        <span>{{ zh ? '迁移到' : 'Transfer to' }}</span>
        <WorkbenchCommandHint :label="zh ? '迁移目标' : 'Transfer target'" :disabled-reason="busyReason">
          <ElSelect v-model="selectedMode" :aria-label="zh ? '迁移到' : 'Transfer to'" :disabled="busy" popper-class="workbench-select-popper">
            <ElOption value="local" :label="modeName('local')" />
            <ElOption value="database" :label="modeName('database')" />
          </ElSelect>
        </WorkbenchCommandHint>
      </div>
      <div class="storage-settings__field grid gap-1">
        <span>{{ zh ? 'ConfigForm 服务地址' : 'ConfigForm service address' }}</span>
        <ElInput v-model="selectedEndpoint" :aria-label="zh ? 'ConfigForm 服务地址' : 'ConfigForm service address'" inputmode="url" placeholder="http://127.0.0.1:4332" :readonly="busy" />
      </div>
      <p v-if="selectedMode === 'local'" class="storage-settings__hint m-0">
        {{ zh ? '本地模式使用 IndexedDB。服务地址也可用于连接 Agent。' : 'Local mode uses IndexedDB. The service address also connects Agent.' }}
      </p>
      <div v-if="plan" class="storage-settings__review p-3" data-storage-transfer-plan>
        <header class="flex flex-wrap items-center justify-between gap-2">
          <strong>{{ restoringBackup ? (zh ? '备份 → 当前存储' : 'Backup → current storage') : `${currentName} → ${modeName(selectedMode)}` }}</strong>
          <span>{{ zh ? '目标已检查' : 'Target checked' }}</span>
        </header>
        <dl class="my-3 grid gap-2">
          <div v-for="[label, value] in stats" :key="label">
            <dt>{{ label }}</dt>
            <dd class="m-0">
              {{ value }}
            </dd>
          </div>
        </dl>
        <div v-if="plan.conflicts" class="flex flex-wrap items-center gap-2">
          <ElCheckbox v-model="replace" :disabled="busy" :title="busyReason">
            {{ zh ? `用来源更新目标中 ${plan.conflicts} 组同 ID 数据` : `Update ${plan.conflicts} matching groups in the target` }}
          </ElCheckbox>
          <ElButton link @click="download(plan.target)">
            {{ zh ? '先备份目标' : 'Back up target' }}
          </ElButton>
        </div>
        <p class="m-0 mt-1">
          {{ zh ? '保留来源数据和目标独有数据。校验通过后生效。' : 'The source and target-only data are kept. Changes take effect after verification.' }}
        </p>
      </div>
      <p v-if="issue" class="storage-settings__error m-0" role="alert">
        {{ issue }}
      </p>
      <p v-if="busy || complete" role="status" class="storage-settings__hint m-0">
        {{ complete || (zh ? '正在读取、复制或校验工作区数据…' : 'Reading, transferring or verifying workspace data…') }}
      </p>
    </div>
    <template #footer>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2">
          <WorkbenchCommandHint :label="zh ? '备份工作区' : 'Back up workspace'" :disabled-reason="backupReason">
            <ElButton class="gap-1" :disabled="Boolean(backupReason)" @click="backup">
              <ArrowDownToLine :size="15" aria-hidden="true" />{{ zh ? '备份' : 'Back up' }}
            </ElButton>
          </WorkbenchCommandHint>
          <ElUpload ref="backupUpload" :auto-upload="false" :show-file-list="false" accept=".json,application/json" :disabled="Boolean(backupReason)" :on-change="readBackup">
            <WorkbenchCommandHint :label="zh ? '导入工作区备份' : 'Import workspace backup'" :disabled-reason="backupReason">
              <ElButton class="gap-1" :disabled="Boolean(backupReason)">
                <Upload :size="15" aria-hidden="true" />{{ zh ? '导入备份' : 'Import backup' }}
              </ElButton>
            </WorkbenchCommandHint>
          </ElUpload>
        </div>
        <WorkbenchCommandHint v-if="plan" :label="zh ? '执行迁移' : 'Transfer workspace'" :disabled-reason="busyReason ?? transferReason">
          <ElButton class="gap-1" type="primary" :loading="busy" :disabled="Boolean(transferReason)" @click="transfer">
            {{ restoringBackup ? (zh ? '确认导入' : 'Import') : (zh ? '迁移并切换' : 'Transfer and switch') }}
            <ArrowRight :size="15" aria-hidden="true" />
          </ElButton>
        </WorkbenchCommandHint>
        <WorkbenchCommandHint v-else :label="zh ? '检查目标存储' : 'Check storage target'" :disabled-reason="busyReason ?? checkReason">
          <ElButton type="primary" :loading="busy" :disabled="Boolean(checkReason)" @click="reviewTarget">
            {{ selectedMode === 'local' && currentMode === 'local' ? (zh ? '保存服务地址' : 'Save service address') : (zh ? '检查并统计' : 'Check and review') }}
          </ElButton>
        </WorkbenchCommandHint>
      </div>
    </template>
  </ElDialog>
</template>

<style scoped>
.storage-settings__current {
  background: var(--el-fill-color-light);
  border: 1px solid var(--el-border-color-light);
  border-radius: 8px;
}

.storage-settings__current p,
.storage-settings__hint,
.storage-settings__review p {
  color: var(--el-text-color-secondary);
}

.storage-settings__field {
  color: var(--el-text-color-primary);
}

.storage-settings__review {
  border: 1px solid var(--el-border-color);
  border-radius: 8px;
}

.storage-settings__review header span {
  color: var(--el-color-success);
}

.storage-settings__review dl {
  grid-template-columns: repeat(auto-fit, minmax(106px, 1fr));
}

.storage-settings__review dt {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.storage-settings__review dd {
  color: var(--el-text-color-primary);
  font-variant-numeric: tabular-nums;
}

.storage-settings__error {
  color: var(--el-color-danger);
}
</style>
