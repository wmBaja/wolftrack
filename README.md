# WolfTrack

WolfTrack is a cross-platform Electron application for viewing live and recorded CAN telemetry. The Vue dashboard launches the bundled FastAPI visualizer backend and exchanges data with it over HTTP and WebSockets.

## Repository layout

```text
apps/dashboard/   Electron and Vue application
apps/visualizer/  FastAPI telemetry backend
packages/plugin-sdk/  Type-only contribution and plugin-context contracts
plugins/             Plugin source packages, including UI and backend code
```

The dashboard is organized as a shell around shared core services and built-in
features. See [the dashboard architecture guide](apps/dashboard/README.md) for
the contribution flow and current boundaries. New team members can start with the
[onboarding guide](docs/onboarding.md).

## Architecture

WolfTrack runs as a desktop application with a Vue renderer and a local Python
service. Electron starts the FastAPI visualizer, gives it a per-launch token and
random port, and exposes a narrow preload bridge to the renderer. The dashboard
uses that bridge to make authenticated HTTP and WebSocket requests to the visualizer.

The dashboard code is divided into three layers:

- **Shell** composes the app frame and workspace, owns contribution registries, and
  renders registered widgets, views, and toolbar or overlay panels.
- **Core** provides shared stores and services for workspace state, telemetry,
  data sources, logs, DBC files, and widget records.
- **Features** own their UI and register contributions through the plugin SDK
  context. Built-in features are discovered and activated when the dashboard starts.

The workspace uses Dockview for tabs and split groups. A dashboard tab contains a
Gridview canvas of widget panels; view tabs host registered view components. Workspace
and layout state is saved as a versioned document. Widgets request time-series data
through the shared data hook, which coordinates live WebSocket data and recorded-log
queries through core services.

The plugin SDK currently defines TypeScript contribution contracts. Built-in features
use those contracts, while loading third-party plugins remains future work.
The internal `signal-statistics` feature is the reference implementation for widget, view,
data, storage, and backend route contributions. Its initial context contract is documented in
the [plugin author guide](docs/plugin-author-guide.md).

## Development

Requirements: Node `^20.19.0 || >=22.12.0`, Python 3.12 or newer, and [uv](https://docs.astral.sh/uv/).

```bash
npm install
uv sync --project apps/visualizer
npm run dev
```

The dashboard starts the visualizer from `apps/visualizer` by default. Set `WOLFTRACK_VISUALIZER_DIR` only when developing against another visualizer checkout.

Useful commands from the repository root:

```bash
npm run type-check
npm run test:unit
npm run test:e2e
npm run test:perf       # manual Chromium synthetic performance test
npm run lint
npm run electron:build
```

Run backend commands from the repository root with `--directory apps/visualizer`:

```bash
uv run --directory apps/visualizer python src/app.py
uv run --directory apps/visualizer --with pytest pytest
uv run --directory apps/visualizer pyinstaller --name wolftrack-visualizer --onedir --noconfirm --clean --paths src src/app.py
```

`npm run electron:build` builds the visualizer binary, copies it into the Electron package, and writes installers to `apps/dashboard/release/`.
