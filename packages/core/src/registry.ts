import type { DiagnosisCoordinator } from './ai/diagnosis_coordinator.js';
import type { AgentMetricsRegistry } from './ai_metrics/agent_metrics.js';
import type { ExtensionRegistry } from './extension/registry.js';
import type { HealthChecks } from './fleet/checks.js';
import type { FleetRegistry, InstanceReporter } from './fleet/registry.js';
import type { ProfilerService } from './profiling/profiler_service.js';
import type { RequestCaptureOptions, RequestEnrichment } from './request_watcher.js';
import type { TelescopeStore } from './store.js';
import type { EntryEvents } from './stream/entry_events.js';
import type { QueueManager } from './watchers/queue_manager.js';

/**
 * The live runtime telescope handles, published on a cross-copy-stable global slot
 * so the request middleware can reach the active store WITHOUT constructor wiring
 * — mirroring the "singleton lives outside the container" stance the Agora
 * ecosystem uses for context/diagnostics. The provider sets this at boot and
 * clears it at shutdown.
 */
export interface TelescopeRuntime {
  /** The active store, or `null` when telescope is disabled / not booted. */
  store: TelescopeStore | null;
  /** Whether the request watcher should record. */
  requestWatcherEnabled: boolean;
  /**
   * Resolved request body-capture gates the middleware feeds to the request
   * watcher, or `null` when body capture is off (the default). See
   * {@link RequestCaptureOptions}.
   */
  requestCapture: RequestCaptureOptions | null;
  /**
   * The host's request-entry enrichment hook, or `null` when unset. See
   * {@link RequestEnrichment}.
   */
  requestEnrichment: RequestEnrichment | null;
  /**
   * The dashboard's own URL prefix (e.g. `/telescope`), published by the UI provider.
   *
   * The request middleware skips it. Without that, the console competes with the
   * application on the application's own list: telescope's aggregation endpoints are
   * among the slowest the process serves — that is literally their job — so opening
   * the Overview or Pulse recorded two more slow requests into the app's "slowest
   * routes" ranking and its p99.
   *
   * `null` when the UI is not mounted, or when the host opted back in.
   */
  selfPath: string | null;
  /**
   * The watcher names actually running, published by both watcher providers.
   *
   * The console needs this to tell "nothing happened" apart from "nothing is being
   * measured". A panel that renders "No N+1 loops detected 🎉" when the `query`
   * watcher is off is not reporting health — it is reporting its own blindness, in
   * the voice of good news. That is worse than showing nothing, because the reader
   * walks away reassured.
   */
  enabledWatchers: Set<string>;
  /**
   * Watchers this process runs on behalf of the tenants whose entries it holds: on a control
   * plane, a sibling library that records its tenants' work here (`@adonis-agora/durable`'s
   * control-plane watcher adds `durable`). The console counts them on for every app in view,
   * since no tenant instance reports them. Libraries add to it through the runtime slot.
   */
  tenantWatchers: Set<string>;
  /** The booted extension registry (entry types / dashboards / data providers), or `null`. */
  registry: ExtensionRegistry | null;
  /**
   * The live SSE entry-events bus the store's write path publishes persisted
   * entries to and the UI stream route subscribes to, or `null` when live
   * streaming is disabled / not booted.
   */
  entryEvents: EntryEvents | null;
  /**
   * Overload-shed flag. While `true` (set by the overload guard when the event
   * loop is lagging) every ingestion entry point — the request middleware and the
   * watcher `safeRecord` helper — drops new entries so telescope can never amplify
   * an incident. Reset to `false` on boot/shutdown and when load recovers.
   */
  paused: boolean;
  /**
   * Whether liveness PROBES are persisted. Producers mark a probe by running it
   * inside `runAsHeartbeat` (see `origin_scope.ts`); `safeRecord` drops those
   * unless this is `true`. Default `false` — a scheduler's "is there work?" read
   * is not an event, and left recording it drowned every other entry.
   */
  recordHeartbeat: boolean;
  /**
   * The AI diagnosis coordinator published by the AI provider, or `null` when the
   * AI feature is not installed. The MCP `diagnose_exception` tool and the alerter
   * read it from here (no DI) to attach probable-cause analysis; when `null` — or
   * when its `isConfigured()` is `false` — both degrade to their non-AI behaviour.
   */
  diagnosisCoordinator: DiagnosisCoordinator | null;
  /**
   * The CPU profiler service published by `@adonis-agora/telescope/cpu_profiling_provider`, or
   * `null` when that OPTIONAL feature is not installed/enabled. `TelescopeMiddleware` reads it (no
   * DI) to gate/begin/end a `node:inspector` capture around each request; the UI routes read it to
   * serve `/api/profiles/*`. `null` degrades every touchpoint to inert (no overhead, 404 routes).
   */
  cpuProfiler: ProfilerService | null;
  /**
   * The Live Queue Manager driver the `queue-manager` watcher publishes, or `null` when that OPTIONAL
   * capability is not enabled/configured (`@adonisjs/queue` absent, or `queue-manager` not in
   * `config/telescope_watchers.ts`'s `watchers` list). The UI's `/api/queues/live*` routes read it
   * (no DI) to serve the queue console; `null` degrades those routes to a clear "not configured" 404.
   */
  queueManager: QueueManager | null;
  /**
   * The in-process registry behind the Prometheus scrape endpoint (`GET <ui path>/metrics`),
   * published by the core provider when `prometheus.enabled` is set, or `null`. The UI provider
   * reads it per request (no DI) and answers 404 while it is `null`.
   */
  aiMetrics: AgentMetricsRegistry | null;
  /**
   * The fleet (every instance's last heartbeat) on a control plane or a standalone app, or `null`
   * (a tenant, or `fleet: false`). The console, the CLI, the MCP tool and the alerts read it here.
   */
  fleet: FleetRegistry | null;
  /** This process's health checks (`checks` in `config/telescope.ts`), or `null` when none. */
  healthChecks: HealthChecks | null;
  /** This process's heartbeat, or `null` when the fleet is off. */
  reporter: InstanceReporter | null;
  /** This app's own name on a control plane or a standalone app with a fleet (`null` otherwise). */
  selfApp: string | null;
  /** The unauthenticated probe routes (`health.readiness`/`liveness`): never recorded as requests. */
  probePaths: Set<string>;
  /** `ignoreRequestPaths` from `config/telescope.ts`: requests on these paths are not recorded. */
  ignoreRequestPaths: Array<string | RegExp>;
}

const RUNTIME_KEY = Symbol.for('@agora/telescope:runtime');
const globalStore = globalThis as typeof globalThis & { [RUNTIME_KEY]?: TelescopeRuntime };

const runtime: TelescopeRuntime = globalStore[RUNTIME_KEY] ?? {
  store: null,
  requestWatcherEnabled: false,
  requestCapture: null,
  requestEnrichment: null,
  selfPath: null,
  enabledWatchers: new Set<string>(),
  tenantWatchers: new Set<string>(),
  registry: null,
  entryEvents: null,
  paused: false,
  recordHeartbeat: false,
  diagnosisCoordinator: null,
  cpuProfiler: null,
  queueManager: null,
  aiMetrics: null,
  fleet: null,
  healthChecks: null,
  reporter: null,
  selfApp: null,
  probePaths: new Set<string>(),
  ignoreRequestPaths: [],
};
// A runtime published by an older copy of this module has no fleet slots yet.
runtime.fleet ??= null;
runtime.healthChecks ??= null;
runtime.reporter ??= null;
runtime.probePaths ??= new Set<string>();
runtime.ignoreRequestPaths ??= [];
runtime.tenantWatchers ??= new Set<string>();
globalStore[RUNTIME_KEY] = runtime;

/** The shared runtime handle. */
export function getTelescopeRuntime(): TelescopeRuntime {
  return runtime;
}

/** Install the active store + flags (called by the provider at boot). */
export function setTelescopeRuntime(
  store: TelescopeStore,
  requestWatcherEnabled: boolean,
  requestCapture: RequestCaptureOptions | null = null,
  requestEnrichment: RequestEnrichment | null = null,
): void {
  runtime.store = store;
  runtime.requestWatcherEnabled = requestWatcherEnabled;
  runtime.requestCapture = requestCapture;
  runtime.requestEnrichment = requestEnrichment;
}

/**
 * Watcher names contributed by each source (the core provider's `watchers`, the per-technology
 * watchers provider). Keeping them per source lets a live config reload replace one provider's
 * contribution without dropping the other's.
 */
const enabledWatcherSources = new Map<string, Set<string>>();

function syncEnabledWatchers(): void {
  runtime.enabledWatchers.clear();
  for (const names of enabledWatcherSources.values()) {
    for (const name of names) runtime.enabledWatchers.add(name);
  }
}

/** Add watcher names to the set the console reads to distinguish "quiet" from "off". */
export function registerEnabledWatchers(names: Iterable<string>, source = 'default'): void {
  let set = enabledWatcherSources.get(source);
  if (set === undefined) {
    set = new Set<string>();
    enabledWatcherSources.set(source, set);
  }
  for (const name of names) {
    set.add(name);
    runtime.enabledWatchers.add(name);
  }
}

/**
 * Replace one source's watcher names (used on live reload so disabled watchers stop being
 * reported as running). Other sources keep theirs.
 */
export function replaceEnabledWatchers(source: string, names: Iterable<string>): void {
  enabledWatcherSources.set(source, new Set(names));
  syncEnabledWatchers();
}

/** Remove a source's watcher contribution (provider shutdown / disabled). */
export function clearEnabledWatchers(source: string): void {
  enabledWatcherSources.delete(source);
  syncEnabledWatchers();
}

/** The watcher names currently running. */
export function getEnabledWatchers(): string[] {
  return [...runtime.enabledWatchers].sort();
}

/**
 * Add watcher names this process runs for its tenants (see {@link TelescopeRuntime.tenantWatchers}).
 * Returns the release, which removes them again.
 */
export function registerTenantWatchers(names: Iterable<string>): () => void {
  const added = [...names];
  for (const name of added) runtime.tenantWatchers.add(name);
  return () => {
    for (const name of added) runtime.tenantWatchers.delete(name);
  };
}

/** The watcher names this process runs for its tenants. */
export function getTenantWatchers(): string[] {
  return [...runtime.tenantWatchers].sort();
}

/** Publish (or clear) the dashboard's own path so the request middleware can skip it. */
export function setTelescopeSelfPath(path: string | null): void {
  runtime.selfPath = path;
}

/** Publish the booted extension registry so the UI can serve its dashboards + providers. */
export function setTelescopeExtensionRegistry(registry: ExtensionRegistry | null): void {
  runtime.registry = registry;
}

/** The booted extension registry, or `null` when no extensions are configured. */
export function getTelescopeExtensionRegistry(): ExtensionRegistry | null {
  return runtime.registry;
}

/** Publish the SSE entry-events bus so the UI stream route can subscribe to it. */
export function setTelescopeEntryEvents(entryEvents: EntryEvents | null): void {
  runtime.entryEvents = entryEvents;
}

/**
 * Publish the AI diagnosis coordinator (called by the AI provider at register) so
 * the MCP tool and the alerter can attach probable-cause analysis. Pass `null` to
 * clear it (AI disabled / provider shutdown).
 */
export function setTelescopeDiagnosisCoordinator(coordinator: DiagnosisCoordinator | null): void {
  runtime.diagnosisCoordinator = coordinator;
}

/**
 * Publish the CPU profiler service (called by `telescope_cpu_profiling_provider` at register) so
 * the request middleware and the UI's `/api/profiles/*` routes can reach it without DI. Pass `null`
 * to clear it (feature disabled / provider shutdown).
 */
export function setTelescopeCpuProfiler(profiler: ProfilerService | null): void {
  runtime.cpuProfiler = profiler;
}

/**
 * Publish the Live Queue Manager driver (called by `TelescopeWatchersProvider` when the
 * `queue-manager` watcher is enabled) so the UI's `/api/queues/live*` routes can reach it without DI.
 * Pass `null` to clear it (capability disabled / provider shutdown).
 */
export function setTelescopeQueueManager(manager: QueueManager | null): void {
  runtime.queueManager = manager;
}

/** Publish (or clear) the Prometheus registry the `<ui path>/metrics` route serves. */
export function setTelescopeAiMetrics(registry: AgentMetricsRegistry | null): void {
  runtime.aiMetrics = registry;
}

/**
 * Toggle the overload-shed flag (called by the overload guard). While paused,
 * every ingestion entry point drops new entries. Idempotent.
 */
export function setTelescopePaused(paused: boolean): void {
  runtime.paused = paused;
}

/** Opt back into persisting liveness probes (called by the provider from config). */
export function setTelescopeRecordHeartbeat(record: boolean): void {
  runtime.recordHeartbeat = record;
}

/** Publish the request paths that are never recorded (called by the provider from config). */
export function setTelescopeIgnoreRequestPaths(patterns: Array<string | RegExp>): void {
  runtime.ignoreRequestPaths = [...patterns];
}

/** Publish (or clear) the fleet, the health checks and this process's heartbeat. */
export function setTelescopeFleet(handles: {
  fleet: FleetRegistry | null;
  healthChecks: HealthChecks | null;
  reporter: InstanceReporter | null;
  selfApp?: string | null;
}): void {
  runtime.fleet = handles.fleet;
  runtime.healthChecks = handles.healthChecks;
  runtime.reporter = handles.reporter;
  runtime.selfApp = handles.selfApp ?? null;
}

/** Tear down the runtime (called by the provider at shutdown). */
export function resetTelescopeRuntime(): void {
  runtime.store = null;
  runtime.requestWatcherEnabled = false;
  runtime.requestCapture = null;
  runtime.requestEnrichment = null;
  runtime.registry = null;
  runtime.selfPath = null;
  runtime.enabledWatchers.clear();
  enabledWatcherSources.clear();
  runtime.tenantWatchers.clear();
  runtime.entryEvents = null;
  runtime.paused = false;
  runtime.recordHeartbeat = false;
  runtime.diagnosisCoordinator = null;
  runtime.cpuProfiler = null;
  runtime.queueManager = null;
  runtime.aiMetrics = null;
  runtime.fleet = null;
  runtime.healthChecks = null;
  runtime.reporter = null;
  runtime.probePaths.clear();
  runtime.ignoreRequestPaths = [];
}
