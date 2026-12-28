<script setup lang="ts">
import { ref } from 'vue'
import type { PluginContext } from '@wolftrack/plugin-sdk'
import SignalStatisticsPanel from './SignalStatisticsPanel.vue'

const props = defineProps<{
  widgetId: string
  data: PluginContext['data']
  storage: PluginContext['storage']
  backend: PluginContext['backend']
}>()
const panel = ref<InstanceType<typeof SignalStatisticsPanel>>()
</script>

<template>
  <SignalStatisticsPanel
    ref="panel"
    :data="data"
    :storage="storage"
    :backend="backend"
    :storage-key="`widget:${props.widgetId}:signals`"
    title="Signal Statistics"
  />
</template>
