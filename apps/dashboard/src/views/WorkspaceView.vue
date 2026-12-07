<script setup lang="ts">
import { computed, h, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { DockviewVue, themeDark } from 'dockview-vue'
import type { DockviewReadyEvent } from 'dockview-vue'
import 'dockview-vue/dist/styles/dockview.css'
import ContextMenu from '@imengyu/vue3-context-menu'
import { useWorkspaceStore } from '@/core/stores/workspaceStore'
import { views } from '@/shell/registries'
import DashboardTiles from '@/shell/DashboardTiles.vue'
import PluginErrorBoundary from '@/shell/PluginErrorBoundary.vue'
import WorkspaceDockviewTab from '@/shell/WorkspaceDockviewTab.vue'
import WorkspaceViewPanel from '@/shell/WorkspaceViewPanel.vue'
import { menuPositionBelow } from '@/shell/menuPosition'
import { showDialog } from '@/core/dialog'

const workspaceStore = useWorkspaceStore()
const dockApi = shallowRef<DockviewReadyEvent['api']>()
const importInput = ref<HTMLInputElement>()
const showExportDialog = ref(false)
const selectedExportTabIds = ref<string[]>([])
const importMode = ref<'replace' | 'merge'>('merge')
const availableViews = computed(() => [...views.entries.value].sort((a, b) => a.title.localeCompare(b.title)))
let syncingPanels = false
let restoredDockview = false
let restoredImportRevision = 0
let dockviewSaveTimer: ReturnType<typeof setTimeout> | undefined
const disposables: Array<{ dispose: () => void }> = []

function flushWorkspaceOnPageHide() {
  flushDockviewLayoutSave()
  void workspaceStore.flush()
}

function handleWorkspaceShortcuts(event: KeyboardEvent) {
  if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.repeat || event.defaultPrevented
    || event.isComposing || isEditableTarget(event.target)) return

  const key = event.key.toLowerCase()
  if (key === 't' && event.shiftKey) {
    event.preventDefault()
    const tab = workspaceStore.restoreClosedTab()
    if (tab) void nextTick(syncPanels)
    return
  }

  if (key === 't' && !event.shiftKey) {
    event.preventDefault()
    void createDashboard()
  } else if (key === 'w' && !event.shiftKey) {
    event.preventDefault()
    const activeTab = workspaceStore.activeTab
    if (!activeTab) return
    workspaceStore.removeTab(activeTab.id)
    void nextTick(syncPanels)
  }
}

onMounted(async () => {
  window.addEventListener('pagehide', flushWorkspaceOnPageHide)
  window.addEventListener('keydown', handleWorkspaceShortcuts)
  await workspaceStore.load()
})
onBeforeUnmount(() => {
  disposables.forEach((disposable) => disposable.dispose())
  window.removeEventListener('pagehide', flushWorkspaceOnPageHide)
  window.removeEventListener('keydown', handleWorkspaceShortcuts)
  flushDockviewLayoutSave()
  void workspaceStore.flush()
})

watch(
  () => workspaceStore.tabs.map((tab) => `${tab.id}:${tab.title}`).join('|'),
  () => {
    void nextTick(() => {
      if (workspaceStore.importRevision > restoredImportRevision) return
      syncPanels()
    })
  },
)
watch(() => workspaceStore.loaded, () => restoreDockview())
watch(() => workspaceStore.importRevision, (revision) => {
  if (revision <= restoredImportRevision) return
  void nextTick(() => {
    restoreImportedDockview()
    restoredImportRevision = revision
  })
})

function onDockviewReady({ api }: DockviewReadyEvent) {
  dockApi.value = api
  disposables.push(api.onDidActivePanelChange(({ panel }) => {
    if (panel) workspaceStore.activateTab(panel.id)
  }))
  disposables.push(api.onDidRemovePanel((panel) => {
    if (!syncingPanels) workspaceStore.removeTab(panel.id)
  }))
  disposables.push(api.onDidMutateLayout((event) => {
    if (syncingPanels) return
    if (event.kind === 'move') workspaceStore.reorderTabs(api.panels.map((panel) => panel.id))
    scheduleDockviewLayoutSave()
  }))

  restoreDockview()
}

function restoreDockview() {
  const api = dockApi.value
  if (!api || !workspaceStore.loaded || restoredDockview) return
  restoredDockview = true

  syncingPanels = true
  try {
    restoreDockviewLayout(api, workspaceStore.document.dockviewLayout)
  } catch (error) {
    console.warn('Failed to restore Dockview layout; rebuilding tabs:', error)
    api.clear()
  } finally {
    syncingPanels = false
  }

  syncPanels()
  saveDockviewLayout()
}

function restoreImportedDockview() {
  const api = dockApi.value
  if (!api || !workspaceStore.loaded) return

  syncingPanels = true
  try {
    api.clear()
    restoreDockviewLayout(api, workspaceStore.document.dockviewLayout)
  } catch (error) {
    console.warn('Failed to restore imported Dockview layout; rebuilding tabs:', error)
    api.clear()
  } finally {
    syncingPanels = false
  }

  syncPanels()
  saveDockviewLayout()
}

function syncPanels() {
  const api = dockApi.value
  if (!api || !workspaceStore.loaded) return

  syncingPanels = true
  try {
    const tabIds = new Set(workspaceStore.tabs.map((tab) => tab.id))
    for (const panel of [...api.panels]) {
      if (!tabIds.has(panel.id)) api.removePanel(panel)
    }
    const activePanel = api.panels.find((panel) => panel.id === workspaceStore.document.activeTabId)
    let fallbackGroup = activePanel?.api.group ?? api.groups[0]

    for (const tab of workspaceStore.tabs) {
      const existing = api.panels.find((panel) => panel.id === tab.id)
      if (existing) {
        existing.api.setTitle(tab.title)
      } else {
        const added = api.addPanel({
          id: tab.id,
          component: tab.kind === 'dashboard' ? 'dashboard-panel' : 'view-panel',
          title: tab.title,
          params: { tabId: tab.id },
          renderer: 'onlyWhenVisible',
          inactive: true,
        })
        fallbackGroup ??= added.api.group
        if (added.api.group.id !== fallbackGroup.id) {
          added.api.moveTo({ group: fallbackGroup, index: fallbackGroup.panels.length, skipSetActive: true })
        }
      }
    }

    api.panels.find((panel) => panel.id === workspaceStore.document.activeTabId)?.api.setActive()
  } finally {
    syncingPanels = false
  }
  scheduleDockviewLayoutSave()
}

async function createDashboard(groupId?: string) {
  const tab = workspaceStore.addDashboard()
  await nextTick()
  syncPanels()
  movePanelToGroup(tab.id, groupId)
  activatePanel(tab.id)
}

async function createView(view: (typeof views.entries.value)[number], groupId?: string) {
  const tab = workspaceStore.addView(view)
  await nextTick()
  syncPanels()
  movePanelToGroup(tab.id, groupId)
  activatePanel(tab.id)
}

function movePanelToGroup(tabId: string, groupId?: string) {
  if (!groupId) return
  const api = dockApi.value
  const group = api?.groups.find((item) => item.id === groupId)
  const panel = api?.panels.find((item) => item.id === tabId)
  if (group && panel && panel.api.group.id !== group.id) {
    panel.api.moveTo({ group, index: group.panels.length, skipSetActive: true })
  }
}

function activatePanel(tabId: string) {
  dockApi.value?.panels.find((item) => item.id === tabId)?.api.setActive()
}

function saveDockviewLayout() {
  const api = dockApi.value
  if (!api || !workspaceStore.loaded || syncingPanels) return
  workspaceStore.setDockviewLayout(JSON.parse(JSON.stringify(api.toJSON())))
}

function scheduleDockviewLayoutSave() {
  if (dockviewSaveTimer) clearTimeout(dockviewSaveTimer)
  dockviewSaveTimer = setTimeout(flushDockviewLayoutSave, 120)
}

function flushDockviewLayoutSave() {
  if (dockviewSaveTimer) clearTimeout(dockviewSaveTimer)
  dockviewSaveTimer = undefined
  saveDockviewLayout()
}

function isEditableTarget(target: EventTarget | null) {
  return target instanceof Element
    && Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]'))
}

function restoreDockviewLayout(api: DockviewReadyEvent['api'], layout: Record<string, unknown> | null) {
  if (!layout) return
  if (!isRecord(layout.grid) || !isRecord(layout.panels)) {
    throw new Error('Saved Dockview layout has an invalid structure')
  }
  api.fromJSON(layout as unknown as Parameters<typeof api.fromJSON>[0])
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function showAddTabMenu(event: MouseEvent, groupId?: string) {
  event.preventDefault()
  ContextMenu.showContextMenu({
    ...menuPositionBelow(event.currentTarget),
    customClass: 'toolbar-dropdown-menu',
    theme: 'mac dark',
    zIndex: 1000,
    items: [
      { label: 'New Dashboard', icon: h('span', '＋'), onClick: () => void createDashboard(groupId) },
      ...availableViews.value.map((view) => ({
        label: `${view.icon ? `${view.icon} ` : ''}${view.title}`,
        onClick: () => void createView(view, groupId),
      })),
    ],
  })
}

function showWorkspaceContextMenu(event: MouseEvent) {
  event.preventDefault()
  ContextMenu.showContextMenu({
    x: event.x,
    y: event.y,
    theme: 'mac dark',
    zIndex: 1000,
    items: [
      { label: 'Export Tabs…', icon: h('span', '📤'), onClick: openExportDialog },
      { label: 'Import Workspace…', icon: h('span', '📥'), onClick: () => void openImportDialog() },
    ],
  })
}

function handleDockviewContextMenu(event: MouseEvent) {
  if (!(event.target instanceof Element)
    || !event.target.closest('.dv-tabs-and-actions-container')
    || event.target.closest('.dv-tab, .workspace-tab-add')) return
  showWorkspaceContextMenu(event)
}

function openExportDialog() {
  selectedExportTabIds.value = workspaceStore.tabs.map((tab) => tab.id)
  showExportDialog.value = true
}

function exportSelectedTabs() {
  workspaceStore.exportWorkspace(selectedExportTabIds.value)
  showExportDialog.value = false
}

async function openImportDialog() {
  const choice = await showDialog({
    title: 'Import workspace',
    body: 'Choose how to handle the tabs in the file.',
    eyebrow: 'Workspace import',
    className: 'workspace-import-dialog',
    buttons: [
      { id: 'cancel', text: 'Cancel' },
      { id: 'replace', text: 'Replace workspace' },
      { id: 'merge', text: 'Add tabs', primary: true },
    ],
  })
  if (choice === 'replace' || choice === 'merge') chooseImport(choice)
}

function chooseImport(mode: 'replace' | 'merge') {
  importMode.value = mode
  importInput.value?.click()
}

async function importWorkspace(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const imported = await workspaceStore.importWorkspaceFile(file, importMode.value)
  if (!imported) {
    window.alert('This file is not a valid workspace or legacy widget layout.')
    return
  }
}

function disablePanel(tabId: string) {
  workspaceStore.removeTab(tabId)
}
</script>

<template>
  <main v-if="workspaceStore.loaded" class="workspace-page">
    <div class="workspace-dockview" @contextmenu.capture="handleDockviewContextMenu">
      <DockviewVue
        class="dockview-root"
        style="width: 100%; height: 100%"
        :theme="themeDark"
        :popout-url="workspaceStore.popoutsEnabled ? workspaceStore.popoutUrl : undefined"
        :disable-floating-groups="true"
        @ready="onDockviewReady"
      >
        <template #defaultTab="tabProps">
          <WorkspaceDockviewTab
            :api="tabProps.api"
            @export-workspace="openExportDialog"
            @import-workspace="openImportDialog"
          />
        </template>
        <template #leftHeaderActions="{ group }">
          <button
            type="button"
            class="workspace-tab-add"
            aria-label="Add workspace tab"
            aria-haspopup="menu"
            title="New dashboard"
            @click.stop="showAddTabMenu($event, group.id)"
            @contextmenu.prevent.stop="showAddTabMenu($event, group.id)"
          >
            +
          </button>
        </template>
        <template #panel-dashboard-panel="{ params }">
          <PluginErrorBoundary :owner-id="'core dashboard'" @disable="disablePanel(params.tabId)">
            <DashboardTiles :tab-id="params.tabId" />
          </PluginErrorBoundary>
        </template>
        <template #panel-view-panel="{ params }">
          <WorkspaceViewPanel :tab-id="params.tabId" />
        </template>
      </DockviewVue>
      <input ref="importInput" class="hidden" type="file" accept=".json,application/json" @change="importWorkspace">
    </div>
    <div v-if="showExportDialog" class="workspace-dialog-backdrop" @click.self="showExportDialog = false">
      <section class="workspace-dialog" role="dialog" aria-modal="true" aria-labelledby="export-tabs-title">
        <h2 id="export-tabs-title">Export tabs</h2>
        <p>Select the tabs to include in the workspace file.</p>
        <label v-for="tab in workspaceStore.tabs" :key="tab.id" class="workspace-tab-option">
          <input v-model="selectedExportTabIds" type="checkbox" :value="tab.id">
          <span>{{ tab.title }}</span>
          <small>{{ tab.kind === 'dashboard' ? 'Dashboard' : 'View' }}</small>
        </label>
        <footer>
          <button type="button" class="secondary-button" @click="showExportDialog = false">Cancel</button>
          <button type="button" :disabled="selectedExportTabIds.length === 0" @click="exportSelectedTabs">Export {{ selectedExportTabIds.length }} tab{{ selectedExportTabIds.length === 1 ? '' : 's' }}</button>
        </footer>
      </section>
    </div>
  </main>
  <div v-else class="workspace-loading" role="status">Loading workspace…</div>
</template>

<style scoped>
.workspace-page {
  display: flex;
  height: calc(100vh - var(--navbar-height));
  min-height: 0;
  flex-direction: column;
}

.workspace-dockview { flex: 1; min-height: 0; }
.dockview-root {
  width: 100%;
  height: 100%;
}
:global(.workspace-page .dv-dockview) {
  --dv-group-view-background-color: var(--color-bg);
  --dv-tabs-and-actions-container-background-color: var(--color-panel);
  --dv-activegroup-visiblepanel-tab-background-color: var(--color-bg);
  --dv-activegroup-hiddenpanel-tab-background-color: var(--color-panel);
  --dv-inactivegroup-visiblepanel-tab-background-color: var(--color-bg);
  --dv-inactivegroup-hiddenpanel-tab-background-color: var(--color-panel);
  --dv-activegroup-visiblepanel-tab-color: var(--color-text);
  --dv-activegroup-hiddenpanel-tab-color: var(--color-text-muted);
  --dv-inactivegroup-visiblepanel-tab-color: var(--color-text);
  --dv-inactivegroup-hiddenpanel-tab-color: var(--color-text-muted);
  --dv-tab-divider-color: var(--color-border);
  --dv-separator-border: var(--color-border);
  --dv-tabs-container-scrollbar-color: var(--color-border);
  --dv-icon-hover-background-color: var(--color-hover);
  --dv-edge-dock-indicator-color: var(--color-accent);
  --dv-drag-over-background-color: color-mix(in srgb, var(--color-accent) 16%, transparent);
  --dv-drag-over-border: 1px solid var(--color-accent);
  --dv-tabs-and-actions-container-height: 34px;
  --dv-tab-margin: 2px 2px 0;
  --dv-tab-border-radius: 0;
  --dv-border-radius: 6px;
}
:global(.workspace-page .dv-tabs-and-actions-container) {
  box-sizing: border-box;
  border: 2px solid var(--color-border);
  border-left: 4px;
  border-right: 0;
  background: var(--color-panel);
}
:global(.workspace-page .dv-split-view-container.dv-horizontal.dv-separator-border > .dv-view-container > .dv-view:not(:first-child)::before) {
  width: 4px;
}
:global(.workspace-page .dv-split-view-container.dv-vertical.dv-separator-border > .dv-view-container > .dv-view:not(:first-child)::before) {
  height: 3px;
}
:global(.workspace-page .dv-tabs-container) { gap: 2px; padding: 0 0 0 7px; }
:global(.workspace-page .dv-tab) {
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 0;
  color: var(--color-text-muted);
  transition: background-color 120ms ease, color 120ms ease;
}
:global(.workspace-page .dv-tab.dv-inactive-tab:hover) {
  background: var(--color-hover);
  color: var(--color-text);
}
:global(.workspace-page .dv-tab.dv-active-tab) {
  border-color: var(--color-border);
  background: var(--color-bg);
  color: var(--color-text);
  box-shadow: inset 0 1px 0 var(--color-accent);
}
:global(.workspace-page .dv-left-actions-container) {
  display: flex;
  height: 100%;
  align-items: stretch;
  padding: 0 5px 0 2px;
}
.workspace-tab-add {
  display: grid;
  width: 22px;
  height: auto;
  align-self: stretch;
  place-items: center;
  margin-top: 2px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--color-text);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  transform: translateY(2px);
}
.workspace-tab-add:hover { background: var(--color-hover); }
.workspace-tab-add:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
.workspace-loading { display: grid; min-height: 40vh; place-items: center; color: var(--color-text-muted); }
.workspace-dialog-backdrop {
  position: fixed;
  z-index: 2000;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgb(0 0 0 / 55%);
}
.workspace-dialog {
  width: min(440px, 100%);
  max-height: min(80vh, 640px);
  overflow: auto;
  padding: 20px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-panel);
  color: var(--color-text);
  box-shadow: 0 12px 40px rgb(0 0 0 / 35%);
}
.workspace-dialog h2 { margin: 0 0 8px; font-size: 18px; }
.workspace-dialog p { margin: 0 0 16px; color: var(--color-text-muted); }
.workspace-tab-option { display: flex; align-items: center; gap: 10px; padding: 9px 2px; border-top: 1px solid var(--color-border); cursor: pointer; }
.workspace-tab-option span { flex: 1; }
.workspace-tab-option small { color: var(--color-text-muted); }
.workspace-dialog footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
.workspace-dialog button { padding: 8px 12px; border: 1px solid var(--color-accent); border-radius: 5px; background: var(--color-accent); color: white; cursor: pointer; }
.workspace-dialog button.secondary-button { border-color: var(--color-border); background: transparent; color: var(--color-text); }
.workspace-dialog button:disabled { opacity: .5; cursor: not-allowed; }
</style>
