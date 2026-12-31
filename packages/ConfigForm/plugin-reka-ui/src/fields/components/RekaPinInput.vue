<script setup lang="ts">
import type { RekaFieldEmits, RekaFieldProps } from '../../types'
import { PinInputInput, PinInputRoot } from 'reka-ui'
import { partAttrs } from '../../utils'
import FieldFrame from './FieldFrame.vue'

defineOptions({ name: 'RekaPinInput', inheritAttrs: false })
const props = withDefaults(defineProps<RekaFieldProps & {
  modelValue?: string[] | null
  length?: number
  mask?: boolean
  otp?: boolean
  placeholder?: string
}>(), { length: 6 })
const emit = defineEmits<RekaFieldEmits<string[]>>()
</script>

<template>
  <FieldFrame v-slot="{ required }" v-bind="$attrs" kind="RekaPinInput" :control="props" @blur="emit('blur')">
    <PinInputRoot
      :model-value="props.modelValue ?? []"
      :disabled="props.disabled"
      :name="props.name"
      :required="required"
      :mask="props.mask"
      :otp="props.otp"
      :placeholder="props.placeholder"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <PinInputInput
        v-for="index in props.length"
        :key="index"
        :index="index - 1"
        v-bind="partAttrs($attrs, index - 1)"
        style="width: 2em; text-align: center"
      />
    </PinInputRoot>
  </FieldFrame>
</template>
