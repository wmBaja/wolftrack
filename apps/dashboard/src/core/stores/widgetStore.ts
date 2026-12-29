import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { createWidget, type Widget } from '@/core/widgets'
import { useWorkspaceStore } from '@/core/stores/workspaceStore'

export type WidgetPlacement =
  | { kind: 'split'; targetId: string; direction: 'left' | 'right' | 'above' | 'below' }
  | { kind: 'edge'; direction: 'left' | 'right' | 'above' | 'below' }

export interface PendingWidgetPlacement {
  widget: Widget
  tabId: string
}

export const useWidgetStore = defineStore('widgets', () => {
  const workspaceStore = useWorkspaceStore()
  const widgets = computed(() => workspaceStore.activeDashboard?.layout.widgets ?? [])
  const widgetCount = computed(() => widgets.value.length)
  const pendingPlacement = ref<PendingWidgetPlacement | null>(null)
  const placementsByWidgetId = new Map<string, WidgetPlacement>()

  function getWidgets(tabId?: string) {
    return workspaceStore.getDashboardTab(tabId)?.layout.widgets ?? []
  }

  function getWidgetById(id: string): Widget | undefined {
    return workspaceStore.tabs
      .filter((tab) => tab.kind === 'dashboard')
      .flatMap((tab) => tab.layout.widgets)
      .find(widget => String(widget.i) === id)
  }

  function addWidget(type: string, tabId?: string, title?: string): Widget {
    const target = workspaceStore.getDashboardTab(tabId)
    const newWidget = createWidget(type, title)
    if (!target) return newWidget
    if (target.layout.widgets.length === 0) {
      target.layout.widgets.push(newWidget)
    } else {
      pendingPlacement.value = { widget: newWidget, tabId: target.id }
    }
    return newWidget
  }

  function confirmPendingPlacement(placement: WidgetPlacement): Widget | undefined {
    const pending = pendingPlacement.value
    if (!pending) return undefined
    const target = workspaceStore.getDashboardTab(pending.tabId)
    pendingPlacement.value = null
    if (!target) return undefined
    target.layout.widgets.push(pending.widget)
    placementsByWidgetId.set(String(pending.widget.i), placement)
    return pending.widget
  }

  function cancelPendingPlacement(tabId?: string): void {
    if (!tabId || pendingPlacement.value?.tabId === tabId) pendingPlacement.value = null
  }

  function takePlacement(widgetId: string): WidgetPlacement | undefined {
    const placement = placementsByWidgetId.get(widgetId)
    placementsByWidgetId.delete(widgetId)
    return placement
  }

  function removeWidget(id: string, tabId?: string): void {
    const targets = tabId
      ? [workspaceStore.getDashboardTab(tabId)].filter((tab): tab is NonNullable<typeof tab> => Boolean(tab))
      : workspaceStore.tabs.filter((tab) => tab.kind === 'dashboard')
    const target = targets.find((tab) => tab.layout.widgets.some(widget => String(widget.i) === id))
    const index = target?.layout.widgets.findIndex(widget => String(widget.i) === id) ?? -1
    if (target && index !== -1) target.layout.widgets.splice(index, 1)
    placementsByWidgetId.delete(id)
  }

  function updateWidget(id: string, updates: Partial<Widget>, tabId?: string): void {
    const targets = tabId
      ? [workspaceStore.getDashboardTab(tabId)].filter((tab): tab is NonNullable<typeof tab> => Boolean(tab))
      : workspaceStore.tabs.filter((tab) => tab.kind === 'dashboard')
    const widget = targets.flatMap((tab) => tab.layout.widgets).find(item => String(item.i) === id)
    if (widget) Object.assign(widget, updates)
  }

  function clearAll(tabId?: string): void {
    const target = workspaceStore.getDashboardTab(tabId)
    if (target) target.layout.widgets = []
  }

  function overwriteLayout(newWidgets: Widget[], tabId?: string): void {
    const target = workspaceStore.getDashboardTab(tabId)
    if (target) target.layout.widgets = newWidgets
  }

  function moveWidget(widgetId: string, fromTabId: string, toTabId: string) {
    if (fromTabId === toTabId) return false
    const source = workspaceStore.getDashboardTab(fromTabId)
    const destination = workspaceStore.getDashboardTab(toTabId)
    if (!source || !destination) return false
    const index = source.layout.widgets.findIndex(widget => String(widget.i) === widgetId)
    if (index < 0) return false
    const [widget] = source.layout.widgets.splice(index, 1)
    if (!widget) return false
    destination.layout.widgets.push(widget)
    return true
  }

  return {
    widgets,
    widgetCount,
    pendingPlacement,
    getWidgets,
    getWidgetById,
    addWidget,
    confirmPendingPlacement,
    cancelPendingPlacement,
    takePlacement,
    removeWidget,
    updateWidget,
    clearAll,
    overwriteLayout,
    moveWidget,
  }
})
