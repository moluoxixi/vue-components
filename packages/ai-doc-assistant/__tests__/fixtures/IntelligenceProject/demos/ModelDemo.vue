<script setup lang="ts">
import * as UI from '@fixture/inventory/widgets/ModelSwitch'
import { ref } from 'vue'

const active = ref(false)
</script>

<template>
  <UI.default v-model="active">
    Toggle inventory details
  </UI.default>
</template>
