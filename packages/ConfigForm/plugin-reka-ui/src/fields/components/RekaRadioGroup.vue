<script setup lang="ts">
import type { RekaFieldEmits, RekaFieldProps, RekaUiOption } from '../../types'
import { RadioGroupIndicator, RadioGroupItem, RadioGroupRoot } from 'reka-ui'
import FieldFrame from './FieldFrame.vue'

defineOptions({ name: 'RekaRadioGroup', inheritAttrs: false })
const props = defineProps<RekaFieldProps & {
  modelValue?: string | number | null
  options?: readonly RekaUiOption[]
}>()
const emit = defineEmits<RekaFieldEmits<string | number>>()

function update(value: unknown) {
  if (typeof value === 'string' || typeof value === 'number')
    emit('update:modelValue', value)
}
</script>

<template>
  <FieldFrame v-slot="{ ariaRequired }" v-bind="$attrs" kind="RekaRadioGroup" :control="props" @blur="emit('blur')">
    <RadioGroupRoot
      as-child
      :model-value="props.modelValue ?? null"
      :disabled="props.disabled"
      :name="props.name"
      :required="props.required"
      @update:model-value="update"
    >
      <div v-bind="$attrs" :aria-required="ariaRequired">
        <span v-for="option in props.options" :key="option.value" :title="option.disabled ? option.disabledReason ?? '选项已禁用，启用后可选。' : undefined">
          <RadioGroupItem :value="option.value" :disabled="option.disabled">
            <RadioGroupIndicator aria-hidden="true">●</RadioGroupIndicator>
            {{ option.label ?? option.value }}
          </RadioGroupItem>
        </span>
      </div>
    </RadioGroupRoot>
  </FieldFrame>
</template>
