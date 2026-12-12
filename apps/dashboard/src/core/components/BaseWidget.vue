<script setup lang="ts">
import { computed, h, inject, ref, useSlots, type Ref } from 'vue'
import ContextMenu from '@imengyu/vue3-context-menu'
import type { MenuOptions } from '@imengyu/vue3-context-menu'
import { useWidgetStore } from '@/core/stores/widgetStore'
import { useWorkspaceStore } from '@/core/stores/workspaceStore'

const props = withDefaults(defineProps<{ widgetId: string; icon?: string }>(), { icon: '📦' })
const emit = defineEmits<{ refresh: []; configurationChange: [isOpen: boolean] }>()
const slots = useSlots()
const store = useWidgetStore()
const workspaceStore = useWorkspaceStore()
const widget = computed(() => store.getWidgetById(props.widgetId))
const widgetTabId = computed(() => workspaceStore.tabs.find(
  (tab) => tab.kind === 'dashboard' && tab.layout.widgets.some((item) => String(item.i) === props.widgetId),
)?.id)
const hasConfiguration = computed(() => Boolean(slots.configuration))
const isMaximized = inject<Ref<boolean> | undefined>('wolftrack-widget-maximized', undefined)
const toggleMaximized = inject<(() => void) | undefined>('wolftrack-toggle-widget-maximized', undefined)
const isConfiguring = ref(false)
const isEditing = ref(false)
const isLoading = ref(false)
const localTitle = ref('')
const titleInputRef = ref<HTMLInputElement>()

function toggleConfig() {
  if (!hasConfiguration.value) return
  isConfiguring.value = !isConfiguring.value
  emit('configurationChange', isConfiguring.value)
}

function startEditTitle() {
  if (!widget.value) return
  localTitle.value = widget.value.title
  isEditing.value = true
  requestAnimationFrame(() => {
    titleInputRef.value?.focus()
    titleInputRef.value?.select()
  })
}

function saveTitle() {
  const title = localTitle.value.trim()
  if (title && widget.value) store.updateWidget(props.widgetId, { title })
  isEditing.value = false
}

function cancelTitleEdit() {
  localTitle.value = widget.value?.title ?? ''
  isEditing.value = false
}

function handleContextMenu(event: MouseEvent) {
  event.preventDefault()
  event.stopPropagation()
  const items: MenuOptions['items'] = [
    ...(toggleMaximized ? [{
      label: isMaximized?.value ? 'Restore' : 'Maximize',
      icon: h('span', isMaximized?.value ? '↙' : '↗'),
      onClick: toggleMaximized,
      divided: true,
    }] : []),
    ...(hasConfiguration.value ? [{ label: isConfiguring.value ? 'Close Configuration' : 'Configure', icon: h('span', '⚙️'), onClick: toggleConfig }] : []),
    { label: 'Edit Title', icon: h('span', '✏️'), onClick: startEditTitle },
    { label: 'Refresh', icon: h('span', '🔄'), onClick: () => emit('refresh') },
    {
      label: 'Duplicate', icon: h('span', '📋'), divided: true,
      onClick: () => { if (widget.value) store.addWidget(widget.value.type, widgetTabId.value) },
    },
    {
      label: 'Delete', icon: h('span', '🗑️'), customClass: 'context-menu-danger',
      onClick: () => store.removeWidget(props.widgetId, widgetTabId.value),
    },
  ]
  ContextMenu.showContextMenu({ x: event.x, y: event.y, items, theme: 'mac dark', zIndex: 1000 })
}

defineExpose({ startEditTitle, setLoading: (value: boolean) => { isLoading.value = value }, toggleConfig })
</script>

<template>
  <div v-if="widget" class="base-widget" :class="{ 'base-widget--editing': isEditing, 'base-widget--loading': isLoading }" @contextmenu="handleContextMenu">
    <header class="base-widget__header">
      <div class="base-widget__title-section">
        <span class="base-widget__icon" role="img" :aria-label="widget.type || 'widget'">{{ icon }}</span>
        <input
          v-if="isEditing" ref="titleInputRef" v-model="localTitle" class="base-widget__title-input"
          placeholder="Widget title..." maxlength="50" @blur="saveTitle" @keyup.enter="saveTitle" @keyup.escape="cancelTitleEdit"
        />
        <h3 v-else class="base-widget__title" :title="widget.title" @dblclick="startEditTitle">{{ widget.title }}</h3>
      </div>
      <div class="base-widget__header-actions">
        <slot name="header-actions" />
        <button
          v-if="toggleMaximized" class="base-widget__maximize" type="button"
          :aria-label="isMaximized ? 'Restore widget' : 'Maximize widget'"
          :title="isMaximized ? 'Restore' : 'Maximize'" @click.stop="toggleMaximized"
        >{{ isMaximized ? '↙' : '↗' }}</button>
      </div>
    </header>
    <main class="base-widget__content">
      <slot v-if="isConfiguring && hasConfiguration" name="configuration" :toggle-config="toggleConfig" />
      <slot v-else :widget="widget" :is-loading="isLoading" :refresh="() => emit('refresh')" />
    </main>
    <Transition name="fade">
      <div v-if="isLoading" class="base-widget__loading-overlay">
        <div class="base-widget__spinner" role="status" aria-label="Loading..."><span class="sr-only">Loading...</span></div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.base-widget { position: relative; display: flex; flex-direction: column; width: 100%; height: 100%; overflow: hidden; border-radius: 8px; background: var(--color-panel); }
.base-widget--loading { pointer-events: none; }
.base-widget__header { display: flex; flex-shrink: 0; min-height: 22px; align-items: center; justify-content: space-between; padding: 4px 12px; border-bottom: 1px solid var(--color-border); background: var(--color-panel-header); }
.base-widget__title-section { display: flex; min-width: 0; flex: 1; align-items: center; gap: 8px; }
.base-widget__header-actions { display: flex; flex-shrink: 0; align-items: center; gap: 4px; }
.base-widget__icon { flex-shrink: 0; font-size: 16px; line-height: 1; }
.base-widget__title { overflow: hidden; margin: 0; color: var(--color-text); font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.base-widget__title:hover { color: var(--color-accent); }
.base-widget__title-input { min-width: 0; flex: 1; padding: 4px 8px; border: 1px solid var(--color-accent); border-radius: 4px; background: var(--color-panel); color: var(--color-text); font-size: 13px; }
.base-widget__maximize { display: inline-flex; width: 24px; height: 24px; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--color-text-muted); cursor: pointer; }
.base-widget__maximize:hover, .base-widget__maximize:focus-visible { background: var(--color-border); color: var(--color-text); }
.base-widget__content { position: relative; min-height: 0; height: 100%; flex: 1; overflow: auto; padding: 12px; }
.base-widget__loading-overlay { position: absolute; inset: 0; z-index: 10; display: flex; align-items: center; justify-content: center; background: rgb(10 14 26 / .7); backdrop-filter: blur(2px); }
.base-widget__spinner { width: 40px; height: 40px; border: 3px solid rgb(59 130 246 / .2); border-top-color: var(--color-accent); border-radius: 50%; animation: spin .8s linear infinite; }
</style>
