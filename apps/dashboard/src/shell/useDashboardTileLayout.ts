import { nextTick, onBeforeUnmount, watch, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import { Orientation } from 'dockview-vue'
import type { Direction, GridviewApi, GridviewReadyEvent } from 'dockview-vue'
import type { PendingWidgetPlacement, WidgetPlacement } from '@/core/stores/widgetStore'
import type { DashboardTab, TileLayoutState } from '@/core/workspace'
import type { Widget } from '@/core/widgets'
import { MIN_WIDGET_HEIGHT, MIN_WIDGET_WIDTH, TILE_PANEL_INSET } from '@/shell/dashboardTileConstants'

type DashboardTileLayoutOptions = {
  gridApi: ShallowRef<GridviewApi | undefined>
  dashboardTabId: ComputedRef<string>
  dashboard: ComputedRef<DashboardTab | undefined>
  dashboardWidgets: ComputedRef<Widget[]>
  pendingPlacement: ComputedRef<PendingWidgetPlacement | null>
  syncingPanels: Ref<boolean>
  minimumCanvasWidth: Ref<number>
  minimumCanvasHeight: Ref<number>
  manualCanvasWidth: Ref<number>
  manualCanvasHeight: Ref<number>
  canvasWidth: ComputedRef<number>
  canvasHeight: ComputedRef<number>
  updateCanvasMinimums: () => void
  initializeCanvasSizeFromViewport: () => void
  readSavedCanvasSize: (state: TileLayoutState | null | undefined) => { width: number; height: number } | undefined
  restoreCanvasView: (state: TileLayoutState | null | undefined) => void
  scheduleTileStateSave: () => void
  persistTileState: () => void
  takePlacement: (widgetId: string) => WidgetPlacement | undefined
  removeWidget: (widgetId: string, tabId: string) => void
  confirmPendingPlacement: (placement: WidgetPlacement) => void
  cancelPendingPlacementForTab: (tabId: string) => void
}

export function useDashboardTileLayout({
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
  takePlacement,
  removeWidget,
  confirmPendingPlacement,
  cancelPendingPlacementForTab,
}: DashboardTileLayoutOptions) {
  const disposables: Array<{ dispose: () => void }> = []

  onBeforeUnmount(() => disposables.forEach((disposable) => disposable.dispose()))

  watch(() => dashboardWidgets.value.map((widget) => String(widget.i)).join('|'), async () => {
    await nextTick()
    syncPanels()
  })

  function onGridReady({ api }: GridviewReadyEvent) {
    gridApi.value = api
    const state = dashboard.value?.layout.state
    const widgetIds = new Set(dashboardWidgets.value.map((widget) => String(widget.i)))
    const canvasSize = readSavedCanvasSize(state)
    manualCanvasWidth.value = canvasSize?.width ?? 0
    manualCanvasHeight.value = canvasSize?.height ?? 0

    if (state) {
      try {
        api.fromJSON(toGridviewState(state))
      } catch (error) {
        console.warn('Could not restore dashboard tile layout; rebuilding it:', error)
        api.clear()
      }
    }

    syncPanels(false)

    // Restored tile state is only accepted when it contains no unknown panel IDs.
    if (api.panels.some((panel) => !widgetIds.has(panel.id))) {
      syncingPanels.value = true
      try {
        api.clear()
        syncPanels(false)
      } finally {
        syncingPanels.value = false
      }
    }

    restoreCanvasView(state)

    disposables.push(api.onDidLayoutChange(() => {
      updateCanvasMinimums()
      if (syncingPanels.value) return
      scheduleTileStateSave()
    }))
    disposables.push(api.onDidRemovePanel((panel) => {
      if (syncingPanels.value) return
      removeWidget(panel.id, dashboardTabId.value)
    }))
  }

  function repositionPanel(sourceId: string, targetId: string, direction: Direction) {
    const api = gridApi.value
    const source = api?.getPanel(sourceId)
    const target = api?.getPanel(targetId)
    if (!api || !source || !target) return
    const sourceLayout = api.panels.find((panel) => panel.id === sourceId)
    const minimumWidth = Math.max(MIN_WIDGET_WIDTH + TILE_PANEL_INSET, sourceLayout?.minimumWidth ?? 0)
    const minimumHeight = Math.max(MIN_WIDGET_HEIGHT + TILE_PANEL_INSET, sourceLayout?.minimumHeight ?? 0)

    syncingPanels.value = true
    try {
      // Gridview.movePanel calculates the target path before removing the source.
      // Removing a panel can collapse that branch and invalidate the cached path.
      api.removePanel(source)
      api.addPanel({
        id: sourceId,
        component: 'widget',
        params: { widgetId: sourceId, tabId: dashboardTabId.value },
        minimumWidth,
        minimumHeight,
        position: { direction, referencePanel: targetId },
      })
    } finally {
      syncingPanels.value = false
    }
    updateCanvasMinimums()
    initializeCanvasSizeFromViewport()
    persistTileState()
  }

  function syncPanels(saveState = true) {
    const api = gridApi.value
    if (!api) return
    const ids = dashboardWidgets.value.map((widget) => String(widget.i))
    const wanted = new Set(ids)

    syncingPanels.value = true
    try {
      for (const panel of [...api.panels]) {
        if (!wanted.has(panel.id)) api.removePanel(panel)
        else {
          const savedMinimums = findSavedPanelMinimums(panel.id)
          panel.api.setConstraints({
            minimumWidth: Math.max(MIN_WIDGET_WIDTH + TILE_PANEL_INSET, panel.minimumWidth, savedMinimums?.width ?? 0),
            minimumHeight: Math.max(MIN_WIDGET_HEIGHT + TILE_PANEL_INSET, panel.minimumHeight, savedMinimums?.height ?? 0),
          })
        }
      }

      ids.forEach((id, index) => {
        if (api.getPanel(id)) return
        const previous = index > 0 ? ids[index - 1] : undefined
        const placement = takePlacement(id)
        const panelOptions = {
          id,
          component: 'widget',
          params: { widgetId: id, tabId: dashboardTabId.value },
          minimumWidth: MIN_WIDGET_WIDTH + TILE_PANEL_INSET,
          minimumHeight: MIN_WIDGET_HEIGHT + TILE_PANEL_INSET,
        }
        if (placement?.kind === 'split' && api.getPanel(placement.targetId)) {
          api.addPanel({
            ...panelOptions,
            position: { direction: placement.direction, referencePanel: placement.targetId },
          })
        } else if (placement?.kind === 'edge' && api.panels.length) {
          addPanelAtCanvasEdge(api, panelOptions, placement.direction)
        } else {
          api.addPanel({
            ...panelOptions,
            ...(previous ? {
              position: {
                direction: index % 2 === 0 ? 'below' : 'right',
                referencePanel: previous,
              },
            } : {}),
          })
        }
      })
    } finally {
      syncingPanels.value = false
    }
    updateCanvasMinimums()
    initializeCanvasSizeFromViewport()
    if (saveState) persistTileState()
  }

  function addPanelAtCanvasEdge(
    api: GridviewApi,
    panelOptions: {
      id: string
      component: string
      params: { widgetId: string; tabId: string }
      minimumWidth: number
      minimumHeight: number
    },
    direction: Direction,
  ) {
    const previousWidth = canvasWidth.value
    const previousHeight = canvasHeight.value
    const isHorizontalEdge = direction === 'left' || direction === 'right'
    api.orientation = isHorizontalEdge ? Orientation.HORIZONTAL : Orientation.VERTICAL

    if (api.panels.length === 1) {
      api.addPanel({ ...panelOptions, position: { direction, referencePanel: api.panels[0]!.id } })
    } else {
      const layout = api.toJSON()
      const root = layout.grid.root as { type?: string; data?: unknown }
      const childCount = root.type === 'branch' && Array.isArray(root.data) ? root.data.length : 1
      const addAtStart = direction === 'left' || direction === 'above'
      api.addPanel({ ...panelOptions, location: [addAtStart ? 0 : childCount] })
    }

    updateCanvasMinimums()
    if (isHorizontalEdge) {
      manualCanvasWidth.value = Math.max(previousWidth + MIN_WIDGET_WIDTH, minimumCanvasWidth.value)
    } else {
      manualCanvasHeight.value = Math.max(previousHeight + MIN_WIDGET_HEIGHT, minimumCanvasHeight.value)
    }
    initializeCanvasSizeFromViewport()
  }

  function findSavedPanelMinimums(widgetId: string) {
    const state = dashboard.value?.layout.state
    if (!state || typeof state !== 'object') return undefined
    const grid = state.grid
    if (!grid || typeof grid !== 'object' || Array.isArray(grid)) return undefined

    function visit(node: unknown): { width: number; height: number } | undefined {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return undefined
      const record = node as Record<string, unknown>
      if (record.type === 'leaf' && record.data && typeof record.data === 'object') {
        const data = record.data as Record<string, unknown>
        if (data.id === widgetId) {
          return {
            width: typeof data.minimumWidth === 'number' ? data.minimumWidth : 0,
            height: typeof data.minimumHeight === 'number' ? data.minimumHeight : 0,
          }
        }
      }
      if (Array.isArray(record.data)) {
        for (const child of record.data) {
          const result = visit(child)
          if (result) return result
        }
      }
      return undefined
    }

    return visit((grid as Record<string, unknown>).root)
  }

  function placePendingWidget(placement: WidgetPlacement) {
    if (pendingPlacement.value?.tabId !== dashboardTabId.value) return
    confirmPendingPlacement(placement)
  }

  function cancelPendingPlacement() {
    cancelPendingPlacementForTab(dashboardTabId.value)
  }

  function toGridviewState(state: TileLayoutState): Parameters<GridviewApi['fromJSON']>[0] {
    const grid = state.grid
    if (!grid || typeof grid !== 'object' || Array.isArray(grid) || !('root' in grid)) {
      throw new Error('Saved tile layout has an invalid structure')
    }
    return state as unknown as Parameters<GridviewApi['fromJSON']>[0]
  }

  return {
    onGridReady,
    repositionPanel,
    syncPanels,
    placePendingWidget,
    cancelPendingPlacement,
  }
}
