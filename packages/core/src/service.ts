import type { ResolvedTelescopeConfig, TelescopeConfig } from './define_config.js';
import type { Entry } from './entry.js';
import {
  type PulseQuery,
  PulseService,
  type PulseServiceOptions,
  type PulseSummary,
} from './metrics/pulse.js';
import type { EntryQuery, TelescopeStore } from './store.js';

/** A `{ familyHash | tag, count }` aggregate for top-N style summaries. */
export interface CountBucket {
  key: string;
  count: number;
}

/**
 * Provider-supplied reload hooks for {@link TelescopeService.reload}. A hand-built service has
 * none: live reload needs the provider that owns the watchers, pruner and runtime slot.
 */
export interface TelescopeServiceConfigHooks {
  /** Re-resolve `config/telescope.ts` (or validate `nextConfig`) and apply it atomically. */
  reload: (nextConfig?: TelescopeConfig) => Promise<ResolvedTelescopeConfig>;
  /** The resolved config currently applied, when built by the provider. */
  config?: () => ResolvedTelescopeConfig | undefined;
}

/**
 * The headless query API over recorded entries — what a future dashboard, an
 * `inspector` endpoint, or your own controller reads. Thin facade over a
 * {@link TelescopeStore} with a couple of convenience aggregates the recorded
 * `tags`/`familyHash` make cheap.
 */
export class TelescopeService {
  /** Lazily-built pulse aggregator over the store (created on first `getHealth`). */
  private pulseService: PulseService | null = null;
  private store: TelescopeStore;
  private pulseOptions: PulseServiceOptions;
  private readonly configHooks: TelescopeServiceConfigHooks | undefined;

  constructor(
    store: TelescopeStore,
    /** Defaults for the {@link getHealth} pulse rollup (window, cards, top-N). */
    pulseOptions: PulseServiceOptions = {},
    options: { configHooks?: TelescopeServiceConfigHooks } = {},
  ) {
    this.store = store;
    this.pulseOptions = pulseOptions;
    this.configHooks = options.configHooks;
  }

  /** The underlying store, for advanced callers (and the provider's shutdown). */
  get telescopeStore(): TelescopeStore {
    return this.store;
  }

  /** The resolved config currently applied by the provider, when this service is provider-bound. */
  get config(): ResolvedTelescopeConfig | undefined {
    return this.configHooks?.config?.();
  }

  /**
   * Live config reload without a redeploy. With no argument, re-resolves the stored
   * `config/telescope.ts` source (a plain config object or a `configProvider` from
   * `@adonisjs/core`) and applies it. Pass a config to validate and apply it directly.
   *
   * Validation and every build happen before the swap; if anything throws, the previous config
   * keeps serving. This singleton stays the same and its store/pulse view is updated in place, so
   * application code holding it sees the new entries. See `TelescopeProvider.reload` for the full
   * scope and the boot-only fields refused with a clear error.
   */
  reload(nextConfig?: TelescopeConfig): Promise<ResolvedTelescopeConfig> {
    if (this.configHooks === undefined) {
      throw new Error(
        '[@adonis-agora/telescope] reload() is only available on the TelescopeService bound by TelescopeProvider (config/telescope.ts). Register the telescope provider, or call reload() on that service.',
      );
    }
    return this.configHooks.reload(nextConfig);
  }

  /**
   * Swap the store and pulse defaults in place (called by the provider after a successful reload).
   * Resets the lazily-built pulse aggregator so it reads the new store/settings.
   *
   * @internal
   */
  applyStore(store: TelescopeStore, pulseOptions: PulseServiceOptions = {}): void {
    this.store = store;
    this.pulseOptions = pulseOptions;
    this.pulseService = null;
  }

  /**
   * The aggregated "at a glance" health rollup (slowest entries, error rate,
   * throughput, top exceptions, cache hit ratio, slow route/outgoing/job
   * hotspots, N+1, load-by-user) over a trailing window. Reads the store on
   * demand through a {@link PulseService}; `query.windowMs` overrides the
   * configured default for a single call.
   */
  getHealth(query?: PulseQuery): Promise<PulseSummary> {
    this.pulseService ??= new PulseService(this.store, this.pulseOptions);
    return this.pulseService.getHealth(query ?? {});
  }

  /** List entries matching `query`, newest-first. */
  list(query?: EntryQuery): Promise<Entry[]> {
    return this.store.list(query);
  }

  /** Fetch one entry by id, or `null`. */
  find(id: string): Promise<Entry | null> {
    return this.store.get(id);
  }

  /** Every entry recorded under a given trace id, newest-first. */
  byTrace(traceId: string): Promise<Entry[]> {
    return this.store.list({ traceId });
  }

  /** Total number of stored entries. */
  count(): Promise<number> {
    return this.store.count();
  }

  /**
   * Top-N busiest groups by `familyHash` (e.g. the busiest `lib:event` pairs, or
   * grouped exceptions), optionally scoped to a `type`. Newest data wins ties via
   * the store's newest-first ordering.
   */
  async topFamilies(limit = 10, type?: string): Promise<CountBucket[]> {
    if (typeof this.store.countFamilies === 'function') {
      return this.store.countFamilies(type !== undefined ? { limit, type } : { limit });
    }
    const counts = new Map<string, number>();
    const query: EntryQuery = { omitContent: true, ...(type !== undefined ? { type } : {}) };
    for (const entry of await this.store.list(query)) {
      if (!entry.familyHash) continue;
      counts.set(entry.familyHash, (counts.get(entry.familyHash) ?? 0) + 1);
    }
    return toSortedBuckets(counts, limit);
  }

  /** Top-N most common tags across stored entries, optionally by prefix. */
  async topTags(limit = 10, prefix?: string): Promise<CountBucket[]> {
    if (typeof this.store.countTags === 'function') {
      return this.store.countTags(prefix !== undefined ? { limit, prefix } : { limit });
    }
    const counts = new Map<string, number>();
    for (const entry of await this.store.list({ omitContent: true })) {
      for (const tag of entry.tags) {
        if (prefix !== undefined && !tag.startsWith(prefix)) continue;
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return toSortedBuckets(counts, limit);
  }
}

function toSortedBuckets(counts: Map<string, number>, limit: number): CountBucket[] {
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}
