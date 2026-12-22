import { AGENT_METRIC_EVENTS } from '../ai_metrics/agent_events.js';
import { type AiUsageSummary, summarizeAiUsage } from '../ai_metrics/ai_usage.js';
import { type Entry, EntryType, EXCEPTION_ENTRY_TYPES, isExceptionType } from '../entry.js';
import {
  detectNPlusOne,
  detectNPlusOnePatterns,
  type NPlusOneInsight,
  type NPlusOnePattern,
} from '../query/n_plus_one.js';
import type { RequestKind } from '../request_watcher.js';
import type { EntryQuery, TelescopeStore, TraceIdRow } from '../store.js';
import { type ScreenStats, summarizeScreens } from './screens.js';
import {
  estimateLatencyPercentiles,
  type FamilyLatency,
  familyLabel,
  type StatsResult,
  summarizeStats,
} from './stats.js';
import {
  bucketTimeseries,
  bucketTimeseriesFromCounts,
  type TimeseriesReport,
} from './timeseries.js';
import {
  asRequestLabel,
  asRequestUserLabel,
  summarizeTraces,
  type TraceSummary,
} from './traces.js';
import { buildWaterfall, type Waterfall } from './waterfall.js';

const DEFAULT_BUCKETS = 60;
const MAX_BUCKETS = 500;
const DEFAULT_SLOW_MS = 100;
/** Safety cap on entries scanned per analytics request; surfaced via `truncated`. */
const DEFAULT_SCAN_CAP = 50_000;
const DEFAULT_NPLUSONE_THRESHOLD = 3;
/** The content fields a trace summary reads (a request's `method`, `url` and `user`). */
const TRACE_SUMMARY_FIELDS = ['method', 'url', 'user'];

export interface StatsQuery {
  /** Required — stats are computed per entry type. */
  type: string;
  windowMs: number;
  buckets?: number;
  /**
   * How many exception groups to return. The default (8) is a dashboard-card
   * default: it is right for the Overview tile and wrong for the Exceptions screen,
   * where capping at 8 means the 9th most common exception is not merely
   * out-of-sight, it is unreachable. That screen asks for more.
   */
  topExceptions?: number;
}

export interface ScreensQuery {
  windowMs: number;
  /** Only page visits, only API calls, or only assets. Omit for all. */
  kind?: RequestKind;
  limit?: number;
}

export interface AiQuery {
  windowMs: number;
  /** Spend timeseries buckets. Default 24. */
  buckets?: number;
  /** Rows per spend breakdown (feature / model / actor). Default 10. */
  top?: number;
  /** Rows in the runs table. Default 50. */
  runs?: number;
}

export interface TimeseriesQuery {
  windowMs: number;
  buckets?: number;
  /** Optionally scope the series to a single entry type. */
  type?: string;
}

export interface MetricsServiceOptions {
  /** Threshold (ms) at/above which an entry counts as slow. Default 100. */
  slowMs?: number;
  defaultBuckets?: number;
  scanCap?: number;
  /** Minimum repetitions to flag an N+1 loop. Default 3. */
  nPlusOneThreshold?: number;
}

/**
 * Read-only analytics over the {@link TelescopeStore}: per-type stats (latency
 * percentiles, family/cache/status/exception breakdowns), throughput timeseries,
 * a trace list, a per-trace span waterfall, and N+1 query detection.
 *
 * Storage-agnostic — it works through the {@link TelescopeStore.list} interface
 * only (newest-first), never a specific provider. Analysis reads ALREADY-redacted
 * stored entries, so redaction is never bypassed.
 */
export class MetricsService {
  private readonly slowMs: number;
  private readonly defaultBuckets: number;
  private readonly scanCap: number;
  private readonly nPlusOneThreshold: number;

  constructor(
    private readonly store: TelescopeStore,
    options: MetricsServiceOptions = {},
  ) {
    this.slowMs = options.slowMs ?? DEFAULT_SLOW_MS;
    this.defaultBuckets = options.defaultBuckets ?? DEFAULT_BUCKETS;
    this.scanCap = options.scanCap ?? DEFAULT_SCAN_CAP;
    this.nPlusOneThreshold = options.nPlusOneThreshold ?? DEFAULT_NPLUSONE_THRESHOLD;
  }

  /** Per-type analytics over a trailing window. */
  async getStats(query: StatsQuery): Promise<StatsResult> {
    if (!Number.isFinite(query.windowMs) || query.windowMs <= 0) {
      throw new RangeError(`windowMs must be a positive, finite number (got ${query.windowMs}).`);
    }
    const buckets = this.clampBuckets(query.buckets);
    const windowEnd = new Date();
    const windowStart = new Date(windowEnd.getTime() - query.windowMs);

    const { entries, truncated } = await this.collectForStats(query.type, windowStart);

    // Histogram-based percentile estimate over the windowed durations — the
    // storage-agnostic stand-in for the NestJS rollup fast path. count/max/slow
    // stay raw-derived inside summarizeStats.
    const durations: number[] = [];
    for (const entry of entries) {
      if (typeof entry.durationMs === 'number') durations.push(entry.durationMs);
    }
    const latencyPercentiles = estimateLatencyPercentiles(durations);

    const result = summarizeStats({
      entries,
      type: query.type,
      ...(query.topExceptions !== undefined ? { topExceptions: query.topExceptions } : {}),
      windowStart,
      windowEnd,
      windowMs: query.windowMs,
      buckets,
      slowMs: this.slowMs,
      truncated,
      ...(latencyPercentiles !== undefined ? { latencyPercentiles } : {}),
    });
    if (result.families !== undefined) await this.labelFamilies(result.families, entries);
    return result;
  }

  /**
   * Fill in the labels of `families` from a read by id. A family is labelled from
   * its newest entry, which a content-less scan returned without the SQL.
   */
  private async labelFamilies(families: FamilyLatency[], entries: Entry[]): Promise<void> {
    const needed = new Set(families.map((family) => family.familyHash));
    const newest = new Map<string, Entry>();
    for (const entry of entries) {
      const familyHash = entry.familyHash;
      if (familyHash === null || newest.has(familyHash) || !needed.has(familyHash)) continue;
      newest.set(familyHash, entry);
      // Entries are newest-first, so the first hit per family is its newest; once
      // every returned family has one, there is nothing left to look for.
      if (newest.size === needed.size) break;
    }
    await Promise.all(
      families.map(async (family) => {
        const sample = newest.get(family.familyHash);
        if (sample === undefined || sample.content !== null) return;
        const full = await this.store.get(sample.id);
        if (full !== null) family.label = familyLabel(full.content);
      }),
    );
  }

  /** Throughput time-series over a trailing window (total + per-type per bucket). */
  async getTimeseries(query: TimeseriesQuery): Promise<TimeseriesReport> {
    if (!Number.isFinite(query.windowMs) || query.windowMs <= 0) {
      throw new RangeError(`windowMs must be a positive, finite number (got ${query.windowMs}).`);
    }
    const buckets = this.clampBuckets(query.buckets);
    const windowEnd = new Date();
    const windowStart = new Date(windowEnd.getTime() - query.windowMs);
    // Fast path: the chart needs only `createdAt` and `type`, and a store that can
    // count per bucket gives us exactly that — instead of `select('*')` shipping every
    // entry's `content` blob out of the database so we can throw it away.
    if (typeof this.store.countByBucket === 'function') {
      const spanMs = Math.max(1, windowEnd.getTime() - windowStart.getTime());
      const rows = await this.store.countByBucket({
        after: windowStart,
        before: windowEnd,
        bucketMs: Math.max(1, Math.floor(spanMs / Math.max(1, buckets))),
        ...(query.type !== undefined ? { type: query.type } : {}),
      });
      return bucketTimeseriesFromCounts(rows, windowStart, windowEnd, buckets);
    }

    const { entries } = await this.collect({
      after: windowStart,
      omitContent: true,
      ...(query.type !== undefined ? { type: query.type } : {}),
    });
    return bucketTimeseries(entries, windowStart, windowEnd, buckets);
  }

  /**
   * Recent traces, newest-last-seen first, one page at a time. `size` is the page
   * size and `page` is 1-based — the `{ page, size }` shape every `@adonis-agora/*`
   * library paginates with (mirrors `@adonis-agora/filter`).
   *
   * The store picks the page of trace ids (a newest-first walk when it can — see
   * {@link TelescopeStore.pageTraceIds}, else a `GROUP BY` — see
   * {@link TelescopeStore.listTraceIds}) and only THEN do we fetch the entries of
   * those traces. That ordering is the whole point: grouping first meant reading up
   * to `scanCap` entries to answer a request for 50 traces, and on a busy table the
   * chattiest watcher filled that budget before the interesting traces were reached
   * — the screen was both slow AND incomplete.
   *
   * A store without the capability falls back to scan-and-group, which is what this
   * method always used to do.
   */
  async getTraces(size = 50, page = 1): Promise<TraceSummary[]> {
    const pageSize = Math.max(0, Math.floor(size));
    const pageNumber = Math.max(1, Math.floor(page));
    const skip = (pageNumber - 1) * pageSize;

    if (typeof this.store.pageTraceIds === 'function') {
      if (pageSize === 0) return [];
      const ids = await this.store.pageTraceIds({ size: skip + pageSize });
      return this.summarizeTraceIds(ids.slice(skip));
    }

    if (typeof this.store.listTraceIds !== 'function') {
      const { entries } = await this.collect({});
      return summarizeTraces(entries, { limit: pageSize + skip }).slice(skip);
    }

    const rows = await this.store.listTraceIds({ size: pageSize, page: pageNumber });
    return this.summarizeTraceIds(rows);
  }

  /**
   * One page of traces plus whether another page exists — what a Prev/Next pager needs.
   *
   * `hasMore` is a one-ROW-ID probe at the next page's offset, not a `COUNT(DISTINCT
   * trace_id)` over the very table the paging exists to stop scanning, and not an
   * over-fetch of every preceding page (which is what asking for `size * page + 1`
   * rows would cost on a deep page). The probe reads trace ids only — no entries.
   */
  async getTracesPage(size = 50, page = 1): Promise<{ rows: TraceSummary[]; hasMore: boolean }> {
    const pageSize = Math.max(0, Math.floor(size));
    const pageNumber = Math.max(1, Math.floor(page));
    if (typeof this.store.pageTraceIds === 'function') {
      const { rows, hasMore } = await this.getTracesSlice({
        offset: (pageNumber - 1) * pageSize,
        size: pageSize,
      });
      return { rows, hasMore };
    }
    const rows = await this.getTraces(pageSize, pageNumber);
    if (pageSize === 0 || rows.length < pageSize) return { rows, hasMore: false };

    // `{ size: 1, page: pageSize * pageNumber + 1 }` is exactly the first row AFTER
    // this page: offset `(page - 1) * size` with `size = 1` collapses to `pageSize *
    // pageNumber`.
    const nextPage = pageSize * pageNumber + 1;
    const hasMore =
      typeof this.store.listTraceIds === 'function'
        ? (await this.store.listTraceIds({ size: 1, page: nextPage })).length > 0
        : (await this.getTraces(1, nextPage)).length > 0;
    return { rows, hasMore };
  }

  /**
   * The traces list from position `offset`, or right after `cursor` (the last trace of the
   * previous page) — what the cursor-paged `/metrics/traces` serves. `last` is the page's last
   * trace as the store ordered it: the cursor of the next page.
   *
   * With a store that pages by keyset ({@link TelescopeStore.pageTraceIds}), a cursor costs one
   * page of rows whatever its depth; an offset (paging backward, or an older cursor) walks the
   * traces before it once. One extra trace id tells whether a next page exists. A store without
   * it pages by offset and ignores the cursor.
   */
  async getTracesSlice(query: {
    offset: number;
    size: number;
    cursor?: TraceIdRow;
  }): Promise<{ rows: TraceSummary[]; hasMore: boolean; last: TraceIdRow | null }> {
    const offset = Math.max(0, Math.floor(query.offset));
    const size = Math.max(0, Math.floor(query.size));
    if (size === 0) return { rows: [], hasMore: false, last: null };

    if (typeof this.store.pageTraceIds === 'function') {
      const ids =
        query.cursor !== undefined
          ? await this.store.pageTraceIds({ size: size + 1, cursor: query.cursor })
          : (await this.store.pageTraceIds({ size: offset + size + 1 })).slice(offset);
      const page = ids.slice(0, size);
      return {
        rows: await this.summarizeTraceIds(page),
        hasMore: ids.length > size,
        last: page[page.length - 1] ?? null,
      };
    }

    // `getTracesPage` pages by `{ page, size }`; an offset that is not a multiple of the size (a
    // client that changed `first` mid-walk) reads from the top and drops the head.
    const aligned = offset % size === 0;
    const result = aligned
      ? await this.getTracesPage(size, offset / size + 1)
      : await this.getTracesPage(offset + size, 1);
    return {
      rows: aligned ? result.rows : result.rows.slice(offset),
      hasMore: result.hasMore,
      last: null,
    };
  }

  /**
   * Summaries of these traces, in this order, from their entries: one `trace_id IN (...)` read.
   * Only request labels (`method`/`url`) and users are read from content; a store that can fetch
   * entries by id ({@link TelescopeStore.getMany}) gets the trace entries WITHOUT content and
   * then hydrates only the newest request entries needed for each trace's labels. Any other
   * store falls back to projecting `method`, `url` and `user` in the single list read.
   */
  private async summarizeTraceIds(rows: TraceIdRow[]): Promise<TraceSummary[]> {
    if (rows.length === 0) return [];
    const traceIds = rows.map((row) => row.traceId);
    if (typeof this.store.getMany !== 'function') {
      const entries = await this.store.list({
        traceIds,
        size: this.scanCap,
        contentFields: TRACE_SUMMARY_FIELDS,
      });
      return this.orderTraceSummaries(rows, entries);
    }

    const entries = await this.store.list({
      traceIds,
      size: this.scanCap,
      omitContent: true,
    });

    // Request entries per trace in list order (newest-first). A trace's labels come from the
    // newest request that carries a url and the newest one that carries a user — not always
    // the same entry, so walk older requests until both are found.
    interface TraceLabels {
      entries: Entry[];
      index: number;
      rootDone: boolean;
      userDone: boolean;
    }
    const states = new Map<string, TraceLabels>();
    for (const entry of entries) {
      if (entry.type !== EntryType.Request || entry.traceId === null) continue;
      let state = states.get(entry.traceId);
      if (state === undefined) {
        state = { entries: [], index: 0, rootDone: false, userDone: false };
        states.set(entry.traceId, state);
      }
      state.entries.push(entry);
    }

    const fetched = new Map<string, unknown>();
    for (;;) {
      const idsToFetch: string[] = [];
      for (const state of states.values()) {
        while (state.index < state.entries.length && !(state.rootDone && state.userDone)) {
          const entry = state.entries[state.index]!;
          if (entry.content === null && !fetched.has(entry.id)) {
            idsToFetch.push(entry.id);
            break;
          }
          const content = entry.content !== null ? entry.content : fetched.get(entry.id);
          if (!state.rootDone) {
            if (asRequestLabel(content) !== undefined) state.rootDone = true;
          }
          if (!state.userDone) {
            if (asRequestUserLabel(content) !== undefined) state.userDone = true;
          }
          state.index += 1;
        }
      }
      if (idsToFetch.length === 0) break;
      const stored = await this.store.getMany(idsToFetch);
      for (const entry of stored) fetched.set(entry.id, entry.content);
      // An id that vanished between the two reads still advances the walk instead of retrying.
      for (const id of idsToFetch) if (!fetched.has(id)) fetched.set(id, null);
    }

    const hydrated =
      fetched.size === 0
        ? entries
        : entries.map((entry) =>
            entry.content === null && fetched.has(entry.id)
              ? { ...entry, content: fetched.get(entry.id) }
              : entry,
          );
    return this.orderTraceSummaries(rows, hydrated);
  }

  private orderTraceSummaries(rows: TraceIdRow[], entries: Entry[]): TraceSummary[] {
    const byId = new Map(
      summarizeTraces(entries, { limit: rows.length }).map((summary) => [summary.traceId, summary]),
    );
    // The page keeps the order the store chose for it, so the cursor taken from its last row
    // matches the last row shown.
    return rows.flatMap((row) => {
      const summary = byId.get(row.traceId);
      return summary === undefined ? [] : [summary];
    });
  }

  /**
   * Per-route traffic over a window — what the "screens" view is built on.
   *
   * Windowed and type-filtered at the store, so this reads `request` entries only
   * rather than the whole table.
   */
  async getScreens(query: ScreensQuery): Promise<ScreenStats[]> {
    const windowStart = new Date(Date.now() - query.windowMs);
    const { entries } = await this.collect({ type: EntryType.Request, after: windowStart });
    return summarizeScreens(entries, {
      ...(query.kind !== undefined ? { kind: query.kind } : {}),
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
    });
  }

  /**
   * The AI screen: spend, agent runs and unpriced calls over a window, from the `diagnostic`
   * entries the generic watcher records for `agora:agent:*`.
   *
   * One indexed read per event (`familyHash` is `agent:<event>`), so a busy app's other
   * diagnostics never crowd the agent events out of the scan budget.
   */
  async getAi(query: AiQuery): Promise<AiUsageSummary & { truncated: boolean }> {
    if (!Number.isFinite(query.windowMs) || query.windowMs <= 0) {
      throw new RangeError(`windowMs must be a positive, finite number (got ${query.windowMs}).`);
    }
    const windowEnd = new Date();
    const windowStart = new Date(windowEnd.getTime() - query.windowMs);
    const reads = await Promise.all(
      AGENT_METRIC_EVENTS.map((event) =>
        this.collect({
          type: EntryType.Diagnostic,
          familyHash: `agent:${event}`,
          after: windowStart,
        }),
      ),
    );
    const entries = reads.flatMap((read) => read.entries);
    const summary = summarizeAiUsage(entries, {
      windowStart,
      windowEnd,
      ...(query.buckets !== undefined ? { buckets: this.clampBuckets(query.buckets) } : {}),
      ...(query.top !== undefined ? { top: clampCount(query.top, 50) } : {}),
      ...(query.runs !== undefined ? { runsLimit: clampCount(query.runs, 200) } : {}),
    });
    return { ...summary, truncated: reads.some((read) => read.truncated) };
  }

  /** The span waterfall for a single trace, or `null` when the trace is empty. */
  async getWaterfall(traceId: string): Promise<Waterfall | null> {
    const entries = await this.store.list({ traceId });
    return buildWaterfall(entries);
  }

  /**
   * N+1 query patterns within a single trace (loop attribution + wasted-time
   * ranking). The store returns newest-first; the detector needs oldest-first
   * record order to attribute the driving parent, so we reverse.
   */
  async getNPlusOne(traceId: string, threshold?: number): Promise<NPlusOnePattern[]> {
    const entries = await this.store.list({ traceId });
    const ordered = [...entries].reverse();
    return detectNPlusOnePatterns(ordered, {
      threshold: threshold ?? this.nPlusOneThreshold,
    });
  }

  /** Flat family-count N+1 insights within a single trace. */
  async getNPlusOneFlat(traceId: string, threshold?: number): Promise<NPlusOneInsight[]> {
    const entries = await this.store.list({ traceId });
    const ordered = [...entries].reverse();
    return detectNPlusOne(ordered, threshold ?? this.nPlusOneThreshold);
  }

  private clampBuckets(buckets: number | undefined): number {
    return Math.min(MAX_BUCKETS, Math.max(1, Math.floor(buckets ?? this.defaultBuckets)));
  }

  /** Fetch entries matching `query` (newest-first), capped at `scanCap`. */
  private async collect(query: EntryQuery): Promise<{ entries: Entry[]; truncated: boolean }> {
    const entries = await this.store.list({ ...query, size: this.scanCap });
    return { entries, truncated: entries.length >= this.scanCap };
  }

  /**
   * Entries for a stats window. Asking for an EXCEPTION type collects both
   * `exception` and `client_exception`: a browser-reported error is an error, and
   * scoping to one while silently dropping the other is what left the dashboard's
   * exception view empty during a front-end-only incident — while the alert poller,
   * which has always read both, was paging on it.
   *
   * One `list` per type (rather than a multi-type query) because `EntryQuery.type`
   * is a single value in the store contract; this mirrors what the alert poller
   * already does with {@link EXCEPTION_ENTRY_TYPES}. `truncated` is sticky: if
   * EITHER scan hit the cap the window is incomplete.
   */
  private async collectForStats(
    type: string,
    after: Date,
  ): Promise<{ entries: Entry[]; truncated: boolean }> {
    if (!isExceptionType(type)) {
      // Request stats only read `status`, so project that one field. Cache stats
      // need `operation`/`key` and its content is tiny — reading the whole content
      // is cheaper than two JSON extracts. Every other type's stats come from the
      // scalar columns (query families are labelled afterwards by id).
      if (type === EntryType.Request) {
        return this.collect({ type, after, contentFields: STATS_REQUEST_FIELDS });
      }
      if (type === EntryType.Cache) {
        return this.collect({ type, after });
      }
      return this.collect({ type, after, omitContent: true });
    }

    const results = await Promise.all(
      EXCEPTION_ENTRY_TYPES.map((exceptionType) =>
        this.collect({ type: exceptionType, after, contentFields: STATS_EXCEPTION_FIELDS }),
      ),
    );
    return {
      entries: results.flatMap((result) => result.entries),
      truncated: results.some((result) => result.truncated),
    };
  }
}

/** The content fields each stats path actually reads (projected by stores that can). */
const STATS_REQUEST_FIELDS = ['status'];
const STATS_EXCEPTION_FIELDS = ['name', 'message'];

/** A row count in `[1, max]`; a non-finite value falls back to `max`. */
function clampCount(value: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(1, Math.floor(value))) : max;
}
