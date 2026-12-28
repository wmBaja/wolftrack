<script setup lang="ts">
import { computed, ref } from 'vue'

defineProps<{ widgetId: string }>()
const count = ref(0)
const doubled = computed(() => count.value * 2)
</script>

<template>
  <section class="sample-plugin-card" :data-widget-id="widgetId">
    <h2>Sample plugin is active</h2>
    <p>Count: {{ count }}</p>
    <p>Computed value: {{ doubled }}</p>
    <button type="button" @click="count++">Increment</button>
  </section>
</template>

<style>
.sample-plugin-card { display: grid; gap: 8px; padding: 16px; color: var(--color-text); }
</style>
