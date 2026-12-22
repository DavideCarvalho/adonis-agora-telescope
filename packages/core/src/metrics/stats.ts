import { type Entry, EntryType, isExceptionType } from '../entry.js';
import { buildHistogram, estimatePercentileFromHistogram } from './rollup.js';
import { bucketTimeseries, type TimeseriesReport } from './timeseries.js';

/**
 * Per-type analytics over a window of stored entries. Ported from
 * `nestjs-telescope`'s `metrics/stats.ts`, adapted to the Adonis entry content
 * shapes (request `status`, cache `operation` enum + `key`, exception `name`).
 * Pure: callers fetch the windowed entries and supply the window bounds.
 */

export interface LatencyStats {
  count: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  slow: number;
}

export interface FamilyLatency {
  familyHash: string;
  label: string;
  count: number;
  p50: number;
  p99: number;
}

export interface CacheStats {
  hits: number;
  misses: number;
  sets: number;
  hitRatio: number;
  topKeys: { key: string; count: number }[];
}

export interface StatusBreakdown {
  '2xx': number;
  '3xx': number;
  '4xx': number;
  '5xx': number;
  other: number;
}

export interface ExceptionGroupStats {
  /** The family key — the entry's `familyHash` when present, else `${class}: ${message}`. */
  key: string;
  /**
   * The entry type this group came from — `exception` or `client_exception`.
   *
   * Present so a UI can link a group to the entries it actually contains. Without
   * it a dashboard has to guess, and the only guess available was `exception` —
   * which sent every click on a browser error to a filtered list that, by
   * construction, could not contain it.
   *
   * A group spans one type in practice: entries are grouped by `familyHash`, and
   * the hash of a server throw never collides with a browser report. When two
   * entries of different types do share a key, this is the type of the first one
   * seen in the window.
   */
  type: string;
  class: string;
  message: string;
  count: number;
  /** Most recent occurrence in the window. */
  lastAt: Date;
  /** Per-bucket occurrence counts, aligned to the report's `overTime` buckets. */
  overTime: number[];
}

export interface StatsResult {
  type: string;
  windowMs: number;
  total: number;
  /** Throughput over the window — reuses {@link bucketTimeseries}. */
  overTime: TimeseriesReport;
  /** Present for types whose entries carry a `durationMs`. */
  latency?: LatencyStats;
  /** Query only: top families by p99. */
  families?: FamilyLatency[];
  /** Cache only. */
  cache?: CacheStats;
  /** Request only. */
  status?: StatusBreakdown;
  /** Exception only: top groups by class+message, with count, last-seen, over-time. */
  exceptions?: ExceptionGroupStats[];
  /** Caller-supplied: whether the scan hit its cap. */
  truncated: boolean;
}

/** Pre-estimated p50/p95/p99 (ms) supplied by a histogram-backed caller to
 *  replace the raw-scan percentiles. count/max/slow stay raw. */
export interface LatencyPercentilesOverride {
  p50: number;
  p95: number;
  p99: number;
}

export interface SummarizeStatsInput {
  entries: Entry[];
  type: string;
  windowStart: Date;
  windowEnd: Date;
  windowMs: number;
  buckets: number;
  slowMs: number;
  truncated: boolean;
  topFamilies?: number;
  topKeys?: number;
  topExceptions?: number;
  /** When provided, p50/p95/p99 in the latency block are taken from these
   *  histogram estimates instead of the raw-scan computation. */
  latencyPercentiles?: LatencyPercentilesOverride;
}

const DEFAULT_TOP_FAMILIES = 8;
const DEFAULT_TOP_KEYS = 8;
const DEFAULT_TOP_EXCEPTIONS = 8;
const MAX_FAMILY_LABEL_LENGTH = 60;

/** Nearest-rank percentile over a NON-EMPTY ascending array; 0 for empty.
 *  `q` in [0,1]; `idx = clamp(ceil(q*n)-1, 0, n-1)`. */
export function percentile(sortedAscending: number[], q: number): number {
  const n = sortedAscending.length;
  if (n === 0) return 0;
  const rawIndex = Math.ceil(q * n) - 1;
  const index = Math.min(n - 1, Math.max(0, rawIndex));
  return sortedAscending[index] ?? 0;
}

/**
 * Estimate p50/p95/p99 over a set of durations using the latency histogram,
 * clamped to the exact max so a percentile is never reported above the observed
 * maximum. Returns `undefined` when there are no samples (shape parity with the
 * raw path's "no durations ⇒ no latency"). This is the storage-agnostic stand-in
 * for the NestJS RollupStore fast path; the equivalence spec proves it agrees
 * with the raw-scan percentile within one bucket-width.
 */
export function estimateLatencyPercentiles(
  durations: number[],
): LatencyPercentilesOverride | undefined {
  if (durations.length === 0) return undefined;
  const histogram = buildHistogram(durations);
  // A loop, not `Math.max(...durations)`: spreading a large array overflows the stack.
  let max = Number.NEGATIVE_INFINITY;
  for (const duration of durations) if (duration > max) max = duration;
  return {
    p50: Math.min(estimatePercentileFromHistogram(histogram, 0.5), max),
    p95: Math.min(estimatePercentileFromHistogram(histogram, 0.95), max),
    p99: Math.min(estimatePercentileFromHistogram(histogram, 0.99), max),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function computeLatency(
  entries: readonly Pick<Entry, 'durationMs'>[],
  slowMs: number,
  percentiles?: LatencyPercentilesOverride,
): LatencyStats | undefined {
  // With pre-estimated percentiles, only count/max/slow are needed: one pass and no
  // durations array/sort (the caller replaces the raw percentiles anyway).
  if (percentiles !== undefined) {
    let count = 0;
    let slow = 0;
    let max = Number.NEGATIVE_INFINITY;
    for (const entry of entries) {
      if (typeof entry.durationMs !== 'number') continue;
      count += 1;
      if (entry.durationMs >= slowMs) slow += 1;
      if (entry.durationMs > max) max = entry.durationMs;
    }
    if (count === 0) return undefined;
    return { count, p50: percentiles.p50, p95: percentiles.p95, p99: percentiles.p99, max, slow };
  }
  const durations: number[] = [];
  let slow = 0;
  for (const entry of entries) {
    if (typeof entry.durationMs === 'number') {
      durations.push(entry.durationMs);
      if (entry.durationMs >= slowMs) slow += 1;
    }
  }
  if (durations.length === 0) return undefined;
  durations.sort((a, b) => a - b);
  return {
    count: durations.length,
    p50: percentile(durations, 0.5),
    p95: percentile(durations, 0.95),
    p99: percentile(durations, 0.99),
    max: durations[durations.length - 1] ?? 0,
    slow,
  };
}

interface FamilyAccumulator {
  durations: number[];
  label: string;
}

/** The label of a query family, from one of its entries' content. */
export function familyLabel(content: unknown): string {
  if (isRecord(content) && typeof content.sql === 'string') {
    return content.sql.slice(0, MAX_FAMILY_LABEL_LENGTH);
  }
  return '';
}

function computeFamilies(entries: Entry[], topFamilies: number): FamilyLatency[] {
  const groups = new Map<string, FamilyAccumulator>();
  for (const entry of entries) {
    if (entry.familyHash === null) continue;
    const existing = groups.get(entry.familyHash);
    if (existing) {
      if (typeof entry.durationMs === 'number') existing.durations.push(entry.durationMs);
    } else {
      groups.set(entry.familyHash, {
        durations: typeof entry.durationMs === 'number' ? [entry.durationMs] : [],
        label: familyLabel(entry.content),
      });
    }
  }

  const families: FamilyLatency[] = [];
  for (const [familyHash, group] of groups) {
    const durations = [...group.durations].sort((a, b) => a - b);
    families.push({
      familyHash,
      label: group.label,
      count: durations.length,
      p50: percentile(durations, 0.5),
      p99: percentile(durations, 0.99),
    });
  }

  families.sort(
    (a, b) => b.p99 - a.p99 || b.count - a.count || a.familyHash.localeCompare(b.familyHash),
  );
  return families.slice(0, topFamilies);
}

export function computeCache(entries: Entry[], topKeys: number): CacheStats {
  let hits = 0;
  let misses = 0;
  let sets = 0;
  const keyCounts = new Map<string, number>();

  for (const entry of entries) {
    const content = entry.content;
    if (!isRecord(content)) continue;
    const operation = content.operation;
    if (typeof operation !== 'string') continue;
    const key = typeof content.key === 'string' ? content.key : null;
    if (key !== null) keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
    // Adonis cache ops: 'hit' | 'miss' | 'write' | 'delete' | 'clear'.
    if (operation === 'write') sets += 1;
    else if (operation === 'hit') hits += 1;
    else if (operation === 'miss') misses += 1;
  }

  const denominator = hits + misses;
  const ranked = [...keyCounts.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, topKeys);

  return {
    hits,
    misses,
    sets,
    hitRatio: denominator === 0 ? 0 : hits / denominator,
    topKeys: ranked,
  };
}

/** The HTTP status code from a request entry's content (Adonis records `status`). */
function statusOf(content: unknown): number | null {
  if (!isRecord(content)) return null;
  const status = content.status;
  return typeof status === 'number' ? status : null;
}

/** Count one request status code into the {@link StatusBreakdown} bucket it falls in. */
export function addStatusCode(breakdown: StatusBreakdown, code: number | null): void {
  if (code !== null && code >= 200 && code < 300) breakdown['2xx'] += 1;
  else if (code !== null && code >= 300 && code < 400) breakdown['3xx'] += 1;
  else if (code !== null && code >= 400 && code < 500) breakdown['4xx'] += 1;
  else if (code !== null && code >= 500 && code < 600) breakdown['5xx'] += 1;
  else breakdown.other += 1;
}

export function computeStatus(entries: Entry[]): StatusBreakdown {
  const breakdown: StatusBreakdown = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0 };
  for (const entry of entries) addStatusCode(breakdown, statusOf(entry.content));
  return breakdown;
}

interface ExceptionAccumulator {
  type: string;
  class: string;
  message: string;
  count: number;
  lastAt: Date;
  overTime: number[];
}

/** Adonis exception content fields (`name` is the error class, plus `message`). */
function exceptionFields(content: unknown): { class: string; message: string } | null {
  if (!isRecord(content)) return null;
  const className = typeof content.name === 'string' ? content.name : 'Error';
  const message = typeof content.message === 'string' ? content.message : '';
  return { class: className, message };
}

function exceptionKey(entry: Entry, fields: { class: string; message: string }): string {
  return entry.familyHash ?? `${fields.class}: ${fields.message}`;
}

/** The bucket index a timestamp falls into; mirrors {@link bucketTimeseries}. */
function bucketIndexFor(
  createdAt: Date,
  windowStart: Date,
  windowEnd: Date,
  bucketCount: number,
): number {
  const count = Math.max(1, Math.floor(bucketCount));
  const startMs = windowStart.getTime();
  const spanMs = Math.max(1, windowEnd.getTime() - startMs);
  const bucketMs = Math.max(1, Math.floor(spanMs / count));
  const rawIndex = Math.floor((createdAt.getTime() - startMs) / bucketMs);
  return Math.min(count - 1, Math.max(0, rawIndex));
}

export function computeExceptions(
  entries: Entry[],
  windowStart: Date,
  windowEnd: Date,
  buckets: number,
  topExceptions: number,
): ExceptionGroupStats[] {
  const bucketCount = Math.max(1, Math.floor(buckets));
  // `overTime` is allocated lazily: a singleton group only remembers its one bucket
  // (no bucket array at all) and gets its array only if it makes the top list. A
  // high-cardinality error window can have thousands of singletons while a handful
  // of groups repeat, so this keeps the one-pass cost without the per-group arrays.
  const groups = new Map<
    string,
    Omit<ExceptionAccumulator, 'overTime'> & { firstBucket: number; overTime?: number[] }
  >();

  for (const entry of entries) {
    const fields = exceptionFields(entry.content);
    if (fields === null) continue;
    const key = exceptionKey(entry, fields);
    const index = bucketIndexFor(entry.createdAt, windowStart, windowEnd, bucketCount);
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      if (entry.createdAt > existing.lastAt) existing.lastAt = entry.createdAt;
      if (existing.overTime === undefined) {
        const overTime = new Array<number>(bucketCount).fill(0);
        overTime[existing.firstBucket] = 1;
        overTime[index] = (overTime[index] ?? 0) + 1;
        existing.overTime = overTime;
      } else {
        existing.overTime[index] = (existing.overTime[index] ?? 0) + 1;
      }
    } else {
      groups.set(key, {
        type: entry.type,
        class: fields.class,
        message: fields.message,
        count: 1,
        lastAt: entry.createdAt,
        firstBucket: index,
      });
    }
  }

  return [...groups.entries()]
    .map(([key, group]) => ({ key, ...group }))
    .sort(
      (a, b) =>
        b.count - a.count || b.lastAt.getTime() - a.lastAt.getTime() || a.key.localeCompare(b.key),
    )
    .slice(0, topExceptions)
    .map(({ firstBucket, overTime, ...group }) => {
      let series = overTime;
      if (series === undefined) {
        series = new Array<number>(bucketCount).fill(0);
        series[firstBucket] = 1;
      }
      return { ...group, overTime: series };
    });
}

/**
 * Aggregate a window of entries into per-type analytics: latency percentiles,
 * query-family breakdown, cache hit/miss, request status breakdown, exception
 * groups, and a throughput time-series. Pure.
 */
export function summarizeStats(input: SummarizeStatsInput): StatsResult {
  const {
    entries,
    type,
    windowStart,
    windowEnd,
    windowMs,
    buckets,
    slowMs,
    truncated,
    topFamilies = DEFAULT_TOP_FAMILIES,
    topKeys = DEFAULT_TOP_KEYS,
    topExceptions = DEFAULT_TOP_EXCEPTIONS,
    latencyPercentiles,
  } = input;

  const overTime = bucketTimeseries(entries, windowStart, windowEnd, buckets);
  // When the caller supplied histogram percentile estimates, computeLatency takes
  // them directly (count/max/slow stay raw-derived) without sorting the durations.
  const latency = computeLatency(entries, slowMs, latencyPercentiles);

  const result: StatsResult = {
    type,
    windowMs,
    total: entries.length,
    overTime,
    truncated,
  };

  if (latency !== undefined) result.latency = latency;
  if (type === EntryType.Query) {
    const families = computeFamilies(entries, topFamilies);
    if (families.length > 0) result.families = families;
  }
  if (type === EntryType.Cache) result.cache = computeCache(entries, topKeys);
  if (type === EntryType.Request) result.status = computeStatus(entries);
  // Both `exception` and `client_exception` get the exception analytics: the
  // grouping is by class+message, which reads identically for a server throw and
  // a browser-reported one. Gating on `EntryType.Exception` alone left the
  // client_exception view with no groups at all.
  if (isExceptionType(type)) {
    const exceptions = computeExceptions(entries, windowStart, windowEnd, buckets, topExceptions);
    if (exceptions.length > 0) result.exceptions = exceptions;
  }

  return result;
}
