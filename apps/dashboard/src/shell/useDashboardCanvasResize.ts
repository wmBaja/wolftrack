import { onBeforeUnmount, onMounted, ref, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import type { GridviewApi } from 'dockview-vue'

type ResizeAxis = 'width' | 'height'

type ActiveCanvasResize = {
  pointerId: number
  axis: ResizeAxis
  startPosition: number
  lastPosition: number
  lastClientX: number
  lastClientY: number
  target: HTMLElement
  mode: 'border' | 'sash'
}

type CanvasResizeOptions = {
  gridApi: ShallowRef<GridviewApi | undefined>
  viewportElement: Ref<HTMLDivElement | undefined>
  canvasElement: Ref<HTMLDivElement | undefined>
  canvasZoom: ComputedRef<number>
  canvasWidth: ComputedRef<number>
  canvasHeight: ComputedRef<number>
  minimumCanvasWidth: Ref<number>
  minimumCanvasHeight: Ref<number>
  manualCanvasWidth: Ref<number>
  manualCanvasHeight: Ref<number>
  persistTileState: () => void
}

const BORDER_RESIZE_HIT_SIZE = 32
const OUTER_EDGE_ALIGNMENT_TOLERANCE = 24

export function useDashboardCanvasResize({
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
}: CanvasResizeOptions) {
  const canvasResizeHover = ref<ResizeAxis | null>(null)
  const activeCanvasResize = ref<ActiveCanvasResize | null>(null)
  let resizeAutogrowTimer: ReturnType<typeof setInterval> | undefined
  let resizeCursorPanel: HTMLElement | undefined

  onMounted(() => window.addEventListener('pointermove', normalizeSashPointerMove, true))
  onBeforeUnmount(() => {
    window.removeEventListener('pointermove', normalizeSashPointerMove, true)
    window.removeEventListener('pointermove', resizeCanvas, true)
    window.removeEventListener('pointerup', finishCanvasResize)
    window.removeEventListener('pointercancel', finishCanvasResize)
    if (resizeAutogrowTimer) clearInterval(resizeAutogrowTimer)
  })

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
    if (resizeCursorPanel && resizeCursorPanel !== panel) resizeCursorPanel.style.cursor = ''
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
      if (panel) panel.style.cursor = ''
      return
    }
    const edge = resizableOuterEdge(panel, event.clientX, event.clientY)
    canvasResizeHover.value = edge ?? null
    panel.style.cursor = edge === 'width' ? 'ew-resize' : edge === 'height' ? 'ns-resize' : ''
  }

  function normalizeCanvasPointerCoordinate(position: number, axis: ResizeAxis) {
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

  function resizableOuterEdge(panel: HTMLElement, x: number, y: number): ResizeAxis | undefined {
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
    if (nearRight && nearBottom) {
      const rightDistance = panelBounds.right - x
      const bottomDistance = panelBounds.bottom - y
      return rightDistance <= bottomDistance ? 'width' : 'height'
    }
    return nearRight ? 'width' : nearBottom ? 'height' : undefined
  }

  function setManualCanvasDimension(axis: ResizeAxis, size: number) {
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

  return {
    canvasResizeHover,
    activeCanvasResize,
    startCanvasResize,
    updateResizeCursor,
  }
}
