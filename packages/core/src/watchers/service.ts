import type { ApplicationService } from '@adonisjs/core/types';
import { configKey } from '../config_compare.js';
import {
  clearEnabledWatchers,
  getTelescopeRuntime,
  replaceEnabledWatchers,
  setTelescopeQueueManager,
} from '../registry.js';
import { CACHE_EVENTS, CacheWatcher } from './cache_watcher.js';
import {
  type ResolvedTelescopeWatchersConfig,
  type TelescopeWatchersConfig,
  type WatcherName,
} from './define_config.js';
import type { EmitterLike } from './emitter.js';
import { EventsWatcher } from './events_watcher.js';
import { HttpClientWatcher } from './http_client_watcher.js';
import { type LoggerLike, LogsWatcher } from './logs_watcher.js';
import { LucidQueryWatcher } from './lucid_query_watcher.js';
import { MailWatcher } from './mail_watcher.js';
import { ProfilingWatcher } from './profiling_watcher.js';
import { type QueueLike, QueueManagerDriver } from './queue_manager.js';
import { QueueWatcher } from './queue_watcher.js';
import { RedisWatcher } from './redis_watcher.js';
import { type ScheduleRegistration, ScheduleWatcher } from './schedule_watcher.js';

/** Provider-supplied config resolution for {@link TelescopeWatchersService.reload}. */
export interface TelescopeWatchersConfigHooks {
  /** Resolve a configProvider/plain config source (or validate an explicit input). */
  resolve: (input?: TelescopeWatchersConfig) => Promise<ResolvedTelescopeWatchersConfig>;
}

/** One active watcher (or live control-surface driver) plus its lifecycle handles. */
interface ActiveWatcher {
  name: WatcherName;
  signature: string;
  instance: unknown;
  start: () => void;
  stop: () => void;
}

const ALL_WATCHERS: readonly WatcherName[] = [
  'query',
  'mail',
  'cache',
  'http-client',
  'logs',
  'queue',
  'events',
  'redis',
  'profiling',
  'schedule',
  'queue-manager',
];

const EMITTER_WATCHERS = new Set<WatcherName>(['query', 'mail', 'cache', 'events']);

/** This watcher's share of the resolved config as a stable comparison key (`'off'` when disabled). */
function signatureFor(name: WatcherName, config: ResolvedTelescopeWatchersConfig): string {
  if (!config.enabled || !config.watchers.has(name)) return 'off';
  switch (name) {
    case 'query':
      return configKey({ enabled: true, config: config.query }, 'structural');
    case 'cache':
      return configKey({ enabled: true, config: config.cache }, 'structural');
    case 'redis':
      return configKey({ enabled: true, config: config.redis }, 'structural');
    case 'http-client':
      return configKey({ enabled: true, config: config.httpClient }, 'structural');
    case 'profiling':
      return configKey({ enabled: true, config: config.profiling }, 'structural');
    case 'schedule':
      return configKey({ enabled: true, config: config.schedule }, 'structural');
    case 'queue-manager':
      return configKey({ enabled: true, config: config.queueManager }, 'structural');
    default:
      return 'on';
  }
}

interface WatcherDependencies {
  emitter: EmitterLike | null;
  logger: LoggerLike | null;
  redisManager: unknown;
  queueService: QueueLike | null;
  scheduleRegistrations: readonly ScheduleRegistration[];
}

/**
 * The reloadable runtime behind `@adonis-agora/telescope/watchers`: resolves the watchers config
 * (plain object, `configProvider` or explicit input), starts/stops the per-technology watchers and
 * owns the live Queue Manager driver slot + the enabled-watchers report. Bound as a singleton by
 * `TelescopeWatchersProvider`.
 */
export class TelescopeWatchersService {
  private config: ResolvedTelescopeWatchersConfig | undefined;
  private readonly entries = new Map<WatcherName, ActiveWatcher>();
  private readonly hooks: TelescopeWatchersConfigHooks;
  private reloadQueue: Promise<void> = Promise.resolve();
  private booted = false;

  constructor(
    private readonly app: ApplicationService,
    hooks: TelescopeWatchersConfigHooks,
  ) {
    this.hooks = hooks;
  }

  /** The resolved watchers config currently applied, or `undefined` before boot/shutdown. */
  get currentConfig(): ResolvedTelescopeWatchersConfig | undefined {
    return this.config;
  }

  /** The watcher/capability names currently started (sorted). */
  get startedWatchers(): string[] {
    return [...this.entries.keys()].sort();
  }

  /**
   * Resolve the config and start the enabled watchers. Called once by
   * `TelescopeWatchersProvider.boot()`. A missing emitter degrades to recording nothing (matching
   * the provider's historical boot behaviour); a missing logger/redis/queue peer is logged or
   * treated as an inert dependency per watcher.
   */
  async boot(): Promise<void> {
    if (this.booted) return;
    this.booted = true;
    const config = await this.hooks.resolve();
    this.config = config;
    if (!config.enabled) {
      replaceEnabledWatchers('watchers', []);
      return;
    }

    let emitter: EmitterLike;
    try {
      emitter = (await this.app.container.make('emitter')) as unknown as EmitterLike;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`TelescopeWatchersProvider: could not resolve the emitter: ${message}`);
      return;
    }

    const deps = await this.resolveDependencies(
      ALL_WATCHERS.filter((name) => signatureFor(name, config) !== 'off'),
      emitter,
      false,
    );
    replaceEnabledWatchers('watchers', config.watchers);
    for (const name of ALL_WATCHERS) {
      if (signatureFor(name, config) === 'off') continue;
      try {
        const entry = this.buildEntry(name, config, deps);
        if (entry === null) continue;
        entry.start();
        this.entries.set(name, entry);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`TelescopeWatchersProvider: failed to start ${name} watcher: ${message}`);
      }
    }
  }

  /**
   * Live config reload. With no argument, re-resolves the stored source (`config/telescope_watchers.ts`,
   * including a `configProvider`, falling back to `telescope.watchers_config`). With an argument,
   * validates and applies that config. Validation and dependency resolution happen before any live
   * watcher is touched; only watchers whose enablement/tuning changed are restarted, so unaffected
   * watchers keep their subscriptions. On failure this throws and the previous config keeps
   * running. The service singleton and its `startedWatchers` view stay the same.
   */
  reload(nextConfig?: TelescopeWatchersConfig): Promise<ResolvedTelescopeWatchersConfig> {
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

  private async resolveDependencies(
    names: readonly WatcherName[],
    emitter: EmitterLike | null,
    strict: boolean,
  ): Promise<WatcherDependencies> {
    let logger: LoggerLike | null = null;
    if (names.includes('logs')) {
      try {
        logger = (await this.app.container.make('logger')) as unknown as LoggerLike;
      } catch (err) {
        if (strict) throw err;
        const message = err instanceof Error ? err.message : String(err);
        console.error(`TelescopeWatchersProvider: could not resolve the logger: ${message}`);
      }
    }
    let redisManager: unknown = null;
    if (names.includes('redis')) {
      try {
        redisManager = await this.app.container.make('redis');
      } catch {
        redisManager = null;
      }
    }
    let queueService: QueueLike | null = null;
    if (names.includes('queue-manager')) {
      try {
        queueService = (await this.app.container.make('queue')) as unknown as QueueLike;
      } catch {
        queueService = null;
      }
    }
    const activeSchedule = this.entries.get('schedule')?.instance;
    const scheduleRegistrations =
      activeSchedule instanceof ScheduleWatcher ? activeSchedule.snapshotRegistrations() : [];
    return { emitter, logger, redisManager, queueService, scheduleRegistrations };
  }

  private buildEntry(
    name: WatcherName,
    config: ResolvedTelescopeWatchersConfig,
    deps: WatcherDependencies,
  ): ActiveWatcher | null {
    const signature = signatureFor(name, config);
    switch (name) {
      case 'query': {
        const watcher = new LucidQueryWatcher({
          slowMs: config.query.slowMs,
          captureBindings: config.query.captureBindings,
          ignoreConnections: config.query.ignoreConnections,
          normalize: config.query.normalize,
          ignore: config.query.ignore,
          ignoreTables: config.query.ignoreTables,
          minMs: config.query.minMs,
          sampleRate: config.query.sampleRate,
        });
        return {
          name,
          signature,
          instance: watcher,
          start: () => watcher.start(requireEmitter(deps.emitter, name)),
          stop: () => watcher.stop(),
        };
      }
      case 'mail': {
        const watcher = new MailWatcher();
        return {
          name,
          signature,
          instance: watcher,
          start: () => watcher.start(requireEmitter(deps.emitter, name)),
          stop: () => watcher.stop(),
        };
      }
      case 'cache': {
        const watcher = new CacheWatcher(CACHE_EVENTS, config.cache);
        return {
          name,
          signature,
          instance: watcher,
          start: () => watcher.start(requireEmitter(deps.emitter, name)),
          stop: () => watcher.stop(),
        };
      }
      case 'events': {
        const watcher = new EventsWatcher();
        return {
          name,
          signature,
          instance: watcher,
          start: () => watcher.start(requireEmitter(deps.emitter, name)),
          stop: () => watcher.stop(),
        };
      }
      case 'http-client': {
        const watcher = new HttpClientWatcher({
          slowMs: config.httpClient.slowMs,
          ignoreHosts: config.httpClient.ignoreHosts,
          captureBodies: config.httpClient.captureBodies,
        });
        return {
          name,
          signature,
          instance: watcher,
          start: () => watcher.start(),
          stop: () => watcher.stop(),
        };
      }
      case 'logs': {
        if (deps.logger === null) {
          throw new Error('could not resolve the logger for the logs watcher');
        }
        const logger = deps.logger;
        const watcher = new LogsWatcher();
        return {
          name,
          signature,
          instance: watcher,
          start: () => watcher.start(logger),
          stop: () => watcher.stop(),
        };
      }
      case 'queue': {
        const watcher = new QueueWatcher();
        return {
          name,
          signature,
          instance: watcher,
          start: () => watcher.start(),
          stop: () => watcher.stop(),
        };
      }
      case 'redis': {
        const watcher = new RedisWatcher(deps.redisManager, {
          ignoreCommands: config.redis.ignoreCommands,
          ignoreKeys: config.redis.ignoreKeys,
          ignoreConnections: config.redis.ignoreConnections,
          sampleRate: config.redis.sampleRate,
          floodWarnPerMinute: config.redis.floodWarnPerMinute,
          captureValues: config.redis.captureValues,
        });
        return {
          name,
          signature,
          instance: watcher,
          start: () => watcher.start(),
          stop: () => watcher.stop(),
        };
      }
      case 'profiling': {
        const watcher = new ProfilingWatcher({
          slowMs: config.profiling.slowMs,
          minDurationMs: config.profiling.minDurationMs,
        });
        return {
          name,
          signature,
          instance: watcher,
          start: () => watcher.start(),
          stop: () => watcher.stop(),
        };
      }
      case 'schedule': {
        const watcher = new ScheduleWatcher({ slowMs: config.schedule.slowMs });
        watcher.restoreRegistrations(deps.scheduleRegistrations);
        return {
          name,
          signature,
          instance: watcher,
          start: () => watcher.start(),
          stop: () => watcher.stop(),
        };
      }
      case 'queue-manager': {
        const driver = new QueueManagerDriver(deps.queueService, {
          queues: config.queueManager.queues,
          ...(config.queueManager.adapter !== undefined
            ? { adapter: config.queueManager.adapter }
            : {}),
        });
        return {
          name,
          signature,
          instance: driver,
          start: () => setTelescopeQueueManager(driver),
          stop: () => {
            if (getTelescopeRuntime().queueManager === driver) setTelescopeQueueManager(null);
          },
        };
      }
      default:
        return null;
    }
  }

  private async performReload(
    nextInput?: TelescopeWatchersConfig,
  ): Promise<ResolvedTelescopeWatchersConfig> {
    if (!this.booted || this.config === undefined) {
      throw new Error(
        '[@adonis-agora/telescope/watchers] reload() is only available after TelescopeWatchersProvider.boot()',
      );
    }
    const previous = this.config;
    const next = await this.hooks.resolve(nextInput);

    const affected = ALL_WATCHERS.filter((name) => {
      const wasOn = signatureFor(name, previous) !== 'off';
      const isOn = signatureFor(name, next) !== 'off';
      if (signatureFor(name, previous) !== signatureFor(name, next)) return true;
      if (isOn && !this.entries.has(name)) return true;
      if (!isOn && wasOn && this.entries.has(name)) return true;
      return false;
    });
    if (affected.length === 0) {
      this.config = next;
      return next;
    }

    const nextOn = affected.filter((name) => signatureFor(name, next) !== 'off');
    const needsEmitter = nextOn.some((name) => EMITTER_WATCHERS.has(name));
    let emitter: EmitterLike | null = null;
    if (needsEmitter) {
      try {
        emitter = (await this.app.container.make('emitter')) as unknown as EmitterLike;
      } catch (err) {
        throw new Error(
          `[@adonis-agora/telescope/watchers] could not resolve the emitter for reload: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    const deps = await this.resolveDependencies(nextOn, emitter, true);
    const planned = new Map<WatcherName, ActiveWatcher>();
    for (const name of nextOn) {
      const entry = this.buildEntry(name, next, deps);
      if (entry !== null) planned.set(name, entry);
    }

    // Commit: stop only affected old entries, then start the replacements. On a start failure,
    // stop what started and restart the old entries so the previous config keeps running.
    const removed: Array<{ name: WatcherName; entry: ActiveWatcher }> = [];
    for (const name of affected) {
      const old = this.entries.get(name);
      if (old === undefined) continue;
      try {
        old.stop();
      } catch {
        // stopping a watcher must never block reload
      }
      removed.push({ name, entry: old });
      this.entries.delete(name);
    }
    const started: WatcherName[] = [];
    try {
      for (const [name, entry] of planned) {
        entry.start();
        this.entries.set(name, entry);
        started.push(name);
      }
    } catch (error) {
      for (const name of started) {
        const entry = this.entries.get(name);
        try {
          entry?.stop();
        } catch {
          // ignore rollback failure
        }
        this.entries.delete(name);
      }
      for (const { name, entry } of removed) {
        try {
          entry.start();
          this.entries.set(name, entry);
        } catch {
          // best-effort rollback
        }
      }
      throw error;
    }

    this.config = next;
    replaceEnabledWatchers('watchers', next.enabled ? next.watchers : []);
    return next;
  }

  /** Stop every watcher and clear the runtime slots this service owns. */
  shutdown(): void {
    for (const entry of this.entries.values()) {
      try {
        entry.stop();
      } catch {
        // never throw out of shutdown
      }
    }
    this.entries.clear();
    setTelescopeQueueManager(null);
    clearEnabledWatchers('watchers');
    this.config = undefined;
    this.booted = false;
    this.reloadQueue = Promise.resolve();
  }
}

function requireEmitter(emitter: EmitterLike | null, name: WatcherName): EmitterLike {
  if (emitter === null) {
    throw new Error(
      `[@adonis-agora/telescope/watchers] no emitter resolved for the ${name} watcher`,
    );
  }
  return emitter;
}
