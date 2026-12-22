import { type Entry, EntryType } from '../entry.js';
import { appOfEntry } from './waterfall.js';

/** A per-trace summary row for the dashboard's trace list. */
export interface TraceSummary {
  traceId: string;
  /** Number of entries that share this traceId. */
  entryCount: number;
  /** Distinct entry types in the trace, sorted ascending. */
  types: string[];
  /** Earliest `createdAt` across the trace's entries. */
  firstAt: Date;
  /** Latest `createdAt` across the trace's entries. */
  lastAt: Date;
  /** Sum of non-null `durationMs` across the trace's entries. */
  totalDurationMs: number;
  /** The request entry's "METHOD url" label, when the trace has one. */
  rootLabel?: string;
  /** The request entry's user label (`email` ?? `id`), when the trace has one. */
  userLabel?: string;
  /**
   * The apps the trace crossed (their `app:<id>` tags), the one that started it first. Empty when no entry
   * carries one (a single app recording for itself).
   */
  apps: string[];
}

export interface SummarizeTracesOptions {
  limit?: number;
}

const DEFAULT_LIMIT = 50;

/** Narrows an entry's content to a request label (`METHOD url`). The Adonis
 *  request watcher records `{ method, url }` content. */
export function asRequestLabel(content: unknown): string | undefined {
  if (typeof content !== 'object' || content === null) return undefined;
  const record = content as Record<string, unknown>;
  const url = typeof record.url === 'string' ? record.url : undefined;
  if (url === undefined) return undefined;
  const method = typeof record.method === 'string' ? record.method : undefined;
  return method !== undefined ? `${method} ${url}` : url;
}

/** Extract the request entry's user label (`email` ?? `id`) from its content, when present. */
export function asRequestUserLabel(content: unknown): string | undefined {
  if (typeof content !== 'object' || content === null) return undefined;
  const record = content as { user?: unknown };
  if (typeof record.user !== 'object' || record.user === null) return undefined;
  const user = record.user as { id?: unknown; email?: unknown };
  if (typeof user.email === 'string' && user.email.length > 0) return user.email;
  return typeof user.id === 'string' ? user.id : undefined;
}

interface TraceAccumulator {
  traceId: string;
  entryCount: number;
  types: Set<string>;
  firstAt: Date;
  lastAt: Date;
  totalDurationMs: number;
  rootLabel?: string;
  userLabel?: string;
  /** Each app's earliest entry (epoch ms): the list is ordered by it. */
  apps: Map<string, number>;
}

/**
 * Groups window entries by `traceId` (null trace ids skipped) into a summary per
 * distinct trace, sorted by `lastAt` desc and sliced to `limit`. Ported from
 * `nestjs-telescope`'s `metrics/traces.ts`. Pure.
 */
export function summarizeTraces(
  entries: Entry[],
  options: SummarizeTracesOptions = {},
): TraceSummary[] {
  const limit = Math.max(0, Math.floor(options.limit ?? DEFAULT_LIMIT));
  const byTrace = new Map<string, TraceAccumulator>();

  for (const entry of entries) {
    const traceId = entry.traceId;
    if (traceId === null) continue;

    let accumulator = byTrace.get(traceId);
    if (accumulator === undefined) {
      accumulator = {
        traceId,
        entryCount: 0,
        types: new Set<string>(),
        firstAt: entry.createdAt,
        lastAt: entry.createdAt,
        totalDurationMs: 0,
        apps: new Map(),
      };
      byTrace.set(traceId, accumulator);
    }

    accumulator.entryCount += 1;
    const app = appOfEntry(entry);
    if (app !== undefined) {
      const at = entry.createdAt.getTime() - (entry.durationMs ?? 0);
      const seen = accumulator.apps.get(app);
      if (seen === undefined || at < seen) accumulator.apps.set(app, at);
    }
    accumulator.types.add(entry.type);
    if (entry.createdAt.getTime() < accumulator.firstAt.getTime()) {
      accumulator.firstAt = entry.createdAt;
    }
    if (entry.createdAt.getTime() > accumulator.lastAt.getTime()) {
      accumulator.lastAt = entry.createdAt;
    }
    if (entry.durationMs !== null) {
      accumulator.totalDurationMs += entry.durationMs;
    }
    if (accumulator.rootLabel === undefined && entry.type === EntryType.Request) {
      const label = asRequestLabel(entry.content);
      if (label !== undefined) accumulator.rootLabel = label;
    }
    if (accumulator.userLabel === undefined && entry.type === EntryType.Request) {
      const label = asRequestUserLabel(entry.content);
      if (label !== undefined) accumulator.userLabel = label;
    }
  }

  const summaries: TraceSummary[] = [];
  for (const accumulator of byTrace.values()) {
    summaries.push({
      traceId: accumulator.traceId,
      entryCount: accumulator.entryCount,
      types: [...accumulator.types].sort(),
      firstAt: accumulator.firstAt,
      lastAt: accumulator.lastAt,
      totalDurationMs: accumulator.totalDurationMs,
      apps: [...accumulator.apps].sort((a, b) => a[1] - b[1]).map(([app]) => app),
      ...(accumulator.rootLabel !== undefined ? { rootLabel: accumulator.rootLabel } : {}),
      ...(accumulator.userLabel !== undefined ? { userLabel: accumulator.userLabel } : {}),
    });
  }

  summaries.sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
  return summaries.slice(0, limit);
}
