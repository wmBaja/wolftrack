# WolfTrack Plugin SDK

`@wolftrack/plugin-sdk` is the public TypeScript contract for plugin contexts,
contributions and manifest validation. Import public types and helpers from the
package exports; plugin code must not import from `apps/dashboard/src`.

The frontend contract is `PluginContext` in `src/index.ts`. Runtime manifest
validation and API range compatibility helpers are exported by
`@wolftrack/plugin-sdk/manifest`.

Dashboard and visualizer APIs are versioned separately in plugin manifests.
Breaking changes to a public context or contribution contract require a major
API version bump and updating in-repository plugins in the same change. The
app reports incompatible plugin API ranges in the Extensions panel.

See [the plugin author guide](../../docs/plugin-author-guide.md) for context
capabilities, backend restrictions, packaging, releases and the changelog
convention.
