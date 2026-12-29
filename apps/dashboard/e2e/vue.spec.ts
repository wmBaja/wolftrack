import { test, expect } from '@playwright/test';
import { packPluginArchive, unpackPluginArchive } from '../electron/pluginArchive.js'

test('shows the dashboard navigation controls', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('navigation')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Toggle File Manager' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Log filename template' })).toBeVisible();
});

test('shows plugin state read errors in the plugin manager', async ({ page }) => {
  await page.addInitScript(() => {
    window.electronAPI = {
      isElectron: true,
      plugins: { list: async () => { throw new Error('Plugin state is not valid JSON') } },
    } as unknown as Window['electronAPI']
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Manage plugins' }).click()
  await expect(page.getByText('Plugin state is not valid JSON', { exact: true })).toBeVisible()
})

test('installs and activates a plugin with a reactive widget and view', async ({ page }) => {
  const moduleSource = `const Vue = globalThis.__WOLFTRACK_VUE__;
    export function activate(ctx) {
      const component = Vue.defineComponent({ setup() {
        const count = Vue.ref(0); const doubled = Vue.computed(() => count.value * 2);
        return () => Vue.h('button', { onClick: () => count.value++ }, 'Count ' + count.value + ' / ' + doubled.value);
      }});
      ctx.widgets.register({ type: 'sample-plugin/counter', title: 'Plugin Counter', component });
      ctx.views.register({ id: 'sample-plugin-guide', title: 'Sample Plugin', pluginId: 'sample-plugin', component });
    }`
  const archive = packPluginArchive(new Map([
    ['manifest.json', Buffer.from(JSON.stringify({
    id: 'sample-plugin', name: 'Sample Plugin', version: '1.0.0',
    engines: { dashboardApi: '^1.0.0', visualizerApi: '^1.0.0' },
    ui: { entry: 'ui/index.mjs' }, contributes: { widgets: ['sample-plugin/counter'], views: ['sample-plugin-guide'] },
    permissions: ['storage'],
    }))],
    ['ui/index.mjs', Buffer.from(moduleSource)],
  ]))
  const packageFiles = unpackPluginArchive(archive)
  const plugin = JSON.parse(packageFiles.get('manifest.json')!.toString())
  await page.route('**/api/version', (route) => route.fulfill({
    json: { version: '1.1.2', visualizerApi: '1.0.0' },
  }))
  await page.addInitScript((manifest) => {
    let enabled = localStorage.getItem('e2e-plugin-enabled') === 'true'
    let installed = localStorage.getItem('e2e-plugin-installed') === 'true'
    window.electronAPI = {
      backend: { getPort: async () => 8000, getAuthToken: async () => '' },
      plugins: {
        list: async () => ({ safeMode: false, plugins: installed ? [{ id: manifest.id, version: manifest.version, path: '/sample', enabled, manifest }] : [] }),
        install: async () => { installed = true; localStorage.setItem('e2e-plugin-installed', 'true'); return { id: manifest.id, version: manifest.version, enabled: false } },
        loadUnpacked: async () => null,
        setEnabled: async (_id, value) => { enabled = value; localStorage.setItem('e2e-plugin-enabled', String(enabled)); return enabled },
        uninstall: async () => { installed = false; enabled = false; localStorage.removeItem('e2e-plugin-installed'); localStorage.removeItem('e2e-plugin-enabled'); return true },
      },
    } as unknown as Window['electronAPI']
  }, plugin)
  await page.route('**/__wolftrack_plugins/sample-plugin/1.0.0/ui/index.mjs', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: packageFiles.get('ui/index.mjs')!.toString(),
  }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Manage plugins' }).click()
  await page.getByRole('button', { name: 'Install/update .wtplugin' }).click()
  await expect(page.getByText('Sample Plugin')).toBeVisible()
  await page.getByRole('button', { name: 'Enable' }).click()
  await page.getByRole('button', { name: 'Close plugin manager' }).click()
  await page.getByRole('button', { name: 'Add widget' }).click()
  await page.getByText('Plugin Counter').click()
  const counter = page.getByRole('button', { name: 'Count 0 / 0' })
  await expect(counter).toBeVisible()
  await counter.click()
  const incrementedCounter = page.getByRole('button', { name: 'Count 1 / 2' })
  await expect(incrementedCounter).toBeVisible()
  await incrementedCounter.click({ button: 'right' })
  await page.getByText('Delete', { exact: true }).click()
  await expect(incrementedCounter).toBeHidden()
  await page.getByRole('button', { name: 'Add workspace tab' }).click()
  await page.getByText('Sample Plugin', { exact: true }).click()
  await expect(page.getByRole('button', { name: 'Count 0 / 0' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Count 0 / 0' })).toBeVisible()
})

test('contains a plugin component error inside its widget boundary', async ({ page }) => {
  const manifest = {
    id: 'broken-plugin', name: 'Broken Plugin', version: '1.0.0',
    engines: { dashboardApi: '^1.0.0', visualizerApi: '^1.0.0' },
    ui: { entry: 'ui/index.mjs' }, contributes: { widgets: ['broken-plugin/fails'] }, permissions: [],
  }
  await page.route('**/api/version', (route) => route.fulfill({
    json: { version: '1.1.2', visualizerApi: '1.0.0' },
  }))
  await page.addInitScript((pluginManifest) => {
    let enabled = false
    window.electronAPI = {
      backend: { getPort: async () => 8000, getAuthToken: async () => '' },
      plugins: {
        list: async () => ({ safeMode: false, plugins: [{ id: pluginManifest.id, version: pluginManifest.version, path: '/broken', enabled, manifest: pluginManifest }] }),
        install: async () => ({ id: pluginManifest.id, version: pluginManifest.version, enabled: false }),
        loadUnpacked: async () => null,
        setEnabled: async (_id, value) => { enabled = value; return enabled },
        uninstall: async () => true,
      },
    } as unknown as Window['electronAPI']
  }, manifest)
  await page.route('**/__wolftrack_plugins/broken-plugin/1.0.0/ui/index.mjs', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `const Vue = globalThis.__WOLFTRACK_VUE__;
      export function activate(ctx) {
        const component = Vue.defineComponent({ setup() { throw new Error('plugin render failure') }});
        ctx.widgets.register({ type: 'broken-plugin/fails', title: 'Broken Widget', component });
      }`,
  }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Manage plugins' }).click()
  await page.getByRole('button', { name: 'Enable' }).click()
  await page.getByRole('button', { name: 'Close plugin manager' }).click()
  await page.getByRole('button', { name: 'Add widget' }).click()
  await page.getByText('Broken Widget').click()
  await expect(page.locator('.error-card')).toContainText('plugin render failure')
})

test('renders the signal statistics contribution through the shared widget frame', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Add widget' }).click()
  await page.getByText('Add Signal Statistics Widget').click()
  const widget = page.locator('.base-widget').filter({ has: page.getByRole('heading', { name: 'Signal Statistics' }) })
  await expect(widget).toBeVisible()
  await expect(widget.getByRole('button', { name: 'Maximize widget' })).toBeVisible()
  await widget.locator('.base-widget__header').click({ button: 'right' })
  await expect(page.getByText('Duplicate', { exact: true })).toBeVisible()
  await expect(page.getByText('Delete', { exact: true })).toBeVisible()
})

test('creates dashboard and view tabs and restores the active view state', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('dashboard-widgets', '[]'));
  await page.goto('/');

  await page.getByRole('button', { name: 'Add workspace tab' }).click();
  await page.getByText('New Dashboard', { exact: true }).click();
  await expect(page.getByText('Dashboard 2', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add widget' }).click();
  await page.getByText('Add Chart Widget').click();
  await expect(page.getByText('No signals configured.')).toBeVisible();
  const tileGrid = await page.locator('.tile-grid').boundingBox();
  const dashboardBounds = await page.locator('.dashboard-tiles-container').boundingBox();
  expect(tileGrid?.height).toBeGreaterThan((dashboardBounds?.height ?? 0) * 0.9);
  await expect.poll(() => page.evaluate(() => {
    const workspace = JSON.parse(localStorage.getItem('wolftrack-workspace-dev') ?? 'null')
    const dashboard = workspace?.tabs?.find((tab: { kind: string; title: string }) => tab.kind === 'dashboard' && tab.title === 'Dashboard 2')
    return workspace?.version === 4 && dashboard?.layout?.type === 'tiles' && Boolean(dashboard.layout.state?.grid)
  })).toBe(true)
  await page.reload()
  await expect(page.getByText('No signals configured.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Maximize widget' })).toBeVisible()
  await page.getByRole('button', { name: 'Add widget' }).click()
  await page.getByText('Add Chart Widget').click()
  await page.getByRole('button', { name: 'Add a full-height column to the right of the canvas' }).click()
  await expect(page.locator('.tile-panel')).toHaveCount(2)
  const sourceHeader = await page.locator('.tile-panel').first().locator('.base-widget__header').boundingBox()
  const targetTile = await page.locator('.tile-panel').nth(1).boundingBox()
  expect(sourceHeader).not.toBeNull()
  expect(targetTile).not.toBeNull()
  await page.mouse.move(sourceHeader!.x + sourceHeader!.width / 2, sourceHeader!.y + sourceHeader!.height / 2)
  await page.mouse.down()
  await page.mouse.move(targetTile!.x + targetTile!.width / 2, targetTile!.y + 12, { steps: 12 })
  const preview = page.locator('.tile-drop-preview__region')
  await expect(preview).toBeVisible()
  const previewBounds = await preview.boundingBox()
  expect(previewBounds?.height).toBeGreaterThan(targetTile!.height * 0.48)
  expect(previewBounds?.height).toBeLessThan(targetTile!.height * 0.52)
  await page.mouse.up()
  await expect(page.locator('.tile-panel')).toHaveCount(2)
  await page.getByRole('tab', { name: 'Dashboard 2' }).dblclick()
  const tabNameInput = page.getByRole('textbox', { name: 'Tab name' })
  await tabNameInput.fill('Test Dashboard')
  await tabNameInput.press('Enter')
  await expect(page.getByRole('tab', { name: 'Test Dashboard' })).toBeVisible();
  await page.getByRole('button', { name: 'Close Test Dashboard' }).click();
  await expect(page.getByRole('tab', { name: 'Dashboard 1' })).toBeVisible();

  await page.getByRole('button', { name: 'Add workspace tab' }).click();
  await page.getByText('Workspace Guide').click();
  await expect(page.getByRole('heading', { name: 'Workspace guide' })).toBeVisible();
  await page.getByRole('button', { name: 'Save view state' }).click();
  await expect(page.locator('.workspace-summary [role="status"]')).toHaveText('View state saved with this tab.');
  await expect.poll(() => page.evaluate(() => {
    const workspace = JSON.parse(localStorage.getItem('wolftrack-workspace-dev') ?? 'null')
    return workspace?.tabs?.some((tab: { kind: string; state?: { visited?: boolean } }) => tab.kind === 'view' && tab.state?.visited)
  })).toBe(true)

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Workspace guide' })).toBeVisible();
  await expect(page.locator('.workspace-summary [role="status"]')).toHaveText('View state saved with this tab.');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('dashboard-widgets'))).toBeNull();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('dashboard-widgets-migrated-v1'))).toBe('[]');
});

test('shows a directional preview while moving a widget from its title bar', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('wolftrack-workspace-dev', JSON.stringify({
    format: 'wolftrack-workspace',
    version: 4,
    activeTabId: 'drag-dashboard',
    tabs: [{
      id: 'drag-dashboard',
      kind: 'dashboard',
      title: 'Drag Dashboard',
      dataContextId: 'shared',
      layout: {
        type: 'tiles',
        widgets: [
          { i: 'drag-source', type: 'chart', title: 'Source chart', signals: [], config: {}, createdAt: 1 },
          { i: 'drag-target', type: 'chart', title: 'Target chart', signals: [], config: {}, createdAt: 2 },
        ],
        state: null,
      },
    }],
    dockviewLayout: null,
  })))
  await page.goto('/')
  await expect(page.locator('.tile-panel')).toHaveCount(2)

  const sourceHeader = await page.locator('[data-widget-id="drag-source"] .base-widget__header').boundingBox()
  const targetTile = await page.locator('[data-widget-id="drag-target"]').boundingBox()
  expect(sourceHeader).not.toBeNull()
  expect(targetTile).not.toBeNull()
  await page.mouse.move(sourceHeader!.x + sourceHeader!.width / 2, sourceHeader!.y + sourceHeader!.height / 2)
  await page.mouse.down()
  await page.mouse.move(targetTile!.x + targetTile!.width / 2, targetTile!.y + 12, { steps: 12 })
  const preview = page.locator('.tile-drop-preview__region')
  await expect(preview).toBeVisible()
  const previewBounds = await preview.boundingBox()
  expect(previewBounds?.height).toBeGreaterThan(targetTile!.height * 0.48)
  expect(previewBounds?.height).toBeLessThan(targetTile!.height * 0.52)
  await page.mouse.up()
  await expect(page.locator('.tile-panel')).toHaveCount(2)
  const movedSource = await page.locator('[data-widget-id="drag-source"]').boundingBox()
  const movedTarget = await page.locator('[data-widget-id="drag-target"]').boundingBox()
  expect(movedSource).not.toBeNull()
  expect(movedTarget).not.toBeNull()
  expect(movedSource!.y + movedSource!.height).toBeLessThanOrEqual(movedTarget!.y + 2)
})

test('scrolls the dashboard in both directions when widget minimums exceed the viewport', async ({ page }) => {
  await page.addInitScript(() => {
    const widgets = Array.from({ length: 8 }, (_, index) => ({
      i: `scroll-widget-${index}`,
      type: 'chart',
      title: `Scroll widget ${index}`,
      signals: [],
      config: {},
      createdAt: index,
    }))
    localStorage.setItem('wolftrack-workspace-dev', JSON.stringify({
      format: 'wolftrack-workspace',
      version: 4,
      activeTabId: 'scroll-dashboard',
      tabs: [{
        id: 'scroll-dashboard',
        kind: 'dashboard',
        title: 'Scroll dashboard',
        dataContextId: 'shared',
        layout: { type: 'tiles', widgets, state: null },
      }],
      dockviewLayout: null,
    }))
  })
  await page.goto('/')
  await expect(page.locator('.tile-panel')).toHaveCount(8)

  const viewport = page.locator('.dashboard-viewport')
  await expect.poll(() => viewport.evaluate((element) => ({
    horizontal: element.scrollWidth > element.clientWidth,
    vertical: element.scrollHeight > element.clientHeight,
  }))).toEqual({ horizontal: true, vertical: true })

  const firstTile = await page.locator('.tile-panel').first().boundingBox()
  expect(firstTile?.width).toBeGreaterThanOrEqual(319)
  expect(firstTile?.height).toBeGreaterThanOrEqual(219)

  await viewport.evaluate((element) => {
    element.scrollTo({ left: element.scrollWidth, top: element.scrollHeight })
  })
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
  await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
})

test('resizes a single widget from its border and restores the canvas size', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('wolftrack-workspace-dev')) return
    localStorage.setItem('wolftrack-workspace-dev', JSON.stringify({
      format: 'wolftrack-workspace',
      version: 4,
      activeTabId: 'expand-dashboard',
      tabs: [{
        id: 'expand-dashboard',
        kind: 'dashboard',
        title: 'Expand dashboard',
        dataContextId: 'shared',
        layout: {
          type: 'tiles',
          widgets: [{
            i: 'expand-widget', type: 'chart', title: 'Expandable chart',
            signals: [], config: {}, createdAt: 1,
          }],
          state: null,
        },
      }],
      dockviewLayout: null,
    }))
  })
  await page.goto('/')
  await expect(page.locator('.tile-panel')).toHaveCount(1)

  const viewport = page.locator('.dashboard-viewport')
  const panel = page.locator('.tile-panel')
  const viewportBounds = await viewport.boundingBox()
  expect(viewportBounds).not.toBeNull()
  let bounds = await panel.boundingBox()
  expect(bounds).not.toBeNull()
  await page.mouse.move(bounds!.x + bounds!.width - 28, bounds!.y + bounds!.height / 2)
  await page.mouse.down()
  await page.mouse.move(viewportBounds!.x + viewportBounds!.width - 4, bounds!.y + bounds!.height / 2, { steps: 6 })
  await expect(page.locator('.dashboard-tiles-container')).toHaveAttribute('data-canvas-resize-hover', 'width')
  await page.waitForTimeout(180)
  await page.mouse.up()
  await expect.poll(() => viewport.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)

  await viewport.evaluate((element) => element.scrollTo({ left: element.scrollWidth, top: 0 }))
  bounds = await panel.boundingBox()
  expect(bounds).not.toBeNull()
  const visibleLeft = Math.max(bounds!.x, viewportBounds!.x)
  const visibleRight = Math.min(bounds!.x + bounds!.width, viewportBounds!.x + viewportBounds!.width)
  const resizeX = (visibleLeft + visibleRight) / 2
  await page.mouse.move(resizeX, bounds!.y + bounds!.height - 28)
  await page.mouse.down()
  await page.mouse.move(resizeX, viewportBounds!.y + viewportBounds!.height - 4, { steps: 6 })
  await expect(page.locator('.dashboard-tiles-container')).toHaveAttribute('data-canvas-resize-hover', 'height')
  await page.waitForTimeout(180)
  await page.mouse.up()
  await expect.poll(() => viewport.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  await expect(page.locator('.tile-panel')).toHaveCount(1)
  await expect.poll(() => page.evaluate(() => {
    const workspace = JSON.parse(localStorage.getItem('wolftrack-workspace-dev') ?? 'null')
    const canvasSize = workspace?.tabs?.[0]?.layout?.state?.canvasSize
    return Boolean(canvasSize?.width && canvasSize?.height)
  })).toBe(true)
  await page.reload()
  await expect(page.locator('.tile-panel')).toHaveCount(1)
  const restoredViewport = page.locator('.dashboard-viewport')
  await expect.poll(() => restoredViewport.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
  await expect.poll(() => restoredViewport.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)

  const restoredPanel = page.locator('.tile-panel')
  await restoredViewport.evaluate((element) => element.scrollTo({ left: element.scrollWidth, top: element.scrollHeight }))
  await expect.poll(() => restoredViewport.evaluate((element) => ({
    atRight: element.scrollLeft >= element.scrollWidth - element.clientWidth - 1,
    atBottom: element.scrollTop >= element.scrollHeight - element.clientHeight - 1,
  }))).toEqual({ atRight: true, atBottom: true })
  bounds = await restoredPanel.boundingBox()
  expect(bounds).not.toBeNull()
  await page.mouse.move(bounds!.x + bounds!.width - 28, bounds!.y + bounds!.height / 2)
  await expect(page.locator('.dashboard-tiles-container')).toHaveAttribute('data-canvas-resize-hover', 'width')
  await page.mouse.down()
  const shrinkToX = Math.max(viewportBounds!.x + 10, bounds!.x + 40)
  await page.mouse.move(shrinkToX, bounds!.y + bounds!.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect.poll(() => restoredViewport.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)

  bounds = await restoredPanel.boundingBox()
  expect(bounds).not.toBeNull()
  await page.mouse.move(bounds!.x + 100, bounds!.y + bounds!.height - 28)
  await page.mouse.down()
  const shrinkToY = Math.max(viewportBounds!.y + 10, bounds!.y + 40)
  await page.mouse.move(bounds!.x + 100, shrinkToY, { steps: 8 })
  await page.mouse.up()
  await expect.poll(() => restoredViewport.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true)
})

test('extends a multi-widget canvas by dragging its existing splitter', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('wolftrack-workspace-dev', JSON.stringify({
      format: 'wolftrack-workspace',
      version: 4,
      activeTabId: 'split-dashboard',
      tabs: [{
        id: 'split-dashboard',
        kind: 'dashboard',
        title: 'Split dashboard',
        dataContextId: 'shared',
        layout: {
          type: 'tiles',
          widgets: ['left-widget', 'right-widget'].map((i) => ({
            i, type: 'chart', title: i, signals: [], config: {}, createdAt: 1,
          })),
          state: null,
        },
      }],
      dockviewLayout: null,
    }))
  })
  await page.goto('/')
  await expect(page.locator('.tile-panel')).toHaveCount(2)

  const viewport = page.locator('.dashboard-viewport')
  const sash = page.locator('.dv-sash').first()
  await expect(sash).toBeVisible()
  const bounds = await sash.boundingBox()
  expect(bounds).not.toBeNull()
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds!.x + bounds!.width / 2 + 450, bounds!.y + bounds!.height / 2, { steps: 18 })
  await page.mouse.up()
  await expect.poll(() => viewport.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
  await expect(page.locator('.tile-panel')).toHaveCount(2)

  const initialScrollWidth = await viewport.evaluate((element) => element.scrollWidth)
  const viewportBounds = await viewport.boundingBox()
  expect(viewportBounds).not.toBeNull()
  await viewport.evaluate((element) => element.scrollTo({ left: element.scrollWidth, top: 0 }))
  const outerPanel = page.locator('.tile-panel').last()
  const outerBounds = await outerPanel.boundingBox()
  expect(outerBounds).not.toBeNull()
  await page.mouse.move(outerBounds!.x + outerBounds!.width - 28, outerBounds!.y + outerBounds!.height / 2)
  await page.mouse.down()
  await page.mouse.move(viewportBounds!.x + viewportBounds!.width - 4, outerBounds!.y + outerBounds!.height / 2, { steps: 6 })
  await page.waitForTimeout(180)
  await page.mouse.up()
  await expect.poll(() => viewport.evaluate((element) => element.scrollWidth)).toBeGreaterThan(initialScrollWidth)
})

test('renames, splits, closes, restores, and persists workspace tabs', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('dashboard-widgets', '[]'));
  await page.goto('/');

  await page.getByRole('button', { name: 'Add workspace tab' }).click();
  await page.getByText('New Dashboard', { exact: true }).click();
  const secondTab = page.getByRole('tab', { name: 'Dashboard 2' });
  await expect(secondTab).toBeVisible();

  await secondTab.dblclick();
  const renameInput = page.getByRole('textbox', { name: 'Tab name' });
  await renameInput.fill('Review Dashboard');
  await renameInput.press('Enter');
  const renamedTab = page.getByRole('tab', { name: 'Review Dashboard' });
  await expect(renamedTab).toBeVisible();

  const tabBounds = await renamedTab.boundingBox();
  const groupBounds = await page.locator('.dv-groupview').first().boundingBox();
  expect(tabBounds).not.toBeNull();
  expect(groupBounds).not.toBeNull();
  await page.mouse.move(tabBounds!.x + tabBounds!.width / 2, tabBounds!.y + tabBounds!.height / 2);
  await page.mouse.down();
  await page.mouse.move(groupBounds!.x + groupBounds!.width - 8, groupBounds!.y + groupBounds!.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => page.locator('.dv-split-view-container .dv-view').count()).toBeGreaterThan(1);

  await renamedTab.dblclick();
  const activeRenameInput = page.getByRole('textbox', { name: 'Tab name' });
  await expect(activeRenameInput).toBeVisible();
  await activeRenameInput.evaluate((element) => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('tab', { name: 'Review Dashboard' })).toBeVisible();
  await activeRenameInput.evaluate((element) => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('tab', { name: 'Dashboard 3' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Close Review Dashboard' }).click();
  await expect(page.getByRole('tab', { name: 'Review Dashboard' })).toHaveCount(0);
  await page.keyboard.press('Control+Shift+t');
  await expect(page.getByRole('tab', { name: 'Review Dashboard' })).toBeVisible();

  await expect.poll(() => page.evaluate(() => {
    const workspace = JSON.parse(localStorage.getItem('wolftrack-workspace-dev') ?? 'null');
    return workspace?.tabs?.some((tab: { title: string }) => tab.title === 'Review Dashboard')
      && Boolean(workspace?.dockviewLayout?.grid);
  })).toBe(true);
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Review Dashboard' })).toBeVisible();
  await expect.poll(() => page.locator('.dv-split-view-container .dv-view').count()).toBeGreaterThan(1);
});

test('recovers invalid Dockview and tile layouts without losing saved widgets', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('wolftrack-workspace-dev', JSON.stringify({
    format: 'wolftrack-workspace',
    version: 4,
    activeTabId: 'recovery-dashboard',
    tabs: [{
      id: 'recovery-dashboard',
      kind: 'dashboard',
      title: 'Recovery Dashboard',
      dataContextId: 'shared',
      layout: {
        type: 'tiles',
        widgets: [{ i: 'recovery-chart', type: 'chart', title: 'Recovery chart', signals: [], config: {}, createdAt: 1 }],
        state: { grid: {} },
      },
    }],
    dockviewLayout: {},
  })));
  await page.goto('/');

  await expect(page.getByRole('tab', { name: 'Recovery Dashboard' })).toBeVisible();
  await expect(page.locator('.tile-panel')).toHaveCount(1);
  await expect(page.getByText('No signals configured.')).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const workspace = JSON.parse(localStorage.getItem('wolftrack-workspace-dev') ?? 'null');
    return workspace?.tabs?.[0]?.layout?.widgets?.[0]?.i === 'recovery-chart';
  })).toBe(true);
});

test('renders registered features and preserves an unavailable saved widget', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('dashboard-widgets', JSON.stringify([{
      i: 'saved-plugin-widget', type: 'sample-plugin/plot', title: 'Saved plugin plot',
      x: 0, y: 0, w: 4, h: 4, minW: 2, minH: 2, config: {}, signals: [], createdAt: 1,
    }]));
  });
  await page.goto('/');

  await expect(page.getByText('Widget unavailable')).toBeVisible();
  await page.getByRole('button', { name: 'Remove widget' }).click();
  await expect(page.getByText('Widget unavailable')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Toggle File Manager' })).toBeVisible();
  await page.getByRole('button', { name: 'Toggle File Manager' }).click();
  await expect(page.getByRole('heading', { name: 'File Manager' })).toBeVisible();

  await page.locator('#datasource-config-btn').click();
  await expect(page.getByRole('dialog', { name: 'Data Source Configuration' })).toBeVisible();
  await page.reload();
  await page.locator('#export-panel-btn').click();
  await expect(page.getByRole('dialog', { name: 'BLF CSV Export' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Add widget' }).click();
  await page.getByText('Add Chart Widget').click();
  await expect(page.getByText('No signals configured.')).toBeVisible();
});
