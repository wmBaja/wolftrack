import { onBeforeUnmount, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import type { GridviewApi } from 'dockview-vue'
import type { DashboardTab, TileLayoutState } from '@/core/workspace'

type TilePersistenceState = {
  gridApi: ShallowRef<GridviewApi | undefined>
  dashboardTabId: ComputedRef<string>
  dashboard: ComputedRef<DashboardTab | undefined>
  viewportElement: Ref<HTMLDivElement | undefined>
  canvasZoom: ComputedRef<number>
  manualCanvasWidth: Ref<number>
  manualCanvasHeight: Ref<number>
  isSyncing: () => boolean
  setDashboardTileState: (tabId: string, state: Record<string, unknown> | null) => void
}

export function useDashboardTilePersistence({
  gridApi,
  dashboardTabId,
  dashboard,
  viewportElement,
  canvasZoom,
  manualCanvasWidth,
  manualCanvasHeight,
  isSyncing,
  setDashboardTileState,
}: TilePersistenceState) {
  let saveTimer: ReturnType<typeof setTimeout> | undefined

  onBeforeUnmount(flush)

  function schedule() {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(persist, 120)
  }

  function flush() {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = undefined
    persist()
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

  function persist() {
    const api = gridApi.value
    if (!api || isSyncing()) return
    const previousState = dashboard.value?.layout.state
    const previousView = previousState?.view && typeof previousState.view === 'object'
      ? previousState.view as Record<string, unknown>
      : {}
    const viewport = viewportElement.value
    const hasViewportSize = Boolean(viewport?.clientWidth && viewport.clientHeight)
    const state = api.panels.length ? {
      ...JSON.parse(JSON.stringify(api.toJSON())),
      ...(manualCanvasWidth.value || manualCanvasHeight.value ? {
        canvasSize: {
          width: manualCanvasWidth.value || undefined,
          height: manualCanvasHeight.value || undefined,
        },
      } : {}),
      view: {
        zoomScale: canvasZoom.value,
        zoomScaleVersion: 2,
        panX: hasViewportSize && viewport
          ? viewport.scrollLeft / canvasZoom.value
          : typeof previousView.panX === 'number' ? previousView.panX : 0,
        panY: hasViewportSize && viewport
          ? viewport.scrollTop / canvasZoom.value
          : typeof previousView.panY === 'number' ? previousView.panY : 0,
      },
    } as TileLayoutState : null
    setDashboardTileState(dashboardTabId.value, state)
  }

  return { schedule, flush, persist, findSavedPanelMinimums }
}
