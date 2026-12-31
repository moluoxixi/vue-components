<script setup lang="ts">
import type { RekaFieldEmits, RekaFlagProps } from '../../types'
import { CheckboxIndicator, CheckboxRoot } from 'reka-ui'
import FieldFrame from './FieldFrame.vue'

defineOptions({ name: 'RekaCheckbox', inheritAttrs: false })
const props = defineProps<RekaFlagProps & { modelValue?: boolean | 'indeterminate' | null }>()
const emit = defineEmits<RekaFieldEmits<boolean | 'indeterminate'>>()
</script>

<template>
  <FieldFrame v-slot="{ required }" v-bind="$attrs" kind="RekaCheckbox" :control="props" @blur="emit('blur')">
    <CheckboxRoot
      v-bind="$attrs"
      :model-value="props.modelValue ?? false"
      :name="props.name"
      :disabled="props.disabled"
      :required="required"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <CheckboxIndicator force-mount aria-hidden="true">
        {{ props.modelValue === 'indeterminate' ? '−' : props.modelValue ? '✓' : '□' }}
      </CheckboxIndicator>
      <slot />
    </CheckboxRoot>
  </FieldFrame>
</template>
