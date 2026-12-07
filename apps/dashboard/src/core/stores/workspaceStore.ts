import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  WORKSPACE_VERSION,
  createDashboardTab,
  createViewTab,
  createWorkspaceDocument,
  parseWorkspaceDocument,
  parseWorkspaceImport,
  parseLegacyWidgets,
  type WorkspaceDocument,
  type WorkspaceTab,
} from '@/core/workspace'
import type { Widget } from '@/core/widgets'
import type { ViewContribution } from '@wolftrack/plugin-sdk'

const SAVE_DELAY_MS = 350
const WORKSPACE_STORAGE_KEY = 'wolftrack-workspace-dev'
const LEGACY_WIDGETS_KEY = 'dashboard-widgets'
const LEGACY_WIDGETS_BACKUP_KEY = 'dashboard-widgets-migrated-v1'

export const useWorkspaceStore = defineStore('workspace', () => {
  const document = ref<WorkspaceDocument>(createWorkspaceDocument())
  const loaded = ref(false)
  const importRevision = ref(0)
  const popoutsEnabled = ref(false)
  const popoutUrl = ref('')
  const recentlyClosedTabs: WorkspaceTab[] = []
  let replacementTabId: string | undefined
  let saveTimer: ReturnType<typeof setTimeout> | undefined

  const tabs = computed(() => document.value.tabs)
  const activeTab = computed(() => tabs.value.find(tab => tab.id === document.value.activeTabId))
  const activeDashboard = computed(() => activeTab.value?.kind === 'dashboard' ? activeTab.value : undefined)
  const widgetSignalIds = computed(() => [...new Set(tabs.value
    .filter((tab) => tab.kind === 'dashboard')
    .flatMap((tab) => tab.layout.widgets.flatMap((widget) => widget.signals))
    .filter(Boolean))])

  watch(document, scheduleSave, { deep: true })

  async function load() {
    if (loaded.value) return

    let stored: unknown = null
    let migrated = false
    if (window.electronAPI?.workspace) {
      try {
        stored = await window.electronAPI.workspace.load()
        const popoutConfig = await window.electronAPI.workspace.popoutConfig()
        popoutsEnabled.value = popoutConfig.enabled
        popoutUrl.value = popoutConfig.url
      } catch (error) {
        console.error('Failed to load workspace from app data:', error)
      }
    } else {
      const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY)
      if (raw) stored = parseJson(raw)
    }

    // A workspace created in browser/dev mode predates the Electron userData file.
    // Keep it when moving to the desktop persistence path instead of replacing it
    // with a fresh default document on the first Electron run.
    if (stored === null && window.electronAPI?.workspace) {
      const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY)
      if (raw) {
        stored = parseJson(raw)
        migrated = stored !== null
      }
    }

    const parsed = parseWorkspaceDocument(stored)
    const workspaceNeedsMigration = Boolean(stored && typeof stored === 'object'
      && 'version' in stored && stored.version !== WORKSPACE_VERSION)
    const legacyRaw = localStorage.getItem(LEGACY_WIDGETS_KEY)

    if (parsed) {
      document.value = parsed
    } else {
      const initial = createWorkspaceDocument()
      if (legacyRaw && !localStorage.getItem(LEGACY_WIDGETS_BACKUP_KEY)) {
        const legacyWidgets = parseLegacyWidgets(parseJson(legacyRaw))
        const firstDashboard = initial.tabs.find((tab) => tab.kind === 'dashboard')
        if (legacyWidgets && firstDashboard?.kind === 'dashboard') {
          firstDashboard.layout.widgets = legacyWidgets
        }
        migrated = true
      }
      document.value = initial
    }

    archiveLegacyWidgets(legacyRaw)
    loaded.value = true
    if (!parsed || migrated || workspaceNeedsMigration) await saveNow()
  }

  function scheduleSave() {
    if (!loaded.value) return
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => { void saveNow() }, SAVE_DELAY_MS)
  }

  async function saveNow() {
    if (!loaded.value) return
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = undefined
    try {
      // Electron IPC uses structured cloning, which cannot clone Vue's reactive
      // proxies. Serialize once and send a plain data snapshot across the bridge.
      const serialized = JSON.stringify(document.value)
      try {
        localStorage.setItem(WORKSPACE_STORAGE_KEY, serialized)
      } catch (error) {
        console.error('Failed to save workspace browser backup:', error)
      }

      if (window.electronAPI?.workspace) {
        await window.electronAPI.workspace.save(JSON.parse(serialized))
      } else {
        localStorage.setItem(WORKSPACE_STORAGE_KEY, serialized)
      }
    } catch (error) {
      console.error('Failed to save workspace:', error)
    }
  }

  function getDashboardTab(tabId?: string) {
    const tab = tabs.value.find((item) => item.id === (tabId ?? document.value.activeTabId))
    return tab?.kind === 'dashboard' ? tab : undefined
  }

  function setDashboardWidgets(tabId: string, widgets: Widget[]) {
    const tab = getDashboardTab(tabId)
    if (!tab) return
    tab.layout.widgets = widgets
  }

  function setDashboardTileState(tabId: string, state: Record<string, unknown> | null) {
    const tab = getDashboardTab(tabId)
    if (tab) tab.layout.state = state
  }

  function setDockviewLayout(state: Record<string, unknown> | null) {
    document.value.dockviewLayout = state
  }

  function addDashboard(title = `Dashboard ${tabs.value.filter(tab => tab.kind === 'dashboard').length + 1}`) {
    const tab = createDashboardTab(title)
    document.value.tabs.push(tab)
    document.value.activeTabId = tab.id
    return tab
  }

  function addView(view: ViewContribution) {
    const tab = createViewTab(view.id, view.pluginId ?? 'core', view.title)
    document.value.tabs.push(tab)
    document.value.activeTabId = tab.id
    return tab
  }

  function activateTab(tabId: string) {
    if (tabs.value.some(tab => tab.id === tabId)) document.value.activeTabId = tabId
  }

  function renameTab(tabId: string, title: string) {
    const tab = tabs.value.find(item => item.id === tabId)
    if (tab && title.trim()) tab.title = title.trim()
  }

  function reorderTabs(tabIds: string[]) {
    if (tabIds.length !== tabs.value.length || new Set(tabIds).size !== tabs.value.length) return
    const tabById = new Map(tabs.value.map((tab) => [tab.id, tab]))
    const reordered = tabIds.map((id) => tabById.get(id))
    if (reordered.some((tab) => !tab)) return
    document.value.tabs = reordered as WorkspaceTab[]
  }

  function removeTab(tabId: string) {
    const index = tabs.value.findIndex(tab => tab.id === tabId)
    if (index < 0) return
    const wasOnlyTab = tabs.value.length === 1
    const [removedTab] = document.value.tabs.splice(index, 1)
    if (removedTab) {
      recentlyClosedTabs.push(removedTab)
      if (recentlyClosedTabs.length > 10) recentlyClosedTabs.shift()
    }
    if (wasOnlyTab) {
      const replacement = createDashboardTab('Dashboard 1')
      document.value.tabs = [replacement]
      document.value.activeTabId = replacement.id
      replacementTabId = replacement.id
      return
    }

    if (document.value.activeTabId === tabId) {
      const nextTab = document.value.tabs[Math.min(index, document.value.tabs.length - 1)]
      if (nextTab) document.value.activeTabId = nextTab.id
    }
  }

  function restoreClosedTab() {
    while (recentlyClosedTabs.length > 0) {
      const tab = recentlyClosedTabs.pop()!
      if (tabs.value.some((item) => item.id === tab.id)) continue

      const replacementIndex = document.value.tabs.findIndex((item) => item.id === replacementTabId)
      if (replacementIndex >= 0 && document.value.tabs.length === 1) {
        document.value.tabs.splice(replacementIndex, 1, tab)
      } else {
        document.value.tabs.push(tab)
      }
      replacementTabId = undefined
      document.value.activeTabId = tab.id
      return tab
    }
    return undefined
  }

  function updateViewState(tabId: string, state: Record<string, unknown>) {
    const tab = tabs.value.find((item) => item.id === tabId)
    if (tab?.kind === 'view') tab.state = state
  }

  function importValue(value: unknown, mode: 'replace' | 'merge' = 'replace') {
    const imported = parseWorkspaceImport(value)
    if (!imported) return false
    if (imported.kind === 'workspace') {
      recentlyClosedTabs.length = 0
      replacementTabId = undefined
      let workspaceChanged = false
      if (mode === 'replace') {
        document.value = imported.document
        workspaceChanged = true
      } else {
        const usedTabIds = new Set(tabs.value.map((tab) => tab.id))
        const usedWidgetIds = new Set(tabs.value
          .filter((tab) => tab.kind === 'dashboard')
          .flatMap((tab) => tab.layout.widgets.map((widget) => String(widget.i))))
        const importedTabs = imported.document.tabs.map((tab) => {
          if (usedTabIds.has(tab.id)) return null
          const nextTab = JSON.parse(JSON.stringify(tab)) as WorkspaceTab
          usedTabIds.add(nextTab.id)
          if (nextTab.kind === 'dashboard') {
            let widgetIdsChanged = false
            nextTab.layout.widgets = nextTab.layout.widgets.map((widget) => {
              const widgetId = String(widget.i)
              if (!usedWidgetIds.has(widgetId)) {
                usedWidgetIds.add(widgetId)
                return widget
              }
              widgetIdsChanged = true
              let nextWidgetId = `widget-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`
              while (usedWidgetIds.has(nextWidgetId)) {
                nextWidgetId = `widget-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`
              }
              usedWidgetIds.add(nextWidgetId)
              return { ...widget, i: nextWidgetId }
            })
            // Tile layouts refer to widget IDs. Rebuild the layout if a collision required new IDs.
            if (widgetIdsChanged) nextTab.layout.state = null
          }
          return nextTab
        }).filter((tab): tab is WorkspaceTab => tab !== null)
        if (importedTabs.length > 0) {
          document.value.tabs.push(...importedTabs)
          if (importedTabs.some((tab) => tab.id === imported.document.activeTabId)) {
            document.value.activeTabId = imported.document.activeTabId
          }
          // Imported dock layouts refer to the source tab IDs. Rebuild the combined tab strip.
          document.value.dockviewLayout = null
          workspaceChanged = true
        }
      }
      if (workspaceChanged) importRevision.value += 1
      return true
    }

    const target = activeDashboard.value ?? tabs.value.find((tab): tab is Extract<WorkspaceTab, { kind: 'dashboard' }> => tab.kind === 'dashboard')
    if (!target) return false
    target.layout.widgets = imported.widgets
    document.value.activeTabId = target.id
    return true
  }

  function exportWorkspace(tabIds: string[] = tabs.value.map((tab) => tab.id)) {
    const selectedTabs = tabs.value.filter((tab) => tabIds.includes(tab.id))
    if (selectedTabs.length === 0) return
    const content = JSON.stringify({
      ...document.value,
      activeTabId: selectedTabs.some((tab) => tab.id === document.value.activeTabId)
        ? document.value.activeTabId
        : selectedTabs[0]!.id,
      tabs: selectedTabs,
      // The saved Dockview layout may include tabs outside this export selection.
      dockviewLayout: selectedTabs.length === tabs.value.length ? document.value.dockviewLayout : null,
    }, null, 2)
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
    const link = globalThis.document.createElement('a')
    link.href = url
    link.download = 'wolftrack-workspace.json'
    link.click()
    URL.revokeObjectURL(url)
  }

  async function importWorkspaceFile(file: File, mode: 'replace' | 'merge' = 'replace') {
    try {
      return importValue(JSON.parse(await file.text()), mode)
    } catch {
      return false
    }
  }

  async function flush() {
    await saveNow()
  }

  return {
    document,
    loaded,
    importRevision,
    popoutsEnabled,
    popoutUrl,
    tabs,
    activeTab,
    activeDashboard,
    widgetSignalIds,
    load,
    saveNow,
    flush,
    getDashboardTab,
    setDashboardWidgets,
    setDashboardTileState,
    setDockviewLayout,
    addDashboard,
    addView,
    activateTab,
    renameTab,
    reorderTabs,
    removeTab,
    restoreClosedTab,
    updateViewState,
    importValue,
    importWorkspaceFile,
    exportWorkspace,
  }
})

function archiveLegacyWidgets(raw: string | null) {
  if (raw === null) return
  if (!localStorage.getItem(LEGACY_WIDGETS_BACKUP_KEY)) {
    localStorage.setItem(LEGACY_WIDGETS_BACKUP_KEY, raw)
  }
  localStorage.removeItem(LEGACY_WIDGETS_KEY)
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}
