<script setup lang="ts">
import type { RekaFieldEmits, RekaFieldProps } from '../../types'
import { SliderRange, SliderRoot, SliderThumb, SliderTrack } from 'reka-ui'
import { partAttrs } from '../../utils'
import FieldFrame from './FieldFrame.vue'

defineOptions({ name: 'RekaSlider', inheritAttrs: false })
const props = defineProps<RekaFieldProps & {
  modelValue?: number[] | null
  min?: number
  max?: number
  step?: number
  minStepsBetweenThumbs?: number
}>()
const emit = defineEmits<RekaFieldEmits<number[] | undefined>>()
</script>

<template>
  <FieldFrame v-slot="{ required }" v-bind="$attrs" kind="RekaSlider" :control="props" @blur="emit('blur')">
    <SliderRoot
      :model-value="props.modelValue?.length ? props.modelValue : [props.min ?? 0]"
      :min="props.min"
      :max="props.max"
      :step="props.step"
      :min-steps-between-thumbs="props.minStepsBetweenThumbs"
      :disabled="props.disabled"
      :required="required"
      :name="props.name"
      style="position: relative; display: flex; align-items: center; min-width: 6rem; height: 1.5rem; touch-action: none"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <SliderTrack style="position: relative; flex: 1; height: 4px; background: #8884">
        <SliderRange style="position: absolute; height: 100%; background: currentColor" />
      </SliderTrack>
      <SliderThumb
        v-for="index in props.modelValue?.length || 1"
        :key="index"
        v-bind="partAttrs($attrs, index - 1)"
        style="display: block; width: 1rem; height: 1rem; background: currentColor; border-radius: 50%"
      />
    </SliderRoot>
  </FieldFrame>
</template>
