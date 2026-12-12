# Dashboard plugins

Plugins are trusted JavaScript modules. The sample plugin is the starting template and demonstrates a widget, a view, a Vue template using `ref` and `computed`, and plugin-owned CSS.

## Build and package

From the repository root:

```sh
npm run build:sample-plugin --workspace @wolftrack/dashboard
npm run pack-plugin --workspace @wolftrack/dashboard -- sample-plugin
```

The pack command writes `plugins/<id>/<id>-<version>.wtplugin`. Install that file from the Plugin Manager. In a development build, use **Load unpacked** to load a plugin directory while iterating.

## Vue and styles

Plugin bundles must compile Vue imports through the template's `src/vue-shim.ts`. The host exposes its Vue runtime as `globalThis.__WOLFTRACK_VUE__`; the shim lets plugin code and compiled templates share that runtime without a bare `import 'vue'` from the custom protocol. The loader attaches `ui.css` on activation and removes it on deactivation. Plugin styles should use WolfTrack theme variables and include any Tailwind utilities they need in their own build.

## Manifest and permissions

`manifest.json` declares the plugin id, version, dashboard and visualizer API ranges, UI entry, optional CSS and backend entry, contributions, and permissions. The initial permission names are `data:read`, `storage`, and `backend`. The plugin context checks data, storage, and backend access. Plugins should register all UI through `PluginContext` and return a cleanup function from `activate`.

Use the `--safe-mode` launch argument (or `WOLFTRACK_SAFE_MODE=1`) to start with all plugins disabled for that launch. Plugin enabled state is retained for the next normal launch.
