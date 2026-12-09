import type { PluginContext } from '@wolftrack/plugin-sdk'
import { computed } from 'vue'
import { useTimeSeriesData } from '@/core/composables/useTimeSeriesData'
import { useDbcStore } from '@/core/stores/dbcStore'
import { getVisualizerBase, visualizerFetch } from '@/core/backendClient'
import { commands, panels, views, widgets } from './registries'

export function createPluginContext(pluginId = 'core'): PluginContext {
  const storagePrefix = `wolftrack-plugin:${pluginId}:`
  return {
    widgets: {
      register(contribution) {
        return widgets.register(contribution)
      },
    },
    views,
    panels,
    commands,
    data: {
      contextId: 'shared',
      useSignals(consumerId, signalIds) {
        const signals = 'value' in signalIds ? computed(() => signalIds.value) : signalIds
        return useTimeSeriesData(consumerId, signals)
      },
      availableSignals() {
        return useDbcStore().signals.map(({ id, name, unit }) => ({ id, name, unit }))
      },
    },
    storage: {
      get<T>(key: string) {
        const raw = localStorage.getItem(storagePrefix + key)
        if (raw === null) return undefined
        try {
          return JSON.parse(raw) as T
        } catch {
          return undefined
        }
      },
      set<T>(key: string, value: T) {
        localStorage.setItem(storagePrefix + key, JSON.stringify(value))
      },
      remove(key) {
        localStorage.removeItem(storagePrefix + key)
      },
    },
    backend: {
      async fetch(path, init) {
        let decodedPath: string
        try {
          decodedPath = decodeURIComponent(path)
        } catch {
          throw new Error('Feature backend path has invalid encoding')
        }
        if (!path.startsWith('/') || decodedPath.includes('\\')
          || decodedPath.split(/[/?#]/).some((segment) => segment === '.' || segment === '..')) {
          throw new Error('Feature backend paths must be absolute paths without traversal')
        }
        const base = await getVisualizerBase()
        return visualizerFetch(`${base}/api/${pluginId}${path}`, init)
      },
    },
    electron: {
      openFile(filters) {
        return window.electronAPI?.files.openFile(filters) ?? Promise.resolve(null)
      },
    },
  }
}

export function activateFeatures(modules: Record<string, unknown>, context?: PluginContext) {
  const disposers: Array<() => void> = []
  for (const [modulePath, module] of Object.entries(modules)) {
    if (!module || typeof module !== 'object' || !('activate' in module)) continue
    const activate = (module as { activate?: (ctx: PluginContext) => void | (() => void) }).activate
    if (typeof activate !== 'function') continue
    const featureId = modulePath.match(/\/features\/([^/]+)\//)?.[1] ?? 'core'
    const cleanup = activate(context ?? createPluginContext(featureId))
    if (cleanup) disposers.push(cleanup)
  }
  return () => disposers.reverse().forEach((dispose) => dispose())
}
