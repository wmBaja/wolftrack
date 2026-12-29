# WolfTrack team onboarding

This guide is a short route from a fresh checkout to the code paths most likely to
matter when changing WolfTrack.

## Get the app running

Use Node `^20.19.0 || >=22.12.0`, Python 3.12 or newer, and `uv`.

```bash
npm ci
uv sync --project apps/visualizer
npm run dev
```

The Electron main process starts the Python visualizer and reads its randomly
assigned port from the `WOLFTRACK_WS_PORT=<n>` stdout line. Keep that startup
marker unchanged. Useful checks from the repository root are `npm run type-check`,
`npm run lint`, `npm run test:unit`, `npm run test:e2e`, and `npm run build`.
Backend tests and lint run from the root with `uv run --directory apps/visualizer
pytest` and `uv run --directory apps/visualizer ruff check src tests`.

## Find the right layer

```text
apps/dashboard/electron/  process startup, IPC, backend and plugin lifecycle
apps/dashboard/src/shell/ app frame, workspace, registries and contribution rendering
apps/dashboard/src/core/  shared state, telemetry and backend access
apps/dashboard/src/features/<name>/ built-in feature UI and activation
apps/visualizer/src/api/  HTTP routers registered explicitly by app.py
apps/visualizer/src/core/ pipeline, DBC state and plugin-facing backend context
packages/plugin-sdk/      public contribution and context contracts
plugins/                  reference, sample and other plugin packages
```

The shell renders contributions from registries. A built-in feature exports
`activate(ctx)` from its `index.ts`, registers through the SDK context, and returns
cleanup when it owns resources. Keep feature imports inside the SDK, core, and the
feature itself. Widgets get telemetry through `ctx.data` / `useTimeSeriesData`,
not by reaching into live or log stores.

The backend uses an explicit router list because PyInstaller must see imports.
Backend features should use `BackendContext`; do not pass pipeline objects, the
FastAPI app, or raw DBC library objects to plugin code. The plugin author guide
describes the public contracts and package workflow.

## Make a change safely

1. Find the owner layer above and read its nearby tests and types first.
2. Keep changes small and add or update tests for behavior changes.
3. Respect the dependency direction: shell can use core and the SDK; features can
   use core, the SDK, and their own code; plugins can use the SDK and Vue.
4. Do not add CAN transmit paths. Do not add dependencies without explaining their
   bundle and packaging impact.
5. Run the checks that cover the edited code. For backend changes, include the
   frozen plugin import and smoke checks when packaging behavior changed.

For architecture details, see the dashboard README. For plugin lifecycle, API
compatibility, build, and release steps, see the plugin author guide.
