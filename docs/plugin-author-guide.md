# Plugin author guide

WolfTrack plugins are trusted team-authored code. They run in the dashboard
renderer and, when they include a backend package, in the visualizer process.
The context API limits which WolfTrack internals they can use; it is not a
security sandbox.

## Start a plugin

Create a directory under `plugins/<plugin-id>` with a
`manifest.json`, a Vite build, and a package file. The ID must be lowercase
letters, numbers and hyphens, and must match the manifest ID. Set
`engines.dashboardApi` and `engines.visualizerApi` to the API ranges your plugin
supports. The reference plugin under `plugins/signal-statistics`
is the complete example: it contributes a widget and view, reads shared
telemetry, stores a per-plugin signal selection, and calls a backend route. The
smaller `sample-plugin` remains a minimal UI-only example.

The canonical manifest rules are in
`packages/plugin-sdk/manifest.schema.json`. A plugin that declares a Python
`backend` entry must also list the `backend` permission.

Use `@wolftrack/plugin-sdk` for the public context and contribution types.
`activate(ctx)` registers UI contributions and may return a cleanup function.
Clean up timers and other resources when deactivated. External plugins should
not import app source files or depend on implementation details.

Widget components render their content and receive a `widgetId` prop. The host
provides the standard widget frame, title, drag handle, and delete menu around
external widgets; plugin components should not import the core `BaseWidget`
component.

## Frontend context

`activate(ctx)` may register widgets, views, panels, and commands through
`ctx.widgets`, `ctx.views`, `ctx.panels`, and `ctx.commands`.

- `ctx.data.useSignals(consumerId, signalIds)` subscribes to shared live or log
  data and returns a reactive snapshot. `ctx.data.availableSignals()` returns
  signal IDs, names, and units.
- `ctx.storage` reads, writes, and removes JSON values under a plugin-scoped
  local storage prefix.
- `ctx.backend.fetch(path, init)` sends authenticated requests under
  `/api/plugins/<plugin-id>`. Paths must begin with `/` and cannot traverse to
  another plugin namespace.
- `ctx.electron.openFile(filters)` opens a file picker and returns the selected
  path or `null`.

Plugins cannot use the context to access Pinia stores, raw live-data buffers,
Electron IPC, arbitrary filesystem access, or another feature's components.

## Backend context

The manifest's `backend` entry points to a Python package entry file, usually
`backend/__init__.py`. It must export `activate(context)`. Use
`context.register_plugin_route(method, path, endpoint)` to add GET or POST
routes under `/api/plugins/<plugin-id>`. POST supports read-only queries with
structured request bodies; plugins must not use it to transmit CAN frames or
commands. `context.on_cleanup(callback)` registers shutdown
work, and `create_task()` and `track_subscription()` let the host clean up
background work and subscriptions.

The backend context exposes plain signal descriptors, read-only DBC lookup,
log status and statistics, route registration, and cleanup hooks. Plugins must
not access `PipelineManager`, WebSocket internals, mutable DBC state, raw
cantools objects, or the FastAPI application. Plugin imports are limited to the
modules listed in `apps/visualizer/plugin-import-allowlist.txt` and bundled by
the backend.

## Build, test and install

From the repository root, install dependencies with `npm ci`. Build the plugin
with `npm run build --prefix plugins/<plugin-id>` and package it
with `npm run pack-plugin --workspace @wolftrack/dashboard -- <plugin-id>`.
The `.wtplugin` and its `.sha256` companion are written beside the plugin's
`package.json`. When the manifest declares `backend`, the packer includes the
plugin's `backend/` package alongside `dist/`. The dashboard's archive and
checksum checks can be run with
`npm run test:plugin-archive --workspace @wolftrack/dashboard`.

To publish a release, push a tag named
`<plugin-id>-v<major>.<minor>.<patch>` (for example,
`sample-plugin-v1.2.0`). The plugin workflow checks changed plugin directories,
runs any plugin `test` script, builds and packages the plugin, computes a
SHA-256 checksum, and attaches both files to the GitHub Release. The dashboard
can install a local package when its `.sha256` file is alongside it, or install
from the direct HTTPS release asset URL; the app downloads the matching
`.wtplugin.sha256` sidecar before extracting the package.

## Updating and compatibility

The Extensions panel installs updates from a file or direct release URL. It
keeps the current version as the rollback version and removes older versions.
The UI deactivates the old plugin and activates the new one; if activation
throws, its registrations are cleared and the old version is reactivated. A
plugin with backend code asks to restart WolfTrack when installing, enabling,
disabling, rolling back, or uninstalling it, because a restart disconnects the
live DAQ session.

The dashboard and visualizer API versions are independent. Breaking changes to
either public plugin context bump that API's major version. Set compatible
engine ranges for each release; the Extensions panel reports an incompatibility
with the required API so the author can publish a compatible plugin build.

## Changelog convention

Each plugin keeps a `CHANGELOG.md` in Keep a Changelog style, grouped under
`Unreleased` and versioned release headings. Use `Added`, `Changed`, `Fixed`,
and `Removed` sections. Every release tag must have a matching version heading;
describe changes visible to plugin users and any required API version change.
