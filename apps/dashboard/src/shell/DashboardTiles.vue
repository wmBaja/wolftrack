<script setup lang="ts">
import { computed, h, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue'
import { GridviewVue, Orientation } from 'dockview-vue'
import type { GridviewReadyEvent, VueComponent } from 'dockview-vue'
import type { Direction, GridviewApi } from 'dockview-vue'
import 'dockview-vue/dist/styles/dockview.css'
import ContextMenu from '@imengyu/vue3-context-menu'
import { confirmDialog } from '@/core/dialog'
import { useWidgetStore } from '@/core/stores/widgetStore'
import type { WidgetPlacement } from '@/core/stores/widgetStore'
import { useWorkspaceStore } from '@/core/stores/workspaceStore'
import { commands, panels } from '@/shell/registries'
import DashboardTilePanel from '@/shell/DashboardTilePanel.vue'
import PluginErrorBoundary from '@/shell/PluginErrorBoundary.vue'
import type { TileLayoutState } from '@/core/workspace'
import { commandsForTab } from '@/shell/contextCommands'

const props = defineProps<{ tabId?: string }>()
const workspaceStore = useWorkspaceStore()
const widgetStore = useWidgetStore()
const dashboardTabId = computed(() => props.tabId ?? workspaceStore.document.activeTabId)
const dashboard = computed(() => workspaceStore.getDashboardTab(dashboardTabId.value))
const dashboardWidgets = computed(() => dashboard.value?.layout.widgets ?? [])
const pendingPlacement = computed(() => widgetStore.pendingPlacement)
const isPlacementMode = computed(() => pendingPlacement.value?.tabId === dashboardTabId.value)
const dashboardCommands = computed(() => commandsForTab(commands.entries.value, dashboard.value, true))
const dashboardPanels = computed(() => panels.entries.value
  .filter((panel) => panel.location === 'dashboard')
  .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)))
const tileComponents = { widget: DashboardTilePanel as unknown as VueComponent }
const importInput = ref<HTMLInputElement>()
const gridApi = shallowRef<GridviewApi>()
const viewportElement = ref<HTMLDivElement>()
const canvasElement = ref<HTMLDivElement>()
const viewportWidth = ref(0)
const viewportHeight = ref(0)
const zoomScale = ref(1)
const minimumCanvasWidth = ref(0)
const minimumCanvasHeight = ref(0)
const manualCanvasWidth = ref(0)
const manualCanvasHeight = ref(0)
const canvasResizeHover = ref<'width' | 'height' | null>(null)
const activeCanvasResize = ref<{
  pointerId: number
  axis: 'width' | 'height'
  startPosition: number
  lastPosition: number
  lastClientX: number
  lastClientY: number
  target: HTMLElement
  mode: 'border' | 'sash'
} | null>(null)
const activeCanvasPan = ref<{ pointerId: number; lastClientX: number; lastClientY: number } | null>(null)
let syncingPanels = false
let saveTimer: ReturnType<typeof setTimeout> | undefined
let resizeAutogrowTimer: ReturnType<typeof setInterval> | undefined
let resizeCursorPanel: HTMLElement | undefined
const disposables: Array<{ dispose: () => void }> = []
const MIN_WIDGET_WIDTH = 320
const MIN_WIDGET_HEIGHT = 220
const BORDER_RESIZE_HIT_SIZE = 32
const OUTER_EDGE_ALIGNMENT_TOLERANCE = 24
const MAX_ZOOM_FACTOR = 4
const MIN_ZOOM_STEP = 0.002
let viewportResizeObserver: ResizeObserver | undefined
let previousViewportSize: { width: number; height: number } | undefined

const contentCanvasWidth = computed(() => Math.max(
  minimumCanvasWidth.value,
  manualCanvasWidth.value,
))
const contentCanvasHeight = computed(() => Math.max(
  minimumCanvasHeight.value,
  manualCanvasHeight.value,
))
const canvasWidth = computed(() => Math.max(viewportWidth.value, contentCanvasWidth.value))
const canvasHeight = computed(() => Math.max(viewportHeight.value, contentCanvasHeight.value))
const minimumZoom = computed(() => {
  if (!contentCanvasWidth.value || !contentCanvasHeight.value
    || !viewportWidth.value || !viewportHeight.value) return 1
  return Math.min(1, Math.max(
    viewportWidth.value / contentCanvasWidth.value,
    viewportHeight.value / contentCanvasHeight.value,
  ))
})
const canvasZoom = computed(() => zoomScale.value)
const canvasStageWidth = computed(() => Math.max(viewportWidth.value, canvasWidth.value * canvasZoom.value))
const canvasStageHeight = computed(() => Math.max(viewportHeight.value, canvasHeight.value * canvasZoom.value))

onMounted(() => { void workspaceStore.load() })
onMounted(() => {
  window.addEventListener('keydown', handlePlacementKeydown)
  const viewport = viewportElement.value
  if (!viewport) return
  const updateViewportSize = () => {
    const width = viewport.clientWidth
    const height = viewport.clientHeight
    const previousSize = previousViewportSize
    viewportWidth.value = viewport.clientWidth
    viewportHeight.value = viewport.clientHeight
    previousViewportSize = { width, height }
    initializeCanvasSizeFromViewport()
    if (previousSize && previousSize.width > 0 && previousSize.height > 0
      && width > 0 && height > 0) {
      // Keep the same proportion of the window occupied by the dashboard when
      // the app is resized, while preserving the current layout and zoom.
      const resizeFactor = Math.min(width / previousSize.width, height / previousSize.height)
      const nextZoom = Math.max(
        minimumZoom.value,
        Math.min(minimumZoom.value * MAX_ZOOM_FACTOR, zoomScale.value * resizeFactor),
      )
      if (nextZoom !== zoomScale.value) {
        zoomScale.value = nextZoom
        scheduleTileStateSave()
      }
    }
  }
  updateViewportSize()
  viewportResizeObserver = new ResizeObserver(updateViewportSize)
  viewportResizeObserver.observe(viewport)
  window.addEventListener('pointermove', normalizeSashPointerMove, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', handlePlacementKeydown)
  window.removeEventListener('pointermove', normalizeSashPointerMove, true)
  window.removeEventListener('pointermove', panCanvas, true)
  window.removeEventListener('pointerup', finishCanvasPan)
  window.removeEventListener('pointercancel', finishCanvasPan)
  window.removeEventListener('pointermove', resizeCanvas, true)
  window.removeEventListener('pointerup', finishCanvasResize)
  window.removeEventListener('pointercancel', finishCanvasResize)
  if (resizeAutogrowTimer) clearInterval(resizeAutogrowTimer)
  viewportResizeObserver?.disconnect()
  disposables.forEach((disposable) => disposable.dispose())
  if (saveTimer) clearTimeout(saveTimer)
  persistTileState()
})

watch(() => dashboardWidgets.value.map((widget) => String(widget.i)).join('|'), async () => {
  await nextTick()
  syncPanels()
})

watch(canvasZoom, (nextScale, previousScale) => {
  const viewport = viewportElement.value
  if (!viewport || previousScale <= 0 || nextScale === previousScale) return
  viewport.scrollLeft *= nextScale / previousScale
  viewport.scrollTop *= nextScale / previousScale
})

watch(() => workspaceStore.document.activeTabId, (activeTabId) => {
  if (activeTabId === dashboardTabId.value) {
    restoreCanvasView(dashboard.value?.layout.state)
  }
})

function onGridReady({ api }: GridviewReadyEvent) {
  gridApi.value = api
  const state = dashboard.value?.layout.state
  const widgetIds = new Set(dashboardWidgets.value.map(widget => String(widget.i)))
  const canvasSize = readSavedCanvasSize(state)
  manualCanvasWidth.value = canvasSize?.width ?? 0
  manualCanvasHeight.value = canvasSize?.height ?? 0

  if (state) {
    try {
      api.fromJSON(state as TileLayoutState as never)
    } catch (error) {
      console.warn('Could not restore dashboard tile layout; rebuilding it:', error)
      api.clear()
    }
  }

  syncingPanels = true
  syncPanels(false)
  syncingPanels = false

  // Restored tile state is only accepted when it contains no unknown panel IDs.
  if (api.panels.some(panel => !widgetIds.has(panel.id))) {
    syncingPanels = true
    api.clear()
    syncPanels(false)
    syncingPanels = false
  }

  restoreCanvasView(state)

  disposables.push(api.onDidLayoutChange(() => {
    updateCanvasMinimums()
    if (syncingPanels) return
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(persistTileState, 120)
  }))
  disposables.push(api.onDidRemovePanel((panel) => {
    if (syncingPanels) return
    widgetStore.removeWidget(panel.id, dashboardTabId.value)
  }))
}

function repositionPanel(sourceId: string, targetId: string, direction: Direction) {
  const api = gridApi.value
  const source = api?.getPanel(sourceId)
  const target = api?.getPanel(targetId)
  if (!api || !source || !target) return
  const sourceLayout = api.panels.find((panel) => panel.id === sourceId)
  const minimumWidth = Math.max(MIN_WIDGET_WIDTH, sourceLayout?.minimumWidth ?? MIN_WIDGET_WIDTH)
  const minimumHeight = Math.max(MIN_WIDGET_HEIGHT, sourceLayout?.minimumHeight ?? MIN_WIDGET_HEIGHT)

  syncingPanels = true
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
    syncingPanels = false
  }
  updateCanvasMinimums()
  initializeCanvasSizeFromViewport()
  persistTileState()
}

provide('wolftrack-reposition-panel', repositionPanel)
provide('wolftrack-pending-widget-placement', pendingPlacement)
provide('wolftrack-place-pending-widget', placePendingWidget)

function syncPanels(saveState = true) {
  const api = gridApi.value
  if (!api) return
  const ids = dashboardWidgets.value.map(widget => String(widget.i))
  const wanted = new Set(ids)

  syncingPanels = true
  try {
    for (const panel of [...api.panels]) {
      if (!wanted.has(panel.id)) api.removePanel(panel)
      else {
        const savedMinimums = findSavedPanelMinimums(panel.id)
        panel.api.setConstraints({
          minimumWidth: Math.max(MIN_WIDGET_WIDTH, panel.minimumWidth, savedMinimums?.width ?? 0),
          minimumHeight: Math.max(MIN_WIDGET_HEIGHT, panel.minimumHeight, savedMinimums?.height ?? 0),
        })
      }
    }

    ids.forEach((id, index) => {
      if (api.getPanel(id)) return
      const previous = index > 0 ? ids[index - 1] : undefined
      const placement = widgetStore.takePlacement(id)
      const panelOptions = {
        id,
        component: 'widget',
        params: { widgetId: id, tabId: dashboardTabId.value },
        minimumWidth: MIN_WIDGET_WIDTH,
        minimumHeight: MIN_WIDGET_HEIGHT,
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
    syncingPanels = false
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

function placePendingWidget(placement: WidgetPlacement) {
  if (pendingPlacement.value?.tabId !== dashboardTabId.value) return
  widgetStore.confirmPendingPlacement(placement)
}

function cancelPendingPlacement() {
  widgetStore.cancelPendingPlacement(dashboardTabId.value)
}

function handlePlacementKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isPlacementMode.value) cancelPendingPlacement()
}

function updateCanvasMinimums() {
  const api = gridApi.value
  minimumCanvasWidth.value = api?.panels.length ? api.minimumWidth : 0
  minimumCanvasHeight.value = api?.panels.length ? api.minimumHeight : 0
}

function initializeCanvasSizeFromViewport() {
  if (!gridApi.value?.panels.length) return
  const viewport = viewportElement.value
  if (!viewport?.clientWidth || !viewport.clientHeight) return
  let initialized = false
  if (!manualCanvasWidth.value) {
    manualCanvasWidth.value = Math.max(viewport.clientWidth, minimumCanvasWidth.value)
    initialized = true
  }
  if (!manualCanvasHeight.value) {
    manualCanvasHeight.value = Math.max(viewport.clientHeight, minimumCanvasHeight.value)
    initialized = true
  }
  if (initialized) scheduleTileStateSave()
}

function readSavedCanvasSize(state: TileLayoutState | null | undefined) {
  if (!state || typeof state !== 'object') return undefined
  const canvasSize = (state as Record<string, unknown>).canvasSize
  if (!canvasSize || typeof canvasSize !== 'object') return undefined
  const saved = canvasSize as Record<string, unknown>
  return {
    width: typeof saved.width === 'number' ? saved.width : 0,
    height: typeof saved.height === 'number' ? saved.height : 0,
  }
}

function restoreCanvasView(state: TileLayoutState | null | undefined) {
  const view = state && typeof state === 'object'
    ? (state as Record<string, unknown>).view
    : undefined
  const saved = view && typeof view === 'object' ? view as Record<string, unknown> : undefined
  if (saved?.zoomScaleVersion === 2
    && typeof saved.zoomScale === 'number'
    && Number.isFinite(saved.zoomScale)) {
    zoomScale.value = Math.max(
      minimumZoom.value,
      Math.min(minimumZoom.value * MAX_ZOOM_FACTOR, saved.zoomScale),
    )
  } else if (typeof saved?.zoom === 'number' && Number.isFinite(saved.zoom)) {
    zoomScale.value = Math.max(1, Math.min(MAX_ZOOM_FACTOR, saved.zoom))
  } else {
    zoomScale.value = minimumZoom.value
  }

  const savedPanX = (typeof saved?.panX === 'number' ? saved.panX : 0) * canvasZoom.value
  const savedPanY = (typeof saved?.panY === 'number' ? saved.panY : 0) * canvasZoom.value
  const applySavedPan = (attempt = 0) => {
    const viewport = viewportElement.value
    if (!viewport) return
    if (!viewport.clientWidth || !viewport.clientHeight) {
      if (attempt < 120) window.requestAnimationFrame(() => applySavedPan(attempt + 1))
      return
    }

    const maxScrollLeft = viewport.scrollWidth - viewport.clientWidth
    const maxScrollTop = viewport.scrollHeight - viewport.clientHeight
    const canRestoreX = savedPanX <= maxScrollLeft + 1
    const canRestoreY = savedPanY <= maxScrollTop + 1
    if (canRestoreX && canRestoreY) {
      viewport.scrollLeft = savedPanX
      viewport.scrollTop = savedPanY
      scheduleTileStateSave()
      return
    }

    if (attempt < 120) window.requestAnimationFrame(() => applySavedPan(attempt + 1))
  }

  void nextTick(() => window.requestAnimationFrame(() => applySavedPan()))
}

function zoomCanvas(event: WheelEvent) {
  if (!event.ctrlKey || !viewportElement.value) return
  event.preventDefault()
  event.stopPropagation()

  const viewport = viewportElement.value
  const bounds = viewport.getBoundingClientRect()
  const pointerX = event.clientX - bounds.left
  const pointerY = event.clientY - bounds.top
  const previousScale = canvasZoom.value
  const canvasPointX = (viewport.scrollLeft + pointerX) / previousScale
  const canvasPointY = (viewport.scrollTop + pointerY) / previousScale
  const change = Math.exp(-event.deltaY * MIN_ZOOM_STEP)
  zoomScale.value = Math.max(
    minimumZoom.value,
    Math.min(minimumZoom.value * MAX_ZOOM_FACTOR, zoomScale.value * change),
  )

  void nextTick(() => {
    viewport.scrollLeft = canvasPointX * canvasZoom.value - pointerX
    viewport.scrollTop = canvasPointY * canvasZoom.value - pointerY
    scheduleTileStateSave()
  })
}

function scheduleTileStateSave() {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(persistTileState, 120)
}

function saveCanvasPan() {
  const viewport = viewportElement.value
  if (!viewport?.clientWidth || !viewport.clientHeight) return

  const state = dashboard.value?.layout.state ?? {}
  const previousView = state.view && typeof state.view === 'object'
    ? state.view as Record<string, unknown>
    : {}
  workspaceStore.setDashboardTileState(dashboardTabId.value, {
    ...state,
    view: {
      ...previousView,
      zoomScale: canvasZoom.value,
      zoomScaleVersion: 2,
      panX: viewport.scrollLeft / canvasZoom.value,
      panY: viewport.scrollTop / canvasZoom.value,
    },
  })
  scheduleTileStateSave()
}

function startCanvasPan(event: PointerEvent) {
  if (event.button !== 1 || !viewportElement.value) return
  event.preventDefault()
  event.stopPropagation()
  activeCanvasPan.value = {
    pointerId: event.pointerId,
    lastClientX: event.clientX,
    lastClientY: event.clientY,
  }
  window.addEventListener('pointermove', panCanvas, true)
  window.addEventListener('pointerup', finishCanvasPan)
  window.addEventListener('pointercancel', finishCanvasPan)
}

function panCanvas(event: PointerEvent) {
  const pan = activeCanvasPan.value
  const viewport = viewportElement.value
  if (!pan || !viewport || event.pointerId !== pan.pointerId) return
  event.preventDefault()
  viewport.scrollLeft -= event.clientX - pan.lastClientX
  viewport.scrollTop -= event.clientY - pan.lastClientY
  pan.lastClientX = event.clientX
  pan.lastClientY = event.clientY
}

function finishCanvasPan(event: PointerEvent) {
  if (activeCanvasPan.value?.pointerId !== event.pointerId) return
  activeCanvasPan.value = null
  window.removeEventListener('pointermove', panCanvas, true)
  window.removeEventListener('pointerup', finishCanvasPan)
  window.removeEventListener('pointercancel', finishCanvasPan)
  scheduleTileStateSave()
}

function startCanvasResize(event: PointerEvent) {
  if (event.button !== 0) return
  const target = event.target instanceof Element ? event.target : null
  if (!target) return
  if (target.closest('.tile-placement-targets, .canvas-edge-placement, .placement-mode-banner')) return
  const sash = target.closest<HTMLElement>('.dv-sash')
  if (sash && gridApi.value && gridApi.value.panels.length > 1) {
    const split = sash.closest<HTMLElement>('.dv-split-view-container')
    if (!split) return
    const axis = split.classList.contains('dv-horizontal') ? 'width' : 'height'
    const position = axis === 'width'
      ? normalizeCanvasPointerCoordinate(event.clientX, 'width')
      : normalizeCanvasPointerCoordinate(event.clientY, 'height')
    activeCanvasResize.value = {
      pointerId: event.pointerId,
      axis,
      startPosition: position,
      lastPosition: position,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      target: sash,
      mode: 'sash',
    }
    normalizeSashPointerEvent(event)
    window.addEventListener('pointermove', resizeCanvas, true)
    window.addEventListener('pointerup', finishCanvasResize)
    window.addEventListener('pointercancel', finishCanvasResize)
    startResizeEdgeAutogrow()
    return
  }

  const panel = target.closest<HTMLElement>('.tile-panel')
  if (!panel) return
  const axis = resizableOuterEdge(panel, event.clientX, event.clientY)
  if (!axis) return
  event.preventDefault()
  event.stopPropagation()
  const canvas = canvasElement.value?.getBoundingClientRect()
  if (!canvas) return
  const position = axis === 'width' ? event.clientX : event.clientY
  activeCanvasResize.value = {
    pointerId: event.pointerId,
    axis,
    startPosition: position,
    lastPosition: position,
    lastClientX: event.clientX,
    lastClientY: event.clientY,
    target: panel,
    mode: 'border',
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  window.addEventListener('pointermove', resizeCanvas, true)
  window.addEventListener('pointerup', finishCanvasResize)
  window.addEventListener('pointercancel', finishCanvasResize)
  startResizeEdgeAutogrow()
}

function updateResizeCursor(event: PointerEvent) {
  const panel = event.target instanceof Element ? event.target.closest<HTMLElement>('.tile-panel') : null
  if (resizeCursorPanel && resizeCursorPanel !== panel) {
    resizeCursorPanel.style.cursor = ''
  }
  resizeCursorPanel = panel ?? undefined
  const activeResize = activeCanvasResize.value
  if (activeResize?.mode === 'border') {
    canvasResizeHover.value = activeResize.axis
    activeResize.target.style.cursor = activeResize.axis === 'width' ? 'ew-resize' : 'ns-resize'
    resizeCursorPanel = activeResize.target
    return
  }
  if (!panel || activeResize) {
    canvasResizeHover.value = null
    if (panel) {
      panel.style.cursor = ''
    }
    return
  }
  const edge = resizableOuterEdge(panel, event.clientX, event.clientY)
  canvasResizeHover.value = edge ?? null
  panel.style.cursor = edge === 'width' ? 'ew-resize' : edge === 'height' ? 'ns-resize' : ''
}

function normalizeCanvasPointerCoordinate(position: number, axis: 'width' | 'height') {
  const canvasBounds = canvasElement.value?.getBoundingClientRect()
  if (!canvasBounds) return position
  const origin = axis === 'width' ? canvasBounds.left : canvasBounds.top
  return origin + (position - origin) / canvasZoom.value
}

function normalizeSashPointerEvent(event: PointerEvent) {
  if (canvasZoom.value === 1) return
  const clientX = normalizeCanvasPointerCoordinate(event.clientX, 'width')
  const clientY = normalizeCanvasPointerCoordinate(event.clientY, 'height')
  Object.defineProperty(event, 'clientX', { configurable: true, value: clientX })
  Object.defineProperty(event, 'clientY', { configurable: true, value: clientY })
}

function normalizeSashPointerMove(event: PointerEvent) {
  const resize = activeCanvasResize.value
  if (!resize || resize.mode !== 'sash' || resize.pointerId !== event.pointerId) return
  resize.lastClientX = event.clientX
  resize.lastClientY = event.clientY
  normalizeSashPointerEvent(event)
}

function resizableOuterEdge(panel: HTMLElement, x: number, y: number): 'width' | 'height' | undefined {
  const panelBounds = panel.getBoundingClientRect()
  const canvasBounds = canvasElement.value?.getBoundingClientRect()
  if (!canvasBounds) return undefined
  const scale = canvasZoom.value
  const extendsToRightEdge = panelBounds.right >= canvasBounds.right - OUTER_EDGE_ALIGNMENT_TOLERANCE * scale
  const extendsToBottomEdge = panelBounds.bottom >= canvasBounds.bottom - OUTER_EDGE_ALIGNMENT_TOLERANCE * scale
  const nearRight = extendsToRightEdge
    && x >= panelBounds.right - BORDER_RESIZE_HIT_SIZE * scale
    && x <= panelBounds.right + 2
  const nearBottom = extendsToBottomEdge
    && y >= panelBounds.bottom - BORDER_RESIZE_HIT_SIZE * scale
    && y <= panelBounds.bottom + 2
  return nearRight ? 'width' : nearBottom ? 'height' : undefined
}

function setManualCanvasDimension(axis: 'width' | 'height', size: number) {
  if (axis === 'width') {
    manualCanvasWidth.value = size > minimumCanvasWidth.value ? Math.round(size) : 0
  } else {
    manualCanvasHeight.value = size > minimumCanvasHeight.value ? Math.round(size) : 0
  }
}

function resizeCanvas(event: PointerEvent) {
  const resize = activeCanvasResize.value
  if (!resize || resize.pointerId !== event.pointerId) return
  const position = resize.axis === 'width' ? event.clientX : event.clientY
  const delta = position - resize.lastPosition
  resize.lastPosition = position
  if (resize.mode === 'border') {
    resize.lastClientX = event.clientX
    resize.lastClientY = event.clientY
  }
  if (resize.mode === 'border') {
    event.preventDefault()
    const currentSize = resize.axis === 'width' ? canvasWidth.value : canvasHeight.value
    setManualCanvasDimension(resize.axis, currentSize + delta / canvasZoom.value)
  } else {
    const sashBounds = resize.target.getBoundingClientRect()
    const sashScreenPosition = resize.axis === 'width'
      ? sashBounds.left + sashBounds.width / 2
      : sashBounds.top + sashBounds.height / 2
    const sashPosition = normalizeCanvasPointerCoordinate(sashScreenPosition, resize.axis)
    const outwardDelta = position - sashPosition
    if (resize.target.classList.contains('dv-maximum') && outwardDelta > 0) {
      const currentSize = resize.axis === 'width' ? canvasWidth.value : canvasHeight.value
      setManualCanvasDimension(resize.axis, currentSize + outwardDelta)
    }
  }
}

function startResizeEdgeAutogrow() {
  if (resizeAutogrowTimer) clearInterval(resizeAutogrowTimer)
  resizeAutogrowTimer = window.setInterval(expandCanvasAtViewportEdge, 60)
}

function expandCanvasAtViewportEdge() {
  const resize = activeCanvasResize.value
  const viewport = viewportElement.value
  const canvas = canvasElement.value
  if (!resize || !viewport || !canvas || resize.lastPosition <= resize.startPosition) return

  const bounds = viewport.getBoundingClientRect()
  const nearWindowEdge = resize.axis === 'width'
    ? resize.lastClientX >= bounds.right - 28
    : resize.lastClientY >= bounds.bottom - 28
  const sashAtLimit = resize.mode !== 'sash' || resize.target.classList.contains('dv-maximum')
  if (!nearWindowEdge || !sashAtLimit) return

  const size = resize.axis === 'width' ? canvasWidth.value : canvasHeight.value
  setManualCanvasDimension(resize.axis, size + 20 / canvasZoom.value)
}

function finishCanvasResize(event: PointerEvent) {
  if (activeCanvasResize.value?.pointerId !== event.pointerId) return
  const finishedResize = activeCanvasResize.value
  activeCanvasResize.value = null
  if (finishedResize.mode === 'border') {
    canvasResizeHover.value = finishedResize.axis
    finishedResize.target.style.cursor = finishedResize.axis === 'width' ? 'ew-resize' : 'ns-resize'
    resizeCursorPanel = finishedResize.target
  }
  window.removeEventListener('pointermove', resizeCanvas, true)
  window.removeEventListener('pointerup', finishCanvasResize)
  window.removeEventListener('pointercancel', finishCanvasResize)
  if (resizeAutogrowTimer) clearInterval(resizeAutogrowTimer)
  resizeAutogrowTimer = undefined
  persistTileState()
}

function findSavedPanelMinimums(widgetId: string) {
  const state = dashboard.value?.layout.state
  if (!state || typeof state !== 'object') return undefined
  const grid = (state as Record<string, unknown>).grid
  if (!grid || typeof grid !== 'object') return undefined
  const root = (grid as Record<string, unknown>).root

  function visit(node: unknown): { width: number; height: number } | undefined {
    if (!node || typeof node !== 'object') return undefined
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

  return visit(root)
}

function persistTileState() {
  const api = gridApi.value
  if (!api || syncingPanels) return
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
      zoomScale: zoomScale.value,
      zoomScaleVersion: 2,
      panX: hasViewportSize && viewport
        ? viewport.scrollLeft / canvasZoom.value
        : typeof previousView.panX === 'number' ? previousView.panX : 0,
      panY: hasViewportSize && viewport
        ? viewport.scrollTop / canvasZoom.value
        : typeof previousView.panY === 'number' ? previousView.panY : 0,
    },
  } as TileLayoutState : null
  workspaceStore.setDashboardTileState(dashboardTabId.value, state)
}

function handleDashboardContextMenu(event: MouseEvent) {
  event.preventDefault()
  ContextMenu.showContextMenu({
    x: event.x,
    y: event.y,
    theme: 'mac dark',
    zIndex: 1000,
    items: [
      ...dashboardCommands.value.map((command) => ({
        label: command.title,
        icon: h('span', command.icon ?? ''),
        onClick: () => command.run({ tabId: dashboardTabId.value }),
      })),
      { divided: true },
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
      {
        label: 'Clear All Widgets',
        icon: h('span', '🗑️'),
        customClass: 'context-menu-danger',
        onClick: clearDashboard,
      },
    ],
  })
}

async function clearDashboard() {
  const ok = await confirmDialog(
    'Delete All Widgets',
    'Are you sure you want to delete all widgets in this dashboard?',
    { confirmText: 'Delete', danger: true },
  )
  if (ok) widgetStore.clearAll(dashboardTabId.value)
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
.tile-grid :deep(.dv-view) { padding: 4px; }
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
