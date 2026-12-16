import { describe, expect, it } from 'vitest'
import { isApiCompatible, validatePluginManifest } from '@wolftrack/plugin-sdk/manifest'

const valid = {
  id: 'sample-plugin', name: 'Sample Plugin', version: '1.2.3',
  engines: { dashboardApi: '^1.0.0', visualizerApi: '~1.0.0' },
  ui: { entry: 'ui/index.mjs', css: 'ui/index.css' },
  contributes: { widgets: ['sample/counter'] }, permissions: ['storage'],
}

describe('plugin manifest', () => {
  it('validates manifests and rejects unsafe asset paths', () => {
    expect(validatePluginManifest(valid)).toEqual(valid)
    expect(() => validatePluginManifest({ ...valid, ui: { entry: '../plugin.mjs' } })).toThrow('Invalid plugin UI paths')
  })

  it('checks exact, caret, and tilde API compatibility', () => {
    expect(isApiCompatible('^1.2.0', '1.9.0')).toBe(true)
    expect(isApiCompatible('^0.2.0', '0.3.0')).toBe(false)
    expect(isApiCompatible('^0.2.0', '0.2.8')).toBe(true)
    expect(isApiCompatible('~1.2.0', '1.3.0')).toBe(false)
    expect(isApiCompatible('1.2.3', '1.2.4')).toBe(false)
  })
})
