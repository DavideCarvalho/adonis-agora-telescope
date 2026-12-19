import type { ApplicationService } from '@adonisjs/core/types';
import type { ExceptionEntryContent } from '../ai/diagnoser.js';
import { configKey } from '../config_compare.js';
import type { Entry } from '../entry.js';
import { MetricsService } from '../metrics/metrics_service.js';
import { getTelescopeRuntime } from '../registry.js';
import type { TelescopeStore } from '../store.js';
import type { ResolvedAlerts } from './alert_rule.js';
import { Alerter } from './alerter.js';
import { AlerterService, isFleetRule, type MetricSource } from './alerter_service.js';
import { defineConfig, resolveConfig, type TelescopeAlertsConfig } from './define_config.js';
import { ExceptionPoller } from './exception_source.js';
import { type CheckStateSource, publishedCheckStates } from './integrations/health.js';
import { HeartbeatMonitor } from './integrations/heartbeats.js';
import { StatusPageSync } from './integrations/status_pages.js';

/** Provider-supplied config resolution for {@link TelescopeAlertsService.reload}. */
export interface TelescopeAlertsConfigHooks {
  /**
   * Resolve a configProvider/plain source (or validate an explicit input) and return both the raw
   * config (used for change detection of declarative channels/rules) and the resolved runtime form.
   */
  resolve: (
    input?: TelescopeAlertsConfig,
  ) => Promise<{ raw: TelescopeAlertsConfig; config: ResolvedAlerts }>;
}

interface ActiveAlertsConfig {
  raw: TelescopeAlertsConfig;
  config: ResolvedAlerts;
}

/**
 * The reloadable runtime behind `@adonis-agora/telescope/alerts`: owns the exception poller, the
 * exception-rate/every-exception alerter, the interval metric/fleet rule service and the uptime
 * integrations (heartbeats/status pages). Bound as a singleton by `TelescopeAlertsProvider`.
 *
 * A reload validates the next config first, then builds only the components whose config changed
 * (alerts engine, heartbeat monitor, status-page sync) before stopping/starting them; a failure
 * keeps the previous config running. The exception poller and metric alert service resolve the
 * active telescope store per read, so a core store reload is followed without restarting alerts.
 */
export class TelescopeAlertsService {
  private active: ActiveAlertsConfig | undefined;
  private poller: ExceptionPoller | null = null;
  private alerterService: AlerterService | null = null;
  private heartbeats: HeartbeatMonitor | null = null;
  private statusPages: StatusPageSync | null = null;
  private readonly hooks: TelescopeAlertsConfigHooks;
  private readonly metricServices = new WeakMap<TelescopeStore, MetricsService>();
  private reloadQueue: Promise<void> = Promise.resolve();
  private booted = false;

  constructor(_app: ApplicationService, hooks: TelescopeAlertsConfigHooks) {
    this.hooks = hooks;
  }

  /** The resolved alerts config currently applied, or `undefined` before boot/shutdown. */
  get currentConfig(): ResolvedAlerts | undefined {
    return this.active?.config;
  }

  /** Whether the exception poller is currently running. */
  get polling(): boolean {
    return this.poller !== null;
  }

  /**
   * Resolve the config and start the enabled components (called by
   * `TelescopeAlertsProvider.boot()`). Mirrors the provider's historical degradation: a missing
   * telescope store starts only the uptime integrations; a failing start is console-logged.
   */
  async boot(): Promise<void> {
    if (this.booted) return;
    this.booted = true;
    const loaded = await this.hooks.resolve();
    this.active = { raw: loaded.raw, config: loaded.config };
    const config = loaded.config;
    if (!config.enabled) return;

    this.startUptimeOnBoot(config);

    const store = getTelescopeRuntime().store;
    if (store === null) return;
    const desired = this.buildEngine(config, true);
    this.poller = desired.poller;
    this.alerterService = desired.alerterService;
    this.startEngine(true);
  }

  private startUptimeOnBoot(config: ResolvedAlerts): void {
    const source: CheckStateSource = config.checkStates ?? live;
    const heartbeats = config.heartbeats ?? [];
    const statusPages = config.statusPages ?? [];
    try {
      if (heartbeats.length > 0) {
        this.heartbeats = new HeartbeatMonitor({ heartbeats, source });
        this.heartbeats.start();
      }
      if (statusPages.length > 0) {
        this.statusPages = new StatusPageSync({ statusPages, source });
        this.statusPages.start();
      }
    } catch (err) {
      console.error(
        `TelescopeAlertsProvider: failed to start uptime integrations: ${asMessage(err)}`,
      );
    }
  }

  /** Start the poller / metric alert service, logging (not throwing) failures. */
  private startEngine(logErrors: boolean): void {
    try {
      this.poller?.start();
    } catch (err) {
      if (logErrors) {
        console.error(
          `TelescopeAlertsProvider: failed to start the alert poller: ${asMessage(err)}`,
        );
      }
      this.poller = null;
    }
    try {
      this.alerterService?.start();
    } catch (err) {
      if (logErrors) {
        console.error(
          `TelescopeAlertsProvider: failed to start the metric alerter: ${asMessage(err)}`,
        );
      }
      this.alerterService = null;
    }
  }

  private buildEngine(
    config: ResolvedAlerts,
    logFleetWarning: boolean,
  ): { poller: ExceptionPoller; alerterService: AlerterService | null } {
    const runtime = getTelescopeRuntime();
    const coordinator = runtime.diagnosisCoordinator;
    const diagnose = coordinator?.isConfigured()
      ? (entry: Entry) => coordinator.diagnoseSummary(entry as Entry<ExceptionEntryContent>)
      : undefined;
    const alerter = new Alerter({
      alerts: config,
      ...(diagnose !== undefined ? { diagnose } : {}),
    });
    const poller = new ExceptionPoller({
      // Getter: a live core reload replaces the runtime store without restarting alerts.
      store: () => getTelescopeRuntime().store,
      alerter,
      intervalMs: config.intervalMs,
    });
    const hasMetricRule = config.rules.some(
      (rule) => rule.type === 'metric-threshold' || isFleetRule(rule),
    );
    if (logFleetWarning && config.rules.some(isFleetRule) && runtime.fleet === null) {
      console.warn(
        'TelescopeAlertsProvider: fleet rules (instances-up, restart-loop, check-down, entries-dropped) need the fleet: they run on a control plane or a standalone app with `fleet` on.',
      );
    }
    const alerterService = hasMetricRule
      ? new AlerterService({
          alerts: config,
          metrics: this.dynamicMetricsSource(),
          // Read per evaluation: the core provider publishes the fleet at boot.
          fleet: () => getTelescopeRuntime().fleet,
        })
      : null;
    return { poller, alerterService };
  }

  private dynamicMetricsSource(): MetricSource {
    return {
      getStats: async (query) => {
        const store = getTelescopeRuntime().store;
        if (store === null) {
          throw new Error('the telescope store is not booted');
        }
        let service = this.metricServices.get(store);
        if (service === undefined) {
          service = new MetricsService(store);
          this.metricServices.set(store, service);
        }
        return service.getStats(query);
      },
    };
  }

  /**
   * Live config reload. Without arguments re-resolves `config/telescope_alerts.ts` (plain config or
   * `configProvider`, falling back to `telescope.alerts_config`); with an argument validates and
   * applies that config. Validation/builds happen before the swap; only components whose config
   * changed are restarted (toggling `enabled`/rules/channels restarts the alert engine; uptime
   * monitors restart only when their config or `checkStates` changed). On failure this throws and
   * the previous config keeps running. The service singleton stays the same.
   */
  reload(nextConfig?: TelescopeAlertsConfig): Promise<ResolvedAlerts> {
    const run = this.reloadQueue.then(
      () => this.performReload(nextConfig),
      () => this.performReload(nextConfig),
    );
    this.reloadQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async performReload(nextInput?: TelescopeAlertsConfig): Promise<ResolvedAlerts> {
    if (!this.booted || this.active === undefined) {
      throw new Error(
        '[@adonis-agora/telescope/alerts] reload() is only available after TelescopeAlertsProvider.boot()',
      );
    }
    const previous = this.active;
    const loaded = await this.hooks.resolve(nextInput);
    const next = loaded.config;

    const engineKey = (raw: TelescopeAlertsConfig, config: ResolvedAlerts) =>
      configKey(
        {
          enabled: raw.enabled,
          channels: raw.channels,
          rules: raw.rules,
          dashboardUrl: raw.dashboardUrl,
          every: raw.every,
          cooldown: raw.cooldown,
          instanceId: raw.instanceId,
          geoLookup: raw.geoLookup,
          intervalMs: config.intervalMs,
          cooldownMs: config.cooldownMs,
        },
        'identity',
      );
    const heartbeatsKey = (raw: TelescopeAlertsConfig) =>
      configKey({ heartbeats: raw.heartbeats, checkStates: raw.checkStates }, 'identity');
    const statusPagesKey = (raw: TelescopeAlertsConfig) =>
      configKey({ statusPages: raw.statusPages, checkStates: raw.checkStates }, 'identity');

    const store = getTelescopeRuntime().store;
    const nextHeartbeatsList = next.heartbeats ?? [];
    const nextStatusPageList = next.statusPages ?? [];
    const desiredHeartbeats = next.enabled && nextHeartbeatsList.length > 0;
    const desiredStatusPages = next.enabled && nextStatusPageList.length > 0;
    const desiredEngine = next.enabled && store !== null;

    const heartbeatsChanged =
      previous.raw.enabled !== loaded.raw.enabled ||
      heartbeatsKey(previous.raw) !== heartbeatsKey(loaded.raw) ||
      desiredHeartbeats !== (this.heartbeats !== null);
    const statusPagesChanged =
      previous.raw.enabled !== loaded.raw.enabled ||
      statusPagesKey(previous.raw) !== statusPagesKey(loaded.raw) ||
      desiredStatusPages !== (this.statusPages !== null);
    const engineChanged =
      previous.raw.enabled !== loaded.raw.enabled ||
      engineKey(previous.raw, previous.config) !== engineKey(loaded.raw, next) ||
      desiredEngine !== (this.poller !== null);

    // Build every changed component before touching the live ones.
    const source: CheckStateSource = next.checkStates ?? live;
    const nextHeartbeats = heartbeatsChanged
      ? desiredHeartbeats
        ? new HeartbeatMonitor({ heartbeats: nextHeartbeatsList, source })
        : null
      : this.heartbeats;
    const nextStatusPages = statusPagesChanged
      ? desiredStatusPages
        ? new StatusPageSync({ statusPages: nextStatusPageList, source })
        : null
      : this.statusPages;
    let nextEngine: { poller: ExceptionPoller; alerterService: AlerterService | null } | null =
      null;
    if (engineChanged) {
      if (desiredEngine) {
        const built = this.buildEngine(next, false);
        nextEngine = built;
      }
    }

    if (!heartbeatsChanged && !statusPagesChanged && !engineChanged) {
      this.active = { raw: loaded.raw, config: next };
      return next;
    }

    const old = {
      heartbeats: this.heartbeats,
      statusPages: this.statusPages,
      poller: this.poller,
      alerterService: this.alerterService,
    };
    if (heartbeatsChanged) old.heartbeats?.stop();
    if (statusPagesChanged) old.statusPages?.stop();
    if (engineChanged) {
      old.poller?.stop();
      old.alerterService?.stop();
    }

    try {
      if (heartbeatsChanged) nextHeartbeats?.start();
      if (statusPagesChanged) nextStatusPages?.start();
      if (engineChanged) {
        nextEngine?.poller.start();
        nextEngine?.alerterService?.start();
      }
    } catch (error) {
      // Stop anything newly started and restart the old components so the previous config keeps
      // running; the live references were not swapped yet.
      if (heartbeatsChanged) {
        nextHeartbeats?.stop();
        old.heartbeats?.start();
      }
      if (statusPagesChanged) {
        nextStatusPages?.stop();
        old.statusPages?.start();
      }
      if (engineChanged) {
        nextEngine?.poller.stop();
        nextEngine?.alerterService?.stop();
        old.poller?.start();
        old.alerterService?.start();
      }
      throw error;
    }

    this.active = { raw: loaded.raw, config: next };
    this.heartbeats = nextHeartbeats;
    this.statusPages = nextStatusPages;
    this.poller = engineChanged ? (nextEngine?.poller ?? null) : this.poller;
    this.alerterService = engineChanged
      ? (nextEngine?.alerterService ?? null)
      : this.alerterService;
    return next;
  }

  shutdown(): void {
    try {
      this.heartbeats?.stop();
      this.statusPages?.stop();
    } catch {
      // never throw out of shutdown
    }
    this.heartbeats = null;
    this.statusPages = null;
    try {
      this.poller?.stop();
    } catch {
      // never throw out of shutdown
    }
    try {
      this.alerterService?.stop();
    } catch {
      // never throw out of shutdown
    }
    this.poller = null;
    this.alerterService = null;
    this.active = undefined;
    this.booted = false;
    this.reloadQueue = Promise.resolve();
  }
}

/** The published source, read now; no states when none is published. */
function live(): ReturnType<CheckStateSource> {
  const published = publishedCheckStates();
  return published === null ? [] : published();
}

function asMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
