<script setup lang="ts">
import type { RekaFieldEmits, RekaFlagProps } from '../../types'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import FieldFrame from './FieldFrame.vue'

defineOptions({ name: 'RekaSwitch', inheritAttrs: false })
const props = defineProps<RekaFlagProps & { modelValue?: boolean | null }>()
const emit = defineEmits<RekaFieldEmits<boolean>>()
</script>

<template>
  <FieldFrame v-slot="{ required }" v-bind="$attrs" kind="RekaSwitch" :control="props" @blur="emit('blur')">
    <SwitchRoot
      v-bind="$attrs"
      :model-value="props.modelValue ?? false"
      :disabled="props.disabled"
      :name="props.name"
      :required="required"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <SwitchThumb aria-hidden="true">
        {{ props.modelValue ? props.trueLabel ?? '开' : props.falseLabel ?? '关' }}
      </SwitchThumb>
      <slot />
    </SwitchRoot>
  </FieldFrame>
</template>
