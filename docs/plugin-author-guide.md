# Plugin author guide draft

This is the first draft of the context contract established by the internal
Signal Statistics feature. The dashboard currently bundles built-in features;
external plugin loading and permission enforcement are future work. Feature code
should depend on its context and the published SDK rather than importing shell
or backend implementation details.

## Frontend context

`activate(ctx)` may register widgets, views, panels, and commands through
`ctx.widgets`, `ctx.views`, `ctx.panels`, and `ctx.commands`. Return a cleanup
function and unregister every contribution when the feature is deactivated.

- `ctx.data.useSignals(consumerId, signalIds)` subscribes to shared live or log
  data and returns a reactive snapshot. `ctx.data.availableSignals()` returns
  signal IDs, names, and units. This is the supported telemetry read path.
- `ctx.storage` reads, writes, and removes JSON values under a feature-scoped
  local storage prefix. Keep keys stable and handle missing or invalid values.
- `ctx.backend.fetch(path, init)` sends authenticated requests under the
  feature's `/api/<feature-id>` namespace. Paths must begin with `/` and cannot
  traverse to another namespace.
- `ctx.electron.openFile(filters)` opens a file picker and returns a selected
  path or `null`.

Features cannot use this context to access Pinia stores, raw live-data buffers,
Electron IPC, arbitrary filesystem access, or another feature's components.
The current built-in context is an architectural boundary, not a security
sandbox; no external code should be loaded until the later loader and permission
work is complete.

## Backend context v0

Backend features receive a `BackendContext` and register routes with
`register_route(feature_id, method, path, endpoint)`. The host mounts each route
under `/api/<feature_id>` and runs registered cleanup hooks during shutdown.

- `available_signals()` returns plain signal descriptors; `dbc_signal(id)`
  performs read-only DBC lookup and returns a descriptor, never a cantools
  object.
- `log_status()` reports indexing state and `log_statistics(ids)` returns exact
  min, max, arithmetic mean, and sample count for an indexed log.
- `on_cleanup(callback)` registers work to run at shutdown. Callbacks run in
  reverse registration order and may be synchronous or asynchronous.

Backend features cannot access `PipelineManager`, WebSocket internals, mutable
DBC state, raw cantools objects, or the FastAPI application/router. Route
registration is the only way to add an HTTP endpoint. Keep endpoints read-only
unless a later API version explicitly grants another capability. Backend
contexts are currently wired for the bundled reference feature; loading external
Python code is not implemented yet.

## Reference feature

`signal-statistics` demonstrates a dashboard widget, a full view tab, shared
telemetry access, feature-scoped settings, an authenticated backend request, and
read-only log aggregates. It intentionally does not require a DAQ connection or
transmit CAN frames.
