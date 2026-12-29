import type { PluginContext } from '@wolftrack/plugin-sdk'
import { computed } from 'vue'
import { useTimeSeriesData } from '@/core/composables/useTimeSeriesData'
import { useDbcStore } from '@/core/stores/dbcStore'
import { getVisualizerBase, visualizerFetch } from '@/core/backendClient'
import { commands, panels, views, widgets } from './registries'

const contextDisposers = new WeakMap<PluginContext, Set<() => void>>()

export function createPluginContext(pluginId = 'core', options: { permissions?: string[]; external?: boolean } = {}): PluginContext {
  const storagePrefix = `wolftrack-plugin:${pluginId}:`
  const permissions = new Set(options.permissions ?? ['data:read', 'storage', 'backend'])
  const disposers = new Set<() => void>()
  const track = <T>(register: (contribution: T) => () => void) => (contribution: T) => {
    const unregister = register(contribution)
    const dispose = () => { unregister(); disposers.delete(dispose) }
    disposers.add(dispose)
    return dispose
  }
  const context: PluginContext = {
    widgets: {
      register: track((contribution) => widgets.register({ ...contribution, pluginId: options.external ? pluginId : contribution.pluginId })),
    },
    views: { register: track((contribution) => views.register({ ...contribution, pluginId: options.external ? pluginId : contribution.pluginId })) },
    panels: { register: track((contribution) => panels.register(contribution)) },
    commands: { register: track((contribution) => commands.register(contribution)) },
    data: {
      contextId: 'shared',
      useSignals(consumerId, signalIds) {
        if (!permissions.has('data:read')) throw new Error(`Plugin ${pluginId} does not have data:read permission`)
        const signals = 'value' in signalIds ? computed(() => signalIds.value) : signalIds
        return useTimeSeriesData(consumerId, signals)
      },
      availableSignals() {
        if (!permissions.has('data:read')) throw new Error(`Plugin ${pluginId} does not have data:read permission`)
        return useDbcStore().signals.map(({ id, name, unit }) => ({ id, name, unit }))
      },
    },
    storage: {
      get<T>(key: string) {
        if (!permissions.has('storage')) throw new Error(`Plugin ${pluginId} does not have storage permission`)
        const raw = localStorage.getItem(storagePrefix + key)
        if (raw === null) return undefined
        try {
          return JSON.parse(raw) as T
        } catch {
          return undefined
        }
      },
      set<T>(key: string, value: T) {
        if (!permissions.has('storage')) throw new Error(`Plugin ${pluginId} does not have storage permission`)
        localStorage.setItem(storagePrefix + key, JSON.stringify(value))
      },
      remove(key) {
        if (!permissions.has('storage')) throw new Error(`Plugin ${pluginId} does not have storage permission`)
        localStorage.removeItem(storagePrefix + key)
      },
    },
    backend: {
      async fetch(path, init) {
        if (!permissions.has('backend')) throw new Error(`Plugin ${pluginId} does not have backend permission`)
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
        return visualizerFetch(`${base}/api/${options.external ? `plugins/${pluginId}` : pluginId}${path}`, init)
      },
    },
    electron: {
      openFile(filters) {
        return window.electronAPI?.files.openFile(filters) ?? Promise.resolve(null)
      },
    },
  }
  contextDisposers.set(context, disposers)
  return context
}

export function disposePluginContext(context: PluginContext) {
  for (const dispose of [...(contextDisposers.get(context) ?? [])].reverse()) dispose()
  contextDisposers.delete(context)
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
