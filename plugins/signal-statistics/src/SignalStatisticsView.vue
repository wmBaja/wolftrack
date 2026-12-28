<script setup lang="ts">
import SignalStatisticsPanel from './SignalStatisticsPanel.vue'
import type { PluginContext } from '@wolftrack/plugin-sdk'

defineProps<{
  data: PluginContext['data']
  storage: PluginContext['storage']
  backend: PluginContext['backend']
}>()
</script>

<template>
  <SignalStatisticsPanel
    :data="data"
    :storage="storage"
    :backend="backend"
    storage-key="view:signals"
    title="Signal Statistics"
  />
</template>
