<script setup lang="ts">
import type { LocalBackup, RecoveryPreview, TransferInput } from '../../../../shared'
import { Archive, Download, History, Upload } from '@lucide/vue'
import { ElMessage } from 'element-plus'
import { computed, ref, shallowRef, watch } from 'vue'
import { useResource } from '../../../composables/resource'
import { apiResponse, dateLabel, download, errorMessage, post, request } from '../../../services/api'
import { readTransferFiles } from '../../../services/transfer'

const props = defineProps<{ busy: boolean }>()
const emit = defineEmits<{ pending: [value: boolean], restored: [] }>()
const backups = useResource(signal => request<LocalBackup[]>('/storage/backup-local', { signal }))
type BackupSource = { id: string } | { input: TransferInput }
const preview = shallowRef<{ source: BackupSource, name: string, result: RecoveryPreview }>()
const file = ref<HTMLInputElement>()
const pending = ref('')
const error = ref('')
const showAll = ref(false)
const history = computed(() => showAll.value ? backups.value.value : backups.value.value?.slice(0, 3))
const disabled = computed(() => props.busy || Boolean(pending.value))
watch(() => props.busy, () => {
  preview.value = undefined
})

async function run(label: string, operation: () => Promise<void>) {
  if (disabled.value)
    return
  pending.value = label
  emit('pending', true)
  error.value = ''
  preview.value = undefined
  try {
    await operation()
  }
  catch (cause) {
    error.value = errorMessage(cause)
  }
  finally {
    pending.value = ''
    emit('pending', false)
  }
}
function saveLocal() {
  void run('正在创建本机备份', async () => {
    const backup = await post<LocalBackup>('/storage/backup-local', {})
    backups.refresh()
    ElMessage.success(`已备份 ${backup.count} 条示例和全部历史版本。`)
  })
}
function downloadJson() {
  void run('正在生成 JSON', async () => {
    const response = await apiResponse('/storage/backup')
    download(await response.blob(), 'component-intelligence-backup.json')
  })
}
function recover(source: BackupSource, fingerprint?: string) {
  return post<RecoveryPreview>('id' in source ? '/storage/restore-local' : '/storage/restore', {
    ...source,
    fingerprint,
    commit: Boolean(fingerprint),
  })
}
function check(item: LocalBackup | File) {
  void run('正在校验完整性和版本冲突', async () => {
    const source = 'id' in item ? { id: item.id } : { input: await readTransferFiles([item]) }
    const name = 'id' in item ? item.path : item.name
    preview.value = { source, name, result: await recover(source) }
  })
}
function selectFile() {
  const item = file.value?.files?.[0]
  if (file.value)
    file.value.value = ''
  if (item)
    check(item)
}
function restore() {
  const selection = preview.value
  if (!selection)
    return
  void run('正在恢复备份', async () => {
    const result = await recover(selection.source, selection.result.fingerprint)
    emit('restored')
    ElMessage.success(`恢复完成，库中共有 ${result.total} 条示例。`)
  })
}
</script>

<template>
  <section class="panel section" aria-labelledby="backup-title">
    <h2 id="backup-title">
      <Archive :size="16" /> 备份与恢复
    </h2>
    <p class="muted">
      本机备份保留所有项目的示例、文件和历史版本。小于 32 MiB 的备份也可下载为 JSON。
    </p>
    <div class="control-wrap" :title="disabled ? '当前操作完成后可继续备份或恢复。' : undefined">
      <fieldset :disabled="disabled" class="backup-controls">
        <div class="actions">
          <button type="button" class="button primary" @click="saveLocal">
            <Archive :size="15" /> 备份到本机
          </button>
          <button type="button" class="button" @click="downloadJson">
            <Download :size="15" /> 下载 JSON
          </button>
          <input ref="file" type="file" accept=".json,.zip" aria-label="恢复备份" hidden @change="selectFile">
          <button type="button" class="button" @click="file?.click()">
            <Upload :size="15" /> 从文件恢复
          </button>
        </div>
        <p v-if="backups.error.value" class="inline-error" role="alert">
          {{ backups.error.value }} <button type="button" class="subtle" @click="backups.refresh">
            重新加载
          </button>
        </p>
        <ul v-if="history?.length" class="backup-history">
          <li v-for="entry in history" :key="entry.id">
            <details>
              <summary>{{ dateLabel(entry.createdAt) }} · {{ entry.count }} 条</summary>
              <code>{{ entry.path }}</code>
            </details>
            <button type="button" class="subtle" @click="check(entry)">
              <History :size="14" /> 预检恢复
            </button>
          </li>
        </ul>
        <button v-if="(backups.value.value?.length ?? 0) > 3" type="button" class="subtle" :aria-expanded="showAll" @click="showAll = !showAll">
          {{ showAll ? '收起历史记录' : '查看全部备份' }}
        </button>
        <div v-if="preview" class="backup-preview" aria-live="polite">
          <small>{{ preview.name }}</small>
          <p>备份中有 {{ preview.result.incoming }} 条示例，将新增 {{ preview.result.added }} 条，恢复后共 {{ preview.result.total }} 条。</p>
          <div class="actions">
            <button v-if="preview.result.added" type="button" class="button primary" @click="restore">
              确认恢复
            </button>
            <button type="button" class="button" @click="preview = undefined">
              {{ preview.result.added ? '取消' : '无需恢复，关闭' }}
            </button>
          </div>
        </div>
      </fieldset>
    </div>
    <p v-if="pending" class="muted" role="status">
      {{ pending }}…
    </p>
    <p v-if="error" class="inline-error" role="alert">
      {{ error }}
    </p>
  </section>
</template>

<style scoped>
.backup-controls { min-inline-size: 0; border: 0; padding: 0; margin: 0; display: grid; gap: 12px; }
.backup-history { list-style: none; margin: 0; padding: 0; font-size: 13px; }
.backup-history li { display: flex; align-items: baseline; justify-content: space-between; gap: 4px 10px; padding-block: 8px; border-top: 1px solid var(--line); }
.backup-history details { min-width: 0; }
.backup-history code { display: block; margin-top: 4px; font-size: 12px; color: var(--muted); overflow-wrap: anywhere; }
.backup-history .subtle { display: inline-flex; align-items: center; gap: 4px; flex: none; }
.backup-preview { display: grid; gap: 10px; padding: 12px; border-radius: 6px; background: var(--accent-bg); }
</style>
