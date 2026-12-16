<script setup lang="ts">
import { ref } from 'vue'
import type { PluginContext } from '@wolftrack/plugin-sdk'
import BaseWidget from '@/core/components/BaseWidget.vue'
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
  <BaseWidget :widget-id="widgetId" icon="∑" @refresh="panel?.refresh()">
    <SignalStatisticsPanel
      ref="panel"
      :data="data"
      :storage="storage"
      :backend="backend"
      :storage-key="`widget:${props.widgetId}:signals`"
      title=""
    />
  </BaseWidget>
</template>
