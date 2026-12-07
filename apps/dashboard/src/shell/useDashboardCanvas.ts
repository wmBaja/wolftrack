import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type ComputedRef, type ShallowRef } from 'vue'
import type { GridviewApi } from 'dockview-vue'
import type { DashboardTab, TileLayoutState } from '@/core/workspace'

type CanvasState = {
  gridApi: ShallowRef<GridviewApi | undefined>
  dashboardTabId: ComputedRef<string>
  dashboard: ComputedRef<DashboardTab | undefined>
  scheduleSave: () => void
  setDashboardTileState: (tabId: string, state: Record<string, unknown> | null) => void
}

const MAX_ZOOM_FACTOR = 4
const MIN_ZOOM_STEP = 0.002

export function useDashboardCanvas({
  gridApi,
  dashboardTabId,
  dashboard,
  scheduleSave,
  setDashboardTileState,
}: CanvasState) {
  const viewportElement = ref<HTMLDivElement>()
  const canvasElement = ref<HTMLDivElement>()
  const viewportWidth = ref(0)
  const viewportHeight = ref(0)
  const zoomScale = ref(1)
  const minimumCanvasWidth = ref(0)
  const minimumCanvasHeight = ref(0)
  const manualCanvasWidth = ref(0)
  const manualCanvasHeight = ref(0)
  const activeCanvasPan = ref<{ pointerId: number; lastClientX: number; lastClientY: number } | null>(null)
  let viewportResizeObserver: ResizeObserver | undefined
  let previousViewportSize: { width: number; height: number } | undefined

  const contentCanvasWidth = computed(() => Math.max(minimumCanvasWidth.value, manualCanvasWidth.value))
  const contentCanvasHeight = computed(() => Math.max(minimumCanvasHeight.value, manualCanvasHeight.value))
  const canvasWidth = computed(() => Math.max(viewportWidth.value, contentCanvasWidth.value))
  const canvasHeight = computed(() => Math.max(viewportHeight.value, contentCanvasHeight.value))
  const minimumZoom = computed(() => {
    if (!contentCanvasWidth.value || !contentCanvasHeight.value || !viewportWidth.value || !viewportHeight.value) return 1
    return Math.min(1, Math.max(
      viewportWidth.value / contentCanvasWidth.value,
      viewportHeight.value / contentCanvasHeight.value,
    ))
  })
  const canvasZoom = computed(() => zoomScale.value)
  const canvasStageWidth = computed(() => Math.max(viewportWidth.value, canvasWidth.value * canvasZoom.value))
  const canvasStageHeight = computed(() => Math.max(viewportHeight.value, canvasHeight.value * canvasZoom.value))

  onMounted(() => {
    const viewport = viewportElement.value
    if (!viewport) return

    const updateViewportSize = () => {
      const width = viewport.clientWidth
      const height = viewport.clientHeight
      const previousSize = previousViewportSize
      viewportWidth.value = width
      viewportHeight.value = height
      previousViewportSize = { width, height }
      initializeCanvasSizeFromViewport()

      if (previousSize && previousSize.width > 0 && previousSize.height > 0 && width > 0 && height > 0) {
        const resizeFactor = Math.min(width / previousSize.width, height / previousSize.height)
        const nextZoom = Math.max(
          minimumZoom.value,
          Math.min(minimumZoom.value * MAX_ZOOM_FACTOR, zoomScale.value * resizeFactor),
        )
        if (nextZoom !== zoomScale.value) {
          zoomScale.value = nextZoom
          scheduleSave()
        }
      }
    }

    updateViewportSize()
    viewportResizeObserver = new ResizeObserver(updateViewportSize)
    viewportResizeObserver.observe(viewport)
  })

  onBeforeUnmount(() => {
    viewportResizeObserver?.disconnect()
    window.removeEventListener('pointermove', panCanvas, true)
    window.removeEventListener('pointerup', finishCanvasPan)
    window.removeEventListener('pointercancel', finishCanvasPan)
  })

  watch(canvasZoom, (nextScale, previousScale) => {
    const viewport = viewportElement.value
    if (!viewport || previousScale <= 0 || nextScale === previousScale) return
    viewport.scrollLeft *= nextScale / previousScale
    viewport.scrollTop *= nextScale / previousScale
  })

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
    if (initialized) scheduleSave()
  }

  function readSavedCanvasSize(state: TileLayoutState | null | undefined) {
    if (!state || typeof state !== 'object') return undefined
    const canvasSize = state.canvasSize
    if (!canvasSize || typeof canvasSize !== 'object' || Array.isArray(canvasSize)) return undefined
    const saved = canvasSize as Record<string, unknown>
    return {
      width: typeof saved.width === 'number' && Number.isFinite(saved.width) ? saved.width : 0,
      height: typeof saved.height === 'number' && Number.isFinite(saved.height) ? saved.height : 0,
    }
  }

  function restoreCanvasView(state: TileLayoutState | null | undefined) {
    const view = state?.view
    const saved = view && typeof view === 'object' && !Array.isArray(view)
      ? view as Record<string, unknown>
      : undefined
    if (saved?.zoomScaleVersion === 2 && typeof saved.zoomScale === 'number' && Number.isFinite(saved.zoomScale)) {
      zoomScale.value = Math.max(minimumZoom.value, Math.min(minimumZoom.value * MAX_ZOOM_FACTOR, saved.zoomScale))
    } else if (typeof saved?.zoom === 'number' && Number.isFinite(saved.zoom)) {
      zoomScale.value = Math.max(1, Math.min(MAX_ZOOM_FACTOR, saved.zoom))
    } else {
      zoomScale.value = minimumZoom.value
    }

    const savedPanX = (typeof saved?.panX === 'number' && Number.isFinite(saved.panX) ? saved.panX : 0) * canvasZoom.value
    const savedPanY = (typeof saved?.panY === 'number' && Number.isFinite(saved.panY) ? saved.panY : 0) * canvasZoom.value
    const applySavedPan = (attempt = 0) => {
      const viewport = viewportElement.value
      if (!viewport) return
      if (!viewport.clientWidth || !viewport.clientHeight) {
        if (attempt < 120) window.requestAnimationFrame(() => applySavedPan(attempt + 1))
        return
      }
      const maxScrollLeft = viewport.scrollWidth - viewport.clientWidth
      const maxScrollTop = viewport.scrollHeight - viewport.clientHeight
      if (savedPanX <= maxScrollLeft + 1 && savedPanY <= maxScrollTop + 1) {
        viewport.scrollLeft = savedPanX
        viewport.scrollTop = savedPanY
        scheduleSave()
      } else if (attempt < 120) {
        window.requestAnimationFrame(() => applySavedPan(attempt + 1))
      }
    }
    void nextTick(() => window.requestAnimationFrame(() => applySavedPan()))
  }

  function zoomCanvas(event: WheelEvent) {
    const viewport = viewportElement.value
    if (!event.ctrlKey || !viewport) return
    event.preventDefault()
    event.stopPropagation()
    const bounds = viewport.getBoundingClientRect()
    const pointerX = event.clientX - bounds.left
    const pointerY = event.clientY - bounds.top
    const previousScale = canvasZoom.value
    const canvasPointX = (viewport.scrollLeft + pointerX) / previousScale
    const canvasPointY = (viewport.scrollTop + pointerY) / previousScale
    const change = Math.exp(-event.deltaY * MIN_ZOOM_STEP)
    zoomScale.value = Math.max(minimumZoom.value, Math.min(
      minimumZoom.value * MAX_ZOOM_FACTOR,
      zoomScale.value * change,
    ))
    void nextTick(() => {
      viewport.scrollLeft = canvasPointX * canvasZoom.value - pointerX
      viewport.scrollTop = canvasPointY * canvasZoom.value - pointerY
      scheduleSave()
    })
  }

  function saveCanvasPan() {
    const viewport = viewportElement.value
    if (!viewport?.clientWidth || !viewport.clientHeight) return
    const state = dashboard.value?.layout.state ?? {}
    const previousView = state.view && typeof state.view === 'object' && !Array.isArray(state.view)
      ? state.view as Record<string, unknown>
      : {}
    setDashboardTileState(dashboardTabId.value, {
      ...state,
      view: {
        ...previousView,
        zoomScale: canvasZoom.value,
        zoomScaleVersion: 2,
        panX: viewport.scrollLeft / canvasZoom.value,
        panY: viewport.scrollTop / canvasZoom.value,
      },
    })
    scheduleSave()
  }

  function startCanvasPan(event: PointerEvent) {
    if (event.button !== 1 || !viewportElement.value) return
    event.preventDefault()
    event.stopPropagation()
    activeCanvasPan.value = { pointerId: event.pointerId, lastClientX: event.clientX, lastClientY: event.clientY }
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
    scheduleSave()
  }

  return {
    viewportElement,
    canvasElement,
    viewportWidth,
    viewportHeight,
    zoomScale,
    minimumCanvasWidth,
    minimumCanvasHeight,
    manualCanvasWidth,
    manualCanvasHeight,
    activeCanvasPan,
    contentCanvasWidth,
    contentCanvasHeight,
    canvasWidth,
    canvasHeight,
    minimumZoom,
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
  }
}
