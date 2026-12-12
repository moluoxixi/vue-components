<script setup lang="ts">
import type { WorkspaceArchive } from '@moluoxixi/config-form-model'
import type { UploadFile, UploadInstance } from 'element-plus'
import type { StorageAdapter, WorkspaceStorageMode, WorkspaceTransferPlan } from '../../../storage'
import { ArrowDownToLine, ArrowRight, CircleAlert, CircleCheck, Database, HardDrive, RotateCcw, Upload } from '@lucide/vue'
import { createWorkspaceBackupParts, validateWorkspaceArchive, WORKSPACE_MAX_BYTES, WorkspaceStorageError } from '@moluoxixi/config-form-model'
import { computed, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'
import WorkbenchCommandHint from '../../../components/WorkbenchCommandHint/index.vue'
import { downloadSourceFile } from '../../../project'
import { executeWorkspaceTransfer, openStorage, prepareWorkspaceTransfer, restoreWorkspaceTarget, saveStorageConfiguration, useWorkspaceStorage, validateWorkspaceEndpoint, verifyWorkspaceTransfer, WorkspaceTransferError } from '../../../storage'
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
const recovery = shallowRef<WorkspaceTransferError>()
const confirmingExit = ref(false)
const checked = shallowRef<{ name: string, endpoint: string, workspaceId: string }>()
const backupParts = shallowRef<WorkspaceArchive[]>([])
const replace = ref(false)
const restoringBackup = ref(false)
const backupUpload = useTemplateRef<UploadInstance>('backupUpload')
let target: StorageAdapter | undefined

const currentMode = computed(() => storage.configuration.value.mode)
const disconnected = computed(() => !storage.adapter.value || !controller.storageInfo.value.connected)
const reconnecting = computed(() => currentMode.value === 'database' && (disconnected.value || !!checked.value))
const recoveryTitle = computed(() => {
  if (confirmingExit.value)
    return zh.value ? '结束本次检查？' : 'Finish this check?'
  if (recovery.value?.state === 'unknown')
    return zh.value ? '写入结果未知，当前存储未切换' : 'Write status unknown. Storage was not switched.'
  if (recovery.value?.state === 'unswitched')
    return zh.value ? '数据已校验，存储选择未保存' : 'Data verified. The storage selection could not be saved.'
  return zh.value ? '目标已写入，尚未验证。当前存储未切换。' : 'Target written but not verified. Storage was not switched.'
})
const currentName = computed(() => modeName(currentMode.value))
const originalId = computed(() => storage.adapter.value?.workspaceId ?? storage.configuration.value.workspaceId)
const differentWorkspace = computed(() => !!checked.value && !!originalId.value && checked.value.workspaceId !== originalId.value)
const connectionChanged = computed(() => selectedEndpoint.value.trim() !== (storage.configuration.value.endpoint ?? ''))
const busyReason = computed(() => busy.value ? (zh.value ? '等待操作完成' : 'Wait for the current operation') : undefined)
const backupReason = computed(() => {
  if (busyReason.value)
    return busyReason.value
  if (recovery.value)
    return zh.value ? '先核实上次写入的结果。' : 'Resolve the previous transfer first.'
  if (disconnected.value)
    return zh.value ? '恢复当前存储连接后可用。' : 'Reconnect storage to continue.'
  return undefined
})
const checkReason = computed(() => {
  if (reconnecting.value) {
    if (!selectedEndpoint.value.trim())
      return zh.value ? '输入数据库服务地址。' : 'Enter the database service address.'
    if (controller.dirty.value || controller.busy.value)
      return zh.value ? '先保存当前修改并等待操作完成。' : 'Save your changes and finish the current operation first.'
    return undefined
  }
  if (disconnected.value)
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
  checked.value = undefined
  confirmingExit.value = false
  recovery.value = undefined
  backupParts.value = []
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
    if (error instanceof WorkspaceTransferError) {
      if (error.state === 'restored') {
        resetPlan()
        issue.value = zh.value ? '校验失败，目标已恢复到写入前。当前存储未切换。' : 'Verification failed. The target was restored and storage was not switched.'
      }
      else {
        recovery.value = error
      }
    }
    else if (error instanceof WorkspaceStorageError && error.code === 'STORAGE_TOO_LARGE') {
      issue.value = zh.value ? '超出单份备份上限（15 万条记录或 128 MiB，含请求信息）。请分批备份导入。单个项目过大时请先单独导出设计和资源。' : 'The limit per part is 150,000 records or 128 MiB including the request. Import in parts, or export an oversized project and its assets separately.'
    }
    else if (recovery.value) {
      issue.value = error instanceof WorkspaceStorageError && error.code === 'STORAGE_CONFLICT'
        ? (zh.value ? '工作区有其他修改，已停止操作以保护新内容。请先备份并核对两边的数据。' : 'Workspace data changed. The operation stopped to protect newer data. Back up and review both sides.')
        : (zh.value ? '暂时无法确认目标状态。请恢复连接后重新校验。' : 'The target status is unknown. Reconnect and verify again.')
    }
    else if (error instanceof WorkspaceStorageError && error.code === 'STORAGE_CONFLICT') {
      resetPlan()
      issue.value = zh.value ? '工作区数据发生了变化。请重新检查后再继续。' : 'Workspace data changed. Review the transfer again.'
    }
    else if (reconnecting.value) {
      issue.value = zh.value ? '未能连接到已确认的工作区。请检查服务和地址，重新测试连接。' : 'Could not connect to the confirmed workspace. Check the service and address and test again.'
      checked.value = undefined
    }
    else if (error instanceof SyntaxError || (error instanceof WorkspaceStorageError && ['STORAGE_CORRUPT', 'STORAGE_INVALID'].includes(error.code))) {
      issue.value = error instanceof SyntaxError || restoringBackup.value
        ? (zh.value ? '无法读取备份。请检查文件是否完整，再选择工作区备份 JSON。' : 'Check that the backup is complete and select a workspace backup JSON file.')
        : (zh.value ? '请检查工作区地址和数据是否有效。' : 'Check the workspace address and data.')
    }
    else if (error instanceof WorkspaceStorageError) {
      issue.value = zh.value ? '暂时无法读写工作区。请检查服务、存储权限和剩余空间后重试。' : 'Check the service, storage access and free space before retrying.'
    }
    else {
      issue.value = error instanceof Error ? error.message : String(error)
    }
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

function reconnect(): Promise<void> {
  return run(async () => {
    if (checkReason.value)
      return
    const endpoint = validateWorkspaceEndpoint(selectedEndpoint.value.trim())
    const candidate = await openStorage({ mode: 'database', endpoint, workspaceId: checked.value?.workspaceId })
    try {
      await candidate.check()
      if (!candidate.workspaceId)
        throw new Error('Workspace identity missing')
      if (!checked.value) {
        checked.value = { name: candidate.name, endpoint, workspaceId: candidate.workspaceId }
        return
      }
      if (storage.adapter.value)
        await storage.flush()
      saveStorageConfiguration({ mode: 'database', endpoint, workspaceId: candidate.workspaceId })
      reloadWorkbench()
    }
    finally {
      candidate.close()
    }
  })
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
    finishTransfer(counts)
  })
}

function finishTransfer(counts: WorkspaceTransferPlan['counts']): void {
  if (!plan.value)
    return
  if (!restoringBackup.value) {
    const endpoint = selectedEndpoint.value.trim()
    try {
      saveStorageConfiguration({ mode: selectedMode.value, endpoint: endpoint ? validateWorkspaceEndpoint(endpoint) : undefined, workspaceId: target?.workspaceId })
    }
    catch (cause) {
      throw new WorkspaceTransferError('unswitched', plan.value.expected, cause)
    }
  }
  recovery.value = undefined
  complete.value = zh.value ? `已校验 ${counts.projects} 个项目、${counts.pages} 个页面，正在重新打开工作台。` : `Verified ${counts.projects} projects and ${counts.pages} pages. Reopening the workbench.`
  reloadWorkbench()
}

function recover(restore: boolean): Promise<void> {
  return run(async () => {
    if (!recovery.value || !target || !plan.value)
      return
    const { receipt } = recovery.value
    if (restore) {
      await restoreWorkspaceTarget(plan.value, target, receipt)
    }
    else if (await verifyWorkspaceTransfer(plan.value, target, receipt) === 'verified') {
      if (!restoringBackup.value && (await (await flushSource()).exportArchive()).checksum !== plan.value.source.checksum)
        throw new WorkspaceStorageError('STORAGE_CONFLICT', 'The source has changed.')
      finishTransfer(receipt.counts)
      return
    }
    resetPlan()
    complete.value = zh.value ? '已确认目标与写入前一致，当前存储未切换。' : 'The target matches the original snapshot. Storage was not switched.'
  })
}

function keepCurrentStorage(): void {
  if (busy.value || !recovery.value || !confirmingExit.value)
    return
  resetPlan()
  storage.settingsOpen.value = false
}

function guardRecovery(event: BeforeUnloadEvent): void {
  event.preventDefault()
  event.returnValue = true
}

watch(recovery, (pending, _, onCleanup) => {
  if (pending) {
    window.addEventListener('beforeunload', guardRecovery)
    onCleanup(() => window.removeEventListener('beforeunload', guardRecovery))
  }
}, { flush: 'sync' })

function download(archive: WorkspaceArchive, part?: number): void {
  const suffix = part ? `-part-${part}-of-${backupParts.value.length}` : ''
  const filename = `configform-workspace-${new Date().toISOString().slice(0, 10)}${suffix}.json`
  downloadSourceFile({
    file: { path: filename, kind: 'text', language: 'json', content: JSON.stringify(archive) },
    filename,
    mime: 'application/json',
  })
}

function backup(snapshot?: WorkspaceArchive): Promise<void> {
  return run(async () => {
    backupParts.value = []
    const parts = await createWorkspaceBackupParts(snapshot ?? await (await flushSource()).exportArchive())
    if (parts.length === 1)
      download(parts[0]!)
    else
      backupParts.value = parts
  })
}

function readBackup(upload: UploadFile): Promise<void> {
  const file = upload.raw
  backupUpload.value?.clearFiles()
  return run(async () => {
    if (!file)
      return
    if (file.size > WORKSPACE_MAX_BYTES)
      throw new Error(zh.value ? '备份文件超过 128 MiB。' : 'The backup exceeds 128 MiB.')
    resetPlan()
    restoringBackup.value = true
    const archive = await validateWorkspaceArchive(JSON.parse(await file.text()))
    target = await flushSource()
    plan.value = await prepareWorkspaceTransfer(archive, target)
  })
}

watch(storage.settingsOpen, (value) => {
  if (recovery.value)
    return
  resetPlan()
  if (value) {
    selectedMode.value = currentMode.value
    selectedEndpoint.value = storage.configuration.value.endpoint ?? ''
    issue.value = ''
    complete.value = ''
  }
}, { immediate: true })
watch([selectedMode, selectedEndpoint], () => {
  if (!recovery.value) {
    resetPlan()
    issue.value = ''
    complete.value = ''
  }
})
onBeforeUnmount(resetPlan)
</script>

<template>
  <ElDialog
    v-model="storage.settingsOpen.value"
    :title="zh ? '工作区存储' : 'Workspace storage'"
    :close-on-click-modal="!busy && !recovery"
    :close-on-press-escape="!busy && !recovery"
    :show-close="!busy && !recovery"
    class="storage-dialog"
    width="min(580px, calc(100vw - 24px))"
    align-center
    append-to="#workbench-overlays"
  >
    <div class="storage-settings grid gap-4">
      <div class="storage-settings__current" :class="{ 'is-offline': disconnected }">
        <component :is="currentMode === 'local' ? HardDrive : Database" :size="18" aria-hidden="true" />
        <strong>{{ currentName }}</strong>
        <span>{{ !disconnected ? (zh ? '当前存储' : 'Current storage') : (zh ? '当前存储未连接' : 'Current storage disconnected') }}</span>
        <ElButton v-if="disconnected && !reconnecting && !busy && !recovery" size="small" @click="reloadWorkbench">
          {{ zh ? '重试连接' : 'Retry connection' }}
        </ElButton>
      </div>
      <div v-if="!reconnecting && !recovery" class="storage-settings__field grid gap-1">
        <span>{{ zh ? '迁移到' : 'Transfer to' }}</span>
        <WorkbenchCommandHint detached :label="zh ? '迁移目标' : 'Transfer target'" :disabled-reason="busyReason">
          <ElSelect v-model="selectedMode" :aria-label="zh ? '迁移到' : 'Transfer to'" :disabled="busy" popper-class="workbench-select-popper">
            <ElOption value="local" :label="modeName('local')" />
            <ElOption value="database" :label="modeName('database')" />
          </ElSelect>
        </WorkbenchCommandHint>
      </div>
      <div v-if="!recovery" class="storage-settings__field grid gap-1">
        <span>{{ zh ? 'ConfigForm 服务地址' : 'ConfigForm service address' }}</span>
        <ElInput v-model="selectedEndpoint" :aria-label="zh ? 'ConfigForm 服务地址' : 'ConfigForm service address'" inputmode="url" placeholder="http://127.0.0.1:4332" :readonly="busy" />
      </div>
      <div v-if="checked" class="storage-settings__review grid gap-2 p-3" role="status" data-checked-workspace>
        <strong class="storage-settings__identity" :class="{ 'is-different': differentWorkspace }">
          <component :is="differentWorkspace ? CircleAlert : CircleCheck" :size="16" aria-hidden="true" />
          {{ checked.name }} · {{ checked.workspaceId.slice(0, 12) }}
        </strong>
        <p v-if="differentWorkspace" class="m-0">
          {{ zh ? `这和之前的工作区（${originalId?.slice(0, 12)}）不同。连接后将显示另一组项目，原数据不会移动。` : `This is a different workspace from ${originalId?.slice(0, 12)}. Connecting shows different projects and leaves the original data in place.` }}
        </p>
        <p v-else class="m-0">
          {{ zh ? '请确认这是你要打开的工作区。只连接服务，不复制或合并项目。' : 'Confirm the workspace you want to open. Connecting will not copy or merge projects.' }}
        </p>
      </div>
      <p v-if="selectedMode === 'local' && !reconnecting && !recovery" class="storage-settings__hint m-0">
        {{ zh ? '数据保存在浏览器，服务地址用于连接 Agent。' : 'Local mode uses IndexedDB. The service address also connects Agent.' }}
      </p>
      <div v-if="recovery && plan" class="storage-settings__recovery" role="alert" data-transfer-recovery>
        <div class="storage-settings__warning">
          <CircleAlert :size="18" aria-hidden="true" />
          <div>
            <strong>{{ recoveryTitle }}</strong>
            <p v-if="confirmingExit" class="m-0">
              {{ zh ? '退出后不能再从这里撤回这次写入。建议先下载写入前的备份。' : 'You cannot undo the transfer here after leaving. Download the original backup first.' }}
            </p>
            <p v-else class="m-0">
              {{ recovery.state === 'unswitched'
                ? (zh ? '仍在使用原存储。请检查浏览器的存储权限和可用空间，再重新校验并切换。' : 'Your original storage is still active. Check browser permissions and free space, then verify and switch.')
                : (zh ? '请保留此页面。恢复连接后可重新校验，或撤回本次写入。目标有其他改动时会停止恢复。' : 'Keep this page open. Reconnect to verify or undo the transfer. Restoration stops if the target has changed.') }}
            </p>
          </div>
        </div>
        <div v-if="!busy" class="storage-settings__recovery-actions">
          <ElButton link @click="backup(plan.target)">
            <ArrowDownToLine :size="15" aria-hidden="true" />{{ zh ? '下载写入前备份' : 'Back up original target' }}
          </ElButton>
          <template v-if="confirmingExit">
            <ElButton @click="keepCurrentStorage">
              {{ zh ? '结束检查' : 'Finish check' }}
            </ElButton>
            <ElButton type="primary" @click="confirmingExit = false">
              {{ zh ? '继续核对' : 'Keep checking' }}
            </ElButton>
          </template>
          <template v-else>
            <ElButton @click="recover(true)">
              <RotateCcw :size="15" aria-hidden="true" />{{ zh ? '恢复写入前数据' : 'Restore original target' }}
            </ElButton>
            <ElButton type="primary" @click="recover(false)">
              {{ restoringBackup ? (zh ? '重新校验' : 'Verify again') : (zh ? '重新校验并切换' : 'Verify and switch') }}
            </ElButton>
          </template>
        </div>
      </div>
      <div v-else-if="plan" class="storage-settings__review p-3" data-storage-transfer-plan>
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
          <WorkbenchCommandHint detached :label="zh ? '更新同 ID 数据' : 'Replace matching groups'" :disabled-reason="busyReason">
            <ElCheckbox v-model="replace" :disabled="busy">
              {{ zh ? `用来源更新目标中 ${plan.conflicts} 组同 ID 数据` : `Update ${plan.conflicts} matching groups in the target` }}
            </ElCheckbox>
          </WorkbenchCommandHint>
          <ElButton v-if="!busy" link @click="backup(plan.target)">
            {{ zh ? '先备份目标' : 'Back up target' }}
          </ElButton>
        </div>
        <p class="m-0 mt-1">
          {{ zh ? '保留来源数据和目标独有数据。校验通过后生效。' : 'The source and target-only data are kept. Changes take effect after verification.' }}
        </p>
      </div>
      <div v-if="backupParts.length" class="storage-settings__review p-3" data-backup-parts>
        <p class="m-0 mb-2" role="status">
          {{ zh ? `已拆为 ${backupParts.length} 份独立备份。请下载全部文件，恢复时依次导入。` : `Download all ${backupParts.length} verified parts and import them one at a time to restore.` }}
        </p>
        <div class="flex flex-wrap gap-2">
          <ElButton v-for="(part, index) in backupParts" :key="part.checksum" @click="download(part, index + 1)">
            {{ zh ? `下载第 ${index + 1} 份` : `Download part ${index + 1}` }}
          </ElButton>
        </div>
      </div>
      <p v-if="issue" class="storage-settings__error m-0" role="alert">
        {{ issue }}
      </p>
      <p v-if="busy || complete" role="status" class="storage-settings__hint m-0">
        {{ complete || (zh ? '正在读取、复制或校验工作区数据…' : 'Reading, transferring or verifying workspace data…') }}
      </p>
    </div>
    <template #footer>
      <div v-if="recovery && !confirmingExit && !busy" class="storage-settings__keep">
        <ElButton link @click="confirmingExit = true">
          {{ restoringBackup ? (zh ? '结束检查' : 'Finish check') : (zh ? '保留当前存储并结束检查' : 'Keep current storage and finish') }}
        </ElButton>
      </div>
      <div v-else-if="!recovery" class="storage-settings__footer flex flex-wrap items-center justify-between gap-2">
        <div v-if="!disconnected && !checked" class="flex flex-wrap items-center gap-2">
          <WorkbenchCommandHint detached :label="zh ? '备份工作区' : 'Back up workspace'" :disabled-reason="backupReason">
            <ElButton class="gap-1" :disabled="Boolean(backupReason)" @click="backup()">
              <ArrowDownToLine :size="15" aria-hidden="true" />{{ zh ? '备份' : 'Back up' }}
            </ElButton>
          </WorkbenchCommandHint>
          <ElUpload ref="backupUpload" :auto-upload="false" :show-file-list="false" accept=".json,application/json" :disabled="Boolean(backupReason)" :on-change="readBackup">
            <WorkbenchCommandHint detached :label="zh ? '导入工作区备份' : 'Import workspace backup'" :disabled-reason="backupReason">
              <ElButton class="gap-1" :disabled="Boolean(backupReason)">
                <Upload :size="15" aria-hidden="true" />{{ zh ? '导入备份' : 'Import backup' }}
              </ElButton>
            </WorkbenchCommandHint>
          </ElUpload>
        </div>
        <WorkbenchCommandHint v-if="reconnecting" detached :label="zh ? '检查工作区身份' : 'Check workspace identity'" :disabled-reason="busyReason ?? checkReason">
          <ElButton type="primary" :loading="busy" :disabled="Boolean(checkReason)" @click="reconnect">
            {{ checked ? (zh ? '确认连接' : 'Confirm connection') : (zh ? '测试连接' : 'Test connection') }}
          </ElButton>
        </WorkbenchCommandHint>
        <WorkbenchCommandHint v-else-if="plan" detached :label="zh ? '执行迁移' : 'Transfer workspace'" :disabled-reason="busyReason ?? transferReason">
          <ElButton class="gap-1" type="primary" :loading="busy" :disabled="Boolean(transferReason)" @click="transfer">
            {{ restoringBackup ? (zh ? '确认导入' : 'Import') : (zh ? '迁移并切换' : 'Transfer and switch') }}
            <ArrowRight :size="15" aria-hidden="true" />
          </ElButton>
        </WorkbenchCommandHint>
        <WorkbenchCommandHint v-else detached :label="zh ? '检查目标存储' : 'Check storage target'" :disabled-reason="busyReason ?? checkReason">
          <ElButton type="primary" :loading="busy" :disabled="Boolean(checkReason)" @click="reviewTarget">
            {{ selectedMode === 'local' && currentMode === 'local' ? (zh ? '保存服务地址' : 'Save service address') : (zh ? '检查并统计' : 'Check and review') }}
          </ElButton>
        </WorkbenchCommandHint>
      </div>
    </template>
  </ElDialog>
</template>

<style scoped>
@reference "../../../styles/tailwind.css";

.storage-settings {
  max-height: calc(100dvh - 200px);
  min-height: 80px;
  overflow-y: auto;
  overscroll-behavior: contain;
  line-height: 1.55;
  color: var(--wb-text);
}

.storage-settings__current,
.storage-settings__identity,
.storage-settings__recovery-actions,
.storage-settings__warning {
  display: flex;
  @apply gap-2;
  align-items: center;
}

.storage-settings__current {
  @apply py-3 px-4;
  background: var(--wb-workspace-bg);
  border-radius: 10px;
  flex-wrap: wrap;
}

.storage-settings__current strong { color: var(--wb-text-strong); }

.storage-settings__current span {
  @apply ml-auto;
  font-size: 12px;
  color: var(--wb-muted);
}

.storage-settings__current.is-offline > span,
.storage-settings__error {
  color: var(--wb-danger);
}

.storage-settings__field { color: var(--wb-text-strong); }
.storage-settings__field :deep(.workbench-command-hint-anchor) { width: 100%; }
.storage-settings__field > span:first-child { font-size: 13px; font-weight: 550; }
.storage-settings__review,
.storage-settings__warning { border-radius: 10px; }
.storage-settings__review { border: 1px solid var(--wb-separator); }
.storage-settings__review header span,
.storage-settings__identity { color: var(--wb-positive); }
.storage-settings__identity { overflow-wrap: anywhere; }
.storage-settings__identity svg { flex: none; }
.storage-settings__identity.is-different { color: var(--wb-warning); }
.storage-settings__review dl {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  @apply gap-3 my-4;
}

.storage-settings__hint,
.storage-settings__review dt,
.storage-settings__review p,
.storage-settings__warning p {
  color: var(--wb-muted);
  font-size: 13px;
  line-height: 1.6;
}

.storage-settings__review dd {
  color: var(--wb-text-strong);
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.storage-settings__warning {
  background: color-mix(in srgb, var(--wb-warning) 7%, var(--wb-surface));
  @apply p-4;
  align-items: flex-start;
  color: var(--wb-warning);
}

.storage-settings__warning svg { flex: none; @apply mt-1; }
.storage-settings__warning p { @apply m-0 mt-1; }
.storage-settings__recovery-actions {
  justify-content: flex-end;
  flex-wrap: wrap;
  @apply mt-4;
}
.storage-settings__recovery-actions :deep(.el-button) { @apply m-0; }
.storage-settings__recovery-actions :deep(.el-button:first-child) { @apply mr-auto; }
.storage-settings__recovery-actions :deep(.el-button > span) { @apply gap-1; }
.storage-settings__keep { text-align: left; }
.storage-settings__keep :deep(.el-button) { color: var(--wb-muted); font-size: 13px; }
.storage-settings__error { overflow-wrap: anywhere; }

@media (max-width: 520px) {
  .storage-settings__review dl { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .storage-settings__review header { @apply gap-1; }
  .storage-settings__review header strong { font-size: 13px; }
  .storage-settings__recovery-actions { display: grid; grid-template-columns: minmax(0, 1fr); }
  .storage-settings__footer { @apply gap-y-3; }
  .storage-settings__footer :deep(> .workbench-command-hint-anchor),
  .storage-settings__footer :deep(> .workbench-command-hint-anchor .el-button) { width: 100%; }
}
</style>
