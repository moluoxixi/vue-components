<script setup lang="ts">
import type { RekaFieldEmits, RekaFlagProps } from '../../types'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import FieldFrame from './FieldFrame.vue'

defineOptions({ name: 'RekaSwitch', inheritAttrs: false })
const props = defineProps<RekaFlagProps & { modelValue?: boolean | null }>()
const emit = defineEmits<RekaFieldEmits<boolean>>()
</script>

<template>
  <FieldFrame v-slot="{ ariaRequired }" v-bind="$attrs" kind="RekaSwitch" :control="props" @blur="emit('blur')">
    <SwitchRoot
      v-bind="$attrs"
      :model-value="props.modelValue ?? false"
      :disabled="props.disabled"
      :name="props.name"
      :required="props.required"
      as-child
      @update:model-value="emit('update:modelValue', $event)"
    >
      <button type="button" :aria-required="ariaRequired">
        <SwitchThumb aria-hidden="true">
          {{ props.modelValue ? props.trueLabel ?? '开' : props.falseLabel ?? '关' }}
        </SwitchThumb>
        <slot />
      </button>
    </SwitchRoot>
  </FieldFrame>
</template>
