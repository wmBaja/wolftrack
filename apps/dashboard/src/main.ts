import { createApp } from 'vue'
import * as Vue from 'vue'
import { createPinia } from 'pinia'
import ContextMenu from '@imengyu/vue3-context-menu'
import '@imengyu/vue3-context-menu/lib/vue3-context-menu.css'

import App from './App.vue'
import router from './router/index.ts'
import './main.css'
import { activateFeatures } from './shell/pluginContext'
import { loadExternalPlugins } from './shell/externalPlugins'

;(globalThis as typeof globalThis & { __WOLFTRACK_VUE__?: typeof Vue }).__WOLFTRACK_VUE__ = Vue

const app = createApp(App)

const featureModules = import.meta.glob('./features/*/index.ts', { eager: true })
activateFeatures(featureModules)

app.use(createPinia())
app.use(router)
app.use(ContextMenu)

void loadExternalPlugins()
  .catch((error) => console.error('Could not load installed plugins', error))
  .finally(() => app.mount('#app'))

// Add scrollbar fade effect
let scrollTimeout: number
document.addEventListener('scroll', (e) => {
  const target = e.target as HTMLElement
  if (target.classList.contains('custom-scrollbar')) {
    target.classList.add('scrolling')
    clearTimeout(scrollTimeout)
    scrollTimeout = window.setTimeout(() => {
      target.classList.remove('scrolling')
    }, 1000)
  }
}, true)
