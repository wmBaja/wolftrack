import { test, expect } from '@playwright/test'

test('synthetic workspace and plugin renderer performance', async ({ page }) => {
  const manifest = {
    id: 'perf-plugin',
    name: 'Synthetic Performance Plugin',
    version: '1.0.0',
    engines: { dashboardApi: '^1.0.0', visualizerApi: '^1.0.0' },
    ui: { entry: 'ui/index.mjs' },
    contributes: { widgets: ['perf-plugin/ticker'] },
    permissions: [],
  }
  const moduleSource = `const Vue = globalThis.__WOLFTRACK_VUE__;
    export function activate(ctx) {
      const component = Vue.defineComponent({ setup() {
        const tick = Vue.ref(0);
        let frame = 0;
        let previous = 0;
        const advance = (now) => {
          if (now - previous >= 16) { tick.value++; previous = now; }
          frame = requestAnimationFrame(advance);
        };
        Vue.onMounted(() => { frame = requestAnimationFrame(advance); });
        Vue.onUnmounted(() => cancelAnimationFrame(frame));
        return () => Vue.h('div', { class: 'synthetic-ticker' }, 'Synthetic tick ' + tick.value);
      }});
      ctx.widgets.register({ type: 'perf-plugin/ticker', title: 'Synthetic ticker', component });
    }`
  const tabs = Array.from({ length: 6 }, (_, tabIndex) => ({
    id: `perf-dashboard-${tabIndex}`,
    kind: 'dashboard',
    title: `Perf Dashboard ${tabIndex + 1}`,
    dataContextId: 'shared',
    layout: {
      type: 'tiles',
      state: null,
      widgets: [
        ...Array.from({ length: 12 }, (_, widgetIndex) => ({
          i: `chart-${tabIndex}-${widgetIndex}`,
          type: 'chart',
          title: `Synthetic chart ${widgetIndex + 1}`,
          signals: [],
          config: {},
          createdAt: tabIndex * 12 + widgetIndex,
        })),
        ...Array.from({ length: 4 }, (_, widgetIndex) => ({
          i: `ticker-${tabIndex}-${widgetIndex}`,
          type: 'perf-plugin/ticker',
          title: `Synthetic ticker ${widgetIndex + 1}`,
          signals: [],
          config: {},
          createdAt: tabIndex * 4 + widgetIndex,
        })),
      ],
    },
  }))

  await page.addInitScript(({ workspace, pluginManifest }) => {
    localStorage.setItem('wolftrack-workspace-dev', JSON.stringify(workspace))
    window.electronAPI = {
      backend: { getPort: async () => 8000, getAuthToken: async () => '' },
      plugins: {
        list: async () => ({ safeMode: false, plugins: [{
          id: pluginManifest.id,
          version: pluginManifest.version,
          path: '/synthetic-plugin',
          enabled: true,
          manifest: pluginManifest,
        }] }),
      },
    } as unknown as Window['electronAPI']
  }, {
    workspace: {
      format: 'wolftrack-workspace',
      version: 4,
      activeTabId: tabs[0]!.id,
      tabs,
      dockviewLayout: null,
    },
    pluginManifest: manifest,
  })
  await page.route('**/api/version', (route) => route.fulfill({
    json: { version: '1.1.2', visualizerApi: '1.0.0' },
  }))
  await page.route('**/__wolftrack_plugins/perf-plugin/1.0.0/ui/index.mjs', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: moduleSource,
  }))

  const started = Date.now()
  await page.goto('/')
  await expect(page.getByRole('tab', { name: 'Perf Dashboard 1' })).toBeVisible()
  await expect(page.locator('.synthetic-ticker')).toHaveCount(4)
  const readyMs = Date.now() - started
  const initial = await page.evaluate(() => ({
    widgets: document.querySelectorAll('.tile-panel').length,
    heapBytes: (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null,
    devicePixelRatio,
  }))

  const switchStarted = Date.now()
  for (let repeat = 0; repeat < 3; repeat++) {
    for (let index = 2; index <= 6; index++) {
      await page.getByRole('tab', { name: `Perf Dashboard ${index}` }).click()
      await expect(page.getByText('Synthetic tick', { exact: false }).first()).toBeVisible()
    }
    await page.getByRole('tab', { name: 'Perf Dashboard 1' }).click()
  }
  const tabSwitchMs = Date.now() - switchStarted
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const beforeMetrics = await cdp.send('Performance.getMetrics')
  const heapSamples = await page.evaluate(() => new Promise<number[]>((resolve) => {
    const samples: number[] = []
    const sample = () => {
      const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize
      if (heap !== undefined) samples.push(heap)
    }
    sample()
    const interval = window.setInterval(sample, 1000)
    window.setTimeout(() => {
      window.clearInterval(interval)
      sample()
      resolve(samples)
    }, 10000)
  }))
  const afterMetrics = await cdp.send('Performance.getMetrics')
  const metricDelta = (name: string) => {
    const before = beforeMetrics.metrics.find((metric) => metric.name === name)?.value ?? 0
    const after = afterMetrics.metrics.find((metric) => metric.name === name)?.value ?? 0
    return Math.round((after - before) * 1000) / 1000
  }
  await cdp.detach()
  const final = await page.evaluate(() => ({
    widgets: document.querySelectorAll('.tile-panel').length,
    heapBytes: (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null,
    activeTickers: document.querySelectorAll('.synthetic-ticker').length,
  }))

  console.log('WOLFTRACK_PERF ' + JSON.stringify({
    readyMs,
    sixTabs: tabs.length,
    widgetsPerTab: 16,
    totalSavedWidgets: tabs.length * 16,
    tabSwitchCycles: 3,
    tabSwitchMs,
    syntheticActiveRuntimeMs: 10000,
    heapSamples,
    rendererMetricDeltasSeconds: {
      task: metricDelta('TaskDuration'),
      script: metricDelta('ScriptDuration'),
      layout: metricDelta('LayoutDuration'),
      styleRecalculation: metricDelta('RecalcStyleDuration'),
    },
    initial,
    final,
  }))
  expect(initial.widgets).toBe(16)
  expect(final.activeTickers).toBe(4)
})
