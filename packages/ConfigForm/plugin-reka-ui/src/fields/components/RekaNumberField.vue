<script setup lang="ts">
import type { RekaFieldEmits, RekaFieldProps } from '../../types'
import { NumberFieldDecrement, NumberFieldIncrement, NumberFieldInput, NumberFieldRoot } from 'reka-ui'
import FieldFrame from './FieldFrame.vue'

defineOptions({ name: 'RekaNumberField', inheritAttrs: false })
const props = defineProps<RekaFieldProps & {
  modelValue?: number | null
  min?: number
  max?: number
  step?: number
  locale?: string
  formatOptions?: Intl.NumberFormatOptions
}>()
const emit = defineEmits<RekaFieldEmits<number | undefined>>()

function update(value: number | undefined) {
  if (value !== (props.modelValue ?? undefined))
    emit('update:modelValue', value)
}
</script>

<template>
  <FieldFrame v-slot="{ required }" v-bind="$attrs" kind="RekaNumberField" :control="props" @blur="emit('blur')">
    <NumberFieldRoot
      :model-value="props.modelValue ?? null"
      :name="props.name"
      :disabled="props.disabled"
      :required="required"
      :min="props.min"
      :max="props.max"
      :step="props.step"
      :locale="props.locale"
      :format-options="props.formatOptions"
      @update:model-value="update"
    >
      <span :title="props.min !== undefined && !props.disabled && props.modelValue === props.min ? '已达最小值，增大后可再次减少。' : undefined">
        <NumberFieldDecrement>−</NumberFieldDecrement>
      </span>
      <NumberFieldInput v-bind="$attrs" />
      <span :title="props.max !== undefined && !props.disabled && props.modelValue === props.max ? '已达最大值，减小后可再次增加。' : undefined">
        <NumberFieldIncrement>+</NumberFieldIncrement>
      </span>
    </NumberFieldRoot>
  </FieldFrame>
</template>
