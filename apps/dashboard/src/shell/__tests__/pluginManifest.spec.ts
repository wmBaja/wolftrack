import { describe, expect, it } from 'vitest'
import { isApiCompatible, validatePluginManifest } from '@wolftrack/plugin-sdk/manifest'
import compatibility from '@wolftrack/plugin-sdk/test-fixtures/api-compatibility.json'

const valid = {
  id: 'sample-plugin', name: 'Sample Plugin', version: '1.2.3',
  engines: { dashboardApi: '^1.0.0', visualizerApi: '~1.0.0' },
  ui: { entry: 'ui/index.mjs', css: 'ui/index.css' },
  contributes: { widgets: ['sample/counter'] }, permissions: ['storage'],
}

describe('plugin manifest', () => {
  it('validates manifests and rejects unsafe asset paths', () => {
    expect(validatePluginManifest(valid)).toEqual(valid)
    expect(() => validatePluginManifest({ ...valid, ui: { entry: '../plugin.mjs' } })).toThrow('Invalid plugin manifest')
    expect(() => validatePluginManifest({ ...valid, ui: { entry: 'C:/plugin.mjs' } })).toThrow('Invalid plugin manifest')
    expect(() => validatePluginManifest({ ...valid, backend: 'backend/__init__.py' })).toThrow('Invalid plugin manifest')
    expect(() => validatePluginManifest({ ...valid, backend: 'backend/__init__.py', permissions: ['backend'] }))
      .not.toThrow()
  })

  it('checks exact, caret, and tilde API compatibility', () => {
    for (const item of compatibility.cases) {
      expect(isApiCompatible(item.range, item.hostVersion)).toBe(item.compatible)
    }
  })
})
