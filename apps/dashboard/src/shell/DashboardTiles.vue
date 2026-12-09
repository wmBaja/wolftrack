<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue'
import { GridviewVue, Orientation } from 'dockview-vue'
import type { GridviewApi, VueComponent } from 'dockview-vue'
import 'dockview-vue/dist/styles/dockview.css'
import ContextMenu from '@imengyu/vue3-context-menu'
import { useWidgetStore } from '@/core/stores/widgetStore'
import { useWorkspaceStore } from '@/core/stores/workspaceStore'
import { panels } from '@/shell/registries'
import DashboardTilePanel from '@/shell/DashboardTilePanel.vue'
import PluginErrorBoundary from '@/shell/PluginErrorBoundary.vue'
import { useDashboardCanvas } from '@/shell/useDashboardCanvas'
import { useDashboardCanvasResize } from '@/shell/useDashboardCanvasResize'
import { useDashboardTilePersistence } from '@/shell/useDashboardTilePersistence'
import { useDashboardTileLayout } from '@/shell/useDashboardTileLayout'

const props = defineProps<{ tabId: string }>()
const workspaceStore = useWorkspaceStore()
const widgetStore = useWidgetStore()
const dashboardTabId = computed(() => props.tabId)
const dashboard = computed(() => workspaceStore.getDashboardTab(dashboardTabId.value))
const dashboardWidgets = computed(() => dashboard.value?.layout.widgets ?? [])
const pendingPlacement = computed(() => widgetStore.pendingPlacement)
const isPlacementMode = computed(() => pendingPlacement.value?.tabId === dashboardTabId.value)
const dashboardPanels = computed(() => panels.entries.value
  .filter((panel) => panel.location === 'dashboard')
  .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)))
const tileComponents = { widget: DashboardTilePanel as unknown as VueComponent }
const importInput = ref<HTMLInputElement>()
const gridApi = shallowRef<GridviewApi>()
const syncingPanels = ref(false)
let scheduleTileStateSave = () => {}
const canvas = useDashboardCanvas({
  gridApi,
  dashboardTabId,
  dashboard,
  scheduleSave: () => scheduleTileStateSave(),
  setDashboardTileState: workspaceStore.setDashboardTileState,
})
const {
  viewportElement,
  canvasElement,
  minimumCanvasWidth,
  minimumCanvasHeight,
  manualCanvasWidth,
  manualCanvasHeight,
  activeCanvasPan,
  canvasWidth,
  canvasHeight,
  canvasZoom,
  canvasStageWidth,
  canvasStageHeight,
  updateCanvasMinimums,
  initializeCanvasSizeFromViewport,
  readSavedCanvasSize,
  restoreCanvasView,
  zoomCanvas,
  saveCanvasPan,
  startCanvasPan,
} = canvas
const tilePersistence = useDashboardTilePersistence({
  gridApi,
  dashboardTabId,
  dashboard,
  viewportElement,
  canvasZoom,
  manualCanvasWidth,
  manualCanvasHeight,
  isSyncing: () => syncingPanels.value,
  setDashboardTileState: workspaceStore.setDashboardTileState,
})
scheduleTileStateSave = tilePersistence.schedule
const { persist: persistTileState } = tilePersistence
const tileLayout = useDashboardTileLayout({
  gridApi,
  dashboardTabId,
  dashboard,
  dashboardWidgets,
  pendingPlacement,
  syncingPanels,
  minimumCanvasWidth,
  minimumCanvasHeight,
  manualCanvasWidth,
  manualCanvasHeight,
  canvasWidth,
  canvasHeight,
  updateCanvasMinimums,
  initializeCanvasSizeFromViewport,
  readSavedCanvasSize,
  restoreCanvasView,
  scheduleTileStateSave,
  persistTileState,
  takePlacement: widgetStore.takePlacement,
  removeWidget: widgetStore.removeWidget,
  confirmPendingPlacement: widgetStore.confirmPendingPlacement,
  cancelPendingPlacementForTab: widgetStore.cancelPendingPlacement,
})
const { onGridReady, repositionPanel, placePendingWidget, cancelPendingPlacement } = tileLayout
const canvasResize = useDashboardCanvasResize({
  gridApi,
  viewportElement,
  canvasElement,
  canvasZoom,
  canvasWidth,
  canvasHeight,
  minimumCanvasWidth,
  minimumCanvasHeight,
  manualCanvasWidth,
  manualCanvasHeight,
  persistTileState,
})
const { canvasResizeHover, startCanvasResize, updateResizeCursor } = canvasResize

provide('wolftrack-reposition-panel', repositionPanel)
provide('wolftrack-pending-widget-placement', pendingPlacement)
provide('wolftrack-place-pending-widget', placePendingWidget)

onMounted(() => { void workspaceStore.load() })
onMounted(() => window.addEventListener('keydown', handlePlacementKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', handlePlacementKeydown)
})

watch(() => workspaceStore.document.activeTabId, (activeTabId) => {
  if (activeTabId === dashboardTabId.value) {
    restoreCanvasView(dashboard.value?.layout.state)
  }
})

function handlePlacementKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isPlacementMode.value) cancelPendingPlacement()
}

function handleDashboardContextMenu(event: MouseEvent) {
  event.preventDefault()
  ContextMenu.showContextMenu({
    x: event.x,
    y: event.y,
    theme: 'mac dark',
    zIndex: 1000,
    items: [
      {
        label: 'Export Workspace',
        icon: h('span', '📤'),
        onClick: () => workspaceStore.exportWorkspace(),
      },
      {
        label: 'Import Workspace',
        icon: h('span', '📥'),
        onClick: requestImportWorkspace,
      },
    ],
  })
}

function requestImportWorkspace() {
  importInput.value?.click()
}

async function importWorkspace(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !window.confirm('Replace the current workspace with this file?')) return
  const imported = await workspaceStore.importWorkspaceFile(file)
  if (!imported) window.alert('This file is not a valid workspace or legacy widget layout.')
}

function disablePanel(panelId: string) {
  panels.entries.value = panels.entries.value.filter((panel) => panel.id !== panelId)
}

</script>

<template>
  <div
    class="dashboard-tiles-container"
    :data-canvas-resize-hover="canvasResizeHover ?? undefined"
    @contextmenu="handleDashboardContextMenu"
  >
    <div class="dashboard-panel-host">
      <PluginErrorBoundary
        v-for="panel in dashboardPanels"
        :key="panel.id"
        :owner-id="panel.id"
        @disable="disablePanel(panel.id)"
      >
        <component :is="panel.component" />
      </PluginErrorBoundary>
    </div>
    <div
      ref="viewportElement"
      class="dashboard-viewport"
      :class="{ 'is-panning': activeCanvasPan !== null }"
      @pointerdown.capture="startCanvasPan"
      @wheel="zoomCanvas"
      @scroll="saveCanvasPan"
    >
      <div
        class="dashboard-canvas-stage"
        :style="{ width: `${canvasStageWidth}px`, height: `${canvasStageHeight}px` }"
      >
        <div
          ref="canvasElement"
          class="dashboard-canvas"
          :style="{
            width: `${canvasWidth}px`,
            height: `${canvasHeight}px`,
            transform: `scale(${canvasZoom})`,
          }"
          @pointerdown.capture="startCanvasResize"
          @pointermove.capture="updateResizeCursor"
        >
          <GridviewVue
            class="tile-grid"
            :orientation="Orientation.VERTICAL"
            :hide-borders="true"
            :components="tileComponents"
            @ready="onGridReady"
          />
          <div v-if="isPlacementMode" class="canvas-edge-placement" role="group" aria-label="Place widget at a canvas edge">
            <button
              v-for="edge in [
                { direction: 'above', className: 'top', label: 'Add a full-width row above the canvas' },
                { direction: 'right', className: 'right', label: 'Add a full-height column to the right of the canvas' },
                { direction: 'below', className: 'bottom', label: 'Add a full-width row below the canvas' },
                { direction: 'left', className: 'left', label: 'Add a full-height column to the left of the canvas' },
              ] as const"
              :key="edge.direction"
              type="button"
              class="canvas-edge-placement__target"
              :class="`canvas-edge-placement__target--${edge.className}`"
              :aria-label="edge.label"
              @click.stop="placePendingWidget({ kind: 'edge', direction: edge.direction })"
            />
          </div>
        </div>
      </div>
    </div>
    <div v-if="isPlacementMode" class="placement-mode-banner" role="status">
      <span>Choose a side of a widget to split, or place it at a canvas edge.</span>
      <button type="button" @click="cancelPendingPlacement">Cancel <kbd>Esc</kbd></button>
    </div>
    <input ref="importInput" class="hidden" type="file" accept=".json,application/json" @change="importWorkspace">
  </div>
</template>

<style scoped>
.dashboard-tiles-container { position: relative; display: flex; width: 100%; height: 100%; min-width: 0; min-height: 0; flex-direction: column; background: var(--color-bg); }
.dashboard-panel-host { position: absolute; z-index: 5; inset: 0; pointer-events: none; }
.dashboard-panel-host :deep(.error-content) { pointer-events: none; }
.dashboard-panel-host :deep(.error-card) { pointer-events: auto; }
.dashboard-viewport {
  position: absolute;
  inset: 0;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border) transparent !important;
}
.dashboard-viewport.is-panning,
.dashboard-viewport.is-panning * { cursor: grabbing !important; user-select: none !important; }
.dashboard-viewport::-webkit-scrollbar {
  width: 10px;
  height: 10px;
  background: transparent !important;
}
.dashboard-viewport::-webkit-scrollbar-track,
.dashboard-viewport::-webkit-scrollbar-track-piece,
.dashboard-viewport::-webkit-scrollbar-corner,
.dashboard-viewport::-webkit-scrollbar-button {
  border: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
}
.dashboard-viewport::-webkit-scrollbar-button { display: none !important; width: 0; height: 0; }
.dashboard-viewport::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 5px;
  background: var(--color-border);
  background-clip: padding-box;
}
.dashboard-viewport::-webkit-scrollbar-thumb:hover { background: var(--color-accent); }
.dashboard-viewport::-webkit-scrollbar-corner { background: transparent; }
.dashboard-canvas-stage { position: relative; }
.dashboard-canvas {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: top left;
}
.placement-mode-banner {
  position: absolute;
  z-index: 30;
  top: 12px;
  left: 50%;
  display: flex;
  align-items: center;
  gap: 14px;
  max-width: calc(100% - 32px);
  padding: 8px 10px 8px 14px;
  transform: translateX(-50%);
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-panel);
  color: var(--color-text);
  box-shadow: 0 4px 18px rgb(0 0 0 / 25%);
  font-size: 13px;
}
.placement-mode-banner button {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border: 1px solid var(--color-border);
  border-radius: 5px;
  background: var(--color-bg);
  color: var(--color-text);
  cursor: pointer;
  white-space: nowrap;
}
.placement-mode-banner button:hover { background: var(--color-hover); }
.placement-mode-banner kbd { color: var(--color-muted); font-size: 10px; }
.canvas-edge-placement { position: absolute; z-index: 25; inset: 0; pointer-events: none; }
.canvas-edge-placement__target {
  position: absolute;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
  pointer-events: auto;
  outline: none;
}
.canvas-edge-placement__target:hover,
.canvas-edge-placement__target:focus-visible {
  border-color: color-mix(in srgb, var(--color-accent) 70%, var(--color-border));
  background: color-mix(in srgb, var(--color-accent) 12%, transparent);
}
.canvas-edge-placement__target--top,
.canvas-edge-placement__target--bottom { left: 28px; width: calc(100% - 56px); height: 28px; }
.canvas-edge-placement__target--top { top: 0; }
.canvas-edge-placement__target--bottom { bottom: 0; }
.canvas-edge-placement__target--left,
.canvas-edge-placement__target--right { top: 28px; width: 28px; height: calc(100% - 56px); }
.canvas-edge-placement__target--left { left: 0; }
.canvas-edge-placement__target--right { right: 0; }
.tile-grid { width: 100%; height: 100%; min-width: 0; min-height: 0; }
.dashboard-tiles-container[data-canvas-resize-hover="width"]::before,
.dashboard-tiles-container[data-canvas-resize-hover="height"]::before {
  position: absolute;
  z-index: 109;
  display: block;
  content: '';
  pointer-events: none;
}
.dashboard-tiles-container[data-canvas-resize-hover="width"]::before {
  top: 0;
  right: 0;
  bottom: 0;
  width: 28px;
  background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--color-accent) 13%, transparent));
}
.dashboard-tiles-container[data-canvas-resize-hover="height"]::before {
  right: 0;
  bottom: 0;
  left: 0;
  height: 28px;
  background: linear-gradient(180deg, transparent, color-mix(in srgb, var(--color-accent) 13%, transparent));
}
</style>
