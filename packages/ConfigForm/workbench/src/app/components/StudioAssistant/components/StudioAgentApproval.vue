<script setup lang="ts">
import { FileCheck2, GitCompareArrows } from '@lucide/vue'
import ControlHint from '../../../../components/ControlHint.vue'

const props = defineProps<{
  chinese: boolean
  count: number
  changes: readonly string[]
  removed: readonly string[]
  reviewed: boolean
  removalAccepted: boolean
  reviewReason?: string
  approveReason?: string
}>()
const emit = defineEmits<{
  'review': [event: MouseEvent]
  'approve': []
  'reject': []
  'update:removalAccepted': [value: boolean]
}>()
</script>

<template>
  <section class="studio-approval" :aria-label="props.chinese ? '修改提案' : 'Change proposal'">
    <header>
      <FileCheck2 :size="16" aria-hidden="true" />
      <strong>{{ props.chinese ? '修改提案' : 'Change proposal' }}</strong>
      <span>{{ props.chinese ? `${props.count} 项修改` : `${props.count} ${props.count === 1 ? 'change' : 'changes'}` }}</span>
      <span class="studio-approval__status" role="status">{{ props.reviewed ? (props.chinese ? '已查看' : 'Reviewed') : (props.chinese ? '待审阅' : 'Review pending') }}</span>
    </header>
    <ul class="studio-approval__changes">
      <li v-for="change in props.changes" :key="change">
        {{ change }}
      </li>
    </ul>
    <div v-if="props.removed.length" class="studio-approval__removals">
      <strong>{{ props.chinese ? '拟移除的内容' : 'Proposed removals' }}</strong>
      <ul>
        <li v-for="(item, index) in props.removed" :key="index">
          {{ item }}
        </li>
      </ul>
      <ElCheckbox :model-value="props.removalAccepted" @update:model-value="emit('update:removalAccepted', $event === true)">
        {{ props.chinese ? '确认移除上述内容' : 'Confirm these removals' }}
      </ElCheckbox>
    </div>
    <footer>
      <ControlHint :reason="props.reviewReason">
        <ElButton :type="props.reviewed ? undefined : 'primary'" native-type="button" size="small" :disabled="Boolean(props.reviewReason)" @click="emit('review', $event)">
          <GitCompareArrows :size="14" aria-hidden="true" />
          {{ props.chinese ? '查看改动' : 'Review changes' }}
        </ElButton>
      </ControlHint>
      <div class="studio-approval__decisions">
        <ElButton native-type="button" size="small" @click="emit('reject')">
          {{ props.chinese ? '拒绝' : 'Reject' }}
        </ElButton>
        <ControlHint :reason="props.approveReason">
          <ElButton :type="props.reviewed ? 'primary' : undefined" native-type="button" size="small" :disabled="Boolean(props.approveReason)" @click="emit('approve')">
            {{ props.chinese ? '批准' : 'Approve' }}
          </ElButton>
        </ControlHint>
      </div>
    </footer>
  </section>
</template>

<style scoped>
@reference "../../../../styles/tailwind.css";

.studio-approval {
  display: grid;
  min-width: 0;
  @apply gap-2 p-2;
  border: 1px solid var(--wb-control-border);
  border-radius: 8px;
  color: var(--wb-text);
  background: var(--wb-surface-raised);
  font-size: 12px;
}

.studio-approval :is(header, footer),
.studio-approval__decisions {
  display: flex;
  flex-wrap: wrap;
  @apply gap-2;
  align-items: center;
}

.studio-approval header svg { color: var(--wb-accent-text); }
.studio-approval header span { color: var(--wb-muted); }
.studio-approval header .studio-approval__status { @apply ms-auto; color: var(--wb-accent-text); }
.studio-approval__changes { max-height: 74px; @apply m-0 ps-4; overflow: auto; overflow-wrap: anywhere; }
.studio-approval footer { justify-content: space-between; }
.studio-approval footer :deep(.el-button) { @apply gap-1 ml-0; }

.studio-approval__removals {
  color: var(--wb-danger);
  overflow-wrap: anywhere;
}

.studio-approval__removals ul {
  max-height: 90px;
  @apply my-1 ps-4;
  overflow: auto;
}

@media (max-width: 480px) {
  .studio-approval footer :deep(.el-button) { min-height: 38px; }
}
</style>
