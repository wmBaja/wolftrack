<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { PluginContext } from '@wolftrack/plugin-sdk'

const props = defineProps<{
  data: PluginContext['data']
  storage: PluginContext['storage']
  backend: PluginContext['backend']
  storageKey: string
  title?: string
}>()

interface Statistic {
  min: number
  max: number
  mean: number
  count: number
}

const selected = ref<string[]>(props.storage.get<string[]>(props.storageKey) ?? [])
const availableSignals = computed(() => props.data.availableSignals())
const { snapshot, refresh } = props.data.useSignals(`signal-statistics:${props.storageKey}`, selected)
const statistics = ref<Record<string, Statistic>>({})
const status = ref('Loading log statistics…')
let requestRevision = 0

async function loadStatistics() {
  const revision = ++requestRevision
  if (selected.value.length === 0) {
    statistics.value = {}
    status.value = 'Choose one or more signals.'
    return
  }

  try {
    const response = await props.backend.fetch('/summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signals: selected.value }),
    })
    if (!response.ok) throw new Error(`Statistics request failed (${response.status})`)
    const result = await response.json() as {
      status: { status: string }
      statistics: Record<string, Statistic>
    }
    if (revision !== requestRevision) return
    statistics.value = result.statistics
    status.value = result.status.status === 'ready'
      ? (Object.keys(result.statistics).length ? '' : 'No indexed samples for these signals.')
      : 'Load a log file and wait for indexing to finish.'
  } catch (error) {
    if (revision === requestRevision) {
      status.value = error instanceof Error ? error.message : 'Could not load statistics.'
      statistics.value = {}
    }
  }
}

function updateSelection(event: Event) {
  const select = event.target as HTMLSelectElement
  selected.value = [...select.selectedOptions].map((option) => option.value)
  props.storage.set(props.storageKey, selected.value)
}

watch(() => [selected.value.join('\u0000'), snapshot.value.revision], () => void loadStatistics())
onMounted(() => {
  void refresh()
  void loadStatistics()
})

defineExpose({ refresh: loadStatistics })
</script>

<template>
  <section class="statistics-panel">
    <h2 v-if="title">{{ title }}</h2>
    <label class="statistics-panel__label">
      Signals
      <select multiple :value="selected" @change="updateSelection">
        <option v-for="signal in availableSignals" :key="signal.id" :value="signal.id">
          {{ signal.name }}<template v-if="signal.unit"> ({{ signal.unit }})</template>
        </option>
      </select>
    </label>
    <p v-if="status" class="statistics-panel__status" role="status">{{ status }}</p>
    <table v-if="Object.keys(statistics).length" class="statistics-panel__table">
      <thead><tr><th>Signal</th><th>Min</th><th>Max</th><th>Mean</th><th>Samples</th></tr></thead>
      <tbody>
        <tr v-for="signalId in selected" v-show="statistics[signalId]" :key="signalId">
          <th scope="row">{{ signalId }}</th>
          <td>{{ statistics[signalId]?.min }}</td>
          <td>{{ statistics[signalId]?.max }}</td>
          <td>{{ statistics[signalId]?.mean.toPrecision(5) }}</td>
          <td>{{ statistics[signalId]?.count }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
.statistics-panel { display: flex; flex-direction: column; gap: 12px; height: 100%; overflow: auto; padding: 12px; }
.statistics-panel h2 { margin: 0; font-size: 16px; }
.statistics-panel__label { display: flex; flex-direction: column; gap: 5px; color: var(--color-text-muted); font-size: 12px; }
.statistics-panel select { min-height: 84px; padding: 5px; border: 1px solid var(--color-border); border-radius: 4px; background: var(--color-panel); color: var(--color-text); }
.statistics-panel__status { margin: 0; color: var(--color-text-muted); font-size: 12px; }
.statistics-panel__table { width: 100%; border-collapse: collapse; font-size: 12px; }
.statistics-panel__table th, .statistics-panel__table td { padding: 5px; border-bottom: 1px solid var(--color-border); text-align: right; font-variant-numeric: tabular-nums; }
.statistics-panel__table th:first-child { max-width: 180px; overflow: hidden; text-align: left; text-overflow: ellipsis; }
</style>
