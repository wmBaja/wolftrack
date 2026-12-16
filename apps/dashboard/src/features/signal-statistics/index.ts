import { defineComponent, h } from 'vue'
import type { FeatureActivate } from '@wolftrack/plugin-sdk'
import { useWidgetStore } from '@/core/stores/widgetStore'
import SignalStatisticsWidget from './SignalStatisticsWidget.vue'
import SignalStatisticsView from './SignalStatisticsView.vue'

export const activate: FeatureActivate = (ctx) => {
  const StatisticsView = defineComponent({
    name: 'SignalStatisticsView',
    setup() {
      return () => h(SignalStatisticsView, {
        data: ctx.data,
        storage: ctx.storage,
        backend: ctx.backend,
      })
    },
  })
  const removeWidget = ctx.widgets.register({
    type: 'signal-statistics',
    title: 'Signal Statistics',
    component: defineComponent({
      name: 'SignalStatisticsWidget',
      props: { widgetId: { type: String, required: true } },
      setup(props) {
        return () => h(SignalStatisticsWidget, {
          widgetId: props.widgetId,
          data: ctx.data,
          storage: ctx.storage,
          backend: ctx.backend,
        })
      },
    }),
    icon: '∑',
  })
  const removeView = ctx.views.register({
    id: 'signal-statistics.overview',
    pluginId: 'signal-statistics',
    title: 'Signal Statistics',
    component: StatisticsView,
    icon: '∑',
  })
  const removeCommand = ctx.commands.register({
    id: 'signal-statistics.add-widget',
    title: 'Add Signal Statistics Widget',
    icon: '∑',
    order: 20,
    context: { kind: 'dashboard' },
    run: ({ tabId }) => { useWidgetStore().addWidget('signal-statistics', tabId, 'Signal Statistics') },
  })
  return () => { removeWidget(); removeView(); removeCommand() }
}
