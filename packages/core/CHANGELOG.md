# @adonis-agora/telescope

## 1.2.2

### Patch Changes

- [#565](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/565) [`cc70697`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/cc70697f20d3bc5e10cc947b68f783ed2b4be99c) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Accept `@duckdb/node-api` 2 (from 2.0.1-r.2) as a peer. Version 1.5.6 still works.

## 1.2.1

### Patch Changes

- [#534](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/534) [`1bb24ff`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/1bb24ffd617eaee05d36b34734181145fd92df5b) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Performance sweep across the recording, storage, and dashboard read paths: cheaper redaction fast paths and request capture, faster query/cache/log/http/redis watchers, batched ingest ALS work and heartbeat writes, Lucid duplicate-batch resolution and MAX(sequence) init, non-blocking remote store drain, projected content reads in metrics stats, optional `getMany` and compact `listRequestFacts` store reads (trace labels hydrated on demand and Pulse request cards computed from projected fields), and cached/compressed dashboard assets (with ETag/304) plus fewer redundant UI renders and polls.
  
  Non-list JSON API endpoints (`stats`, `metrics/stats`, `metrics/timeseries`, `metrics/screens`, `metrics/ai`, `metrics/n-plus-one`, `metrics/pulse`, `architecture`, `exceptions/:id/diagnose`) now accept their options in the `@adonis-agora/filter` wire style (`filter[field]=value`, repeated/comma lists for `filter[cards]`) alongside the legacy flat params, which are deprecated and will be removed in the next iteration. The dashboard client and CLI now send the filter style, and `/api/consoles/search` accepts `search=` alongside the legacy `q=`.

## 1.2.0

### Minor Changes

- [#524](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/524) [`c6c25c3`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/c6c25c3a69e507401fe1346a6a6aa147e5a174e0) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Support `configProvider` resolution and live config reload on the main singleton (`reload(nextConfig?)`), with validation, atomic swap, rollback to the previous config on failure, and boot-only field guards.

## 1.1.3

### Patch Changes

- [#507](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/507) [`0863c43`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/0863c4354d13845e9caa6a84023cc42809b8215c) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - chore(deps): refresh dependency versions within patch/minor ranges.

## 1.1.2

### Patch Changes

- [#431](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/431) [`74ae659`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/74ae659c0473050b2dbc6a63ea7f13e3bb5736e1) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `new LucidTelescopeStore(db)` compiles with a real Lucid `Database`, connection or transaction client, as `docs/packages/storages.mdx` shows: the constructor takes the new exported `LucidClientLike` (Lucid's overloaded query-builder types never matched the structural `LucidDatabaseLike`, which the store still reads it through).

## 1.1.1

### Patch Changes

- [#420](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/420) [`84110db`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/84110db7fbeeea89e24853a9312151a42390c52a) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `node ace configure @adonis-agora/telescope --topology=tenant` publishes `config/telescope.ts` in the one-line tenant form (`defineConfig({ topology: 'tenant' })`), with a note that url, token and partition come from `@adonis-agora/authkit-client` and the explicit `tenant` fields commented out. Without the flag, configure is unchanged. The tenant boot error now points at `config/authkit_client.ts` (authkit-client's config file) instead of `config/authkit.ts`.

## 1.1.0

### Minor Changes

- [#413](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/413) [`c0b52f3`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/c0b52f32938ffaffbbf8f37bec1ba0d3d89c18e6) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `topology: 'tenant'` needs no `tenant` block when `@adonis-agora/authkit-client` is configured with a `service`: the control plane URL, the service token and the partition come from its `authkit.client` binding (`tenantOf('urn:agora:telescope')`), detected structurally. Anything set in `tenant` wins field by field; `tenant: { auto: false }` turns the detection off. Without the binding and the fields, the web process refuses to boot naming both fixes, and `agora:doctor` shows where each field came from (`telescope.tenant-source`). Needs an authkit-client release that has `tenantOf` (after 1.0.0); older ones are treated as absent.

## 1.0.0

### Major Changes

- [#290](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/290) [`671fde5`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/671fde560c2ae7ca8bd54e3c3a07170db576bf77) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Telescope works with `@adonisjs/otel` 2 in both directions, and no longer exports on its own.
  
  **OpenTelemetry spans in the trace view.** Add `telescopeSpanProcessor()` from `@adonis-agora/telescope/otel` to `spanProcessors` in `config/otel.ts`. The spans the app's instrumentation records (pg, outgoing http, DNS, events, `@span()` methods) are stored as `span` entries and show in the trace waterfall next to Telescope's own entries. Where a Telescope watcher already records the same operation with more detail (`request`, `query`, `redis`, `events`, and each `fetch` made through `instrumentFetch`), the OpenTelemetry span is skipped, along with the driver spans under it; with that watcher off, the span comes through instead. Telescope's own storage queries run with tracing suppressed, so they never show up as app spans. Sampling, retention, redaction and the overload guard apply, plus a per-trace cap (`maxSpansPerTrace`, default 200).
  
  ```ts
  // config/otel.ts
  import { defineConfig, destinations } from '@adonisjs/otel'
  import { telescopeSpanProcessor } from '@adonis-agora/telescope/otel'
  
  export default defineConfig({
    spanProcessors: [telescopeSpanProcessor()],
    destinations: { collector: destinations.otlp({ endpoint: 'http://localhost:4318' }) },
  })
  ```
  
  **One trace id.** When an OpenTelemetry SDK is running, every entry recorded inside a span takes that span's trace id, so Telescope entries and the app's spans share one trace.
  
  **Breaking: Telescope's own exporter is removed.** The `otel` block's `enabled`, `endpoint`, `tracesPath`, `logsPath`, `headers`, `serviceName` and `timeoutMs`, and the `otel.metrics` endpoint object, are gone with no alias; boot fails with a pointer to the migration guide while any of them is set. When the app runs `@adonisjs/otel`, Telescope sends its entries (spans for timed entries, log records otherwise) and the AI-usage metrics through the app's global providers, so endpoint and headers live in `config/otel.ts` only. Without `@adonisjs/otel` nothing is sent; everything is still recorded locally.
  
  `otel` now takes `{ entryTypes?, metrics? }` or `false`. `entryTypes` defaults to the types OpenTelemetry does not already trace (`diagnostic`, `exception`, `client_exception`, `job`, `scheduled_task`, `mail`, `cache`, `profile`). Entries other than diagnostics events are now mapped too (`telescope.<type>`, with `exception.*` attributes on exceptions).
  
  **Peers.** `@adonisjs/otel` `^2.0.0` is a new optional peer and `@opentelemetry/api` moves to `^1.10.0`. The `@opentelemetry/sdk-trace`, `sdk-trace-base`, `sdk-logs`, `sdk-metrics`, `resources` and `exporter-*-otlp-http` peers are dropped.
  
  The dashboard lists `span` entries as "OTel span".

- [#288](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/288) [`8c71af2`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/8c71af278573efb70730e13805434f527d3cb7af) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - The console has one access option, `telescope_ui.authorize`, shared with every `@adonis-agora` console.
  
  **Breaking: token and HTTP Basic access are removed.** `telescope_ui.credentials` (`{ token, basic }`), the `?token=` query string, the Basic prompt, `defaultAuthorize(...)` and the `UiCredentials` type are gone, so `TELESCOPE_UI_TOKEN` / `TELESCOPE_UI_PASSWORD` are no longer read. For token access use the new helper, which reads only `Authorization: Bearer <token>` (timing-safe) and answers `401` otherwise; an empty or missing token throws when the config loads:
  
  ```ts
  import { authorizeByToken, defineConfig } from '@adonis-agora/telescope/ui'
  
  export default defineConfig({
    authorize: authorizeByToken({ token: env.get('CONSOLE_TOKEN') }),
  })
  ```
  
  **Breaking: the default without `authorize`.** The console is open outside production (`app.inProduction === false`); in production every page and API request gets `403`. In every environment, one warning is logged at boot:
  `[@adonis-agora/telescope] console has no \`authorize\` configured: it is open outside production and denies every request in production. Set \`authorize\` in config/telescope_ui.ts.`
  
  **Breaking: denial bodies.** The API answers `403 { error: 'forbidden' }`, `401 { error: 'unauthenticated' }`, and `401 { error: 'unauthenticated', redirectTo }` for `{ redirectTo }`. Pages keep the access-denied page; a `401` no longer sends a `WWW-Authenticate: Basic` challenge (the `challenge` page-guard option is gone).
  
  `authorize` takes three forms:
  
  - a function, typed with the real `HttpContext`: `authorize: (ctx) => ctx.auth.user?.isAdmin === true`;
  - an authorizer class, built through the container so `@inject()` works: `authorize: ConsoleAccess`;
  - a lazy import of that class: `authorize: () => import('#policies/console_access')` (imported once).
  
  It may return `true`/`false`, `{ allowed, reason? }` or `{ redirectTo: '/login' }` (a page navigation is redirected there with `302`). A thrown error is a `403`. `authorizeByToken`, `ConsoleAuthorize`, `ConsoleAuthorizer`, `ConsoleAuthorizerClass` and `ConsoleAuthorizeResult` are exported from `@adonis-agora/telescope/ui`. `authorizeByRoles(...)` keeps working as it is.
  
  **Breaking: `dashboardAuth` is removed.** The console has no login of its own: the login page, the `<path>/login` / `<path>/logout` routes, the signed session cookie, the `login` hook (and its "dashboardAuth login hook threw" warning) are gone, with no alias. So are the exports `resolveDashboardAuth`, `performLogin`, `readSession`, `decideDashboardAuth`, `enforceDashboardAuth`, `sanitizeReturnTo`, `renderLoginPage`, `signSessionCookie`, `verifySessionCookie`, `readSessionCookie`, `writeSessionCookie`, `clearSessionCookie`, `SESSION_COOKIE_NAME`, the `DashboardAuthOptions` / `ResolvedDashboardAuth` / `DashboardSession` / `LoginHook` types, `PageGuardOptions.loginHref` and the access-denied page's `session-required` reason. `TELESCOPE_DASHBOARD_SECRET` is no longer read. People sign in through the app; `authorize` can return `{ redirectTo: '/login' }`, and `accessDenied.loginHref` points the access-denied page's "Sign in" button at the app's login.
  
  **Breaking: the MCP endpoint uses `authorize`.** `config/telescope_mcp.ts` no longer takes `credentials` (`{ token, basic }`), `?token=` or HTTP Basic, and the `McpCredentials` type is gone. `authorize` takes the same `ConsoleAuthorize` forms as the console; MCP clients use `authorizeByToken({ token: env.get('TELESCOPE_MCP_TOKEN') })`, now also exported from `@adonis-agora/telescope/mcp`. Without `authorize` the endpoint is open outside production and answers `403` in production, with one boot warning in every environment:
  `[@adonis-agora/telescope] console has no \`authorize\` configured: it is open outside production and denies every request in production. Set \`authorize\` in config/telescope_mcp.ts.`
  A denial is a JSON response, `403 { error: 'forbidden' }` or `401 { error: 'unauthenticated' }`, instead of a `200` with a JSON-RPC `-32001` error. `resolveConfig` takes `{ inProduction }` as a second argument.
  
  See the 1.0 migration guide for before/after.
  
  `@adonis-agora/telescope-ui` serves its pages behind the same `authorize`, so the SPA follows the same default and denial handling. When an API call gets a `401`, the SPA follows the `redirectTo` it carries, or reloads the page so the server answers the navigation.

- [#308](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/308) [`8bafa12`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/8bafa126080e4b490265c450b29e6650cff16862) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - List endpoints speak the `@adonis-agora/filter` list format.
  
  - `GET <path>/api/entries`: filters are `filter[type]`, `filter[tag]` (one or several), `filter[traceId]` (one or several), `filter[familyHash]`, `filter[createdAt][gt|gte|lt|lte|between]`, plus `search`; `sort` accepts only `-createdAt`; paging is a forward cursor (`after` + `first`, default 50, max 500). The response is `{ data, meta: { nextCursor, prevCursor, hasNext, hasPrev } }`. The flat `type`/`tag`/`traceId` params, `before` (ISO date), `page`, `size` and the old `meta` (`count`, `page`, `size`, `hasMore`, `query`) are gone. An unknown filter field or operator, another sort, a `before` cursor or a malformed cursor answers `400`.
  - `GET <path>/api/metrics/traces`: cursor paging both ways (`after`/`first`, `before`/`last`), `sort=-lastAt` only, no filters; same cursor envelope. `page`/`size` and `meta.hasMore` are gone.
  - `GET <path>/api/profiles`: forward cursor (`after` + `first`, default 100) in the cursor envelope; `limit` is gone.
  - Paged extension tables (`paged: true`): the provider returns the offset envelope `{ data: rows, meta: { total, perPage, currentPage, lastPage, firstPage } }` (`offsetPage` from `@adonis-agora/filter`) instead of `{ rows, total, page, size }`. `PagedTableData` is now `OffsetPage<Record<string, unknown>>`, and `tablePagination` reads it.
  - `buildQuery` is removed from `@adonis-agora/telescope/ui`; `parseEntryListRequest`, `readEntryPage`, `entryFeedPage`, `parseTraceListRequest`, `EntryFilter`, `NoFilter`, `EntryQueryDraft`, `rejectList` and the cursor encoders are exported instead.
  - `@adonis-agora/telescope-ui/client`: `EntriesQuery` is `{ type, tag, traceId, search, after, first }` (no `before`, `page`, `size`); `listEntriesPage` and `tracesPage({ after, before, first })` resolve to `CursorPageResponse<T>`; `traces(first)` and `profiles(first)` take the page size; the `Page<T>` type is removed and `CursorPageResponse`, `CursorPageMeta`, `OffsetPage`, `OffsetPageMeta`, `TracesCursor`, `PagedTablePanelData` are exported. `TablePanelData` no longer carries `total`/`page`/`size`.

- [#302](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/302) [`9392873`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/9392873adf4a1eeb4aeaede00427d03b2396734d) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - **Breaking: the standalone `/telescope/mcp` endpoint is opt-in.** `enabled` in `config/telescope_mcp.ts` now defaults to `false`: without `enabled: true` (or with no config file) the MCP provider mounts no route and logs no warning. Telescope's MCP tools are served on the Agora dev endpoint `/mcp/agora` (from `@adonis-agora/agent/mcp_provider`), behind the console's `authorize`, with authkit OAuth sign-in. With `enabled: true` the endpoint behaves as before.
  
  `agora:doctor` follows: `telescope.mcp-gate` and `telescope.mcp-csrf` are skipped while the endpoint is off (the gate's message points to `/mcp/agora`). The `configure` prompt now offers it as "Standalone MCP endpoint", and the published `config/telescope_mcp.ts` sets `enabled: true`. New export `checkMcpGate` from `@adonis-agora/telescope/doctor`.
  
  **Upgrade:** apps that use `/telescope/mcp`: set `enabled: true` in `config/telescope_mcp.ts`, or switch clients to `/mcp/agora`.
  
  ```ts
  export default defineConfig({
    enabled: true,
    authorize: authorizeByToken({ token: env.get('TELESCOPE_MCP_TOKEN') }),
  })
  ```

- [#314](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/314) [`32ede8c`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/32ede8c71fb842f80ea42c02afd638c7e2cf9a75) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - **Breaking: the standalone `/telescope/mcp` endpoint is removed.** Telescope's MCP tools are served only on the Agora dev endpoint `/mcp/agora` (from `@adonis-agora/agent/mcp_provider`), behind the console's `authorize`. Gone: the `@adonis-agora/telescope/mcp` and `@adonis-agora/telescope/mcp_provider` subpaths, `config/telescope_mcp.ts` and its stub, the **Standalone MCP endpoint** `configure` option, the `telescope.mcp-gate` and `telescope.mcp-csrf` doctor checks (and `checkMcpGate`), and the root exports `TelescopeMcpServer`, `MCP_TOOLS`, `MCP_TOOL_NAMES`, `MCP_UNAUTHORIZED`, `MCP_METHOD_NOT_FOUND`, `MCP_INTERNAL_ERROR` and the `McpToolName`, `McpToolSpec`, `JsonRpcRequest`, `DiagnoseExceptionHook`, `TelescopeMcpConfig`, `ResolvedTelescopeMcpConfig`, `TelescopeMcpServerOptions` types.
  
  **Upgrade:** remove `@adonis-agora/telescope/mcp_provider` from `adonisrc.ts`, delete `config/telescope_mcp.ts`, drop `TELESCOPE_MCP_TOKEN` from `start/env.ts`, and drop `/telescope/mcp` from `csrf.exceptRoutes`. Point MCP clients at `/mcp/agora`; `authorizeByToken` comes from `@adonis-agora/telescope/ui`. See "Migrating to 1.0".

- [#281](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/281) [`c280462`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/c280462b8bdde40b9025168a98a53f9aee5e8728) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - 1.0: the 0.x leftovers are removed.
  
  Breaking changes in `@adonis-agora/telescope` (0.27 → 1.0):
  
  - The version line moves from `0.x` to `1.x`. A range such as `^0.27.1` does not match `1.0.0`, so update it to `^1.0.0`.
  - Node.js 24 or newer is required (`engines.node: ">=24"`).
  - `storage.memory({ limit })` is removed. Use `storage.memory({ maxEntries })`, which takes the same number. `MemoryStoreConfig` is now the same type as `InMemoryStoreOptions`.
  - `AiCoverage.legacyAgentLib` is removed from the AI metrics summary (`GET <path>/api/metrics/ai`, `MetricsService.getAi`, `summarizeAiUsage`). It flagged `@adonis-agora/agent` releases older than 0.93.0. `getAi` no longer runs the extra `lib:agent` probe when a window has no `usage.recorded`.
  
  Breaking changes in `@adonis-agora/telescope-ui` (2.x → 3.0):
  
  - The SPA no longer reads `window.__TELESCOPE_DASHBOARD_BASE__`. It takes the API base from the `telescope-dashboard-config` JSON data block the provider injects, or derives `<mount>/api` from the page URL. To point a hand-embedded client at another base, pass `new TelescopeClient({ baseUrl })`. `resolveApiBase(win, doc)` no longer accepts the global on `win`.
  - `AiCoverage.legacyAgentLib` is removed from the `/client` types, and the AI screen's "Not measured" notice for agent releases older than 0.93.0 is gone.
  - The `@adonis-agora/telescope` peer range is now `>=0.11.0 <2.0.0 || >=1.0.0-rc.0 <2.0.0`, so the dashboard installs next to telescope 1.x, release candidates included.
  
  See [Migrating to 1.0](https://davidecarvalho.github.io/agora/docs/telescope/reference/migrating-to-1-0).

### Minor Changes

- [#294](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/294) [`0039900`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/0039900f19a04c9d544900e50dcee212dbdb8c9a) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `node ace agora:doctor` (and `telescope:doctor`): one health check for every installed `@adonis-agora` lib, the same command every lib ships. Telescope adds its checks: `telescope.console-gate`, `telescope.mcp-gate`, `telescope.mcp-csrf`, `telescope.client-errors-csrf`, `telescope.otel` (OpenTelemetry SDK 2 and SDK 3 mixed is an error; two copies of `@opentelemetry/api` warn) and `telescope.retention`. `configure` registers the new `@adonis-agora/telescope/commands` barrel; on an existing app add it to `adonisrc.ts` `commands`. New subpaths: `./commands`, `./doctor`.

- [#341](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/341) [`74b924f`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/74b924f018c0396c6563f08607ea178a1eb78eff) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Alert integrations: PagerDuty, Opsgenie, Better Stack, incident.io, Grafana OnCall, native Discord, Microsoft Teams, Telegram, Google Chat and email (`@adonisjs/mail`) channels, with incidents that open and resolve with the alert, retries with backoff, and per-rule routing (`severity`, `channels` on rules, `minSeverity` on channels). New `heartbeats` (healthchecks.io, Better Stack, Cronitor, Uptime Kuma, UptimeRobot, any URL) ping only while the app is healthy; `statusPages` keep Atlassian Statuspage, Instatus and Better Stack components in step with the checks; `uptimeEndpoint()` serves the check states to HTTP uptime monitors.

- [#379](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/379) [`d46b2c7`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/d46b2c75406c9f12af3f3717d405663271699422) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Architecture page: what each app runs on now includes the AdonisJS first-party packages, with no code to write. Drive disks (S3, R2, GCS, the default local disk; the bucket as label), mail transports (Resend, SES, Mailgun…, an SMTP server by its host), cache stores (Redis or database L2 and bus), the lock, limiter, session and queue store in use, and the Transmit Redis transport are read from their configs, through the connection they use. Telescope's own store and Redis ingest stream show up too. `StackUse` accepts `tech: 'lucid'` (a Lucid connection, the default one without `connection`) and a `redis` use without `connection` means the default Redis connection. New logos: ClickHouse, DuckDB, Anthropic, Gemini, OpenAI, Mercado Pago, Asaas, Pagar.me, Brevo, SparkPost, SendGrid, Postmark, DynamoDB, MQTT, Spaces, Vault, KMS.

- [#376](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/376) [`7bd163d`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7bd163d9aa7e0c0e6e300537e7b49da58a285cc6) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Architecture page shows what each app runs on. Each instance sends its stack in the heartbeat: databases and Redis servers from the `database` and `redis` configs, plus what libs declare with `describeStackUse`. No credentials are sent, and each server is identified by a short hash. The page draws the backends as nodes with their logos (PostgreSQL, Redis, S3, Resend…), linked to the apps that use them, and has an Infrastructure layer toggle. The graph is now full width, follows the console theme, and maps calls made to the control plane's internal hosts back to it.

- [#373](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/373) [`7ad31c8`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7ad31c8c8b26f0765d925215817c48cc94d1f449) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Architecture page: a graph of the apps and what links them.
  - **Apps:** health and instances, from the fleet.
  - **Calls between apps:** count, failures, avg and p95 latency over 1 h, 6 h or 24 h. Outbound HTTP entries now carry `to:<app>` when service discovery knows the origin.
  - **Permissions:** what each app may call on another and what each app accepts, read from authkit-server's app-graph slot when it runs in the same process.
  
  Each link shows as ok, failing, calls without a grant, or granted but unused. New `GET <path>/api/architecture?window=`.

- [`f8d0b3d`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/f8d0b3dad28897a2e21261113a25095c0a4aa969) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Federated console commands are authenticated (security fix). Previously any client that could publish on the app's Redis could replay requests, retry or enqueue jobs, and forge answers.
  
  **Breaking:** an app with `consoleCommands`, and a console with `apps.federated.<app>.commands`, now need a way to authenticate. When none resolves, the web process refuses to boot with a message naming the options (ace commands are never affected). The modes:
  
  - **Together with `@adonis-agora/crypto`: nothing to configure.** When crypto is booted in the app (detected through the `agora.crypto` binding) and no mode is set, commands are sealed with the `console-telescope` key (`aes256-gcm`) of the owning app's crypto partition (`apps.federated.<app>.partition`, default the key). Embedded crypto creates the key at boot; a crypto tenant creates it when its client may, or logs the exact `crypto:keys:create` command to run. A console that is a crypto tenant seals through its crypto server (`crypto:seal:console-*`). Grants: none for the apps (an app opens its own `console-*` keys); a separate crypto app's console needs `crypto:seal:console-*`. `crypto: false` turns it off.
  - **Together with authkit (calls between apps): nothing to configure.** With `authkit.client` configured for calls between apps and no `token` / `verifyTenant`, the console attaches an app-call token to each sealed command and the app verifies it with authkit's app-caller verifier. The token's audience binds it to the app, and its capabilities cap the command. Combines with crypto: there the token is optional (a crypto command without one is accepted; one that is sent must pass and caps the command), as with a control plane's own `verifyTenant`. Only explicit `crypto` + explicit `verifyTenant` makes it mandatory. `token: false` / `verifyTenant: false` turn it off.
  - **Explicit crypto**: `crypto: { cipher, key?, owns? }` on both sides, with any cipher that has `encrypt`/`decrypt` (crypto's, or your own KMS; `owns` recognises its ciphertext format). The default key was renamed from `telescope-console` to `console-telescope`.
  - **Token mode**: `commands.token` + `commands.publicKey` (printed by `node ace telescope:console:key`) on the console, `consoleCommands.verifyTenant` on the app; a classic token's partition must be `consoleCommands.partition` (default the tenant partition, else the app name, else the prefix). On a control plane, `verifyTenant` defaults to the control plane's own, which is safe because ingest tokens carry no console capability. Only an explicit `verifyTenant` (or `false`) turns the fallbacks off. This mode stays available next to crypto whenever a verifier and an `APP_KEY` exist.
  - **Shared secret**: the same `secret` (16+ characters) on both sides.
  
  The console always sends the viewer's capabilities (the `capabilities` its `authorize` returns, a new optional field, kept to the telescope console set; all of `telescope:console:read`, `:queues` and `:replay` when it returns none), and the app refuses a command without them (`403`, `capabilities-required`). Every verb needs its capability, reads included. In token mode the token's capabilities cap them too. Commands older than a minute are refused, replays run once, and forged answers are ignored. `consoleCommands.actions` (replay and queues, both off by default) still gates actions. Refused commands are logged at `warn`, and each side logs the mode it resolved at boot. `telescope:console:write` is an alias of the actions (`queues` and `replay`), and `telescope:console:*` grants everything. The viewer's capabilities (or `access: 'read'`) also restrict this console's own replay and queue actions (`403`, "The viewer lacks …"), and the dashboard disables what the viewer can't do. When `authorize` returns no capabilities, the console keeps full access. The console's `authorize` contract (`console_authorize.ts`) is now the shared Agora one: it adds `capabilities`, `access` and `anyAuthorize`. A malformed `apps` or `tenants` list now allows none instead of being ignored. A lazy-imported authorizer class is remembered per resolved guard. `apps.federated.<app>.commands` is now on by default, like every Agora console's `actions`. Omitted, it is `{}` (prefix `telescope`, the default Redis connection), so an entry that cannot authenticate refuses to boot unless it sets `commands: false`. When several entries omit it, they stay browse-only and the boot log says how to enable each. Local profile arming, extension actions and AI diagnosis need `telescope:console:write`. Every console-capability check goes through the matcher shared by every Agora lib (`console_capabilities.ts`): `telescope:console:write` implies read, `*`, `telescope:*` and `telescope:console:*` allow everything, and a `*` anywhere but a whole last segment grants nothing. authkit counts only when its calls between apps are actually configured (a usable verifier or token source), so a binding without them is a boot error rather than a runtime surprise. The console key is created once with a retry on the first command; a crypto tenant probes it with a dummy decrypt (never `getKey`) and logs one actionable line. A command is checked in this order: verb, capabilities, token, viewer, partition and actions. Boot errors are a `ConsoleAuthConfigError` with the uniform Agora messages, and both the boot logs and the doctor use the uniform mode labels. The app's line ends with `; actions on|off (…)`. The console key appears only as a short id. A timed-out command says the app may have refused it. Garbage on the channel is logged once per reason and never crashes the app. In token mode the app publishes its console public key in authkit's key directory (`publishAppKey`, purpose `console:telescope`), and a console without `commands.publicKey` looks it up there (`appKey`). An explicit `publicKey`, in `x25519:` or JWK form, still wins. Apps need no crypto grant to open their own `console-*` keys, and a key missing on a crypto tenant is now an info line: the crypto server provisions it on the console's first seal. A refused command is logged as `console commands: refused a command (<reason>)`, with uniform reasons. A tenant's discovery long poll now runs only in processes that serve (web, or a `staysAlive` ace command), so `node ace` commands of a tenant app exit, and termination aborts it. A Hub with both crypto and authkit picks the mode per app at the first command: token mode when the app publishes a key in authkit's directory, else crypto. The choice is cached and re-made after 5 minutes or after a failed command. An app with crypto active does not publish its token key. An auto-chosen token that cannot be minted falls back to crypto. In crypto mode, an app-call token that cannot be minted is skipped with one warning instead of failing the command. `APP_KEY` is read from `app.appKey`, then `config/encryption.ts`, then the environment. The boot error mentions authkit. The key check uses crypto's `hasKey` when available, so it adds no audit noise. New `agora:doctor` checks: `telescope.console-commands` reports the mode on each side, and the deep `telescope.console-commands-key` probes the crypto key.
  
  Redaction now matches sensitive key names in any spelling instead of only exact names. `accessToken`, `refreshToken`, `password_confirmation`, `newPassword`, `x-auth-token`, `_csrf`, `sessionId`, `signingKey`, `otp`, `cpf` and similar keys are masked. Identifiers and counts such as `cacheKey`, `publicKey`, `inputTokens` and `authorName` are kept. A new `redact.allow` option keeps a false positive unmasked.

- [#292](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/292) [`f20ae67`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/f20ae67169723226b4a05c67e85053690b31786e) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Telescope's MCP tools are served on the Agora dev endpoint (`/mcp/agora`, from `@adonis-agora/agent/mcp_provider`) with no config: `telescope_list_entries` (paged, `{ items, next }`), `telescope_get_entry`, `telescope_get_trace`, `telescope_get_waterfall`, `telescope_get_health` and `telescope_diagnose_exception` (listed only with AI diagnosis), gated by the console's `authorize` from `config/telescope_ui.ts`. `/telescope/mcp` is unchanged. `TelescopeMcpServer` gains `call(name, args)`, `listEntries(args)` and `canDiagnose()`.

- [#291](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/291) [`c5ea417`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/c5ea4174f1cadc3a442067f8177e365db4d9c707) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Libraries can plug their pages into Telescope with no app config: push a `TelescopeExtension` into the `'agora.telescope.extensions'` container binding from your provider's `register()` (create the array when absent). Telescope reads it at boot next to `config.extensions`; a configured extension with the same `name` wins.
  
  Extensions can also declare `actions`: server-side writes a table column triggers on its row (`column.action`), after a confirmation dialog. Every call runs behind the console's `authorize`, needs `{ confirmed: true }`, and is audited (log line + a `diagnostic` entry tagged `event:extension-action`). Console writes now send shield's `X-XSRF-TOKEN` header when the `XSRF-TOKEN` cookie is present.

- [#383](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/383) [`7399b27`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7399b272b885d547a4b2ef6325079df75d87bd91) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Federated console: a console can show an app that keeps its entries in its own store. List it under `apps.federated` in `config/telescope_ui.ts` with its `store` (and optionally `commands`). Its entries, traces, Pulse, exceptions, Overview and Architecture are read straight from its store, every read bounded to an index and a page or time window. Actions (request replay, queue retry and enqueue) and live views (queues, schedules, health) are sent to the app over its Redis, where one instance runs each; the app opts in with `consoleCommands` in its `config/telescope.ts`. With no app picked, a trace's waterfall includes the spans federated apps recorded. The App picker tags federated apps and shows a notice while one is picked; `GET /api/apps` lists each app's `mode` and `actions`. `storage.lucid({ readOnly: true })` reads a table without creating or writing it.

- [#386](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/386) [`05919df`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/05919df4feb01d2d44c9ecdcea7dbfc94ec858a7) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fleet instances carry `createdAt` (first heartbeat) and `updatedAt` (last heartbeat) as ISO 8601 strings (`null` when unknown) in `GET <path>/api/fleet`, `telescope:fleet:list --json` and `telescope_get_fleet`, next to the existing `firstSeenAt` / `lastSeenAt`. An instance now keeps its first-seen time across a control-plane restart or another replica: the Lucid fleet store reads the stored `first_seen_at` once per instance instead of overwriting it with the receiving process's own first sighting. No schema change. Also ships the console update below.

- [#295](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/295) [`60d460d`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/60d460d9d266f21b6633e4d008fc15edb87b9b46) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Organizations (tenancy). With `tenancy.enabled` in `config/context.ts`, every entry is tagged with the active organization (`tenant:<id>`, one tag per level of a nested tenant, `tenant:*` inside `Context.allTenants()`), and the console, JSON API, live tail, `/telescope/mcp` and the dev MCP tools show each viewer only the organizations its `authorize` grants: its own by default, or `{ allowed: true, tenants: [...] | '*' }`. Counts and groups are computed from those entries only. The console header gains an Organization picker (`?tenant=<id>`), and `authorizeByToken` takes `tenants`. New options: `tenancy: 'inherit' | false | { kinds, tag }` in `config/telescope.ts`; `EntryQuery.anyTags` on every store. Viewers limited to some organizations cannot run actions that reach all of them (CPU capture, queue actions, extension actions, Prometheus).

- [#363](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/363) [`ef2956a`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/ef2956abc15ea2822c77c933a6c2862d6b8debe2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Overview on a central server: honest "Not measured" notes, and far fewer rows read.
  
  - Heartbeats carry the watchers each instance runs. On a control plane `/api/meta` `watchers` is the union of what the apps in view report (narrowed by `?app=`), so "N+1 query hotspots" and "Slowest jobs" stop saying "Not measured" when a tenant does record queries or jobs. When an app in view runs an older version that does not report them, `watchers` is left out and the console claims nothing.
  - `/api/metrics/pulse` takes `cards=` to compute only some cards. The Overview asks for the cards it shows and draws its throughput chart from the same response, instead of a second whole-window scan through `/api/metrics/timeseries`.
  - New migration `add_telescope_entries_overview_indexes` (published by `configure`): indexes for the Overview and Pulse reads, built `CONCURRENTLY` on Postgres, plus tighter autovacuum thresholds on the entries table. On a 4.3M-row table a 24-hour Overview read about 0.7 GB of buffers instead of about 9.7 GB (pulse + timeseries). Opt-in: run it once on existing installs.

- [#359](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/359) [`7520d16`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7520d16be309fd6199fd6fc180c854c8390de672) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `transports.redis()` costs far fewer Redis commands. The control plane waits for new messages with `XREADGROUP ... BLOCK` (new `blockMs`, default 10 s) on a connection of its own, duplicated from the `ioredis` client (or the one an `@adonisjs/redis` connection wraps), and closes it on shutdown; a message is read as soon as it lands. A `client` that cannot be duplicated, or `blockMs: 0`, polls every `pollIntervalMs` as before. Unacknowledged messages are looked at on start, after an error and every `reclaimIntervalMs` (default 30 s) instead of on every empty read. The messages of one read are acknowledged with a single `XACK` and no longer deleted one by one: what every consumer group is done with is trimmed with `XTRIM MINID ~` every `trimIntervalMs` (default 30 s) when there was any. A tenant on the redis transport sends its buffer every 5 s instead of every second (a full batch still goes at once); `tenant.buffer.flushIntervalMs` overrides it. Transports can now declare `bufferDefaults`.

- [#365](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/365) [`ab377d0`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/ab377d0ceffd26030fa63b64632038265888c7db) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - "Slowest jobs" shows durable workflow steps, and its empty state tells the truth.
  
  - Pulse has a new `slowWork` list (with the `slowJobs` card): the slowest background work of the window by p95, with max, count and failures, merging queue jobs (`queue` watcher) and `@adonis-agora/durable` steps, each labelled with its source. Durable steps are read from the timed `durable:step.*` diagnostic entries through a new optional store read, `listDurations`, which selects only `family_hash` and `duration_ms` (an index-only scan with the opt-in overview indexes). `slowJobs` is unchanged.
  - The Overview's "Slowest jobs" panel lists both. With nothing to list it says "Not measured" only when neither durable nor the `queue` watcher is on, and then names both ways to turn one on; when durable is reporting it says no workflow step finished in the window.
  - `registerTenantWatchers()`: a control plane can name watchers it runs for its tenants (durable's control-plane watcher adds `durable`), and `/api/meta` counts them on for every app in view.

- [#355](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/355) [`e121ef5`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/e121ef582d167cf6c666829e73f50cd09e679781) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Diagnostic events about another app, and a server URL found at runtime.
  
  - A diagnostics envelope with `app` (from `@adonis-agora/diagnostics` 1.0.0-rc.6: the tenant app the event is about) records its entry tagged `app:<app>` (when it is a valid app name, `[A-Za-z0-9_.-]{1,64}`), so the console's App picker lists that app. On a tenant the tag reaches the server with `tenant.relay: true`, as any relayed entry.
  - `tenant.url` and `transports.http({ url })` accept a function, such as `controlPlaneUrl({ issuer, resource: 'urn:agora:telescope' })` from `@adonis-agora/authkit-client` (1.0.0-rc.12). It is resolved when the first batch is sent (not at boot), kept, and looked up again (its `refresh()` when it has one) when the server cannot be reached or answers 404, retrying the batch at the new URL. `telescope:server:status`, `agora:doctor` (`telescope.server-reachable`) and service discovery resolve it too. Bad strings and anything that is neither a string nor a function are still refused at boot. `httpUrl()` now returns a promise; `httpServer()` returns the shared resolver.

- [#329](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/329) [`6d59004`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/6d59004bbd100cf266b40ab00bf7e8c90e37d081) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - One console for several apps. Entries tagged `app:<id>` (written by a central Telescope server) get an App dimension next to Organization: console `authorize` can return `apps: '*' | string[]` (also `authorizeByToken({ apps })`), and every read honours it: entries, counts, traces, Pulse, exceptions, the live tail, ⌘K search and the MCP tools on `/mcp/agora`. `GET <path>/api/apps` lists the apps a viewer may pick (labels from `telescope_ui.apps.labels`), every API route accepts `?app=<id>` (combined with `?tenant=`), `node ace telescope:apps:list` and `--app` on every `telescope:*` read. The console header gets an App picker next to the Organization one, hidden when no entry carries an app tag, so a standalone app looks and behaves as before. ⌘K search now also honours the viewer's organizations.

- [#315](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/315) [`1d28b83`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/1d28b8304b2dfad249b40dd8a1b88fe1d6af3d06) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Every console screen and action is now a `node ace telescope:<noun>:<verb>` command: entries (list, show, export, prune, clear), traces (list, show, waterfall, N+1), overview, Pulse, per-type metrics and timeseries, screens, exceptions (list, AI diagnose), AI usage, retention, request replay, live queues and jobs (show, retry, enqueue), schedules, CPU profiles, organizations, features and extension data/actions. The commands run the console's own handlers, so filters, limits and the `replay`/`queueActions` gates are the console's. `--json` on every command, `--tenant` to narrow to one organization, and `--force` to skip the confirmation of destructive actions (they refuse without a terminal otherwise). See the new CLI page.

- [#311](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/311) [`c99f564`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/c99f5643a5a7813405fceb067d4dd19ef4fc23a4) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Console shell: the Telescope console is rebuilt on the Agora console kit, the shell every `@adonis-agora` console now shares.
  
  - Authkit's look with Telescope's magenta accent: Sora for the UI and JetBrains Mono only for data (the console no longer runs in monospace). Fonts are bundled; nothing loads from Google Fonts.
  - Left sidebar with the console switcher and grouped nav: MONITOR (Overview, Pulse, Exceptions), EXPLORE (Entries, Traces, Screens, AI, Profiles), OPERATIONS (Queues, Schedules), DASHBOARDS (one item per contributed dashboard), WATCHERS (a collapsible list of entry types) and DATA (Exports). A footer shows the signed-in user, the light/dark toggle and sign-out. Below 768px the sidebar becomes a drawer.
  - Topbar with the page title, the organization picker, the retention posture, the live indicator and ⌘K. ⌘K keeps every page, entry-type and dashboard jump the old command palette had, listed above the cross-console search.
  - Light mode follows the kit's tokens. The theme key in `localStorage` is now `agora-telescope-theme`.
  - Every page and data region has its own error boundary with a retry button, shaped skeletons and empty states.
  
  Server: the page's data block gains `viewer` and `signOut`, and `search` is sent whenever a console registry exists. The new `dashboard.viewer(ctx)` option sets the user row; without it the console reads `ctx.auth.user` when the request is already authenticated. The new `dashboard.signOut` option takes a POST action path, `{ href }` or `false`; without it the console uses the sign-out an account console announces on the `agora.consoles` registry (`account.signOut`). A POST sign-out carries the request's CSRF token. `TelescopeUiConfig` gains the `dashboard` block type (`TelescopeDashboardOptions`).

- [#344](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/344) [`4467d0b`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/4467d0be2ba302d60a5d34d4bd311adccb3242a8) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Tracing across apps. A new `propagation` block in `config/telescope.ts` makes outgoing `fetch` calls to the listed `targets` carry the W3C `traceparent` / `tracestate` (opt-in `nodeHttp` for `http.request`). Incoming `traceparent` is continued by default, without OpenTelemetry too, and `@adonisjs/queue` jobs carry the trace from dispatch to the worker. When OpenTelemetry runs, telescope leaves propagation to it. Request and job entries now record `spanId` / `parentSpanId`. On the central server, a trace that crossed several apps shows as one waterfall with an app per span, the trace list shows the apps each trace crossed, and a viewer limited to some apps sees only theirs plus "N spans in other apps hidden".

- [#299](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/299) [`e73658f`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/e73658f4393648cfd957f47e2ca3832b53318804) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `storage.lucid({ schema })` puts telescope's tables in a database schema other than the connection's (a Postgres schema, a MySQL database). Every statement names the schema, so it works on any connection without `searchPath`; `autoCreateTable` creates the schema when missing, the migration stub takes the same `schema`, `createTelescopeTable` / `createTableStatements` accept it, SQLite fails at boot when it is set, and `agora:doctor --deep` checks the schema (`telescope.db-schema`). Without `schema` nothing changes.

- [#338](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/338) [`3dcaa33`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/3dcaa33b51a6df9c7a8dd2c1d40474da98441832) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Health checks and the fleet.
  
  `checks` in `config/telescope.ts` runs `checks.redis()` (`PING`, a short write so a Redis at `maxmemory` that refuses writes is down, and a warning near `maxmemory`), `checks.lucid()` (`SELECT 1`), `checks.custom(name, run)` and any `@adonisjs/core/health` check. Each result is reused for its `cacheFor` (default 30 s) and concurrent callers share one run. `health: { readiness, liveness }` adds unauthenticated probe routes: readiness answers 503 while a critical check is down or the instance is draining; liveness never runs the checks. The console API serves the checks at `GET <path>/api/health`.
  
  Every instance now sends a heartbeat every 15 s (`fleet` in `config/telescope.ts`, `fleet: false` turns it off): host, version (a git sha from the usual env vars, else the package.json version), boot time, state (`starting`, `ready`, `draining` on shutdown), its checks and, on a tenant, its send buffer. A tenant sends it with its batches over its transport; the control plane names the app from the token. The control plane, or a standalone app for its own replicas, keeps the instances (a `telescope_instances` table next to a Lucid store, in its `schema`, or memory; `configure` publishes the migration) and derives up / starting / draining / gone, deploys with rollout progress, restart loops and failing checks. `GET <path>/api/fleet` serves it to the console, scoped like every other read; `node ace telescope:fleet:list` and the `telescope_get_fleet` MCP tool answer the same.
  
  New alert rules over the fleet, raising and resolving per app: `instances-up` (fewer than `below` up, including none), `restart-loop`, `check-down` (a check down for `for`) and `entries-dropped`.

- [#356](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/356) [`9b70510`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/9b705105f3abf3ee78394e6aec0655e660841d1d) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fleet: long-running ace commands show up as instances. A worker (`node ace durable:work`, `queue:work`, any command with `staysAlive`) sends a heartbeat under its command's name as its `role`; web processes report `web`. One-off commands (migrations, `telescope:*`) and tests send nothing. Workers drain on `SIGTERM`/`SIGINT`, run the health checks without mounting probe routes, and send no `fleet.url` (never a discovery target). `fleet.report` now defaults to `['web', 'worker']` (also accepts a command name, or `'console'` for every command) and `fleet.role` overrides the role. The control plane accepts heartbeats with or without a role (older tenants count as `web`). `instances-up` alerts take `role` (default `'web'`, or `'*'`), restart loops are per role, and the Fleet page shows a Role column and a role filter.

- [#357](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/357) [`c311cd8`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/c311cd83335a28a7dbd3f9ef0422c84a7be36d98) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Redis watcher: argument values are redacted by default. Only the command and its key (the first argument) are kept; every other argument is recorded as `[REDACTED]`, arity preserved, and `AUTH` / `HELLO` / `CONFIG` / `ACL` / `MIGRATE` have every argument redacted. A session store's `SET` used to record the whole session (CSRF secret and tokens included). Set `redis.captureValues: true` in `config/telescope_watchers.ts` to record real values again.
  
  Query watcher: `query.ignore` (SQL prefixes or RegExps, matched against the normalized template) and `query.ignoreTables` (the table a statement reads first or writes) drop noisy queries such as a job runner's polling.
  
  Pulse covers its whole window from SQL on the `lucid` store: counts, throughput, the slowest entries and the N+1 groups are aggregated by the database, and request, cache and exception rows are read with only the content fields the cards use. It no longer stops at the newest 50,000 entries (which on a busy server was the last few minutes of the hour). New optional store reads `listSlowest` and `countTraceRepeats`, a `contentFields` hint on `list`, and `tagGroups` on `countByBucket` / `listSlowest` / `countTraceRepeats` (honored when a store sets `honorsTagGroups`), so consoles narrowed to an app or organization keep these fast paths and the throughput chart's. Stores without them scan as before. An N+1 suspect's SQL is now the newest query of the family in its worst trace.
  
  `GET /api/apps` no longer counts tags across the whole table: it reads the newest 1,000 entries of the last hour, adds the fleet's apps on a control plane, and caches the list for 30 seconds per organization scope.

- [#353](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/353) [`f2bb5af`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/f2bb5af853dad5974fa9d65b996c6bd8f504fc7f) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Relaying entries for other apps. A token with `telescope:ingest:relay` (any app), `telescope:ingest:relay:<app>` (that app only) or `telescope:*` may send entries on behalf of other apps: an entry tagged `app:<name>` is stored as `<name>`'s, tagged `via:<sender>`, with its own `env:` tag (else the sender's environment), under the id `<sender>~<name>:<id>` so two relayers never overwrite each other. An entry without an `app:` tag is the sender's own, as before; an `app:` tag the token may not relay for (or an invalid one) rejects the entry. Without the capability nothing changes: `app:`, `env:` and now `via:` tags a sender sets are replaced from the token. On the app side, `tenant: { relay: true }` tags the app's own entries `app:<partition>` and leaves the `app:` tags its code sets untouched (also in `tenant.local`), so the App picker lists the relayed apps. `whoami` answers `relay` (`'*'` or a list), and `telescope:server:status` / `agora:doctor` report it, warning when `tenant.relay` is on but the token may not relay.

- [#329](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/329) [`6d59004`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/6d59004bbd100cf266b40ab00bf7e8c90e37d081) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `RecordInput` accepts an optional `createdAt` (a `Date` or an ISO string) and `id`, for entries recorded on another machine and stored later. The memory, lucid and tiered/parquet stores keep them. Reads, time windows, metrics and prune follow the given time, and the memory store keeps its entries in `createdAt` order. A time more than 5 minutes in the future, or an invalid one, is taken as now, so a sender cannot push its entries ahead of everyone else's. An id must be 1–255 printable characters; recording an id the store already holds stores nothing new. `resolveCreatedAt` and `resolveEntryId` are exported for custom stores. Entries recorded without these fields behave as before.

- [#345](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/345) [`b63297d`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/b63297d38ae07e7059913149e7a268ac7e1e1bb9) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Service discovery. `fetch('http://billing/invoices/1')` reaches the app named `billing`: each instance's heartbeat carries its URL (`fleet.url`, default `APP_URL`), the central server keeps the live URL of each app and serves the map to tenants (scoped by their token's environment, answered as soon as it changes), and tenants keep it in memory and in a snapshot file so calls still resolve while the server is down. A static `discovery: { billing: 'http://localhost:3334' }` in `config/telescope.ts` works standalone and overrides the server's map. Only single-label hosts that name a known app are rewritten; any other host (a dot, an IP, `localhost`, or a Docker Compose service such as `http://minio:9000`) goes out untouched. Opt in to `strict` to fail calls to unknown single-label hosts with "app billing is not registered" (`passthrough` lists the exceptions), and to `failFast` to refuse apps with no live instance; `nodeHttp` covers `http.request`. The resolved map is published on `Symbol.for('@adonis-agora/discovery')` (`resolve`, `appOf`, `subscribe`) for other libraries.

- [#334](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/334) [`3faac1f`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/3faac1f0eb118d2d3e5e61be0c0820f6b7e451b0) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Central server: choose how a tenant's entries reach the control plane. Set `transport` on both sides with `transports.http({ url, fetch?, timeoutMs? })` (the default, and what `tenant.url` means), `transports.queue(...)` (`@adonisjs/queue`), `transports.bullmq(...)`, `transports.redis(...)` (a Redis stream) or `transports.durable(...)` (a step over a transport from `config/durable.ts`). A driver loads its package only when you choose it.
  
  Every message carries the app's token, and the control plane checks it with `verifyTenant` on each one. App and environment tags come from the token. A message delivered twice is stored once, the ingest size limits apply, and bad messages are dead-lettered instead of retried forever. The tenant keeps its local buffer, retries, flush on shutdown and recording times on every driver.
  
  Only app → server traffic changes: the console, live tail and client errors stay on HTTP. A control plane on a broker keeps its HTTP ingest route, so a fleet can mix HTTP and broker tenants. With `transport` set, `tenant.url` is no longer needed. New doctor check `telescope.transport` (with `--deep`) says whether the broker answers. Standalone apps and HTTP tenants work as before.

- [#332](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/332) [`1f6507b`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/1f6507b53dc0b83e17fb810085819307291b5e32) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Central server inside telescope: `topology: 'standalone' | 'control-plane' | 'tenant'` in `config/telescope.ts`, like durable and flags.
  
  - `topology: 'control-plane'` with a top-level `verifyTenant` (a function, a class instance or `() => import()`; `authkitTenantVerifier({ issuer, resource: 'urn:agora:telescope' })` or `sharedSecretVerifier({ partitions })`) mounts `POST /_telescope/v1/ingest` and `GET /_telescope/v1/whoami`. Entries are tagged `app:`/`env:` from the token, stored as `<app>:<id>` (a batch sent twice is stored once), with size limits under `ingest`.
  - `topology: 'tenant'` with `tenant: { url, partition, token, local?, buffer? }` sends entries in batches from a bounded buffer, with retries and backoff, a fresh token after a 401/403, smaller batches after a 413, the original id and `createdAt`, and a flush at shutdown. `local` keeps a copy in a local store for the app's own console.
  - `standalone` stays the default: an app that sets no `topology` behaves as before.
  - New: `node ace telescope:server:status`; doctor checks `telescope.topology`, `telescope.topology-store`, `telescope.ingest-csrf`, `telescope.server-reachable`; `telescopeCsrfExceptions` for Shield. Docs: Concepts → Central Server.
  
  Replaces `@adonis-agora/telescope-server`: move `config/telescope_server.ts` into `config/telescope.ts` and drop `remoteStore()` (use `tenant.local` for the local copy).

- [#364](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/364) [`6ec6e36`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/6ec6e36bad7782c6e75903589bbeeeaba5ab2b39) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Traces screen: pages by keyset instead of grouping the whole entries table.
  
  - `GET /api/metrics/traces` no longer runs `GROUP BY trace_id` over every stored entry (twice per page, with the next-page probe). The lucid store walks the entries newest-first on the `created_at` index until it has the page, then reads the page's traces by `trace_id`. On a 4.3M-row table a page reads about 1–4k buffers instead of about 445k (≈3.4 GB), whatever its depth. No new index.
  - The console's `?app=` view gets the same path: a scoped view used to read the newest 50,000 entries with their content twice per page, and could not reach older traces.
  - The next-page cursor carries the last trace shown, so a trace that became active again is not shown twice. Cursors issued before keep working (they page by position), and the response is unchanged.
  - New optional store read `pageTraceIds({ size, cursor?, tagGroups? })`, implemented by the lucid and memory stores and exposed by the store decorators. Custom stores without it keep the old path.

- [#360](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/360) [`0b6f97a`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/0b6f97a9ee3794de8c23c106f1e2f55f119b445c) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Knobs to record fewer entries on busy apps. Defaults are unchanged (everything is recorded).
  
  - `query.sampleRate` (0..1) keeps the queries of that fraction of traces — a kept request keeps all of its queries, so its timeline and N+1 detection stay complete — and `query.minMs` skips queries faster than the given ms. Queries at/above `slowMs` and failed queries are always recorded.
  - Failed Lucid queries are now tagged `failed` and carry the error message in `content.error`.
  - `cache.hitSampleRate` (0..1, per trace) samples cache hits; misses, writes, deletes and clears are always recorded. `cache.ignoreStores` and `cache.ignoreKeys` (prefixes / RegExps) drop operations on those stores or keys.
  - `ignoreRequestPaths` in `config/telescope.ts` (segment-boundary prefixes / RegExps) keeps the request watcher from recording those paths.

### Patch Changes

- [#366](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/366) [`31085a1`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/31085a1484f42e067bd2f1807b0352d5fb575b39) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Alerts about an exception now name the app that recorded it (its `app:` tag) instead of the server that evaluated the rule: on a control plane, an exception from a tenant used to be reported as the central server. The exception context carries `app`, the chat/incident integrations' `App` and the console summary use it, and the Slack card adds an `App` field.

- [#300](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/300) [`0dac147`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/0dac147e68e6d348667754b82665b10a6077e21c) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `agora:doctor`'s `telescope.otel` check no longer flags `@opentelemetry/sdk-node@0.301.1` (pulled by `@adonisjs/otel` 2) as SDK 2. Experimental `0.Nxx` packages now map to SDK line N (`0.2xx` → SDK 2, `0.3xx` → SDK 3, `0.<100` → SDK 1), matching the stable `N.x` packages they pin, and any two different lines are reported as mixed.

- [#348](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/348) [`f853dfe`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/f853dfe46f25c8a05a3eb45f275f38133e6845e2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - The console guard now logs (warn) the error when the `authorize` hook throws, before answering 403. It still fails closed.

- [#358](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/358) [`03f8d04`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/03f8d04ad7ffb1cb2be9232292147d72aaed1a93) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - A control plane stores a tenant's batch in a handful of INSERTs instead of one per entry: the ingest hands every entry of the batch to the store before awaiting any write, so the lucid store's buffered writes put them in one multi-row INSERT. Duplicates inside one batch are still counted once, and a failed write still answers 503 with the stored entries deduped on the retry.

- [`ae8ef1d`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/ae8ef1d5fab0bb04efceafb6477c7b00004cb366) Thanks [@github-actions[bot]](https://github.com/github-actions%5Bbot%5D)! - fix(deps): update dependency @adonis-agora/filter to ^1.0.0-rc ([#371](https://github.com/DavideCarvalho/adonis-agora-telescope/issues/371))

- [#342](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/342) [`00807b6`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/00807b685c7350e102cd0dc5f26b84d00eac66e7) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fleet fixes:
  
  - `restart-loop` now alerts once per looping host, so two hosts looping at the same time page twice, and each one resolves on its own.
  - `entries-dropped` counts all of a new process's drops for as long as its boot is inside the window, instead of resolving on its next heartbeat.
  - `check-down` no longer reads a negative down time when the sender's clock runs ahead.
  - Deploys count draining instances as still running the old version, and a rollout with nothing left running is now marked complete instead of staying at 0/0.

- [#368](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/368) [`432c5b5`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/432c5b5b7f4a3896b54ec22120f69547cedfcf40) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Service-token capabilities accept wildcards everywhere a control plane checks them (HTTP ingest, the queue/Redis transports, relaying, `whoami`, discovery). A `*` segment matches one segment and a trailing `*` matches everything after it, the same rule as the rest of Agora, now exported as `capabilityAllows(granted, required)`. A token holding `*` (previously refused) now ingests and relays for every app; `telescope:ingest:relay:*` and `telescope:ingest:*` relay for every app too. `telescope:ingest:relay` still implies `telescope:ingest`, and `telescope:ingest:relay:<app>` still relays for that app only.

## 1.0.0-rc.41

### Minor Changes

- [`f8d0b3d`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/f8d0b3dad28897a2e21261113a25095c0a4aa969) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Federated console commands are authenticated (security fix). Previously any client that could publish on the app's Redis could replay requests, retry or enqueue jobs, and forge answers.
  
  **Breaking:** an app with `consoleCommands`, and a console with `apps.federated.<app>.commands`, now need a way to authenticate. When none resolves, the web process refuses to boot with a message naming the options (ace commands are never affected). The modes:
  
  - **Together with `@adonis-agora/crypto`: nothing to configure.** When crypto is booted in the app (detected through the `agora.crypto` binding) and no mode is set, commands are sealed with the `console-telescope` key (`aes256-gcm`) of the owning app's crypto partition (`apps.federated.<app>.partition`, default the key). Embedded crypto creates the key at boot; a crypto tenant creates it when its client may, or logs the exact `crypto:keys:create` command to run. A console that is a crypto tenant seals through its crypto server (`crypto:seal:console-*`). Grants: none for the apps (an app opens its own `console-*` keys); a separate crypto app's console needs `crypto:seal:console-*`. `crypto: false` turns it off.
  - **Together with authkit (calls between apps): nothing to configure.** With `authkit.client` configured for calls between apps and no `token` / `verifyTenant`, the console attaches an app-call token to each sealed command and the app verifies it with authkit's app-caller verifier. The token's audience binds it to the app, and its capabilities cap the command. Combines with crypto: there the token is optional (a crypto command without one is accepted; one that is sent must pass and caps the command), as with a control plane's own `verifyTenant`. Only explicit `crypto` + explicit `verifyTenant` makes it mandatory. `token: false` / `verifyTenant: false` turn it off.
  - **Explicit crypto**: `crypto: { cipher, key?, owns? }` on both sides, with any cipher that has `encrypt`/`decrypt` (crypto's, or your own KMS; `owns` recognises its ciphertext format). The default key was renamed from `telescope-console` to `console-telescope`.
  - **Token mode**: `commands.token` + `commands.publicKey` (printed by `node ace telescope:console:key`) on the console, `consoleCommands.verifyTenant` on the app; a classic token's partition must be `consoleCommands.partition` (default the tenant partition, else the app name, else the prefix). On a control plane, `verifyTenant` defaults to the control plane's own, which is safe because ingest tokens carry no console capability. Only an explicit `verifyTenant` (or `false`) turns the fallbacks off. This mode stays available next to crypto whenever a verifier and an `APP_KEY` exist.
  - **Shared secret**: the same `secret` (16+ characters) on both sides.
  
  The console always sends the viewer's capabilities (the `capabilities` its `authorize` returns, a new optional field, kept to the telescope console set; all of `telescope:console:read`, `:queues` and `:replay` when it returns none), and the app refuses a command without them (`403`, `capabilities-required`). Every verb needs its capability, reads included. In token mode the token's capabilities cap them too. Commands older than a minute are refused, replays run once, and forged answers are ignored. `consoleCommands.actions` (replay and queues, both off by default) still gates actions. Refused commands are logged at `warn`, and each side logs the mode it resolved at boot. `telescope:console:write` is an alias of the actions (`queues` and `replay`), and `telescope:console:*` grants everything. The viewer's capabilities (or `access: 'read'`) also restrict this console's own replay and queue actions (`403`, "The viewer lacks …"), and the dashboard disables what the viewer can't do. When `authorize` returns no capabilities, the console keeps full access. The console's `authorize` contract (`console_authorize.ts`) is now the shared Agora one: it adds `capabilities`, `access` and `anyAuthorize`. A malformed `apps` or `tenants` list now allows none instead of being ignored. A lazy-imported authorizer class is remembered per resolved guard. `apps.federated.<app>.commands` is now on by default, like every Agora console's `actions`. Omitted, it is `{}` (prefix `telescope`, the default Redis connection), so an entry that cannot authenticate refuses to boot unless it sets `commands: false`. When several entries omit it, they stay browse-only and the boot log says how to enable each. Local profile arming, extension actions and AI diagnosis need `telescope:console:write`. Every console-capability check goes through the matcher shared by every Agora lib (`console_capabilities.ts`): `telescope:console:write` implies read, `*`, `telescope:*` and `telescope:console:*` allow everything, and a `*` anywhere but a whole last segment grants nothing. authkit counts only when its calls between apps are actually configured (a usable verifier or token source), so a binding without them is a boot error rather than a runtime surprise. The console key is created once with a retry on the first command; a crypto tenant probes it with a dummy decrypt (never `getKey`) and logs one actionable line. A command is checked in this order: verb, capabilities, token, viewer, partition and actions. Boot errors are a `ConsoleAuthConfigError` with the uniform Agora messages, and both the boot logs and the doctor use the uniform mode labels. The app's line ends with `; actions on|off (…)`. The console key appears only as a short id. A timed-out command says the app may have refused it. Garbage on the channel is logged once per reason and never crashes the app. In token mode the app publishes its console public key in authkit's key directory (`publishAppKey`, purpose `console:telescope`), and a console without `commands.publicKey` looks it up there (`appKey`). An explicit `publicKey`, in `x25519:` or JWK form, still wins. Apps need no crypto grant to open their own `console-*` keys, and a key missing on a crypto tenant is now an info line: the crypto server provisions it on the console's first seal. A refused command is logged as `console commands: refused a command (<reason>)`, with uniform reasons. A tenant's discovery long poll now runs only in processes that serve (web, or a `staysAlive` ace command), so `node ace` commands of a tenant app exit, and termination aborts it. A Hub with both crypto and authkit picks the mode per app at the first command: token mode when the app publishes a key in authkit's directory, else crypto. The choice is cached and re-made after 5 minutes or after a failed command. An app with crypto active does not publish its token key. An auto-chosen token that cannot be minted falls back to crypto. In crypto mode, an app-call token that cannot be minted is skipped with one warning instead of failing the command. `APP_KEY` is read from `app.appKey`, then `config/encryption.ts`, then the environment. The boot error mentions authkit. The key check uses crypto's `hasKey` when available, so it adds no audit noise. New `agora:doctor` checks: `telescope.console-commands` reports the mode on each side, and the deep `telescope.console-commands-key` probes the crypto key.
  
  Redaction now matches sensitive key names in any spelling instead of only exact names. `accessToken`, `refreshToken`, `password_confirmation`, `newPassword`, `x-auth-token`, `_csrf`, `sessionId`, `signingKey`, `otp`, `cpf` and similar keys are masked. Identifiers and counts such as `cacheKey`, `publicKey`, `inputTokens` and `authorName` are kept. A new `redact.allow` option keeps a false positive unmasked.

## 1.0.0-rc.40

### Minor Changes

- [#386](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/386) [`05919df`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/05919df4feb01d2d44c9ecdcea7dbfc94ec858a7) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fleet instances carry `createdAt` (first heartbeat) and `updatedAt` (last heartbeat) as ISO 8601 strings (`null` when unknown) in `GET <path>/api/fleet`, `telescope:fleet:list --json` and `telescope_get_fleet`, next to the existing `firstSeenAt` / `lastSeenAt`. An instance now keeps its first-seen time across a control-plane restart or another replica: the Lucid fleet store reads the stored `first_seen_at` once per instance instead of overwriting it with the receiving process's own first sighting. No schema change. Also ships the console update below.

## 1.0.0-rc.39

### Patch Changes

- fix(deps): update dependency @adonis-agora/filter to ^1.0.0-rc ([#371](https://github.com/DavideCarvalho/adonis-agora-telescope/issues/371))

## 1.0.0-rc.38

### Minor Changes

- [#383](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/383) [`7399b27`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7399b272b885d547a4b2ef6325079df75d87bd91) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Federated console: a console can show an app that keeps its entries in its own store. List it under `apps.federated` in `config/telescope_ui.ts` with its `store` (and optionally `commands`). Its entries, traces, Pulse, exceptions, Overview and Architecture are read straight from its store, every read bounded to an index and a page or time window. Actions (request replay, queue retry and enqueue) and live views (queues, schedules, health) are sent to the app over its Redis, where one instance runs each; the app opts in with `consoleCommands` in its `config/telescope.ts`. With no app picked, a trace's waterfall includes the spans federated apps recorded. The App picker tags federated apps and shows a notice while one is picked; `GET /api/apps` lists each app's `mode` and `actions`. `storage.lucid({ readOnly: true })` reads a table without creating or writing it.

## 1.0.0-rc.37

### Minor Changes

- [#379](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/379) [`d46b2c7`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/d46b2c75406c9f12af3f3717d405663271699422) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Architecture page: what each app runs on now includes the AdonisJS first-party packages, with no code to write. Drive disks (S3, R2, GCS, the default local disk; the bucket as label), mail transports (Resend, SES, Mailgun…, an SMTP server by its host), cache stores (Redis or database L2 and bus), the lock, limiter, session and queue store in use, and the Transmit Redis transport are read from their configs, through the connection they use. Telescope's own store and Redis ingest stream show up too. `StackUse` accepts `tech: 'lucid'` (a Lucid connection, the default one without `connection`) and a `redis` use without `connection` means the default Redis connection. New logos: ClickHouse, DuckDB, Anthropic, Gemini, OpenAI, Mercado Pago, Asaas, Pagar.me, Brevo, SparkPost, SendGrid, Postmark, DynamoDB, MQTT, Spaces, Vault, KMS.

## 1.0.0-rc.36

### Minor Changes

- [#376](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/376) [`7bd163d`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7bd163d9aa7e0c0e6e300537e7b49da58a285cc6) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Architecture page shows what each app runs on. Each instance sends its stack in the heartbeat: databases and Redis servers from the `database` and `redis` configs, plus what libs declare with `describeStackUse`. No credentials are sent, and each server is identified by a short hash. The page draws the backends as nodes with their logos (PostgreSQL, Redis, S3, Resend…), linked to the apps that use them, and has an Infrastructure layer toggle. The graph is now full width, follows the console theme, and maps calls made to the control plane's internal hosts back to it.

## 1.0.0-rc.35

### Minor Changes

- [#373](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/373) [`7ad31c8`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7ad31c8c8b26f0765d925215817c48cc94d1f449) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Architecture page: a graph of the apps and what links them.
  - **Apps:** health and instances, from the fleet.
  - **Calls between apps:** count, failures, avg and p95 latency over 1 h, 6 h or 24 h. Outbound HTTP entries now carry `to:<app>` when service discovery knows the origin.
  - **Permissions:** what each app may call on another and what each app accepts, read from authkit-server's app-graph slot when it runs in the same process.
  
  Each link shows as ok, failing, calls without a grant, or granted but unused. New `GET <path>/api/architecture?window=`.

## 1.0.0-rc.34

### Patch Changes

- [#368](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/368) [`432c5b5`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/432c5b5b7f4a3896b54ec22120f69547cedfcf40) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Service-token capabilities accept wildcards everywhere a control plane checks them (HTTP ingest, the queue/Redis transports, relaying, `whoami`, discovery). A `*` segment matches one segment and a trailing `*` matches everything after it, the same rule as the rest of Agora, now exported as `capabilityAllows(granted, required)`. A token holding `*` (previously refused) now ingests and relays for every app; `telescope:ingest:relay:*` and `telescope:ingest:*` relay for every app too. `telescope:ingest:relay` still implies `telescope:ingest`, and `telescope:ingest:relay:<app>` still relays for that app only.

## 1.0.0-rc.33

### Patch Changes

- [#366](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/366) [`31085a1`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/31085a1484f42e067bd2f1807b0352d5fb575b39) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Alerts about an exception now name the app that recorded it (its `app:` tag) instead of the server that evaluated the rule: on a control plane, an exception from a tenant used to be reported as the central server. The exception context carries `app`, the chat/incident integrations' `App` and the console summary use it, and the Slack card adds an `App` field.

## 1.0.0-rc.32

### Minor Changes

- [#365](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/365) [`ab377d0`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/ab377d0ceffd26030fa63b64632038265888c7db) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - "Slowest jobs" shows durable workflow steps, and its empty state tells the truth.
  
  - Pulse has a new `slowWork` list (with the `slowJobs` card): the slowest background work of the window by p95, with max, count and failures, merging queue jobs (`queue` watcher) and `@adonis-agora/durable` steps, each labelled with its source. Durable steps are read from the timed `durable:step.*` diagnostic entries through a new optional store read, `listDurations`, which selects only `family_hash` and `duration_ms` (an index-only scan with the opt-in overview indexes). `slowJobs` is unchanged.
  - The Overview's "Slowest jobs" panel lists both. With nothing to list it says "Not measured" only when neither durable nor the `queue` watcher is on, and then names both ways to turn one on; when durable is reporting it says no workflow step finished in the window.
  - `registerTenantWatchers()`: a control plane can name watchers it runs for its tenants (durable's control-plane watcher adds `durable`), and `/api/meta` counts them on for every app in view.

## 1.0.0-rc.31

### Minor Changes

- [#364](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/364) [`6ec6e36`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/6ec6e36bad7782c6e75903589bbeeeaba5ab2b39) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Traces screen: pages by keyset instead of grouping the whole entries table.
  
  - `GET /api/metrics/traces` no longer runs `GROUP BY trace_id` over every stored entry (twice per page, with the next-page probe). The lucid store walks the entries newest-first on the `created_at` index until it has the page, then reads the page's traces by `trace_id`. On a 4.3M-row table a page reads about 1–4k buffers instead of about 445k (≈3.4 GB), whatever its depth. No new index.
  - The console's `?app=` view gets the same path: a scoped view used to read the newest 50,000 entries with their content twice per page, and could not reach older traces.
  - The next-page cursor carries the last trace shown, so a trace that became active again is not shown twice. Cursors issued before keep working (they page by position), and the response is unchanged.
  - New optional store read `pageTraceIds({ size, cursor?, tagGroups? })`, implemented by the lucid and memory stores and exposed by the store decorators. Custom stores without it keep the old path.

## 1.0.0-rc.30

### Minor Changes

- [#363](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/363) [`ef2956a`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/ef2956abc15ea2822c77c933a6c2862d6b8debe2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Overview on a central server: honest "Not measured" notes, and far fewer rows read.
  
  - Heartbeats carry the watchers each instance runs. On a control plane `/api/meta` `watchers` is the union of what the apps in view report (narrowed by `?app=`), so "N+1 query hotspots" and "Slowest jobs" stop saying "Not measured" when a tenant does record queries or jobs. When an app in view runs an older version that does not report them, `watchers` is left out and the console claims nothing.
  - `/api/metrics/pulse` takes `cards=` to compute only some cards. The Overview asks for the cards it shows and draws its throughput chart from the same response, instead of a second whole-window scan through `/api/metrics/timeseries`.
  - New migration `add_telescope_entries_overview_indexes` (published by `configure`): indexes for the Overview and Pulse reads, built `CONCURRENTLY` on Postgres, plus tighter autovacuum thresholds on the entries table. On a 4.3M-row table a 24-hour Overview read about 0.7 GB of buffers instead of about 9.7 GB (pulse + timeseries). Opt-in: run it once on existing installs.

## 1.0.0-rc.29

### Minor Changes

- [#360](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/360) [`0b6f97a`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/0b6f97a9ee3794de8c23c106f1e2f55f119b445c) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Knobs to record fewer entries on busy apps. Defaults are unchanged (everything is recorded).
  
  - `query.sampleRate` (0..1) keeps the queries of that fraction of traces — a kept request keeps all of its queries, so its timeline and N+1 detection stay complete — and `query.minMs` skips queries faster than the given ms. Queries at/above `slowMs` and failed queries are always recorded.
  - Failed Lucid queries are now tagged `failed` and carry the error message in `content.error`.
  - `cache.hitSampleRate` (0..1, per trace) samples cache hits; misses, writes, deletes and clears are always recorded. `cache.ignoreStores` and `cache.ignoreKeys` (prefixes / RegExps) drop operations on those stores or keys.
  - `ignoreRequestPaths` in `config/telescope.ts` (segment-boundary prefixes / RegExps) keeps the request watcher from recording those paths.

## 1.0.0-rc.28

### Minor Changes

- [#359](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/359) [`7520d16`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7520d16be309fd6199fd6fc180c854c8390de672) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `transports.redis()` costs far fewer Redis commands. The control plane waits for new messages with `XREADGROUP ... BLOCK` (new `blockMs`, default 10 s) on a connection of its own, duplicated from the `ioredis` client (or the one an `@adonisjs/redis` connection wraps), and closes it on shutdown; a message is read as soon as it lands. A `client` that cannot be duplicated, or `blockMs: 0`, polls every `pollIntervalMs` as before. Unacknowledged messages are looked at on start, after an error and every `reclaimIntervalMs` (default 30 s) instead of on every empty read. The messages of one read are acknowledged with a single `XACK` and no longer deleted one by one: what every consumer group is done with is trimmed with `XTRIM MINID ~` every `trimIntervalMs` (default 30 s) when there was any. A tenant on the redis transport sends its buffer every 5 s instead of every second (a full batch still goes at once); `tenant.buffer.flushIntervalMs` overrides it. Transports can now declare `bufferDefaults`.

## 1.0.0-rc.27

### Patch Changes

- [#358](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/358) [`03f8d04`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/03f8d04ad7ffb1cb2be9232292147d72aaed1a93) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - A control plane stores a tenant's batch in a handful of INSERTs instead of one per entry: the ingest hands every entry of the batch to the store before awaiting any write, so the lucid store's buffered writes put them in one multi-row INSERT. Duplicates inside one batch are still counted once, and a failed write still answers 503 with the stored entries deduped on the retry.

## 1.0.0-rc.26

### Minor Changes

- [#357](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/357) [`c311cd8`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/c311cd83335a28a7dbd3f9ef0422c84a7be36d98) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Redis watcher: argument values are redacted by default. Only the command and its key (the first argument) are kept; every other argument is recorded as `[REDACTED]`, arity preserved, and `AUTH` / `HELLO` / `CONFIG` / `ACL` / `MIGRATE` have every argument redacted. A session store's `SET` used to record the whole session (CSRF secret and tokens included). Set `redis.captureValues: true` in `config/telescope_watchers.ts` to record real values again.
  
  Query watcher: `query.ignore` (SQL prefixes or RegExps, matched against the normalized template) and `query.ignoreTables` (the table a statement reads first or writes) drop noisy queries such as a job runner's polling.
  
  Pulse covers its whole window from SQL on the `lucid` store: counts, throughput, the slowest entries and the N+1 groups are aggregated by the database, and request, cache and exception rows are read with only the content fields the cards use. It no longer stops at the newest 50,000 entries (which on a busy server was the last few minutes of the hour). New optional store reads `listSlowest` and `countTraceRepeats`, a `contentFields` hint on `list`, and `tagGroups` on `countByBucket` / `listSlowest` / `countTraceRepeats` (honored when a store sets `honorsTagGroups`), so consoles narrowed to an app or organization keep these fast paths and the throughput chart's. Stores without them scan as before. An N+1 suspect's SQL is now the newest query of the family in its worst trace.
  
  `GET /api/apps` no longer counts tags across the whole table: it reads the newest 1,000 entries of the last hour, adds the fleet's apps on a control plane, and caches the list for 30 seconds per organization scope.

## 1.0.0-rc.25

### Minor Changes

- [#356](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/356) [`9b70510`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/9b705105f3abf3ee78394e6aec0655e660841d1d) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fleet: long-running ace commands show up as instances. A worker (`node ace durable:work`, `queue:work`, any command with `staysAlive`) sends a heartbeat under its command's name as its `role`; web processes report `web`. One-off commands (migrations, `telescope:*`) and tests send nothing. Workers drain on `SIGTERM`/`SIGINT`, run the health checks without mounting probe routes, and send no `fleet.url` (never a discovery target). `fleet.report` now defaults to `['web', 'worker']` (also accepts a command name, or `'console'` for every command) and `fleet.role` overrides the role. The control plane accepts heartbeats with or without a role (older tenants count as `web`). `instances-up` alerts take `role` (default `'web'`, or `'*'`), restart loops are per role, and the Fleet page shows a Role column and a role filter.

## 1.0.0-rc.24

### Minor Changes

- [#355](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/355) [`e121ef5`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/e121ef582d167cf6c666829e73f50cd09e679781) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Diagnostic events about another app, and a server URL found at runtime.
  
  - A diagnostics envelope with `app` (from `@adonis-agora/diagnostics` 1.0.0-rc.6: the tenant app the event is about) records its entry tagged `app:<app>` (when it is a valid app name, `[A-Za-z0-9_.-]{1,64}`), so the console's App picker lists that app. On a tenant the tag reaches the server with `tenant.relay: true`, as any relayed entry.
  - `tenant.url` and `transports.http({ url })` accept a function, such as `controlPlaneUrl({ issuer, resource: 'urn:agora:telescope' })` from `@adonis-agora/authkit-client` (1.0.0-rc.12). It is resolved when the first batch is sent (not at boot), kept, and looked up again (its `refresh()` when it has one) when the server cannot be reached or answers 404, retrying the batch at the new URL. `telescope:server:status`, `agora:doctor` (`telescope.server-reachable`) and service discovery resolve it too. Bad strings and anything that is neither a string nor a function are still refused at boot. `httpUrl()` now returns a promise; `httpServer()` returns the shared resolver.

## 1.0.0-rc.23

### Minor Changes

- [#353](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/353) [`f2bb5af`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/f2bb5af853dad5974fa9d65b996c6bd8f504fc7f) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Relaying entries for other apps. A token with `telescope:ingest:relay` (any app), `telescope:ingest:relay:<app>` (that app only) or `telescope:*` may send entries on behalf of other apps: an entry tagged `app:<name>` is stored as `<name>`'s, tagged `via:<sender>`, with its own `env:` tag (else the sender's environment), under the id `<sender>~<name>:<id>` so two relayers never overwrite each other. An entry without an `app:` tag is the sender's own, as before; an `app:` tag the token may not relay for (or an invalid one) rejects the entry. Without the capability nothing changes: `app:`, `env:` and now `via:` tags a sender sets are replaced from the token. On the app side, `tenant: { relay: true }` tags the app's own entries `app:<partition>` and leaves the `app:` tags its code sets untouched (also in `tenant.local`), so the App picker lists the relayed apps. `whoami` answers `relay` (`'*'` or a list), and `telescope:server:status` / `agora:doctor` report it, warning when `tenant.relay` is on but the token may not relay.

## 1.0.0-rc.22

### Patch Changes

- [#348](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/348) [`f853dfe`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/f853dfe46f25c8a05a3eb45f275f38133e6845e2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - The console guard now logs (warn) the error when the `authorize` hook throws, before answering 403. It still fails closed.

## 1.0.0-rc.21

### Minor Changes

- [#345](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/345) [`b63297d`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/b63297d38ae07e7059913149e7a268ac7e1e1bb9) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Service discovery. `fetch('http://billing/invoices/1')` reaches the app named `billing`: each instance's heartbeat carries its URL (`fleet.url`, default `APP_URL`), the central server keeps the live URL of each app and serves the map to tenants (scoped by their token's environment, answered as soon as it changes), and tenants keep it in memory and in a snapshot file so calls still resolve while the server is down. A static `discovery: { billing: 'http://localhost:3334' }` in `config/telescope.ts` works standalone and overrides the server's map. Only single-label hosts that name a known app are rewritten; any other host (a dot, an IP, `localhost`, or a Docker Compose service such as `http://minio:9000`) goes out untouched. Opt in to `strict` to fail calls to unknown single-label hosts with "app billing is not registered" (`passthrough` lists the exceptions), and to `failFast` to refuse apps with no live instance; `nodeHttp` covers `http.request`. The resolved map is published on `Symbol.for('@adonis-agora/discovery')` (`resolve`, `appOf`, `subscribe`) for other libraries.

## 1.0.0-rc.20

### Minor Changes

- [#344](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/344) [`4467d0b`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/4467d0be2ba302d60a5d34d4bd311adccb3242a8) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Tracing across apps. A new `propagation` block in `config/telescope.ts` makes outgoing `fetch` calls to the listed `targets` carry the W3C `traceparent` / `tracestate` (opt-in `nodeHttp` for `http.request`). Incoming `traceparent` is continued by default, without OpenTelemetry too, and `@adonisjs/queue` jobs carry the trace from dispatch to the worker. When OpenTelemetry runs, telescope leaves propagation to it. Request and job entries now record `spanId` / `parentSpanId`. On the central server, a trace that crossed several apps shows as one waterfall with an app per span, the trace list shows the apps each trace crossed, and a viewer limited to some apps sees only theirs plus "N spans in other apps hidden".

## 1.0.0-rc.19

### Minor Changes

- [#341](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/341) [`74b924f`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/74b924f018c0396c6563f08607ea178a1eb78eff) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Alert integrations: PagerDuty, Opsgenie, Better Stack, incident.io, Grafana OnCall, native Discord, Microsoft Teams, Telegram, Google Chat and email (`@adonisjs/mail`) channels, with incidents that open and resolve with the alert, retries with backoff, and per-rule routing (`severity`, `channels` on rules, `minSeverity` on channels). New `heartbeats` (healthchecks.io, Better Stack, Cronitor, Uptime Kuma, UptimeRobot, any URL) ping only while the app is healthy; `statusPages` keep Atlassian Statuspage, Instatus and Better Stack components in step with the checks; `uptimeEndpoint()` serves the check states to HTTP uptime monitors.

## 1.0.0-rc.18

### Patch Changes

- [#342](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/342) [`00807b6`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/00807b685c7350e102cd0dc5f26b84d00eac66e7) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fleet fixes:
  
  - `restart-loop` now alerts once per looping host, so two hosts looping at the same time page twice, and each one resolves on its own.
  - `entries-dropped` counts all of a new process's drops for as long as its boot is inside the window, instead of resolving on its next heartbeat.
  - `check-down` no longer reads a negative down time when the sender's clock runs ahead.
  - Deploys count draining instances as still running the old version, and a rollout with nothing left running is now marked complete instead of staying at 0/0.

## 1.0.0-rc.17

### Minor Changes

- [#338](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/338) [`3dcaa33`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/3dcaa33b51a6df9c7a8dd2c1d40474da98441832) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Health checks and the fleet.
  
  `checks` in `config/telescope.ts` runs `checks.redis()` (`PING`, a short write so a Redis at `maxmemory` that refuses writes is down, and a warning near `maxmemory`), `checks.lucid()` (`SELECT 1`), `checks.custom(name, run)` and any `@adonisjs/core/health` check. Each result is reused for its `cacheFor` (default 30 s) and concurrent callers share one run. `health: { readiness, liveness }` adds unauthenticated probe routes: readiness answers 503 while a critical check is down or the instance is draining; liveness never runs the checks. The console API serves the checks at `GET <path>/api/health`.
  
  Every instance now sends a heartbeat every 15 s (`fleet` in `config/telescope.ts`, `fleet: false` turns it off): host, version (a git sha from the usual env vars, else the package.json version), boot time, state (`starting`, `ready`, `draining` on shutdown), its checks and, on a tenant, its send buffer. A tenant sends it with its batches over its transport; the control plane names the app from the token. The control plane, or a standalone app for its own replicas, keeps the instances (a `telescope_instances` table next to a Lucid store, in its `schema`, or memory; `configure` publishes the migration) and derives up / starting / draining / gone, deploys with rollout progress, restart loops and failing checks. `GET <path>/api/fleet` serves it to the console, scoped like every other read; `node ace telescope:fleet:list` and the `telescope_get_fleet` MCP tool answer the same.
  
  New alert rules over the fleet, raising and resolving per app: `instances-up` (fewer than `below` up, including none), `restart-loop`, `check-down` (a check down for `for`) and `entries-dropped`.

## 1.0.0-rc.16

### Minor Changes

- [#334](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/334) [`3faac1f`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/3faac1f0eb118d2d3e5e61be0c0820f6b7e451b0) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Central server: choose how a tenant's entries reach the control plane. Set `transport` on both sides with `transports.http({ url, fetch?, timeoutMs? })` (the default, and what `tenant.url` means), `transports.queue(...)` (`@adonisjs/queue`), `transports.bullmq(...)`, `transports.redis(...)` (a Redis stream) or `transports.durable(...)` (a step over a transport from `config/durable.ts`). A driver loads its package only when you choose it.
  
  Every message carries the app's token, and the control plane checks it with `verifyTenant` on each one. App and environment tags come from the token. A message delivered twice is stored once, the ingest size limits apply, and bad messages are dead-lettered instead of retried forever. The tenant keeps its local buffer, retries, flush on shutdown and recording times on every driver.
  
  Only app → server traffic changes: the console, live tail and client errors stay on HTTP. A control plane on a broker keeps its HTTP ingest route, so a fleet can mix HTTP and broker tenants. With `transport` set, `tenant.url` is no longer needed. New doctor check `telescope.transport` (with `--deep`) says whether the broker answers. Standalone apps and HTTP tenants work as before.

## 1.0.0-rc.15

### Minor Changes

- [#332](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/332) [`1f6507b`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/1f6507b53dc0b83e17fb810085819307291b5e32) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Central server inside telescope: `topology: 'standalone' | 'control-plane' | 'tenant'` in `config/telescope.ts`, like durable and flags.
  
  - `topology: 'control-plane'` with a top-level `verifyTenant` (a function, a class instance or `() => import()`; `authkitTenantVerifier({ issuer, resource: 'urn:agora:telescope' })` or `sharedSecretVerifier({ partitions })`) mounts `POST /_telescope/v1/ingest` and `GET /_telescope/v1/whoami`. Entries are tagged `app:`/`env:` from the token, stored as `<app>:<id>` (a batch sent twice is stored once), with size limits under `ingest`.
  - `topology: 'tenant'` with `tenant: { url, partition, token, local?, buffer? }` sends entries in batches from a bounded buffer, with retries and backoff, a fresh token after a 401/403, smaller batches after a 413, the original id and `createdAt`, and a flush at shutdown. `local` keeps a copy in a local store for the app's own console.
  - `standalone` stays the default: an app that sets no `topology` behaves as before.
  - New: `node ace telescope:server:status`; doctor checks `telescope.topology`, `telescope.topology-store`, `telescope.ingest-csrf`, `telescope.server-reachable`; `telescopeCsrfExceptions` for Shield. Docs: Concepts → Central Server.
  
  Replaces `@adonis-agora/telescope-server`: move `config/telescope_server.ts` into `config/telescope.ts` and drop `remoteStore()` (use `tenant.local` for the local copy).

## 1.0.0-rc.14

### Minor Changes

- [#329](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/329) [`6d59004`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/6d59004bbd100cf266b40ab00bf7e8c90e37d081) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - One console for several apps. Entries tagged `app:<id>` (written by a central Telescope server) get an App dimension next to Organization: console `authorize` can return `apps: '*' | string[]` (also `authorizeByToken({ apps })`), and every read honours it: entries, counts, traces, Pulse, exceptions, the live tail, ⌘K search and the MCP tools on `/mcp/agora`. `GET <path>/api/apps` lists the apps a viewer may pick (labels from `telescope_ui.apps.labels`), every API route accepts `?app=<id>` (combined with `?tenant=`), `node ace telescope:apps:list` and `--app` on every `telescope:*` read. The console header gets an App picker next to the Organization one, hidden when no entry carries an app tag, so a standalone app looks and behaves as before. ⌘K search now also honours the viewer's organizations.

- [#329](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/329) [`6d59004`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/6d59004bbd100cf266b40ab00bf7e8c90e37d081) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `RecordInput` accepts an optional `createdAt` (a `Date` or an ISO string) and `id`, for entries recorded on another machine and stored later. The memory, lucid and tiered/parquet stores keep them. Reads, time windows, metrics and prune follow the given time, and the memory store keeps its entries in `createdAt` order. A time more than 5 minutes in the future, or an invalid one, is taken as now, so a sender cannot push its entries ahead of everyone else's. An id must be 1–255 printable characters; recording an id the store already holds stores nothing new. `resolveCreatedAt` and `resolveEntryId` are exported for custom stores. Entries recorded without these fields behave as before.

## 1.0.0-rc.13

### Minor Changes

- [#315](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/315) [`1d28b83`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/1d28b8304b2dfad249b40dd8a1b88fe1d6af3d06) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Every console screen and action is now a `node ace telescope:<noun>:<verb>` command: entries (list, show, export, prune, clear), traces (list, show, waterfall, N+1), overview, Pulse, per-type metrics and timeseries, screens, exceptions (list, AI diagnose), AI usage, retention, request replay, live queues and jobs (show, retry, enqueue), schedules, CPU profiles, organizations, features and extension data/actions. The commands run the console's own handlers, so filters, limits and the `replay`/`queueActions` gates are the console's. `--json` on every command, `--tenant` to narrow to one organization, and `--force` to skip the confirmation of destructive actions (they refuse without a terminal otherwise). See the new CLI page.

## 1.0.0-rc.12

### Minor Changes

- [#311](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/311) [`c99f564`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/c99f5643a5a7813405fceb067d4dd19ef4fc23a4) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Console shell: the Telescope console is rebuilt on the Agora console kit, the shell every `@adonis-agora` console now shares.
  
  - Authkit's look with Telescope's magenta accent: Sora for the UI and JetBrains Mono only for data (the console no longer runs in monospace). Fonts are bundled; nothing loads from Google Fonts.
  - Left sidebar with the console switcher and grouped nav: MONITOR (Overview, Pulse, Exceptions), EXPLORE (Entries, Traces, Screens, AI, Profiles), OPERATIONS (Queues, Schedules), DASHBOARDS (one item per contributed dashboard), WATCHERS (a collapsible list of entry types) and DATA (Exports). A footer shows the signed-in user, the light/dark toggle and sign-out. Below 768px the sidebar becomes a drawer.
  - Topbar with the page title, the organization picker, the retention posture, the live indicator and ⌘K. ⌘K keeps every page, entry-type and dashboard jump the old command palette had, listed above the cross-console search.
  - Light mode follows the kit's tokens. The theme key in `localStorage` is now `agora-telescope-theme`.
  - Every page and data region has its own error boundary with a retry button, shaped skeletons and empty states.
  
  Server: the page's data block gains `viewer` and `signOut`, and `search` is sent whenever a console registry exists. The new `dashboard.viewer(ctx)` option sets the user row; without it the console reads `ctx.auth.user` when the request is already authenticated. The new `dashboard.signOut` option takes a POST action path, `{ href }` or `false`; without it the console uses the sign-out an account console announces on the `agora.consoles` registry (`account.signOut`). A POST sign-out carries the request's CSRF token. `TelescopeUiConfig` gains the `dashboard` block type (`TelescopeDashboardOptions`).

## 1.0.0-rc.11

### Major Changes

- [#314](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/314) [`32ede8c`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/32ede8c71fb842f80ea42c02afd638c7e2cf9a75) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - **Breaking: the standalone `/telescope/mcp` endpoint is removed.** Telescope's MCP tools are served only on the Agora dev endpoint `/mcp/agora` (from `@adonis-agora/agent/mcp_provider`), behind the console's `authorize`. Gone: the `@adonis-agora/telescope/mcp` and `@adonis-agora/telescope/mcp_provider` subpaths, `config/telescope_mcp.ts` and its stub, the **Standalone MCP endpoint** `configure` option, the `telescope.mcp-gate` and `telescope.mcp-csrf` doctor checks (and `checkMcpGate`), and the root exports `TelescopeMcpServer`, `MCP_TOOLS`, `MCP_TOOL_NAMES`, `MCP_UNAUTHORIZED`, `MCP_METHOD_NOT_FOUND`, `MCP_INTERNAL_ERROR` and the `McpToolName`, `McpToolSpec`, `JsonRpcRequest`, `DiagnoseExceptionHook`, `TelescopeMcpConfig`, `ResolvedTelescopeMcpConfig`, `TelescopeMcpServerOptions` types.
  
  **Upgrade:** remove `@adonis-agora/telescope/mcp_provider` from `adonisrc.ts`, delete `config/telescope_mcp.ts`, drop `TELESCOPE_MCP_TOKEN` from `start/env.ts`, and drop `/telescope/mcp` from `csrf.exceptRoutes`. Point MCP clients at `/mcp/agora`; `authorizeByToken` comes from `@adonis-agora/telescope/ui`. See "Migrating to 1.0".

## 1.0.0-rc.10

### Major Changes

- [#308](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/308) [`8bafa12`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/8bafa126080e4b490265c450b29e6650cff16862) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - List endpoints speak the `@adonis-agora/filter` list format.
  
  - `GET <path>/api/entries`: filters are `filter[type]`, `filter[tag]` (one or several), `filter[traceId]` (one or several), `filter[familyHash]`, `filter[createdAt][gt|gte|lt|lte|between]`, plus `search`; `sort` accepts only `-createdAt`; paging is a forward cursor (`after` + `first`, default 50, max 500). The response is `{ data, meta: { nextCursor, prevCursor, hasNext, hasPrev } }`. The flat `type`/`tag`/`traceId` params, `before` (ISO date), `page`, `size` and the old `meta` (`count`, `page`, `size`, `hasMore`, `query`) are gone. An unknown filter field or operator, another sort, a `before` cursor or a malformed cursor answers `400`.
  - `GET <path>/api/metrics/traces`: cursor paging both ways (`after`/`first`, `before`/`last`), `sort=-lastAt` only, no filters; same cursor envelope. `page`/`size` and `meta.hasMore` are gone.
  - `GET <path>/api/profiles`: forward cursor (`after` + `first`, default 100) in the cursor envelope; `limit` is gone.
  - Paged extension tables (`paged: true`): the provider returns the offset envelope `{ data: rows, meta: { total, perPage, currentPage, lastPage, firstPage } }` (`offsetPage` from `@adonis-agora/filter`) instead of `{ rows, total, page, size }`. `PagedTableData` is now `OffsetPage<Record<string, unknown>>`, and `tablePagination` reads it.
  - `buildQuery` is removed from `@adonis-agora/telescope/ui`; `parseEntryListRequest`, `readEntryPage`, `entryFeedPage`, `parseTraceListRequest`, `EntryFilter`, `NoFilter`, `EntryQueryDraft`, `rejectList` and the cursor encoders are exported instead.
  - `@adonis-agora/telescope-ui/client`: `EntriesQuery` is `{ type, tag, traceId, search, after, first }` (no `before`, `page`, `size`); `listEntriesPage` and `tracesPage({ after, before, first })` resolve to `CursorPageResponse<T>`; `traces(first)` and `profiles(first)` take the page size; the `Page<T>` type is removed and `CursorPageResponse`, `CursorPageMeta`, `OffsetPage`, `OffsetPageMeta`, `TracesCursor`, `PagedTablePanelData` are exported. `TablePanelData` no longer carries `total`/`page`/`size`.

## 1.0.0-rc.9

### Major Changes

- [#302](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/302) [`9392873`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/9392873adf4a1eeb4aeaede00427d03b2396734d) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - **Breaking: the standalone `/telescope/mcp` endpoint is opt-in.** `enabled` in `config/telescope_mcp.ts` now defaults to `false`: without `enabled: true` (or with no config file) the MCP provider mounts no route and logs no warning. Telescope's MCP tools are served on the Agora dev endpoint `/mcp/agora` (from `@adonis-agora/agent/mcp_provider`), behind the console's `authorize`, with authkit OAuth sign-in. With `enabled: true` the endpoint behaves as before.
  
  `agora:doctor` follows: `telescope.mcp-gate` and `telescope.mcp-csrf` are skipped while the endpoint is off (the gate's message points to `/mcp/agora`). The `configure` prompt now offers it as "Standalone MCP endpoint", and the published `config/telescope_mcp.ts` sets `enabled: true`. New export `checkMcpGate` from `@adonis-agora/telescope/doctor`.
  
  **Upgrade:** apps that use `/telescope/mcp`: set `enabled: true` in `config/telescope_mcp.ts`, or switch clients to `/mcp/agora`.
  
  ```ts
  export default defineConfig({
    enabled: true,
    authorize: authorizeByToken({ token: env.get('TELESCOPE_MCP_TOKEN') }),
  })
  ```

## 1.0.0-rc.8

### Patch Changes

- [#300](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/300) [`0dac147`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/0dac147e68e6d348667754b82665b10a6077e21c) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `agora:doctor`'s `telescope.otel` check no longer flags `@opentelemetry/sdk-node@0.301.1` (pulled by `@adonisjs/otel` 2) as SDK 2. Experimental `0.Nxx` packages now map to SDK line N (`0.2xx` → SDK 2, `0.3xx` → SDK 3, `0.<100` → SDK 1), matching the stable `N.x` packages they pin, and any two different lines are reported as mixed.

## 1.0.0-rc.7

### Minor Changes

- [#299](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/299) [`e73658f`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/e73658f4393648cfd957f47e2ca3832b53318804) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `storage.lucid({ schema })` puts telescope's tables in a database schema other than the connection's (a Postgres schema, a MySQL database). Every statement names the schema, so it works on any connection without `searchPath`; `autoCreateTable` creates the schema when missing, the migration stub takes the same `schema`, `createTelescopeTable` / `createTableStatements` accept it, SQLite fails at boot when it is set, and `agora:doctor --deep` checks the schema (`telescope.db-schema`). Without `schema` nothing changes.

## 1.0.0-rc.6

### Minor Changes

- [#295](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/295) [`60d460d`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/60d460d9d266f21b6633e4d008fc15edb87b9b46) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Organizations (tenancy). With `tenancy.enabled` in `config/context.ts`, every entry is tagged with the active organization (`tenant:<id>`, one tag per level of a nested tenant, `tenant:*` inside `Context.allTenants()`), and the console, JSON API, live tail, `/telescope/mcp` and the dev MCP tools show each viewer only the organizations its `authorize` grants: its own by default, or `{ allowed: true, tenants: [...] | '*' }`. Counts and groups are computed from those entries only. The console header gains an Organization picker (`?tenant=<id>`), and `authorizeByToken` takes `tenants`. New options: `tenancy: 'inherit' | false | { kinds, tag }` in `config/telescope.ts`; `EntryQuery.anyTags` on every store. Viewers limited to some organizations cannot run actions that reach all of them (CPU capture, queue actions, extension actions, Prometheus).

## 1.0.0-rc.5

### Minor Changes

- [#294](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/294) [`0039900`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/0039900f19a04c9d544900e50dcee212dbdb8c9a) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `node ace agora:doctor` (and `telescope:doctor`): one health check for every installed `@adonis-agora` lib, the same command every lib ships. Telescope adds its checks: `telescope.console-gate`, `telescope.mcp-gate`, `telescope.mcp-csrf`, `telescope.client-errors-csrf`, `telescope.otel` (OpenTelemetry SDK 2 and SDK 3 mixed is an error; two copies of `@opentelemetry/api` warn) and `telescope.retention`. `configure` registers the new `@adonis-agora/telescope/commands` barrel; on an existing app add it to `adonisrc.ts` `commands`. New subpaths: `./commands`, `./doctor`.

## 1.0.0-rc.4

### Minor Changes

- [#292](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/292) [`f20ae67`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/f20ae67169723226b4a05c67e85053690b31786e) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Telescope's MCP tools are served on the Agora dev endpoint (`/mcp/agora`, from `@adonis-agora/agent/mcp_provider`) with no config: `telescope_list_entries` (paged, `{ items, next }`), `telescope_get_entry`, `telescope_get_trace`, `telescope_get_waterfall`, `telescope_get_health` and `telescope_diagnose_exception` (listed only with AI diagnosis), gated by the console's `authorize` from `config/telescope_ui.ts`. `/telescope/mcp` is unchanged. `TelescopeMcpServer` gains `call(name, args)`, `listEntries(args)` and `canDiagnose()`.

## 1.0.0-rc.3

### Minor Changes

- [#291](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/291) [`c5ea417`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/c5ea4174f1cadc3a442067f8177e365db4d9c707) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Libraries can plug their pages into Telescope with no app config: push a `TelescopeExtension` into the `'agora.telescope.extensions'` container binding from your provider's `register()` (create the array when absent). Telescope reads it at boot next to `config.extensions`; a configured extension with the same `name` wins.
  
  Extensions can also declare `actions`: server-side writes a table column triggers on its row (`column.action`), after a confirmation dialog. Every call runs behind the console's `authorize`, needs `{ confirmed: true }`, and is audited (log line + a `diagnostic` entry tagged `event:extension-action`). Console writes now send shield's `X-XSRF-TOKEN` header when the `XSRF-TOKEN` cookie is present.

## 1.0.0-rc.2

### Major Changes

- [#290](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/290) [`671fde5`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/671fde560c2ae7ca8bd54e3c3a07170db576bf77) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Telescope works with `@adonisjs/otel` 2 in both directions, and no longer exports on its own.
  
  **OpenTelemetry spans in the trace view.** Add `telescopeSpanProcessor()` from `@adonis-agora/telescope/otel` to `spanProcessors` in `config/otel.ts`. The spans the app's instrumentation records (pg, outgoing http, DNS, events, `@span()` methods) are stored as `span` entries and show in the trace waterfall next to Telescope's own entries. Where a Telescope watcher already records the same operation with more detail (`request`, `query`, `redis`, `events`, and each `fetch` made through `instrumentFetch`), the OpenTelemetry span is skipped, along with the driver spans under it; with that watcher off, the span comes through instead. Telescope's own storage queries run with tracing suppressed, so they never show up as app spans. Sampling, retention, redaction and the overload guard apply, plus a per-trace cap (`maxSpansPerTrace`, default 200).
  
  ```ts
  // config/otel.ts
  import { defineConfig, destinations } from '@adonisjs/otel'
  import { telescopeSpanProcessor } from '@adonis-agora/telescope/otel'
  
  export default defineConfig({
    spanProcessors: [telescopeSpanProcessor()],
    destinations: { collector: destinations.otlp({ endpoint: 'http://localhost:4318' }) },
  })
  ```
  
  **One trace id.** When an OpenTelemetry SDK is running, every entry recorded inside a span takes that span's trace id, so Telescope entries and the app's spans share one trace.
  
  **Breaking: Telescope's own exporter is removed.** The `otel` block's `enabled`, `endpoint`, `tracesPath`, `logsPath`, `headers`, `serviceName` and `timeoutMs`, and the `otel.metrics` endpoint object, are gone with no alias; boot fails with a pointer to the migration guide while any of them is set. When the app runs `@adonisjs/otel`, Telescope sends its entries (spans for timed entries, log records otherwise) and the AI-usage metrics through the app's global providers, so endpoint and headers live in `config/otel.ts` only. Without `@adonisjs/otel` nothing is sent; everything is still recorded locally.
  
  `otel` now takes `{ entryTypes?, metrics? }` or `false`. `entryTypes` defaults to the types OpenTelemetry does not already trace (`diagnostic`, `exception`, `client_exception`, `job`, `scheduled_task`, `mail`, `cache`, `profile`). Entries other than diagnostics events are now mapped too (`telescope.<type>`, with `exception.*` attributes on exceptions).
  
  **Peers.** `@adonisjs/otel` `^2.0.0` is a new optional peer and `@opentelemetry/api` moves to `^1.10.0`. The `@opentelemetry/sdk-trace`, `sdk-trace-base`, `sdk-logs`, `sdk-metrics`, `resources` and `exporter-*-otlp-http` peers are dropped.
  
  The dashboard lists `span` entries as "OTel span".

## 1.0.0-rc.1

### Major Changes

- [#288](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/288) [`8c71af2`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/8c71af278573efb70730e13805434f527d3cb7af) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - The console has one access option, `telescope_ui.authorize`, shared with every `@adonis-agora` console.
  
  **Breaking: token and HTTP Basic access are removed.** `telescope_ui.credentials` (`{ token, basic }`), the `?token=` query string, the Basic prompt, `defaultAuthorize(...)` and the `UiCredentials` type are gone, so `TELESCOPE_UI_TOKEN` / `TELESCOPE_UI_PASSWORD` are no longer read. For token access use the new helper, which reads only `Authorization: Bearer <token>` (timing-safe) and answers `401` otherwise; an empty or missing token throws when the config loads:
  
  ```ts
  import { authorizeByToken, defineConfig } from '@adonis-agora/telescope/ui'
  
  export default defineConfig({
    authorize: authorizeByToken({ token: env.get('CONSOLE_TOKEN') }),
  })
  ```
  
  **Breaking: the default without `authorize`.** The console is open outside production (`app.inProduction === false`); in production every page and API request gets `403`. In every environment, one warning is logged at boot:
  `[@adonis-agora/telescope] console has no \`authorize\` configured: it is open outside production and denies every request in production. Set \`authorize\` in config/telescope_ui.ts.`
  
  **Breaking: denial bodies.** The API answers `403 { error: 'forbidden' }`, `401 { error: 'unauthenticated' }`, and `401 { error: 'unauthenticated', redirectTo }` for `{ redirectTo }`. Pages keep the access-denied page; a `401` no longer sends a `WWW-Authenticate: Basic` challenge (the `challenge` page-guard option is gone).
  
  `authorize` takes three forms:
  
  - a function, typed with the real `HttpContext`: `authorize: (ctx) => ctx.auth.user?.isAdmin === true`;
  - an authorizer class, built through the container so `@inject()` works: `authorize: ConsoleAccess`;
  - a lazy import of that class: `authorize: () => import('#policies/console_access')` (imported once).
  
  It may return `true`/`false`, `{ allowed, reason? }` or `{ redirectTo: '/login' }` (a page navigation is redirected there with `302`). A thrown error is a `403`. `authorizeByToken`, `ConsoleAuthorize`, `ConsoleAuthorizer`, `ConsoleAuthorizerClass` and `ConsoleAuthorizeResult` are exported from `@adonis-agora/telescope/ui`. `authorizeByRoles(...)` keeps working as it is.
  
  **Breaking: `dashboardAuth` is removed.** The console has no login of its own: the login page, the `<path>/login` / `<path>/logout` routes, the signed session cookie, the `login` hook (and its "dashboardAuth login hook threw" warning) are gone, with no alias. So are the exports `resolveDashboardAuth`, `performLogin`, `readSession`, `decideDashboardAuth`, `enforceDashboardAuth`, `sanitizeReturnTo`, `renderLoginPage`, `signSessionCookie`, `verifySessionCookie`, `readSessionCookie`, `writeSessionCookie`, `clearSessionCookie`, `SESSION_COOKIE_NAME`, the `DashboardAuthOptions` / `ResolvedDashboardAuth` / `DashboardSession` / `LoginHook` types, `PageGuardOptions.loginHref` and the access-denied page's `session-required` reason. `TELESCOPE_DASHBOARD_SECRET` is no longer read. People sign in through the app; `authorize` can return `{ redirectTo: '/login' }`, and `accessDenied.loginHref` points the access-denied page's "Sign in" button at the app's login.
  
  **Breaking: the MCP endpoint uses `authorize`.** `config/telescope_mcp.ts` no longer takes `credentials` (`{ token, basic }`), `?token=` or HTTP Basic, and the `McpCredentials` type is gone. `authorize` takes the same `ConsoleAuthorize` forms as the console; MCP clients use `authorizeByToken({ token: env.get('TELESCOPE_MCP_TOKEN') })`, now also exported from `@adonis-agora/telescope/mcp`. Without `authorize` the endpoint is open outside production and answers `403` in production, with one boot warning in every environment:
  `[@adonis-agora/telescope] console has no \`authorize\` configured: it is open outside production and denies every request in production. Set \`authorize\` in config/telescope_mcp.ts.`
  A denial is a JSON response, `403 { error: 'forbidden' }` or `401 { error: 'unauthenticated' }`, instead of a `200` with a JSON-RPC `-32001` error. `resolveConfig` takes `{ inProduction }` as a second argument.
  
  See the 1.0 migration guide for before/after.
  
  `@adonis-agora/telescope-ui` serves its pages behind the same `authorize`, so the SPA follows the same default and denial handling. When an API call gets a `401`, the SPA follows the `redirectTo` it carries, or reloads the page so the server answers the navigation.

## 1.0.0-rc.0

### Major Changes

- [#281](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/281) [`c280462`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/c280462b8bdde40b9025168a98a53f9aee5e8728) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - 1.0: the 0.x leftovers are removed.
  
  Breaking changes in `@adonis-agora/telescope` (0.27 → 1.0):
  
  - The version line moves from `0.x` to `1.x`. A range such as `^0.27.1` does not match `1.0.0`, so update it to `^1.0.0`.
  - Node.js 24 or newer is required (`engines.node: ">=24"`).
  - `storage.memory({ limit })` is removed. Use `storage.memory({ maxEntries })`, which takes the same number. `MemoryStoreConfig` is now the same type as `InMemoryStoreOptions`.
  - `AiCoverage.legacyAgentLib` is removed from the AI metrics summary (`GET <path>/api/metrics/ai`, `MetricsService.getAi`, `summarizeAiUsage`). It flagged `@adonis-agora/agent` releases older than 0.93.0. `getAi` no longer runs the extra `lib:agent` probe when a window has no `usage.recorded`.
  
  Breaking changes in `@adonis-agora/telescope-ui` (2.x → 3.0):
  
  - The SPA no longer reads `window.__TELESCOPE_DASHBOARD_BASE__`. It takes the API base from the `telescope-dashboard-config` JSON data block the provider injects, or derives `<mount>/api` from the page URL. To point a hand-embedded client at another base, pass `new TelescopeClient({ baseUrl })`. `resolveApiBase(win, doc)` no longer accepts the global on `win`.
  - `AiCoverage.legacyAgentLib` is removed from the `/client` types, and the AI screen's "Not measured" notice for agent releases older than 0.93.0 is gone.
  - The `@adonis-agora/telescope` peer range is now `>=0.11.0 <2.0.0 || >=1.0.0-rc.0 <2.0.0`, so the dashboard installs next to telescope 1.x, release candidates included.
  
  See [Migrating to 1.0](https://davidecarvalho.github.io/agora/docs/telescope/reference/migrating-to-1-0).

## 0.27.1

### Patch Changes

- [#248](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/248) [`d2c1e16`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/d2c1e16c428f079e362e7b006e2ccc8a304c1e91) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `S3Location.delete` now works on MinIO versions that reject `DeleteObjects` with `MissingContentMD5`: it falls back to single deletes and remembers, so the Parquet cold tier can expire and compact there.

- [#248](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/248) [`d2c1e16`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/d2c1e16c428f079e362e7b006e2ccc8a304c1e91) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - The pruner no longer starts a scheduled cycle while the last one is running, which duplicated entries in the cold tier during long moves. `storage.parquet` now keeps a ready-made location that has a field named `s3` or `dir` instead of replacing it.

## 0.27.0

### Minor Changes

- [#236](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/236) [`f916e2c`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/f916e2ca5a219903d1ff7fb79a1dadf3d7c1aeca) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - AI spend and agent run timings are first-class, from `@adonis-agora/agent` 0.93.0's `usage.recorded` and `run.*` events.
  
  - **AI screen** (`#/ai`, backed by `GET <path>/api/metrics/ai`): spend over a window (total, platform and estimated shares, over time, by feature / model / payer), agent runs with a queue / model / tools bar, the slowest and most expensive, a per-step breakdown linking to the run's trace, and the calls that carried no cost. When the app's agent lib predates these events, the screen says so instead of showing $0.
  - **Metrics** `agora_ai_cost_usd`, `agora_ai_tokens`, `agora_ai_audio_seconds`, `agora_ai_requests` (counters) and `agora_agent_run_duration_ms`, `_queue_ms`, `_model_ms`, `_tools_ms`, `agora_agent_tool_duration_ms` (histograms). Low-cardinality attributes only (never actor, run or thread). They are fed straight from the `agora:agent:*` channels, so sampling and retention never change a count.
  - **OTLP metrics**: `otel.metrics: { enabled, endpoint?, path?, headers?, exportIntervalMs? }`. It is opt-in, independent of traces/logs and can use its own endpoint. `@opentelemetry/sdk-metrics` and `@opentelemetry/exporter-metrics-otlp-http` are new optional peers, imported only when it is on.
  - **Prometheus scrape**: `prometheus: { enabled: true }` serves `GET <path>/metrics` behind the same guard as the JSON API. It is off by default.
  - **Grafana**: an importable dashboard ships at `grafana/agora-ai-dashboard.json`.
  - **Fix**: client-paged dashboard tables (Screens, Exceptions) rendered every row; they page again.

## 0.26.2

### Patch Changes

- [#230](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/230) [`311b22c`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/311b22c19f0b4701881cdd0ba0e5f47ad0013132) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fix a permanently broken store after concurrent boots, fold repeated record failures into one line per minute, and stop importing `@anthropic-ai/sdk` at boot.
  
  - `LucidTelescopeStore` (`autoCreateTable`): when several processes boot against a fresh Postgres at once, `CREATE TABLE IF NOT EXISTS "telescope_schema_meta"` can fail with `duplicate key value violates unique constraint "pg_type_typname_nsp_index"`. The rejected init was cached for the life of the process, so every later entry failed. Concurrent-DDL errors are now retried (they become the no-op `IF NOT EXISTS` meant), a concurrent marker insert is tolerated, and any failed init is retried after 5s instead of being cached forever.
  - Record-failure logs (`RedisWatcher`/`LucidQueryWatcher`/… `failed to record telescope entry`, `TelescopeMiddleware`, `DiagnosticsWatcher`, client errors) print the first occurrence of each distinct failure at once, then one line per minute with how many identical failures it stood for, instead of one synchronous stderr line per entry (~145k lines per pod in a multi-pod load test).
  - The AI diagnoser builds its Anthropic client lazily: the optional `@anthropic-ai/sdk` peer is imported on the first diagnosis, not when the provider boots.

## 0.26.1

### Patch Changes

- [#229](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/229) [`0ba2c6e`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/0ba2c6e04bc595f98f7e85fd6331dd052e0369b9) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Cheaper recording on the hot path:
  
  - The in-memory store appends and evicts in O(1) amortized time instead of `unshift` + `pop`, which moved every retained entry on each write (≈73 µs → ≈2 µs per record at `maxEntries: 100000`).
  - Query family hashes are memoized per SQL string (bounded at 2,000 statements up to 4 KiB each), so each recorded query skips three regex passes (≈1.9 µs → ≈0.08 µs).
  - Redaction builds dotted key paths only when `redact.paths` is configured, roughly halving the walk cost for a typical request entry.
  - The middleware's dashboard-path check no longer allocates a split array per request.

## 0.26.0

### Minor Changes

- [#228](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/228) [`0398e27`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/0398e27eea73153ff5fd6e2406de21568fb06b87) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Dashboard gate: a custom `authorize` hook returning a bare `false` is now a `403`, not a guessed `401`.
  
  The guard used to turn a bare `false` (or `{ allowed: false }` with no `reason`) into `401 — Sign in required` whenever the request carried no `Authorization` header / `?token`. That heuristic was built for the built-in `credentials: { token, basic }` gate, but it also fired for custom hooks that authenticate via a session cookie (e.g. `@adonis-agora/authz`'s `authorizeByRoles`), so a signed-in user without the right role was told to sign in instead of getting `403`.
  
  Telescope now follows the same dashboard-gate contract as every `@adonis-agora` console:
  
  - `true` / `{ allowed: true }` → proceed.
  - `{ allowed: false, reason: 'unauthenticated' }` → `401`; `reason: 'forbidden'` → `403`.
  - bare `false` / `{ allowed: false }` without a `reason` → `403` (fail closed); a throwing hook → `403`.
  - a redirect (or body) the hook already wrote still wins; pages get the access-denied HTML, the API gets JSON.
  
  The built-in gate (no custom `authorize`, or `authorize: defaultAuthorize(...)`, in both `telescope_ui` and `telescope_mcp` configs) keeps its behavior: `401` + `WWW-Authenticate` when no credential was presented, `403` when one was presented but rejected. The exported `defaultAuthorize()` still returns a plain `boolean`.
  
  **Migration:** if your custom hook relied on the `401` for anonymous visitors, return `{ allowed: false, reason: 'unauthenticated' }` for that case.

## 0.25.0

### Minor Changes

- [#227](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/227) [`192cd5c`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/192cd5c560be41bb85d9e5d8d113b938db5ee61d) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Support OpenTelemetry JS 3 and `@anthropic-ai/sdk` 1.x, alongside the versions already supported.
  
  - Peer ranges: `@opentelemetry/resources` `^2.0.0 || ^3.0.0`, `@opentelemetry/sdk-logs`
    `>=0.220.0 <1.0.0 || ^3.0.0`, `@anthropic-ai/sdk` `>=0.32.0 <2.0.0`. The `0.300.x` OTLP
    exporters and `@opentelemetry/api` 1.10 were already in range.
  - New optional peer `@opentelemetry/sdk-trace` (`^2.9.0 || ^3.0.0`). OTel JS 3 has no
    `@opentelemetry/sdk-trace-base`: it was deprecated in favour of `sdk-trace`, which renames
    `BasicTracerProvider` to `TracerProvider` and takes `new BatchSpanProcessor({ exporter })`. OTel
    export loads `sdk-trace` when it is installed and falls back to `sdk-trace-base` 2.x otherwise,
    so a host that has only `sdk-trace-base` keeps exporting without changing its dependencies.
  - `@opentelemetry/sdk-logs` 0.200–0.219 is no longer in the peer range. Those versions take
    `new BatchLogRecordProcessor(exporter)` while telescope passes `{ exporter }`, so on them no log
    record was ever exported.

## 0.24.0

### Minor Changes

- [#225](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/225) [`6f999b3`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/6f999b3ca702e0a129a392df8f0b76ae2a76ab31) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Faster recording and dashboard reads on the `lucid` store, and a fix for an endless write loop.
  
  - The `lucid` store batches writes: every entry recorded in one tick of the event loop goes out
    in one multi-row INSERT (split under each dialect's bind limit). The buffer is bounded at
    10,000 waiting entries; past that new entries are dropped and counted on `droppedCount`.
    `record()` still resolves once its entry is written.
  - The request middleware no longer waits for its entry to be written before the response is
    sent. Recording failures are now reported on `console.error` instead of swallowed.
  - The store's own queries are no longer recorded by the query watcher. With the store on the
    app's connection and `debug: true`, each INSERT was recorded as a query entry, whose INSERT was
    recorded in turn, forever.
  - The redaction, sampling, streaming and OTel store decorators expose the optional fast paths
    (`listTraceIds`, `countByBucket`, and the new `countFamilies` / `countTags`) when the store
    they wrap has them, so the throughput chart and traces screen stop falling back to a full scan.
  - Pulse and per-type stats scan their window without `content` (new `EntryQuery.omitContent`
    hint) and read content only for the rows they display. `/api/stats` counts families with
    `GROUP BY` and tags from the `tags` column alone. The throughput chart is grouped in SQL.
  - New composite indexes `(type, created_at, sequence)` and `(family_hash, created_at)` replace
    the single-column `type` and `family_hash` ones in the migration stub; `autoCreateTable` adds
    them on the next boot. Apps that ran the migration should add them with their own migration
    (see the storages docs).
  - `prune` deletes oldest-first in bounded batches, so a backlog larger than the database's bind
    limit no longer makes every prune fail; the tiered store moves entries to cold by time instead
    of by offset.
  - Watchers build an entry only once it will be recorded (not while paused), and the query
    watcher templates SQL into its `familyHash` only for entries that survive sampling.
  - Redaction remembers which keys are masked instead of lowercasing every key of every entry, and
    never reads the value of a key it masks.
  - Latency percentiles no longer throw `RangeError` on windows with more than ~120k durations.
  - The `lucid` store works on MySQL without `ANSI_QUOTES`. The `tag` and `search` filters quoted
    their columns with double quotes, which MySQL reads as string literals, so they matched nothing;
    they now use identifier bindings, and LIKE patterns escape with `!` instead of a backslash.
    `autoCreateTable` / `createTelescopeTable` issue backtick-quoted DDL and plain `CREATE INDEX` on
    MySQL (an index that already exists is skipped); `createTableStatements` takes the Lucid dialect
    name as an optional second argument.

## 0.23.0

### Minor Changes

- [#199](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/199) [`5fd17c2`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/5fd17c2a51043151155f1a6b46507183c0c41bce) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Add a tiered store: `storage.tiered({ hot, cold: storage.parquet({ location, engine }), hotFor })` keeps a hot driver (usually `storage.lucid()`) minutes deep and, on each prune cycle, moves older entries to hourly Parquet files in a directory or on S3 (through the host's own `S3Client`), deleting them from the hot tier only after the files are written. Reads route hot-then-cold and merge newest-first without duplicates, so `{ page, size }` pages across the tier boundary. The cold tier is read with pure-JS hyparquet by default, or DuckDB (`engine: 'duckdb'`, optional peer `@duckdb/node-api`), which is started with extension auto-load off and external access limited to its data directory, so it never loads `httpfs`/`aws`. New optional peers: `hyparquet`, `hyparquet-writer`, `hyparquet-compressors`, `@duckdb/node-api`, `@aws-sdk/client-s3`. See the new "Scaling storage" docs page.

### Patch Changes

- [#199](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/199) [`5fd17c2`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/5fd17c2a51043151155f1a6b46507183c0c41bce) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - The Parquet cold tier no longer leaves unhandled promise rejections behind when a file is deleted while it is being read (retention or compaction racing a dashboard read). hyparquet prefetches several byte ranges per file on filtered reads and awaits only the first that fails; the rest used to reject unhandled, which crashes a Node process running with the default `--unhandled-rejections=throw`.

## 0.22.0

### Minor Changes

- [#184](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/184) [`01f7971`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/01f7971a23fe5f3ab0822e4377c89acb65cf10c2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Drop Node.js 20 and 22: `engines.node` is now `>=24`. Node 20 reached end-of-life on 2026-04-30, and AdonisJS 7, which these packages require as a peer, needs Node 24 or later (`@adonisjs/core` declares `engines.node >=24.0.0`). The supported lines are the ones Node still maintains that AdonisJS 7 accepts: 24 and 26, both tested in CI.

## 0.21.1

### Patch Changes

- [`dce73c7`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/dce73c7475723ec9cedff9b0c35ac88396bc2a45) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Point the `DiagnosticEvent.durationMs` doc link at the OTel mapper's real path
  
  The JSDoc on `DiagnosticEvent.durationMs` linked the OTel bridge as
  `{@link ../otel/mapper.js}`. `diagnostics_registry.ts` sits in `packages/core/src/`,
  so that path resolves to `packages/core/otel/mapper.js`, which does not exist — the
  mapper is `packages/core/src/otel/mapper.ts`, one level down, not up. Now `./otel/mapper.js`.

## 0.21.0

### Minor Changes

- [#88](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/88) [`4e22b5d`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/4e22b5d7add3869e1314d60f5b90602900780fef) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - **Breaking:** every paginated surface now speaks the ecosystem's `{ page, size }` pagination
  pair — `limit` is gone from the query/wire shapes, and the store's 0-based `offset` is gone with
  it (the offset is derived as `(page - 1) * size`)
  
  Telescope was paginating two different ways at once: the **store** took `{ limit, offset }`
  (0-based skip) while the **HTTP API** took `?limit=&page=` (1-based) and converted between them
  in the middle. Neither matched [`@adonis-agora/filter`](https://github.com/DavideCarvalho/adonis-agora-filter),
  whose `FilterInput` is `{ page (1-based), size }`. Every `@adonis-agora/*` library is being moved
  onto that one shape so a page of runs, a page of entries and a page of filtered rows are all
  requested identically. The shape is matched **structurally** — `@adonis-agora/filter` is
  deliberately NOT a dependency of this package.
  
  Defaults and caps are unchanged: `size` still defaults to `50` and is still capped at `500` on
  `GET /api/entries`; `page` defaults to `1`.
  
  ### Migration
  
  ```diff
    // 1. Store / service queries (@adonis-agora/telescope)
  - await telescope.list({ type: 'request', limit: 25 })            // first page
  - await telescope.list({ type: 'request', limit: 25, offset: 25 })// second page
  + await telescope.list({ type: 'request', size: 25 })             // first page
  + await telescope.list({ type: 'request', size: 25, page: 2 })    // second page
  
    // 2. HTTP API
  - GET /telescope/api/entries?type=exception&limit=20&page=2
  + GET /telescope/api/entries?type=exception&size=20&page=2
  - GET /telescope/api/metrics/traces?limit=25&page=2
  + GET /telescope/api/metrics/traces?size=25&page=2
  
    // 3. Browser client (@adonis-agora/telescope-ui/client)
  - new TelescopeClient({ limit: 100 })
  + new TelescopeClient({ size: 100 })
  - await client.listEntries({ type: 'exception', limit: 20 })
  + await client.listEntries({ type: 'exception', size: 20 })
    await client.traces(25)         // arg is now the page size, same call shape
    await client.tracesPage(25, 2)  // (size, page), same call shape
  
    // 4. Custom TelescopeStore implementations
    async list(query: EntryQuery = {}) {
  -   if (query.limit !== undefined) cursor = cursor.limit(query.limit)
  -   if (query.offset !== undefined) cursor = cursor.skip(query.offset)
  +   if (query.size !== undefined) {
  +     cursor = cursor.skip((Math.max(1, query.page ?? 1) - 1) * query.size).limit(query.size)
  +   }
    }
    // ...same for the optional `listTraceIds(query)`: `{ limit, offset }` → `{ size, page }`.
  
    // 5. Extension paged-table providers (`{ kind: 'table', paged: true }`)
    async resolve(query) {
      const page = Math.max(1, Number(query?.page ?? 1))
  -   const limit = Math.max(1, Number(query?.limit ?? 25))
  -   return { rows, total, page, limit }
  +   const size = Math.max(1, Number(query?.size ?? 25))
  +   return { rows, total, page, size }
    }
  ```
  
  Also renamed alongside the above: `EntryQuery.limit/offset` → `page/size`, `TraceIdQuery.limit/
  offset` → `size/page`, `MetricsService.getTraces(limit, offset)` → `getTraces(size, page)` (page
  is 1-based), `PagedTableData.limit`/`TablePagination.limit` → `.size`, and the list endpoint's
  `meta.limit` → `meta.size`.
  
  `MetricsService.getTracesPage(size, page)` is new and additive: it returns
  `{ rows, hasMore }` for a Prev/Next pager. With the offset derived from `(page - 1) * size`, the
  old "ask for one extra row" trick would have shifted the offset too, so `hasMore` is now a
  one-row probe at the next page's offset — and it is skipped entirely for a short page.
  
  **Not renamed**, because they cap a result set rather than page it: `storage.memory({ limit })`
  (ring-buffer capacity), `?limit=` on `/api/stats`, `/api/metrics/screens` and `/api/profiles`,
  the `topN` panel's `limit`, and the MCP `list_entries` tool's `limit` argument.

## 0.20.0

### Minor Changes

- [#85](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/85) [`810e7ca`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/810e7cad2a30ae55cde4a985e84201be33f55bfe) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Dashboard `authorize` hook can now return a richer `{ allowed, reason }` decision to get an
  exact `401` vs `403`, instead of always falling back to the guard's request-shape heuristic
  
  The guard's `401`-vs-`403` heuristic ("did this request present an `Authorization` header or
  `?token=`?") was built for this library's own `credentials: { token, basic }` gate. A host
  `authorize` hook authenticating some OTHER way — most commonly a session cookie, e.g.
  `@adonis-agora/authz`'s `authorizeByRoles` — is invisible to that heuristic, so BOTH a
  genuinely-anonymous request and an authenticated-but-wrong-role request came back `401`, when
  the latter should be `403`.
  
  `authorize` may now return `{ allowed: boolean, reason?: 'unauthenticated' | 'forbidden' }`
  instead of a bare `boolean`. An explicit `reason` bypasses the request-shape heuristic outright
  (`'unauthenticated'` → `401`, `'forbidden'` → `403`); omitting it falls back to the same
  heuristic a bare `false` always has. Fully backward compatible — every existing
  `(ctx) => boolean` hook keeps behaving byte-for-byte the same.
  
  See the "Bare `boolean` vs the enriched `{ allowed, reason }` return" section of
  [Dashboard auth](/docs/telescope/dashboard/auth) for the full `authorizeByRoles` composition
  example.

## 0.19.0

### Minor Changes

- [#68](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/68) [`f853b76`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/f853b76aad555676455aaf98c275dd53a28f93d5) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Exportar para Grafana o que o Telescope já captura, sem código novo em nenhuma lib
  
  O pedido era: "seria incrível se todo lib do ecossistema já saísse com OTel export
  pronto para Grafana, sem ninguém precisar fazer nada." A resposta não é instrumentar
  lib por lib — é notar que o watcher genérico de diagnostics já captura TODO
  `agora:<lib>:<event>` que qualquer lib emite, e transformar o que ele já grava em
  spans/logs OTLP é um problema resolvido uma vez só, aqui, e não N vezes.
  
  `config/telescope.ts` ganha um bloco `otel` (`enabled`, `endpoint`, `headers`,
  `serviceName`, `entryTypes`, `timeoutMs`), desligado por padrão. Ligado, cada entry
  `diagnostic` já persistida (redigida, pós-sampling) vira ou um SPAN — quando carrega
  uma duração (`durationMs` no envelope, ou dentro de `payload.durationMs`, a
  convenção que a ponte de diagnostics do `@adonis-agora/durable` já usa) — ou um LOG,
  quando é um evento pontual. Correlação de trace usa o `traceId` que
  `@adonis-agora/context` já resolve (inclusive de um `traceparent` W3C de entrada).
  
  O decorator de export entra na MESMA cadeia de redação/sampling/streaming que já
  existe: chama o store interno primeiro e exporta a partir da entry JÁ redigida e
  JÁ pós-decisão-de-sampling — nunca do input cru. Não existe uma taxa de sampling
  separada para OTel de propósito: uma entry descartada do armazenamento local quase
  sempre deveria ser descartada do export também. O guard de sobrecarga também é
  respeitado: pausado, nenhum trabalho de export novo começa.
  
  Os seis pacotes `@opentelemetry/*` (api, sdk-trace-base, sdk-logs,
  exporter-trace-otlp-http, exporter-logs-otlp-http, resources) são peers OPCIONAIS,
  importados dinamicamente só quando `otel.enabled` é `true` — ninguém que não ligar
  o recurso precisa instalá-los, e nenhum bundle carrega o SDK OTel à toa. Um
  `@adonis-agora/telescope/otel` novo expõe só a função pura de mapeamento
  (`mapEntryToOtel`), sem nenhum pacote OTel — testável e reutilizável isoladamente.
  
  Métricas ficam de fora desta primeira versão (documentado como trabalho futuro): o
  mapeamento de span/log é razoável para qualquer evento, mas transformar payloads
  heterogêneos em contadores/histogramas exige saber a semântica de cada um, o que
  pede uma convenção própria (`payload.metric`?) em vez de adivinhação. A ponte
  bespoke do `@adonis-agora/durable` (`otel/durable-otel.ts`) também é uma candidata a
  simplificação futura, já que os eventos que ela consome hoje passam pela MESMA
  ponte de diagnostics que este recurso genérico já lê — fora de escopo aqui, só
  sinalizado.

## 0.18.0

### Minor Changes

- [#66](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/66) [`a95bef1`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/a95bef1699d028860815d302eec81e444dce3af9) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Live Schedules agora mostra o POOL que serve cada agenda
  
  `ScheduleRegistration` ganhou `pool?: string | null`, e ele atravessa toda a cadeia até a
  tela: `toRegisteredSchedule` → `RegisteredSchedule.pool` → `LiveScheduledTask.pool` → uma
  coluna **Pool** na tabela de Live Schedules (`—` quando a agenda não é pinada).
  
  O caso que motivou isso é o `@adonis-agora/durable`: uma `static schedule` descoberta por
  TODOS os `durable:work` que carregam o workflow nasce no namespace do pool que ganha a
  corrida do tick. Quando um dos pools não tem a capacidade exigida pelos steps (ex.: o
  worker de chat, sem Chrome), ele pode criar um run que ninguém a serviço — a janela morre
  em `RemoteStepTimeout` ou erro de binário ausente, e o console não tinha como mostrar
  "esta agenda pertence ao pool X". O durable preenche `pool` a partir do `namespace` pinado
  da agenda, então a tela passa a revelar, numa linha, para qual pool aquela agenda manda
  seus runs.
  
  Campo aditivo e opcional: quem chama `registerSchedule(...)` sem `pool` (todos os callsites
  existentes) normaliza para `null` e renderiza `—`, sem quebrar quem já registrava agendas.

## 0.17.0

### Minor Changes

- [#64](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/64) [`3a9f494`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/3a9f4942b29bf8a242144800bc277d5e23a7ddcc) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Um escopo de origem, e o direito de não gravar um batimento
  
  O `BatchOrigin` declarava `queue`, `schedule` e `cli` desde sempre, e ninguém nunca os
  escrevia: só o request watcher passava um `origin`, então tudo que um processo de fundo
  gravava caía no default `manual`. A consequência é que o painel não sabia distinguir
  "isto veio de uma request" de "isto veio de um tick do scheduler".
  
  Agora existe um escopo ambiente (`runWithOrigin`), publicado no slot global
  `Symbol.for('@agora/telescope:origin-scope')` — o mesmo padrão que o
  `@adonis-agora/context` usa com o accessor dele, e pelo mesmo motivo: uma lib irmã
  (`@adonis-agora/durable`) precisa poder rotular o próprio trabalho sem passar a depender
  de uma ferramenta de observabilidade só para ser legível dentro dela.
  
  Junto vem a distinção que importa de verdade: `runAsHeartbeat` marca uma leitura como
  SONDA de vivacidade — o laço perguntando ao store "tem trabalho?". O `safeRecord`
  descarta essas, a menos que o host ligue `recordHeartbeat: true`.
  
  A medida que motivou isso: numa janela de 12h em produção, as quatro sondas do worker do
  durable (um tick por segundo) eram 182.868 das 320.754 entries — **57% de tudo**, contra
  6.363 queries do app inteiro. Uma ferramenta de depuração em que 57% das linhas são o
  sistema respirando deixou de ser uma ferramenta de depuração.
  
  O limite é estreito de propósito: a sonda é descartada, o trabalho que ela encontra não.
  Lease, checkpoint e resultado da run continuam gravados — é exatamente isso que alguém
  abre o console para ver quando um workflow trava.

### Patch Changes

- [#63](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/63) [`99621d3`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/99621d3589e24b72faf84b2f64ace3f69e4bb079) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - O watcher de queue assinava um canal que ninguém publica — `type=job` ficava em ZERO
  
  O `@boringnode/queue` (engine por trás do `@adonisjs/queue`) publica a execução de cada job num `diagnostics_channel.tracingChannel('boringqueue.job.execute')`. O watcher assinava `boringqueue.job.execute:asyncEnd`.
  
  Falta o prefixo. O Node nomeia os sub-canais de um tracing channel como `tracing:<name>:<evento>` — o nome real é `tracing:boringqueue.job.execute:asyncEnd`. Assinar o outro cria um canal NOVO, que ninguém publica, e o watcher fica surdo em silêncio.
  
  Em produção isso aparecia como `type=job` em zero com o worker executando jobs normalmente — indistinguível de um sistema sem jobs, que é o pior formato de falha possível para uma ferramenta de observabilidade.
  
  O nome agora é DERIVADO do `tracingChannel` do Node, em vez de montado à mão. A diferença não é estética: o nome passa a vir do Node, e não de uma suposição sobre o Node.
  
  **O teste cometia o mesmo erro.** Ele publicava no mesmo nome montado à mão que o watcher assinava, então passava com o watcher surdo — um teste que reproduz a suposição do código não testa a suposição. Agora ele publica pelo `tracingChannel`, como o engine faz, e há um caso que passa por `tracePromise` (o caminho literal do worker) sem saber o nome de sub-canal nenhum. Contra o código antigo, esses testes falham.

## 0.16.0

### Minor Changes

- [#61](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/61) [`cbaf6d9`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/cbaf6d9284fceef2a798013b9e87a425d00f514a) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Dois consertos no watcher de logs, os dois descobertos em produção.
  
  **A mensagem gravada era o template, não o texto.** `extractLog` guardava a string de
  formato e descartava os valores, então um log real virava `creating query client in %s
  mode` — o `%s` nunca preenchido e o `dual` jogado fora. Uma mensagem de log virada em
  template é a única forma em que ela não serve para nada. Agora as mensagens são
  interpoladas como o pino faz (`%s`, `%d`/`%i`, `%o`/`%O`/`%j`, `%%`). Um placeholder sem
  argumento fica **como está**: o template é uma mensagem pior, mas um valor inventado é uma
  mensagem falsa.
  
  **O watcher gravava o que o app tinha configurado para não logar.** O tee vê a chamada
  mesmo quando o gate de nível do próprio logger a descarta. Em produção isso era o
  `logger.trace()` de dentro do Lucid chegando a **243 entries/minuto** sob `LOG_LEVEL=info`
  — linhas que não foram escritas em lugar nenhum. Agora o watcher respeita o
  `isLevelEnabled` do logger; `captureBelowLoggerLevel: true` volta ao comportamento antigo
  para quem quiser o console como um gravador mais fundo que o stdout.

## 0.15.1

### Patch Changes

- [#56](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/56) [`44658cf`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/44658cf0783312fef057d8ee6abb46c712e4744e) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - O waterfall desenhava a request **depois** dos comandos que ela mesma emitiu.
  
  Um trace real vinha assim: quatro spans de `redis` de 1–3ms, depois
  `POST /api/webhooks/google-drive/writing` de 31ms, depois mais um `redis`. A request
  aparecia por último e nunca continha os comandos que fez.
  
  A causa não era ordenação. O waterfall tratava `createdAt` como o **início** do span,
  mas toda entry do telescope é gravada na **conclusão** — a request num `finally`, o
  redis no `.then` do comando, a query no `db:query` depois de executar. Então `createdAt`
  é o **fim**, e cada span era deslocado para a direita pela própria duração: os de 1ms mal
  se moviam, o de 31ms pulava para depois deles.
  
  O desenho era plausível e a ordem, impossível — que é o pior tipo de gráfico errado.

## 0.15.0

### Minor Changes

- [#54](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/54) [`e64e5a6`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/e64e5a633e1939fec630d0209d9e4e12728e78f2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - O console para de se medir, os painéis param de afirmar saúde que não mediram, e o
  Overview vira página de containers.
  
  **O console não se mede.** A lista "Slowest" em produção vinha com duas rotas do próprio
  telescope no top 5 (`/telescope/api/metrics/timeseries` 3.00s, `/telescope/api/metrics/pulse`
  2.90s). Os endpoints de agregação estão entre os mais lentos que o processo serve — é
  literalmente o trabalho deles — e abrir o Overview gravava mais duas requests lentas no
  ranking e no p99 **do app**. O middleware agora pula o prefixo do dashboard;
  `recordOwnRequests: true` traz o comportamento antigo. O casamento de prefixo é consciente
  de fronteira, para não engolir uma rota `/telescopes` do app.
  
  **Painel que não está medindo para de dizer que está tudo bem.** "No N+1 loops detected." e
  "o watcher `query` está desligado" são afirmações opostas, e o console fazia a primeira
  quando a segunda era verdade — relatando a própria cegueira na voz de boa notícia. O
  `/meta` agora carrega os watchers que estão rodando, e o painel diz qual falta e onde
  ligar. O hook é de três valores: um servidor que não informa não vira uma segunda
  afirmação errada.
  
  **Throughput para de carregar as entries.** O gráfico precisa de `createdAt` e `type`, mas
  só havia `list()`, que faz `select('*')` — sessenta barras custavam cada entry da janela
  com seu blob de `content`. Novo `countByBucket` (opcional) no contrato de store.
  
  **Overview vira página de containers.** Cada painel busca o próprio dado e tem o próprio
  loading e erro, em vez de um `AsyncBlock` sobre o `pulse` travando a grade inteira. Entra
  `@tanstack/react-query` — o que os outros dashboards do ecossistema já usam — porque sem
  dedup dividir a página em containers multiplicaria as requests em vez de paralelizar.
  
  **Os tiles do Overview navegam.** `Slow routes: 4` dizia o problema e escondia a evidência.

## 0.14.0

### Minor Changes

- [#52](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/52) [`1deda85`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/1deda8525ad3b52f652210d268f09f53c66963de) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Performance da lista de traces, paginação server-side, e a tela de Screens.
  
  **Traces deixa de varrer a tabela.** `getTraces` chamava `collect({})` — sem janela,
  sem filtro — carregava até `scanCap` (50.000) entries com o JSON de `content` inteiro,
  agrupava por `traceId` em memória e devolvia 50. Pior que lento: numa tabela dominada
  pelo watcher mais tagarela, o orçamento de 50k acabava antes de chegar nos traces
  interessantes, então a tela era lenta E incompleta. Agora o store escolhe a página de
  trace ids primeiro (`GROUP BY trace_id ORDER BY MAX(created_at)`, indexável) e só então
  buscamos as entries desses traces. `TelescopeStore.listTraceIds` é **opcional**: store de
  terceiro que não implemente cai no caminho antigo, correto e mais lento.
  
  **Filtros no watcher de redis.** Ele gravava TODO comando. Em produção isso deu 211
  entries/minuto (495k linhas, 93% da tabela), quase tudo bookkeeping do próprio
  `@adonisjs/limiter`. Novos `redis.ignoreCommands` / `ignoreKeys` / `ignoreConnections` /
  `sampleRate`. Nada é filtrado por default — o que é ruído é decisão do app — mas o novo
  `floodWarnPerMinute` (600) avisa uma vez nomeando o comando e o prefixo de chave mais
  barulhentos, já no formato de colar na config.
  
  **Aviso quando o watcher de `query` está mudo.** O Lucid só emite `db:query` numa conexão
  com `debug` ligado, e a forma comum é `debug: app.inDev` — o watcher funciona em
  desenvolvimento e grava nada em produção, em silêncio. O boot agora diz isso.
  
  **Screens.** O request watcher classifica cada request em `page` / `api` / `asset`
  (`content.kind` + tag `kind:*`), e o novo `GET /metrics/screens` agrega tráfego por rota.
  A lista de Entries não conseguia responder "quais telas são mais usadas": a visita e os
  XHRs que ela dispara eram todos `request` com uma url.
  
  **Paginação.** `/entries` e `/metrics/traces` aceitam `page=` e respondem `hasMore` (uma
  linha além da página, não um `COUNT` sobre a tabela que a paginação existe para parar de
  varrer). `EntryQuery` ganha `offset` e `traceIds`. Na UI, as tabelas passam a usar
  TanStack Table com `manualPagination`.
  
  **Grupos de exceção deixam de ser limitados a 8.** `topExceptions` é parâmetro do endpoint
  de stats; a tela dedicada pede 200. Um teto de 8 num painel de exceções não escondia a 9ª
  exceção mais comum — tornava ela inalcançável.
  
  **Novo hook `schedules()` no contrato de extensão.** Uma extensão que é dona de um
  scheduler (o `@adonis-agora/durable`, por exemplo) contribui os schedules que já conhece,
  em vez de o app repetir a lista à mão e ela divergir dos decorators.

## 0.13.0

### Minor Changes

- [#50](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/50) [`56d498d`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/56d498d0998c51650172985dcdfe00562290aa5d) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Two things the dashboard couldn't tell you about a browser-reported error: **who** it happened
  to, and **where to click** to see it.
  
  **`client_exception` is now attributed to the session user.** The ingestor took `user` from the
  request body alone, and no front-end reporter ships the logged-in user by default — so in
  practice every browser error recorded `user: null` and the dashboard's User column sat empty on
  a fully authenticated session. It now reads the `@adonis-agora/context` `userRef()`, resolved
  server-side on that same request (the endpoint sits behind the host's normal middleware stack).
  
  The precedence is a trust decision, not a preference: the endpoint is **public**, so anything in
  the body is a claim a caller could forge for someone else's id. The server-derived context wins
  whenever both are present. The body claim is still honoured when the context has nothing — an
  anonymous page, or a host without `@adonis-agora/context` — because a self-reported id beats no
  attribution when there is nothing to contradict it.
  
  **Exception groups carry their entry type.** `ExceptionGroupStats` and `PulseExceptionGroup` gain
  a `type` (`exception` or `client_exception`), and the dashboard's Exceptions rows deep-link into
  the entries list filtered by *that row's* type. The link used to hard-code `exception`, so every
  click on a browser error landed on a list that by construction could not contain it — "0 shown"
  on a row that had just reported 26 occurrences.
  
  A group spans one type in practice, since grouping is by `familyHash` and a server throw's hash
  never collides with a browser report's; when two entries of different types do share a key, the
  group takes the type of the first seen in the window.

- [#48](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/48) [`829f91a`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/829f91a25e1e92370a0aa69795ad9d2195433ce7) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - New `requestEnrichment` hook: attach what only your app knows to every `request` entry.
  
  ```ts
  // config/telescope.ts
  requestEnrichment: (ctx) => {
    const screen = ctx.request.header('x-screen')
    return typeof screen === 'string' ? { tags: [`screen:${screen}`] } : undefined
  }
  ```
  
  The motivating case is one the dashboard could not answer: **which requests came from
  which front-end screen?** Telescope sees `GET /api/v1/researcher/projects` and has no idea
  whether the writing page or the dashboard asked for it. The browser knows; it just had no
  way to say so. Now it sends its current page in a header, the host turns that into a
  `screen:<name>` tag, and the existing tag filter does the rest — no new UI, no new query
  API.
  
  Three optional fields on the returned object:
  
  - **`tags`** — appended to the derived ones. Tags are how the dashboard filters, so this is
    where anything you want to slice by belongs. Capped at 16 tags of 128 characters
    (`MAX_ENRICHMENT_TAGS` / `MAX_ENRICHMENT_TAG_LENGTH`, both exported); blanks and
    non-strings are dropped.
  - **`context`** — free-form fields under `content.context`, for detail you want to read but
    not filter by. Declared before `body` in the content so the recorder's byte budget, which
    drops keys in insertion order, cannot let a captured megabyte-sized body starve out a few
    short context fields.
  - **`user`** — for hosts where neither `ctx.auth.user` nor the `@adonis-agora/context`
    `userRef()` applies. Wins over both; an explicit `options.user` on `recordRequest` still
    wins over it.
  
  The hook is **synchronous** on purpose. It runs on the recording path of every request, so
  an `await` here — a DB lookup for the user, say — would put host I/O between the response
  and the next request. Read what is already on the `ctx`.
  
  A bad hook cannot cost you the entry: a throw, a `null`, a string, an array, a thousand
  tags, a non-object `context` — every one of them degrades to recording exactly what would
  have been recorded without the hook.
  
  Additive: no config change required and behavior is unchanged when `requestEnrichment` is
  unset. Also exports the `RequestEnrichment` / `RequestEnrichmentResult` types.

## 0.12.0

### Minor Changes

- [#46](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/46) [`4fff643`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/4fff643c921969d9f3459d58d7b4409a139350e2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Three things the dashboard was quietly getting wrong: response status, user attribution, and
  whether a browser error counts as an error.
  
  **Response status was `null` on every AdonisJS request.** The watcher read
  `ctx.response.statusCode`, but an Adonis `Response` has no such property — its status lives
  behind `getStatus()` (the `statusCode` it wraps belongs to the Node `ServerResponse`, one level
  down). So every `request` entry recorded `status: null`, no `status:<code>` tag was ever emitted,
  and the pulse **error rate — computed from the 4xx/5xx breakdown — sat at 0% no matter how many
  requests were failing**. The optional `statusCode?: number` on `ResponseLike` could not catch it:
  any object satisfies it. `ResponseLike` now declares both accessors and the watcher prefers
  `getStatus()`, falling back to `statusCode` for Node/Express-style hosts (and a throwing accessor
  degrades to `null` instead of losing the entry).
  
  **User attribution now works with asynchronous auth guards.** `ctx.auth.user` is the
  `@adonisjs/auth` convention: a *synchronous* property. A guard that only resolves through
  `await getUser()` has nothing there at record time, so those stacks recorded `user: null` for
  fully authenticated sessions — the User column and every `user:<id>` tag were dead. The watcher
  now falls back to `userRef()` from the `@adonis-agora/context` accessor, which such hosts already
  publish per request. The guard still wins when it exposes a user; the fallback costs one property
  read and is skipped entirely when `@adonis-agora/context` is absent.
  
  **`client_exception` counts as an exception in metrics.** The alert poller has always read both
  `exception` and `client_exception`, but the metrics side hard-coded the server type — so a
  front-end-only incident paged on Slack/Discord while the overview it linked to rendered
  "Error rate 0.0% · No exceptions recorded 🎉". `summarizePulse` now classifies both,
  `summarizeStats` computes exception groups for both, and `MetricsService.getStats` collects both
  when asked for either (one `list` per type, mirroring the poller, since `EntryQuery.type` is a
  single value). The dashboard's Exceptions section starts showing browser errors with no UI change.
  
  The shared definition now lives in one place — new `EXCEPTION_ENTRY_TYPES` and `isExceptionType`
  exports — because that list living in two places is exactly how the two sides drifted apart. Also
  exports `currentUserRef` and the `UserRef` type alongside the existing `currentTraceId`.

## 0.11.0

### Minor Changes

- [#42](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/42) [`2ff9a9e`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/2ff9a9e4e7ba9ab68f9a14cfb5520587bc75c774) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Dashboard: a refused page navigation now gets a real page instead of `{"error":"Forbidden"}`.
  
  Opening the `@adonis-agora/telescope-ui` console without permission used to answer the browser
  with the same JSON the API gets. It now serves a built-in access-denied page in the console's
  own visual language — the status, a sentence explaining the refusal, a "Back to app" link and,
  when `dashboardAuth` is configured, a "Sign in" button. Statuses are unchanged (a `401` still
  carries `WWW-Authenticate`, so the built-in `basic` credentials keep prompting natively), API
  requests are unchanged, and an `authorize` hook that redirects still wins.
  
  The page carries no inline `<script>`, so a nonce'd `script-src` CSP cannot break it; its inline
  `<style>` takes `@adonisjs/shield`'s request nonce when one exists.
  
  New `accessDenied` option on `config/telescope_ui.ts` to customise it — an object (`brand`,
  `title`, `message`, `homeHref`, `loginHref`, `accent`, labels) to tweak the built-in page, or a
  function `(info, ctx) => html | void` to render it yourself or redirect. Core exports the new
  `enforcePageGuard` + `renderAccessDeniedPage` for hosts serving the SPA themselves;
  `@adonis-agora/telescope-ui` now needs `@adonis-agora/telescope >= 0.11.0` for it.
  
  Also: the built-in `dashboardAuth` login page no longer dies under a nonce'd CSP. It is now a real
  HTML form that works without JavaScript — a form submit is answered with a redirect (to the page
  the operator came from, or back to the form with the error shown) while the page's own `fetch`
  keeps getting JSON — and its inline script/style carry `@adonisjs/shield`'s request nonce.
  `renderLoginPage` takes an optional `{ nonce, error, returnTo }`. And the SPA's `401` page sends
  the `WWW-Authenticate: Basic` challenge only when `credentials.basic` is configured
  (`PageGuardOptions.challenge`), so hosts gating on their own `authorize` no longer get a native
  browser prompt over it.

## 0.10.0

### Minor Changes

- [#38](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/38) [`2c15898`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/2c1589856f0e58afd3bd4d33ab6a266fcf938bb6) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Remove `renderDashboard` from `@adonis-agora/telescope/ui`, and the `dashboard.html` it served.
  
  It was the console before `@adonis-agora/telescope-ui` existed: one self-contained page whose whole
  UI was an inline `<script>`. Nothing has routed it since the React console replaced it, and it
  could not have worked under the CSP a shield-hardened host runs (`script-src 'self' 'nonce-…'`
  drops that script whole, leaving a blank page). The docs no longer offer it as a "build your own
  UI" option either — that path is the JSON API, which is what the console itself consumes. The
  `fillLinkHref` / `tablePagination` helpers it mirrored stay exported.

## 0.9.1

### Patch Changes

- [#34](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/34) [`7565d6e`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7565d6eb5227ce039d8af2abd7e81011b1cc145f) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - feat: request entries agora carregam tag `user:<id>` (Pulse load-by-user); UI: botão Back in-app preserva contexto via history (fallback pra seção) + teste App-level de navegação por hash

## 0.9.0

### Minor Changes

- [#32](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/32) [`91e701a`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/91e701ab8f22f7546d0a41416de24debfb2dffaf) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - feat: request entries capturam o usuário autenticado (`ctx.auth.user` → `id`/`email`, defensivo) com `userLabel` nas projeções de entries/traces; UI mostra o usuário em detail/trace/listas, navegação por hash routes com deep links (`#/entries/:id`, `#/traces/:id`, `#/entries?type=`, ...) e contenção de overflow horizontal no content de exception

## 0.8.5

### Patch Changes

- [#30](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/30) [`ede467a`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/ede467ac92daa97b829129751f01a41bea759329) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Add TanStack Intent AI-agent skills. Ship six SKILL.md guides inside both published
  packages (`packages/*/skills/**`, now included in the `files` array): five core
  skills for `@adonis-agora/telescope` (setup, watchers, storage/retention,
  alerts/AI/client-errors, dashboard access control + MCP) and one for
  `@adonis-agora/telescope-ui` (the React console + `/client`). Adds
  `_artifacts/` domain map, skill spec and skill tree at the repo root, a
  `tanstack-intent` keyword and `@tanstack/intent` devDependency to both packages,
  and an `.github/workflows/check-skills.yml` CI validation workflow.

## 0.8.4

### Patch Changes

- Fix the published package missing `dist/stubs/main.js`.

  `configure.ts` imports `{ stubsRoot } from './stubs/main.js'`, but the build ran
  `copy:stubs` _after_ `tsc` and the script did `rm -rf dist/stubs && cp -R stubs/. dist/stubs/`
  — wiping the freshly compiled `dist/stubs/main.js` and leaving only the raw
  `stubs/main.ts` behind. Every published version so far has therefore failed at
  `node ace configure` with `ERR_MODULE_NOT_FOUND` for `./stubs/main.js`.

  `copy:stubs` now only copies the stub templates (`config/`, `database/`) into
  `dist/stubs/` instead of deleting and replacing the whole directory, so the
  compiled `main.js` survives and ships in the tarball.

## 0.8.3

### Patch Changes

- [#28](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/28) [`4b6e205`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/4b6e205c87367b48c9817ca1c8e8e2b5258d51c8) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Make the commented-out examples in the published config stubs actually compile.

  Every `config/telescope_*.ts` stub documents its options as a commented block you uncomment. Three
  of those blocks did not type-check the moment you did:

  - `config/telescope_ui.ts`, `config/telescope_mcp.ts` and `config/telescope_alerts.ts` used
    `env.get(...)` in their examples without importing `env` — uncommenting one gave
    `Cannot find name 'env'`. Each now carries a commented `import env from '#start/env'` next to the
    examples that need it.
  - The `authorize` example read `ctx.auth?.user?.isAdmin`, but the hook's declared parameter is the
    framework-light `{ request, response }` slice, so `auth` is not on the type (the provider does
    pass your real `HttpContext` through at runtime). The example now narrows `ctx` explicitly, which
    is both correct and honest about why the cast is there.
  - The `geoLookup` example did `const body = await res.json()`, which is `unknown` — every
    `body.city` read was an error. It is now typed at the boundary.

  The same four fixes are applied to the docs, which carried the identical examples.

  A new test compiles every published stub inside a scratch consumer app — with the package resolved
  by name, so against the shipped `dist/**/*.d.ts` — and compiles a second copy of each config stub
  with every commented example switched on. Across the seven config stubs there are 28 lines of live
  code and 101 commented ones, so without that second pass the gate would have been watching under a
  quarter of what these files document.

  `copy:stubs` also now copies the stubs directory wholesale instead of naming each of the eight files
  in a chained `cp`, so an added stub can no longer be published as a missing file.

## 0.8.2

### Patch Changes

- [#26](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/26) [`c53ba37`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/c53ba37e54418504fd39f3608e91ac6e9c76567d) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Stop pinning 0.x peers with a caret, which npm rejects outright.

  Below 1.0 a caret does not cross a minor: `^0.32.0` means `>=0.32.0 <0.33.0`. pnpm downgrades an
  unsatisfied peer to a warning, so a workspace never notices — but **npm answers `ERESOLVE` and
  refuses to install**, and an optional peer that IS present must still match.

  `@adonis-agora/telescope` declared `"@anthropic-ai/sdk": "^0.32.0"`, which was **already broken**:
  installing it alongside any current SDK failed.

  ```
  While resolving: @adonis-agora/telescope@0.8.1
  Found: @anthropic-ai/sdk@0.116.0
  Conflicting peer dependency: @anthropic-ai/sdk@0.32.1
  ```

  It now declares `>=0.32.0 <1.0.0` — the same floor, verified to compile against every SDK minor
  from 0.32.0 through 0.116.0, with an upper bound that stops excluding them.

  `@adonis-agora/telescope-ui` declared `"@adonis-agora/telescope": "^0.8.0"`, the same defect one
  release from biting: satisfied by telescope 0.8.1 today, unsatisfiable the moment telescope cuts
  0.9.0. It now declares `>=0.7.0 <1.0.0`. The floor is 0.7.0 because that is the first release
  serving every route this console calls — `/api/retention`, `/api/profiles*`, `/api/queues/live*`,
  `/api/schedules/live` and `/api/exceptions/:id/diagnose` — not 0.5.0, which is merely where the
  provider still type-checks and where the console's Profiles, Queues, Schedules and retention
  sections would all 404.

## 0.8.1

### Patch Changes

- [#23](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/23) [`7335b3f`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7335b3f4ffe1c885b63c1f909e9d5f2af2e94679) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Publish a Node.js engine RANGE instead of one exact version. Both packages declared
  `engines.node: "v26.7.0"` — a single pinned build, written by a renovate "pin dependencies" run
  that treated a compatibility range as a version to pin. Every install
  on any other Node emitted an engine warning, and an `engine-strict` install failed outright. Both
  now declare `>=20.6.0`, the version the code actually requires, and renovate is configured to
  leave `engines` alone so the fix survives the next cycle.

- [#23](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/23) [`7335b3f`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7335b3f4ffe1c885b63c1f909e9d5f2af2e94679) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Make the `logs` watcher safe to enable from both config files.

  `watchers: ['logs']` can be set in `config/telescope.ts` (where it also accepts a `logs`
  options block) and in `config/telescope_watchers.ts`. With both set, the second watcher to
  boot silently did nothing — and then unteed the FIRST watcher's tap on shutdown, so the
  logger was left half-instrumented. It now detects that the logger is already tapped, warns
  once naming both config keys, and stays fully inert: it records nothing and its `stop()`
  restores only what it teed itself.

- [#23](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/23) [`7335b3f`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7335b3f4ffe1c885b63c1f909e9d5f2af2e94679) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Report the real package version over MCP. The `initialize` handshake advertised a hardcoded
  `0.4.0` regardless of the installed version; it now reads the package's own `VERSION`, which
  the release pipeline keeps in lockstep with `package.json`.

- [#23](https://github.com/DavideCarvalho/adonis-agora-telescope/pull/23) [`7335b3f`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/7335b3f4ffe1c885b63c1f909e9d5f2af2e94679) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Restore the seven `config/*.stub` files, which shipped empty.

  Every config stub the package publishes — `telescope.stub`, `telescope_watchers.stub`,
  `telescope_ui.stub`, `telescope_ai.stub`, `telescope_alerts.stub`, `telescope_mcp.stub` and
  `telescope_cpu_profiling.stub` — was a zero-byte file in the published tarball, so
  `node ace add @adonis-agora/telescope` wrote an EMPTY `config/telescope.ts` (and an empty file
  for each feature you selected) into your app. Only the migration stub had content.

  The stubs are rebuilt from the current config surface, including everything that landed since
  they were lost: the `logs` watcher and its `logs` block, `diagnostics.exclude` /
  `diagnostics.recordClaimed`, `requestCapture`, `redact.perType`, `sampling`, `nPlusOne`, `pulse`,
  `clientErrors`, `dashboardAuth`, `cpuProfiling.armEnabled`, `queueActions`, `queueManager`, the
  `every-exception` and `metric-threshold` alert rules, `alerts.geoLookup`, and the whole
  `telescope_cpu_profiling` config. A test now fails the build if any shipped stub is empty, lacks
  its `exports(...)` header, or carries a backtick in its body — the defect that emptied them.

## 0.8.0

### Minor Changes

- [`13bc033`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/13bc033fb8bcac304e949a90716a6210677bb94d) - feat: watcher `logs` no config — tee do logger do Adonis (níveis info/warn/error/...) gravados como entries `log`, com `logs: { minLevel, tags }` opcional

## 0.7.1

### Patch Changes

- [`b3c7ef0`](https://github.com/DavideCarvalho/adonis-agora-telescope/commit/b3c7ef05e06d24175d0926a00961c8652e379417) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `enforceGuard` now honors a redirect a custom `authorize` hook already wrote to the response (a `location` header, typically via `ctx.response.redirect(...)`) instead of always overwriting it with the default `401`/`403 { error }` JSON — mirrors `@adonis-agora/durable`'s dashboard guard, which already does this. Lets a host show its own branded "log in" / "access denied" page instead of raw JSON, without needing a separate config hook: redirect from inside `authorize`, return `false`, done.

  `UiResponse` (the framework-light response contract `guard.ts` and the JSON API handlers share) gained `getHeader(name)` to make the check possible; `RecordingResponse` (the in-memory test double) implements it too.

## 0.7.0

### Minor Changes

- [`8d227de`](https://github.com/DavideCarvalho/adonis-telescope/commit/8d227de32147fe58e84dd9d14d2e0cf16eebb56c) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - feat: wire AI exception diagnosis into the dashboard API + expose retention/sampling posture

  - **AI exception diagnosis**: a new `POST <path>/api/exceptions/:id/diagnose` route (optional `?force=true` to bypass the cache) re-diagnoses (or serves the cached diagnosis for) an `exception`/`client_exception` entry via the existing `DiagnosisCoordinator`. Degrades to a clear "not configured" response when `@adonis-agora/telescope/ai` isn't installed/configured — the coordinator itself was already published in 0.5.0, this just exposes it through the UI API for the first time.
  - **Retention indicator**: a new `GET <path>/api/retention` route echoes the resolved pruner cutoff (age / optional keep-last floor / cycle interval) and which entry types are being tail-sampled below 100%, so the dashboard can show a static "what's being kept" summary. No live pruner run-history — that stays a per-process runtime handle (`TelescopePruner.getRuns()`) for hosts that want it directly.
  - `GET <path>/api/meta` now always registers (previously gated behind an extension registry booting) and reports `ai.enabled` / `profiling.enabled` / `queueManager.enabled` flags alongside any extension-contributed `entryTypes`/`dashboards`.

  Both routes are additive and read-only; no existing route or response shape changed.

- [`8d227de`](https://github.com/DavideCarvalho/adonis-telescope/commit/8d227de32147fe58e84dd9d14d2e0cf16eebb56c) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - feat: Live Queue Manager, Live Schedules, and CPU flamegraph profiling — three new opt-in backend capabilities

  - **Live Queue Manager** (`queue-manager` watcher, `src/watchers/queue_manager.ts`): a live list/inspect/retry/enqueue control surface over `@adonisjs/queue` (`@boringnode/queue`'s engine), distinct from the existing `queue` watcher which only records past job executions. Built strictly against `@boringnode/queue`'s real, verified public API (`getJob`/`retryJob`/`sizeOf`) — advertised via a `capabilities` getter rather than faking operations the engine doesn't support (no `remove`/`promote`). Requires explicit `queueManager.queues` in `config/telescope_watchers.ts` (the engine has no queue-enumeration API to auto-discover from) and degrades to `configured: false` when `@adonisjs/queue` isn't installed. New `GET <path>/api/queues/live`, `GET <path>/api/queues/live/:queue/jobs/:id`, and mutation routes `POST .../jobs/:id/retry` / `POST .../enqueue` (both behind a default-deny `telescope_ui.queueActions.enabled` gate, on top of the existing read guard).
  - **Live Schedules**: a new `registerSchedule()` / `unregisterSchedule()` / `listRegisteredSchedules()` API on `ScheduleWatcher` (exported from `@adonis-agora/telescope/watchers`) — an explicit, idempotent registry of "this scheduled task exists," since AdonisJS has no first-party scheduler registry to read the way `@nestjs/schedule`'s `SchedulerRegistry` can be scanned. `nextRunAt` is computed from the registered cron expression via the new OPTIONAL `cron-parser` peer (`peerDependenciesMeta` marks it `optional: true`, mirroring this repo's existing graceful-no-op convention); it's `null` — an honest "unknown," never a guess — for non-cron kinds or when the peer is absent. New `GET <path>/api/schedules/live` route joins registrations with their most recent recorded run.
  - **CPU flamegraph profiling** (`@adonis-agora/telescope/cpu_profiling`, new optional sub-entry point + `telescope_cpu_profiling_provider`): a `node:inspector`-based V8 CPU profiler, ported near-verbatim from the NestJS sibling. Opt-in per-request capture via `TelescopeMiddleware` (gated by `ProfilerService.shouldProfile`, a single cheap boolean check when the feature isn't installed), aggregated into a flamegraph tree + precomputed hot frames and recorded as a new `cpu_profile` entry type. New `GET <path>/api/profiles/status`, `GET <path>/api/profiles`, `GET <path>/api/profiles/:id`, and a manual-arm `POST <path>/api/profiles/arm` (behind a default-deny `telescope_ui.cpuProfiling.armEnabled` gate — it's real CPU overhead).

  All three are pure additive capabilities: unconfigured/uninstalled, every touchpoint degrades to inert (no overhead, 404/"not configured" responses) — no existing behavior changes.

## 0.6.0

### Minor Changes

- Parity sync from nestjs-telescope (redact binary-blob bound, client-error reorder, Slack section spread, diagnostics exclude/recordClaimed, exception alert enrichment + every-exception + isNew badge, lib:event span labels, client_exception polling, perType redaction budgets, paged ext-dashboard + trace deep-links, requestCapture gates).

## 0.5.0

### Minor Changes

- Entry pruner, event-loop overload guard, client-error ingestion; Pulse health rollup; alerter pipeline; outgoing HTTP-client watcher; MCP server endpoint; AI diagnosis coordinator; Lucid query watcher; observability UI dashboard (@adonis-agora/telescope-ui); dashboard session auth (login screen); profiling + schedule watchers.

### Patch Changes

- Export the `configure` hook from the package root so `node ace configure @adonis-agora/telescope` resolves it, and de-backtick the config stub comments that broke the tempura stub renderer.

## 0.3.3

### Patch Changes

- fix: sync VERSION across sub-entry barrels (ui/watchers/ai/alerts) and make sync-version.mjs walk every .ts under src/ so --check guards the nested literals against re-drift

## 0.3.2

### Patch Changes

- [`42c5ec9`](https://github.com/DavideCarvalho/adonis-telescope/commit/42c5ec940b02e9ffae0473c2aec7d358388e34ab) - fix: sync VERSION literal via sync-version guard

## 0.3.1

### Patch Changes

- [`67af460`](https://github.com/DavideCarvalho/adonis-telescope/commit/67af460cae249dfb852fa23c7e7b3b46715fdc88) - fix: request-replay targets the live request port (default 3333, not 3000)

## 0.3.0

### Minor Changes

- [`50cb0a6`](https://github.com/DavideCarvalho/adonis-telescope/commit/50cb0a67689f6c381b4b85ea5333ffc97b5a00bd) - Add three per-technology watchers, ports of the NestJS originals:

  - **queue** — records `@adonisjs/queue` job executions (queue, job name, payload, status, attempts, duration) by subscribing to the engine's (`@boringnode/queue`) `node:diagnostics_channel` execution trace. Optional peer: a pure no-op when nothing publishes (peer absent).
  - **events** — records every event emitted through the core `@adonisjs/core` Emitter via `emitter.onAny(...)` (name + payload), with a configurable ignore-list (`db:query` / `mail:sent` excluded by default to avoid double-recording the query/mail watchers).
  - **redis** — records `@adonisjs/redis` commands (command, args, connection, duration) by wrapping the underlying ioredis `sendCommand` on each connection (current and future, via the manager's `connection` event). Optional peer: a no-op when the manager is absent.

  All three are registered in `config/telescope_watchers.ts` with a toggle, route entries through the central redacting store, and degrade gracefully when their optional peer is missing.

  The **schedule** watcher was intentionally **skipped**: AdonisJS has no first-party scheduler (unlike `@nestjs/schedule`), and community schedulers expose no event/hook surface to tap without inventing an API. In the Agora ecosystem `@adonis-agora/durable` already bridges scheduled/cron runs onto the diagnostics bus, which the existing diagnostics watcher records — so scheduled-run observability is covered there.

- [`a3a114e`](https://github.com/DavideCarvalho/adonis-telescope/commit/a3a114e314c9fe5acbb8262dfd22b07596f62049) - feat: tail-sampling, N+1 detection, and metrics (stats/timeseries/percentiles/waterfall)

  Three data features ported from the NestJS `nestjs-telescope` originals:

  - **Tail-sampling** — a per-entry-type keep `rate` with optional `keepErrors` / `keepSlowMs` overrides, applied on the WRITE path via a `SamplingTelescopeStore` decorator so dropped entries are never persisted. The decision is a pure function with an injected RNG (deterministic in tests). Configured via `sampling` (a bare rate or per-type rules); default-off (records everything when unset).
  - **N+1 detection** — read-only analysis over stored entries grouped by trace: a flat family-count (`detectNPlusOne`) and a loop-attribution detector (`detectNPlusOnePatterns`) that names the likely driving parent and ranks loops by total wasted duration. Configured via `nPlusOne: { threshold, enabled }` (default threshold 3). Exposed at `GET <path>/api/metrics/n-plus-one/:traceId`.
  - **Metrics** — storage-agnostic aggregations over the store interface: per-type stats with p50/p95/p99 latency percentiles (raw nearest-rank + a histogram estimate that agrees within one bucket-width), per-type breakdowns (query family / cache / request status / exception groups), throughput timeseries, a trace list, and a per-trace span waterfall. Exposed at `GET <path>/api/metrics/stats`, `/api/metrics/timeseries`, `/api/metrics/traces`, and `/api/metrics/waterfall/:traceId`.

- [`e882649`](https://github.com/DavideCarvalho/adonis-telescope/commit/e8826499ff7d1af16d749f2c8b06128b64adadcd) - feat: replay a captured request from the dashboard

- [`4f03836`](https://github.com/DavideCarvalho/adonis-telescope/commit/4f03836bc5b5a5cb119ee4f9097d0c5794a99f55) - feat: SSE live-stream of telescope entries to the dashboard

  Port of the NestJS `sse/` feature. A new in-process entry-events bus (`EntryEvents`) receives every newly-persisted entry from the store's write path — published by an outermost `StreamingTelescopeStore` decorator, so only entries that were actually stored (already redacted, post-sampling — never raw) are streamed. A new `GET <telescope>/api/stream` Server-Sent-Events route (behind the existing UI guard) pushes each entry to the dashboard live as an `entry` frame, with a 15s heartbeat and client-disconnect cleanup.

  Zero-overhead by default: while no dashboard is connected the publish path is a cheap no-op. Toggle with `stream: { enabled: false }` in `config/telescope.ts` (enabled by default).

## 0.2.0

### Minor Changes

- [`b756f29`](https://github.com/DavideCarvalho/adonis-telescope/commit/b756f2995fab618db9e2ba319685099d09c3547c) - Require AdonisJS v7 (bump @adonisjs/\* peers; Lucid 22)
