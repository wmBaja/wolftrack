<script setup lang="ts">
import { computed } from 'vue'
import { useWidgetStore } from '@/core/stores/widgetStore'

const props = defineProps<{ widgetId: string }>()
const store = useWidgetStore()
const widget = computed(() => store.getWidgetById(props.widgetId))
</script>

<template>
  <div class="missing-widget">
    <strong>Widget unavailable</strong>
    <span>The “{{ widget?.type }}” widget is not registered.</span>
    <button type="button" @click="store.removeWidget(props.widgetId)">Remove widget</button>
  </div>
</template>

<style scoped>
.missing-widget {
  display: flex;
  height: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  color: var(--color-muted);
  text-align: center;
}
.missing-widget button {
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: 5px;
  background: var(--color-bg);
  color: var(--color-text);
  cursor: pointer;
}
</style>
