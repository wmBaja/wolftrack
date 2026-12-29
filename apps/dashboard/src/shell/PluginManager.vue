<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { externalPlugins, loadExternalPlugins, removeExternalPlugin, setPluginEnabled } from './externalPlugins'

const open = ref(false)
const safeMode = ref(false)
const busy = ref(false)
const error = ref('')
const releaseUrl = ref('')

async function refresh() {
  try {
    await loadExternalPlugins()
    const state = await window.electronAPI?.plugins.list()
    safeMode.value = state?.safeMode ?? false
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  }
}

onMounted(() => { void refresh() })

async function install(unpacked = false) {
  busy.value = true
  error.value = ''
  try {
    if (unpacked) await window.electronAPI?.plugins.loadUnpacked()
    else await window.electronAPI?.plugins.install()
    await refresh()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally { busy.value = false }
}

async function updateFromUrl(id: string) {
  if (!releaseUrl.value.trim()) {
    error.value = 'Enter the release .wtplugin URL first.'
    return
  }
  busy.value = true
  error.value = ''
  try {
    await window.electronAPI?.plugins.installFromUrl(releaseUrl.value.trim(), id)
    releaseUrl.value = ''
    await refresh()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally { busy.value = false }
}

async function rollback(id: string) {
  busy.value = true
  error.value = ''
  try {
    await window.electronAPI?.plugins.rollback(id)
    await refresh()
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause) }
  finally { busy.value = false }
}

async function toggle(id: string, enabled: boolean) {
  busy.value = true
  error.value = ''
  try { await setPluginEnabled(id, enabled) }
  catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause) }
  finally { busy.value = false }
}

async function uninstall(id: string) {
  busy.value = true
  error.value = ''
  try {
    await window.electronAPI?.plugins.uninstall(id)
    removeExternalPlugin(id)
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause) }
  finally { busy.value = false }
}
</script>

<template>
  <button class="plugin-manager-trigger" type="button" aria-label="Manage plugins" @click="open = true">Plugins</button>
  <div v-if="open" class="plugin-manager-backdrop" @click.self="open = false">
    <section class="plugin-manager" role="dialog" aria-modal="true" aria-labelledby="plugin-manager-title">
      <header class="flex items-center justify-between border-b border-[var(--color-border)] p-4">
        <h2 id="plugin-manager-title" class="text-lg font-semibold">Plugin Manager</h2>
        <button type="button" aria-label="Close plugin manager" @click="open = false">×</button>
      </header>
      <div class="p-4">
        <p v-if="safeMode" role="status" class="mb-3 text-amber-500">Safe mode is active. Plugins start disabled for this launch.</p>
        <p v-if="error" role="alert" class="mb-3 text-red-400">{{ error }}</p>
        <ul class="mb-4 flex flex-col gap-2">
          <li v-for="plugin in externalPlugins" :key="plugin.id" class="flex items-center justify-between rounded border border-[var(--color-border)] p-3">
            <div>
              <div class="font-medium">{{ plugin.name }} <span class="text-sm opacity-70">{{ plugin.version }}</span></div>
              <div v-if="plugin.error" class="text-sm text-red-400">{{ plugin.error }}</div>
              <div v-else class="text-sm opacity-70">{{ plugin.status }}</div>
            </div>
            <div class="flex gap-2">
              <button v-if="plugin.configuredEnabled || plugin.status !== 'error'" type="button" :disabled="busy || safeMode" @click="toggle(plugin.id, !(plugin.configuredEnabled ?? plugin.enabled))">
                {{ (plugin.configuredEnabled ?? plugin.enabled) ? 'Disable' : 'Enable' }}
              </button>
              <button type="button" :disabled="busy" @click="uninstall(plugin.id)">Uninstall</button>
            </div>
            <div v-if="plugin.previousVersions?.length" class="mt-2 flex items-center gap-2 text-sm">
              <span>Previous version: {{ plugin.previousVersions?.[0]?.version }}</span>
              <button type="button" :disabled="busy" @click="rollback(plugin.id)">Rollback</button>
            </div>
            <div class="mt-2 flex gap-2">
              <input v-model="releaseUrl" aria-label="Plugin release URL" type="url" placeholder="HTTPS .wtplugin release URL">
              <button type="button" :disabled="busy || !releaseUrl.trim()" @click="updateFromUrl(plugin.id)">Update</button>
            </div>
          </li>
          <li v-if="externalPlugins.length === 0" class="opacity-70">No plugins installed.</li>
        </ul>
        <footer class="flex gap-2">
          <button type="button" :disabled="busy" @click="install()">Install/update .wtplugin</button>
          <button v-if="!safeMode" type="button" :disabled="busy" @click="install(true)">Load unpacked</button>
        </footer>
      </div>
    </section>
  </div>
</template>

<style scoped>
.plugin-manager-trigger, .plugin-manager button { border: 1px solid var(--color-border); border-radius: 6px; padding: 6px 10px; background: var(--color-bg); color: var(--color-text); }
.plugin-manager button:disabled { opacity: .5; }
.plugin-manager-backdrop { position: fixed; inset: 0; z-index: 5000; display: grid; place-items: center; background: rgb(0 0 0 / .55); }
.plugin-manager { width: min(620px, calc(100vw - 32px)); max-height: 80vh; overflow: auto; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-panel); color: var(--color-text); box-shadow: 0 16px 40px rgb(0 0 0 / .35); }
.plugin-manager input { min-width: 0; flex: 1; border: 1px solid var(--color-border); border-radius: 6px; padding: 6px 8px; background: var(--color-bg); color: var(--color-text); }
</style>
