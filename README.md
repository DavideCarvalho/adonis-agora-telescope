# `@adonis-agora/telescope`

[![npm version](https://img.shields.io/npm/v/@adonis-agora/telescope)](https://www.npmjs.com/package/@adonis-agora/telescope) [![npm downloads](https://img.shields.io/npm/dm/@adonis-agora/telescope)](https://www.npmjs.com/package/@adonis-agora/telescope) [![CI](https://github.com/DavideCarvalho/adonis-agora-telescope/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/DavideCarvalho/adonis-agora-telescope/actions/workflows/ci.yml) [![license](https://img.shields.io/npm/l/@adonis-agora/telescope)](https://www.npmjs.com/package/@adonis-agora/telescope)

> Laravel Telescope-style **headless** observability for **AdonisJS** — records
> every HTTP request and every `agora:<lib>:<event>` diagnostics publish as a
> queryable **entry**, so you (or a future dashboard) can answer "what just
> happened on trace `X`?".

This is the AdonisJS port of the [aviary](https://github.com/DavideCarvalho?tab=repositories)
`nestjs-telescope` library. The **headless core** records into a store and exposes a
query API; the dashboard, per-technology watchers, AI diagnosers and alerts ship as
**opt-in subpaths of this same package** (see [Optional features](#optional-features)).

## Install

```sh
npm i @adonis-agora/telescope
node ace configure @adonis-agora/telescope
```

`configure` registers the core provider, plugs `TelescopeMiddleware` onto the `server`
middleware stack (the HTTP request watcher), publishes `config/telescope.ts`, and then
prompts you for which [optional features](#optional-features) to enable — registering
each chosen provider and publishing its config.

## Optional features

Everything is **one published package, `@adonis-agora/telescope`**. Each feature is a subpath,
following the first-party AdonisJS convention (`@adonisjs/auth`'s guards). You install
only the optional peers for the features you actually use.

| Subpath | Provider subpath | What | Optional peers |
|---|---|---|---|
| [`@adonis-agora/telescope/watchers`](./docs/packages/watchers.mdx) | `@adonis-agora/telescope/watchers_provider` | per-technology watchers — Lucid `query`, `http-client`, `logs`, `mail`, `cache`, `queue`, `events`, `redis`, plus user-driven `profiling` + `schedule` (with a `registerSchedule()` next-run registry) + a live `queue-manager` console | `@adonisjs/lucid`, `@adonisjs/mail`, `@adonisjs/cache`, `@adonisjs/queue`, `@adonisjs/redis`, `cron-parser` |
| [`@adonis-agora/telescope/ui`](./docs/packages/ui.mdx) | `@adonis-agora/telescope/ui_provider` | JSON API + SSE live-stream behind an auth guard (+ opt-in [request replay](./docs/packages/ui.mdx)) | — |
| [`@adonis-agora/telescope/ai`](./docs/packages/ai.mdx) | `@adonis-agora/telescope/ai_provider` | Claude-powered exception diagnosis, cached by family | `@anthropic-ai/sdk` |
| [`@adonis-agora/telescope/alerts`](./docs/packages/alerts.mdx) | `@adonis-agora/telescope/alerts_provider` | new-exception / exception-rate / metric-threshold alerts to Slack / webhook / console / custom, with optional [geo-enrichment](./docs/packages/alerts.mdx) | — |
| [`@adonis-agora/telescope/cpu_profiling`](./docs/packages/cpu-profiling.mdx) | `@adonis-agora/telescope/cpu_profiling_provider` | on-demand V8 CPU profiling (real `node:inspector` flamegraph captures, arm-trigger + dashboard flamegraph view) | — (`node:inspector` is a Node.js built-in) |

The React dashboard **page** ships as a separate pre-built package,
[`@adonis-agora/telescope-ui`](./docs/packages/telescope-ui.mdx), served under the same prefix
and guard as the `ui` API.

Baked into the **core** package root (no separate subpath): [Pulse](./docs/packages/pulse.mdx)
(at-a-glance health rollup), the [Metrics API](./docs/packages/metrics.mdx) (percentiles /
timeseries / traces / waterfalls / N+1 detection), [client-error
ingestion](./docs/packages/client-errors.mdx) (browser-reported front-end errors), and the
[advanced store decorators](./docs/packages/advanced.mdx) — bounded redaction, tail-sampling,
and the live-stream bus.

## What it records

The **core** ships three always-on watchers:

| Watcher | Entry type | What |
|---|---|---|
| **request** | `request` | every inbound HTTP request — method, url, status, duration, traceId |
| **exception** | `exception` | every unhandled HTTP exception — class, message, stack, correlated to its request |
| **diagnostics** | `diagnostic` | every `agora:<lib>:<event>` publish from any `@adonis-agora/*` library that uses `@adonis-agora/diagnostics` — one entry per event, grouped by `lib:event` |

The diagnostics watcher is the key integration: ONE generic watcher subscribes to
**all** diagnostics channels (current and future) and records each publish — no
bespoke watcher per library.

The [`watchers` subpath](./docs/packages/watchers.mdx) adds per-technology watchers, each
correlated to the active trace:

| Watcher | Entry type | What |
|---|---|---|
| **query** | `query` | every Lucid SQL statement (`db:query`) — sql, bindings, duration, connection; N+1 grouping |
| **http-client** | `http-client` | every outbound `fetch` — method, sanitized url, host, status, duration |
| **logs** | `log` | AdonisJS logger output — level, message, bounded structured context |
| **mail** | `mail` | every email sent (`mail:sent`) — mailer, from, to, subject |
| **cache** | `cache` | `@adonisjs/cache` hit / miss / write / delete / clear events |
| **queue** | `job` | `@adonisjs/queue` job executions — queue, name, payload, outcome, attempts, duration |
| **events** | `event` | every event emitted through the core Emitter (`onAny`), minus a default ignore-list |
| **redis** | `redis` | every `@adonisjs/redis` command — command, args, connection, round-trip duration |
| **profiling** | `profile` | user-instrumented timing spans via `profile()` / `startProfile()` |
| **schedule** | `scheduled_task` | scheduled-task runs via `scheduleTask()` / `recordScheduledRun()`; `registerSchedule()` additionally maintains a live next-run registry (the dashboard's Schedules section) |
| **queue-manager** | — (live control surface, not an entry watcher) | list/inspect/retry/enqueue against `@adonisjs/queue` (see the [Live Queue Manager](./docs/packages/watchers.mdx#live-queue-manager) docs for exactly what `@boringnode/queue`'s public API does and doesn't support) |

The [`cpu_profiling` subpath](./docs/packages/cpu-profiling.mdx) adds one more entry type, `cpu_profile`
— a real V8 CPU profile (flamegraph tree + hot frames), captured on demand via `node:inspector`.

Browser-reported front-end errors ([client-error
ingestion](./docs/packages/client-errors.mdx)) are recorded as `client_exception` entries.
Every stored entry passes through the redaction + optional tail-sampling
[store decorators](./docs/packages/advanced.mdx) before it persists.

## Query it

```ts
import { TelescopeService } from '@adonis-agora/telescope'

const telescope = await app.container.make(TelescopeService)

telescope.list({ type: 'request', size: 50 })    // recent requests, newest-first
telescope.byTrace('abc123')                       // every entry on one trace
telescope.list({ tag: 'lib:billing', search: 'invoice' })
telescope.topFamilies(10, 'diagnostic')           // busiest lib:event pairs
telescope.find(entryId)
```

Expose a tiny inspector endpoint with it, or just read it from a test.

## Cross-repo decoupling (zero `@adonis-agora/*` deps)

Telescope is a **separate repo** and does not depend on any `@adonis-agora/*` package. It
reads two cross-copy-stable global slots **structurally**:

- `Symbol.for('@agora/diagnostics:registry')` — `{ channels, listeners }`. The
  diagnostics watcher iterates `channels` for current channel names and adds to
  `listeners` to learn of future ones, then subscribes via the Node builtin
  `node:diagnostics_channel`.
- `Symbol.for('@agora/context:accessor')` — the request's active `traceId()` for
  correlation.

When those packages aren't installed, telescope degrades gracefully (no trace
correlation, no diagnostic entries) — the request watcher still works standalone.

## Configuration

`config/telescope.ts`:

```ts
import { defineConfig, storage } from '@adonis-agora/telescope'

export default defineConfig({
  enabled: true,                          // master switch
  store: 'memory',                        // which driver in `stores` is active
  stores: {
    memory: storage.memory({ maxEntries: 1000 }),   // bounded in-process ring buffer
    // lucid: storage.lucid({ connection: 'pg' }), // persistent SQL store
  },
  watchers: ['request', 'diagnostics'],   // omit one to disable it
})
```

## Storage

Storage is a **config-driven driver**, built with the `storage` factory and selected
by `store`. Three drivers ship in the box:

- **`memory`** — `InMemoryTelescopeStore`, a bounded ring buffer (great for dev/tests,
  lost on restart). `storage.memory({ maxEntries })`.
- **`lucid`** — `LucidTelescopeStore`, a persistent, SQL-backed store on
  [`@adonisjs/lucid`](https://lucid.adonisjs.com) (sqlite / Postgres / MySQL), so
  entries survive restarts. `storage.lucid({ connection })`. `@adonisjs/lucid` is an
  **optional peer** — imported lazily only when the `lucid` driver is selected.
- **`tiered`** — `TieredTelescopeStore`: a hot driver (usually `lucid`) kept minutes deep,
  plus hourly Parquet files in a directory or on S3 for everything older, moved there by
  the pruner. Read with pure-JS hyparquet by default or DuckDB on request.
  `storage.tiered({ hot: storage.lucid(), cold: storage.parquet({ location: { dir } }), hotFor: '5m' })`.
  See [Scaling storage](./docs/concepts/scaling-storage.mdx) for when to use it.

```ts
import { defineConfig, storage } from '@adonis-agora/telescope'

export default defineConfig({
  store: 'lucid',
  stores: { lucid: storage.lucid() },
})
```

The `lucid` driver needs a table — publish the migration with
`node ace configure @adonis-agora/telescope` (it ships the `create_telescope_entries_table`
stub) and run `node ace migration:run`. Every store implements the same
`TelescopeStore` contract (`record` / `get` / `list` / `count` / `prune` / `clear`);
a custom backend implements the same contract and is passed as a `store` instance.

## Live config reload (no redeploy)

Each telescope config file can stay a plain config object, or export a `configProvider` from
`@adonisjs/core` so its values are resolved from another source (a config server,
`@adonis-agora/config`) at boot and again on every reload:

```ts
// config/telescope.ts
import { configProvider } from '@adonisjs/core'
import config from '@adonis-agora/config/services/main'
import { defineConfig, storage } from '@adonis-agora/telescope'

export default configProvider.create(async () =>
  defineConfig({
    store: 'lucid',
    stores: { lucid: storage.lucid({ connection: 'telescope' }) },
    watchers: config.telescope.watchers,
    prune: config.telescope.prune,
    redact: config.telescope.redact,
  })
)
```

The same works for `config/telescope_watchers.ts`, `config/telescope_alerts.ts`,
`config/telescope_ai.ts` and `config/telescope_cpu_profiling.ts`.

### Reload entry points

Each main singleton exposes `reload(nextConfig?)`. Without arguments it re-resolves the stored
config source through `configProvider.resolve` and re-runs the library's `defineConfig` / checks;
with a config argument it validates and applies that config directly. Validation and the next
config-dependent pieces are built **before** anything is swapped, then swapped atomically on the
**same singleton instance**: an invalid/failing reload throws and the previous config keeps
working. Overlapping reloads are serialized.

| Config file | Singleton (`app.container.make(...)` unless noted) | Reload covers | Refused / matters |
|---|---|---|---|
| `config/telescope.ts` | `TelescopeService` (core provider also has `reload()`) | store pipeline (store selection/options, redaction, sampling, OTel emission, live SSE bus, tenant tags), request/diagnostics/logs watchers and their tuning, request capture/enrichment/ignore paths, recordHeartbeat, prune, overload, propagation; extension registry is rebuilt over a changed store; the `TelescopeService` store/pulse view updates in place | Boot-only, refused with a clear error: toggling `enabled`, changing `topology` (mode, tenant/transport, ingest route/limits) or a tenant local store, and `clientErrors`, `checks`, `health`, `fleet`, `discovery`, `consoleCommands`, `prometheus`, `extensions` changes. Unaffected pieces are reused (store only when its config changed; SSE bus kept while streaming stays on). |
| `config/telescope_watchers.ts` | `TelescopeWatchersService` from `@adonis-agora/telescope/watchers` (alias `telescope.watchers`) | watchers enablement/tuning (`query`, `mail`, `cache`, `http-client`, `logs`, `queue`, `events`, `redis`, `profiling`, `schedule`, `queue-manager`); only watchers whose enablement/tuning changed are restarted, unaffected subscriptions stay; schedule registrations survive a restart of the schedule watcher | The `logs` watcher still belongs to only one of core/watchers config (whichever taps the logger first). |
| `config/telescope_alerts.ts` | `TelescopeAlertsService` from `@adonis-agora/telescope/alerts` (alias `telescope.alerts`) | `enabled`, channels, rules, timing, cooldown, instanceId, dashboardUrl, geoLookup, checkStates, heartbeats and status pages; only changed components restart; poller/metric service follow the current runtime store | In-memory exception family dedupe/cooldown/metric firing state resets when the alert engine restarts. |
| `config/telescope_ai.ts` | `DiagnosisCoordinator` from `@adonis-agora/telescope/ai` (the injected `TelescopeAiDiagnoser` stays the same instance) | enabled, apiKey/client, model, maxTokens, cacheTtlMs, timeoutMs | The diagnosis cache is recreated on reload. |
| `config/telescope_cpu_profiling.ts` | `ProfilerService` from `@adonis-agora/telescope/cpu_profiling` | enabled, sampleRate, maxConcurrent, minDurationMs, samplingIntervalMicros | Pending manual arms are cleared when disabled. |
| `config/telescope_ui.ts` | — | Resolved through `configProvider` at boot only | Dashboard/JSON routes, prefix, authorize, replay/profile/queue gates, federation and the SPA mount are boot-wired; restart to apply UI config changes. The UI provider snapshots core settings at boot. |

Wire reloads to the config server's change events in a provider:

```ts
import { TelescopeService } from '@adonis-agora/telescope'
import { TelescopeAlertsService } from '@adonis-agora/telescope/alerts'
import { TelescopeWatchersService } from '@adonis-agora/telescope/watchers'
import config from '@adonis-agora/config/services/main'

const telescope = await app.container.make(TelescopeService)
const watchers = await app.container.make(TelescopeWatchersService)
const alerts = await app.container.make(TelescopeAlertsService)

config.onChange('telescope.*', () => {
  void telescope.reload().catch((error) => {
    logger.warn({ err: error }, 'invalid telescope config; keeping the previous one')
  })
})
config.onChange('telescope_watchers.*', () => {
  void watchers.reload().catch((error) => {
    logger.warn({ err: error }, 'invalid telescope watchers config; keeping the previous one')
  })
})
config.onChange('telescope_alerts.*', () => {
  void alerts.reload().catch((error) => {
    logger.warn({ err: error }, 'invalid telescope alerts config; keeping the previous one')
  })
})
```

Caveats: functions bound at boot (e.g. `verifyTenant`, `clientErrors.authorize`, custom store
providers passed by reference, alert channel `send` closures) are fixed at boot unless the section
they live in is reloadable above; the core doctor schema check and `fleet.store: 'auto'` table are
resolved from the boot store; an active SSE connection stays subscribed to the same bus while
streaming remains enabled, and enabling streaming on reload when it was off at boot does not mount
the UI stream route (UI routes are boot-only). Plain `defineConfig({...})` config files keep working
unchanged.

## Roadmap

The NestJS original is 18 packages. This port ships the headless core (request / exception /
diagnostics watchers, Pulse, the [Metrics API](./docs/packages/metrics.mdx), client-error
ingestion, redaction + tail-sampling + live-stream decorators) plus the
[optional feature subpaths](#optional-features) above — the full watcher set
(`query` / `http-client` / `logs` / `mail` / `cache` / `queue` / `events` / `redis` /
`profiling` / `schedule`), the dashboard UI + SPA, AI diagnosis, alerts, and [MCP tools](./docs/packages/mcp.mdx) on the Agora dev endpoint (`/mcp/agora`).

Still planned, not built (see [`DESIGN.md`](./DESIGN.md) for rationale):

- More ORM/queue watchers: bullmq / mikro-orm / typeorm / prisma / sqs.

## The Agora ecosystem

Agora is the AdonisJS port of the aviary NestJS ecosystem. `@adonis-agora/telescope`
composes with [`@adonis-agora/context`](https://github.com/DavideCarvalho/adonis-context)
(trace correlation) and [`@adonis-agora/diagnostics`](https://github.com/DavideCarvalho/adonis-diagnostics)
(the events it records) — but depends on neither.

## Sponsors

Every Agora library is MIT and stays free. The work is funded by partners and
sponsors — [become one](https://davidecarvalho.github.io/agora/partners).

## License

MIT © Davi Carvalho
