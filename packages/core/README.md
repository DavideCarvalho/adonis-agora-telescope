# `@adonis-agora/telescope`

[![npm version](https://img.shields.io/npm/v/@adonis-agora/telescope)](https://www.npmjs.com/package/@adonis-agora/telescope) [![npm downloads](https://img.shields.io/npm/dm/@adonis-agora/telescope)](https://www.npmjs.com/package/@adonis-agora/telescope) [![CI](https://github.com/DavideCarvalho/adonis-agora-telescope/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/DavideCarvalho/adonis-agora-telescope/actions/workflows/ci.yml) [![license](https://img.shields.io/npm/l/@adonis-agora/telescope)](https://www.npmjs.com/package/@adonis-agora/telescope)

Laravel Telescope-style **headless** observability for AdonisJS — records every
HTTP request and every `agora:<lib>:<event>` diagnostics publish as a queryable
entry.

```sh
npm i @adonis-agora/telescope
node ace configure @adonis-agora/telescope
```

```ts
import { TelescopeService } from '@adonis-agora/telescope'

const telescope = await app.container.make(TelescopeService)
telescope.list({ type: 'request', size: 50 })
telescope.byTrace('abc123')
telescope.topFamilies(10, 'diagnostic')
```

## Live config reload (no redeploy)

Each config file may stay a plain config object or export a `configProvider` from
`@adonisjs/core` (`configProvider.create(async (app) => defineConfig({ ... }))`). The main
singletons expose `reload(nextConfig?)`: without arguments they re-resolve the stored config source
(including a `configProvider`) and validate it; with an argument they validate/apply that config.
Everything config-dependent is built before an atomic swap on the same singleton instance; a failed
reload throws and the previous config keeps working.

```ts
import { TelescopeService } from '@adonis-agora/telescope'
import config from '@adonis-agora/config/services/main'

const telescope = await app.container.make(TelescopeService)
config.onChange('telescope.*', () => {
  void telescope.reload().catch((error) => logger.warn({ err: error }, 'invalid telescope config'))
})
```

Entry points and scope:

- `TelescopeService` (`config/telescope.ts`): store pipeline (store selection/options, redaction,
  sampling, OTel emission, SSE bus, tenant tags), request/diagnostics/logs watchers, request
  capture/enrichment/ignore paths, recordHeartbeat, prune, overload, propagation, extension registry
  rebuilt over a changed store, and the service store/pulse view. Boot-wired changes are refused
  with a clear error: `enabled`, `topology` (mode/tenant/transport/ingest) and tenant local store,
  `clientErrors`, `checks`, `health`, `fleet`, `discovery`, `consoleCommands`, `prometheus`,
  `extensions`.
- `TelescopeWatchersService` (`@adonis-agora/telescope/watchers`, config/telescope_watchers.ts):
  watcher enablement/tuning; only changed watchers restart, schedule registrations survive.
- `TelescopeAlertsService` (`@adonis-agora/telescope/alerts`, config/telescope_alerts.ts): rules,
  channels, timing/cooldown, geoLookup, checkStates, heartbeats/status pages and `enabled`; only
  changed components restart.
- `DiagnosisCoordinator` (`@adonis-agora/telescope/ai`, config/telescope_ai.ts) and
  `ProfilerService` (`@adonis-agora/telescope/cpu_profiling`): config options swapped in place on
  the same instances.
- `config/telescope_ui.ts` is resolved through `configProvider` at boot only: the dashboard/API
  routes, prefix, authorize, federation and SPA mount are boot-wired, so restart to apply UI config
  changes.

Caveats: function hooks bound at boot (e.g. `verifyTenant`, `clientErrors.authorize`, channel
`send` closures) are fixed at boot; the doctor schema check and `fleet.store: 'auto'` table come
from the boot store; enabling streaming on reload when off at boot does not mount the boot-wired UI
stream route. Plain `defineConfig({...})` files keep working unchanged.

See the [repo README](../../README.md) and [`DESIGN.md`](../../DESIGN.md) for the
full contract, the cross-repo decoupling design, and the deferred roadmap.

## License

MIT © Davi Carvalho
