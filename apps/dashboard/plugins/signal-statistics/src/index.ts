import { defineComponent, h } from 'vue'
import type { FeatureActivate } from '@wolftrack/plugin-sdk'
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
  return () => { removeWidget(); removeView() }
}
