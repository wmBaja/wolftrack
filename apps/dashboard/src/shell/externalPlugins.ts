import { shallowRef } from 'vue'
import type { InstalledPlugin, PluginContext, PluginManifest } from '@wolftrack/plugin-sdk'
import { isApiCompatible, validatePluginManifest } from '@wolftrack/plugin-sdk/manifest'
import { createPluginContext, disposePluginContext } from './pluginContext'
import { getVisualizerBase, visualizerFetch } from '@/core/backendClient'

export interface PluginState extends InstalledPlugin {
  status: 'enabled' | 'disabled' | 'error'
  error?: string
}

export const externalPlugins = shallowRef<PluginState[]>([])
const active = new Map<string, { dispose: () => void; context: PluginContext; stylesheet?: HTMLLinkElement }>()
const DASHBOARD_API = '1.0.0'

function pluginUrl(manifest: PluginManifest, file: string) {
  const suffix = file.split('/').map(encodeURIComponent).join('/')
  if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
    return `${window.location.origin}/__wolftrack_plugins/${manifest.id}/${manifest.version}/${suffix}`
  }
  return `wolftrack-plugin://${manifest.id}/${manifest.version}/${suffix}`
}

async function getVisualizerApiVersion(): Promise<string> {
  const base = await getVisualizerBase()
  const response = await visualizerFetch(`${base}/api/version`)
  if (!response.ok) throw new Error(`Backend version request failed (${response.status})`)
  const version = (await response.json()).visualizerApi
  if (typeof version !== 'string') throw new Error('Backend did not report its plugin API version')
  return version
}

async function activatePlugin(manifest: PluginManifest): Promise<void> {
  const context = createPluginContext(manifest.id, {
    external: true,
    permissions: manifest.permissions ?? [],
  })
  try {
    const module = await import(/* @vite-ignore */ pluginUrl(manifest, manifest.ui.entry)) as {
      activate?: (context: PluginContext) => void | (() => void)
    }
    if (typeof module.activate !== 'function') throw new Error('Plugin UI must export activate(context)')
    const dispose = module.activate(context)
    const stylesheet = manifest.ui.css ? document.createElement('link') : undefined
    if (stylesheet) {
      stylesheet.rel = 'stylesheet'
      stylesheet.href = pluginUrl(manifest, manifest.ui.css!)
      stylesheet.dataset.pluginId = manifest.id
      document.head.append(stylesheet)
    }
    active.set(manifest.id, {
      dispose: typeof dispose === 'function' ? dispose : () => {},
      context,
      stylesheet,
    })
  } catch (error) {
    disposePluginContext(context)
    throw error
  }
}

export function deactivatePlugin(id: string) {
  const registration = active.get(id)
  if (!registration) return
  try { registration.dispose() }
  catch (error) { console.error(`Plugin ${id} cleanup failed`, error) }
  finally {
    disposePluginContext(registration.context)
    registration.stylesheet?.remove()
    active.delete(id)
  }
}

export async function loadExternalPlugins() {
  if (!window.electronAPI?.plugins) return
  for (const id of active.keys()) deactivatePlugin(id)
  const installed = await window.electronAPI.plugins.list()
  let visualizerApi = ''
  try {
    visualizerApi = await getVisualizerApiVersion()
  } catch {
    // Keep plugin rows visible and report incompatibility when no running backend can verify them.
  }
  const states: PluginState[] = []
  for (const item of installed.plugins) {
    if (item.manifestError) {
      states.push({ ...item, id: item.id, name: item.id, version: item.version, engines: { dashboardApi: '', visualizerApi: '' }, ui: { entry: '' }, location: item.path, status: 'error', error: item.manifestError })
      continue
    }
    let manifest: PluginManifest
    try {
      manifest = validatePluginManifest(item.manifest)
      if (!isApiCompatible(manifest.engines.dashboardApi, DASHBOARD_API)
        || !visualizerApi || !isApiCompatible(manifest.engines.visualizerApi, visualizerApi)) {
        throw new Error('Plugin API version is incompatible with this WolfTrack version')
      }
      if (installed.safeMode || !item.enabled) {
        states.push({ ...manifest, location: item.path, enabled: false, status: 'disabled' })
        continue
      }
      await activatePlugin(manifest)
      states.push({ ...manifest, location: item.path, enabled: true, status: 'enabled' })
    } catch (error) {
      states.push({ ...item.manifest, id: item.id, name: item.manifest?.name ?? item.id,
        version: item.version, engines: item.manifest?.engines ?? { dashboardApi: '', visualizerApi: '' },
        ui: item.manifest?.ui ?? { entry: '' }, location: item.path, enabled: false,
        status: 'error', error: error instanceof Error ? error.message : String(error) })
    }
  }
  externalPlugins.value = states
}

export async function setPluginEnabled(id: string, enabled: boolean) {
  if (enabled) {
    const plugin = externalPlugins.value.find((item) => item.id === id)
    if (!plugin) throw new Error('Plugin is not installed')
    const version = await getVisualizerApiVersion()
    if (!isApiCompatible(plugin.engines.dashboardApi, DASHBOARD_API)
      || !isApiCompatible(plugin.engines.visualizerApi, version)) {
      throw new Error('Plugin API version is incompatible with this WolfTrack version')
    }
  }
  const next = await window.electronAPI!.plugins.setEnabled(id, enabled)
  if (!next) deactivatePlugin(id)
  externalPlugins.value = externalPlugins.value.map((plugin) => plugin.id === id
    ? { ...plugin, enabled: next, status: next ? plugin.status : 'disabled', error: next ? plugin.error : undefined }
    : plugin)
  if (next) await loadExternalPlugins()
}

export function removeExternalPlugin(id: string) {
  deactivatePlugin(id)
  externalPlugins.value = externalPlugins.value.filter((plugin) => plugin.id !== id)
}
