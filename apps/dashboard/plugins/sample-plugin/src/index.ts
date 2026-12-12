import type { FeatureActivate } from '@wolftrack/plugin-sdk'
import CounterPanel from './CounterPanel.vue'

export const activate: FeatureActivate = (ctx) => {
  const removeWidget = ctx.widgets.register({ type: 'sample-plugin/counter', title: 'Plugin Counter', component: CounterPanel })
  const removeView = ctx.views.register({ id: 'sample-plugin-guide', title: 'Sample Plugin', pluginId: 'sample-plugin', component: CounterPanel })
  return () => { removeView(); removeWidget() }
}
