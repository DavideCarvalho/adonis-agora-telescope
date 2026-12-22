import { randomUUID } from 'node:crypto';
import { currentTraceId } from '../context_accessor.js';
import {
  type BatchOrigin,
  type Entry,
  type RecordInput,
  resolveCreatedAt,
  resolveEntryId,
} from '../entry.js';
import { resolveOrigin } from '../origin_scope.js';
import type {
  BucketCountQuery,
  BucketCountRow,
  EntryQuery,
  FamilyCountQuery,
  KeyCountRow,
  TagCountQuery,
  TelescopeStore,
  TraceIdQuery,
  TraceIdRow,
  TracePageQuery,
} from '../store.js';

/** Options for {@link InMemoryTelescopeStore}. */
export interface InMemoryStoreOptions {
  /**
   * Hard cap on retained entries. When exceeded, the oldest entries are evicted
   * (ring-buffer semantics) so an unbounded process can never OOM. Default 1000.
   */
  maxEntries?: number;
}

/**
 * The default, dependency-free {@link TelescopeStore}: a bounded in-process ring
 * buffer. Ideal for development and tests; production deployments that need
 * cross-process or durable storage swap in the `lucid` driver (or any store
 * implementing the same contract).
 */
export class InMemoryTelescopeStore implements TelescopeStore {
  private readonly maxEntries: number;
  /**
   * Retained entries, OLDEST-first, starting at {@link head}. Appending at the end and
   * advancing `head` to evict keeps `record()` O(1) amortized — an `unshift` + `pop`
   * pair moved every retained pointer on each write, which with a large `maxEntries`
   * dominated the cost of recording. Readers walk it backwards (newest-first).
   */
  private slots: (Entry | undefined)[] = [];
  /** Index of the oldest live entry in {@link slots}; everything before it is evicted. */
  private head = 0;
  private readonly byId = new Map<string, Entry>();
  private sequence = 0;

  constructor(options: InMemoryStoreOptions = {}) {
    const max = options.maxEntries ?? 1000;
    this.maxEntries = max > 0 ? max : 1000;
  }

  async record<TContent>(input: RecordInput<TContent>): Promise<Entry<TContent>> {
    // A given id already stored: the same entry again (a retried send), stored once.
    if (input.id !== undefined) {
      const existing = this.byId.get(input.id);
      if (existing !== undefined) return existing as Entry<TContent>;
    }
    const traceId = input.traceId !== undefined ? input.traceId : currentTraceId();
    const origin: BatchOrigin = resolveOrigin(input.origin);
    const entry: Entry<TContent> = {
      id: input.id !== undefined ? resolveEntryId(input.id) : randomUUID(),
      type: input.type,
      familyHash: input.familyHash ?? null,
      content: input.content,
      tags: input.tags ?? [],
      sequence: this.sequence++,
      durationMs: input.durationMs ?? null,
      origin,
      traceId,
      createdAt: input.createdAt !== undefined ? resolveCreatedAt(input.createdAt) : new Date(),
    };

    this.insertInOrder(entry as Entry);
    this.byId.set(entry.id, entry as Entry);
    this.evictOverflow();
    return entry;
  }

  async get(id: string): Promise<Entry | null> {
    return this.byId.get(id) ?? null;
  }

  async getMany(ids: string[]): Promise<Entry[]> {
    const seen = new Set<string>();
    const found: Entry[] = [];
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const entry = this.byId.get(id);
      if (entry !== undefined) found.push(entry);
    }
    return found;
  }

  async list(query: EntryQuery = {}): Promise<Entry[]> {
    const search = query.search?.toLowerCase();
    const traceIds = query.traceIds === undefined ? null : new Set(query.traceIds);
    const results: Entry[] = [];
    const anyTags = query.anyTags !== undefined ? new Set(query.anyTags) : null;
    const size = query.size !== undefined && query.size > 0 ? Math.floor(query.size) : undefined;
    // `page` is 1-based: the rows to skip are `(page - 1) * size`. The skip is counted
    // over MATCHES, so it must be consumed after the filters and before the page is
    // filled — the same order the SQL store gets from OFFSET/LIMIT.
    let toSkip = size === undefined ? 0 : (Math.max(1, Math.floor(query.page ?? 1)) - 1) * size;
    for (const entry of this.newestFirst()) {
      if (query.type !== undefined && entry.type !== query.type) continue;
      if (query.tag !== undefined && !entry.tags.includes(query.tag)) continue;
      if (anyTags !== null && !entry.tags.some((tag) => anyTags.has(tag))) continue;
      if (query.familyHash !== undefined && entry.familyHash !== query.familyHash) continue;
      if (query.traceId !== undefined && entry.traceId !== query.traceId) continue;
      if (traceIds !== null && (entry.traceId === null || !traceIds.has(entry.traceId))) continue;
      if (query.before !== undefined && !(entry.createdAt < query.before)) continue;
      if (query.after !== undefined && !(entry.createdAt > query.after)) continue;
      if (search !== undefined && !matchesSearch(entry, search)) continue;
      if (toSkip > 0) {
        toSkip--;
        continue;
      }
      results.push(entry);
      if (size !== undefined && results.length >= size) break;
    }
    return results;
  }

  /**
   * The in-memory counterpart of the SQL fast path. It still walks every entry —
   * there is no index to exploit — but it groups ONCE and hands back only the page,
   * so callers share a single code path with the SQL store instead of branching.
   */
  async listTraceIds(query: TraceIdQuery): Promise<TraceIdRow[]> {
    const lastAt = new Map<string, number>();
    for (const entry of this.newestFirst()) {
      if (entry.traceId === null) continue;
      if (query.before !== undefined && !(entry.createdAt < query.before)) continue;
      if (query.after !== undefined && !(entry.createdAt > query.after)) continue;
      const at = entry.createdAt.getTime();
      const seen = lastAt.get(entry.traceId);
      if (seen === undefined || at > seen) lastAt.set(entry.traceId, at);
    }
    const size = Math.max(0, Math.floor(query.size));
    const offset = (Math.max(1, Math.floor(query.page ?? 1)) - 1) * size;
    return [...lastAt.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(offset, offset + size)
      .map(([traceId, at]) => ({ traceId, lastAt: new Date(at) }));
  }

  /**
   * The keyset counterpart of {@link listTraceIds} (see {@link TelescopeStore.pageTraceIds}).
   * `tagGroups` is not honored here, like the other aggregate reads of this store.
   */
  async pageTraceIds(query: TracePageQuery): Promise<TraceIdRow[]> {
    const size = Math.max(0, Math.floor(query.size));
    if (size === 0) return [];
    const lastAt = new Map<string, number>();
    for (const entry of this.newestFirst()) {
      if (entry.traceId === null || lastAt.has(entry.traceId)) continue;
      lastAt.set(entry.traceId, entry.createdAt.getTime());
    }
    const cursor = query.cursor;
    const rows = [...lastAt.entries()].map(([traceId, at]) => ({ traceId, lastAt: new Date(at) }));
    rows.sort(
      (a, b) =>
        b.lastAt.getTime() - a.lastAt.getTime() ||
        (a.traceId < b.traceId ? 1 : a.traceId > b.traceId ? -1 : 0),
    );
    const after =
      cursor === undefined
        ? rows
        : rows.filter(
            (row) =>
              row.lastAt.getTime() < cursor.lastAt.getTime() ||
              (row.lastAt.getTime() === cursor.lastAt.getTime() && row.traceId < cursor.traceId),
          );
    return after.slice(0, size);
  }

  /** The in-memory counterpart of the projected bucket count. Nothing to project
   *  here — the entries are already objects — but implementing it keeps callers on a
   *  single code path instead of branching on which store they were handed. */
  async countByBucket(query: BucketCountQuery): Promise<BucketCountRow[]> {
    const startMs = query.after.getTime();
    const endMs = query.before.getTime();
    const bucketMs = Math.max(1, Math.floor(query.bucketMs));
    const tally = new Map<string, BucketCountRow>();

    for (const entry of this.newestFirst()) {
      if (query.type !== undefined && entry.type !== query.type) continue;
      const at = entry.createdAt.getTime();
      if (at <= startMs || at > endMs) continue;
      const index = Math.floor((at - startMs) / bucketMs);
      const key = `${index}\u0000${entry.type}`;
      const seen = tally.get(key);
      if (seen === undefined) {
        tally.set(key, { index, type: entry.type, count: 1 });
      } else {
        seen.count += 1;
      }
    }
    return [...tally.values()];
  }

  async countFamilies(query: FamilyCountQuery): Promise<KeyCountRow[]> {
    const counts = new Map<string, number>();
    for (const entry of this.newestFirst()) {
      if (!entry.familyHash) continue;
      if (query.type !== undefined && entry.type !== query.type) continue;
      counts.set(entry.familyHash, (counts.get(entry.familyHash) ?? 0) + 1);
    }
    return topCounts(counts, query.limit);
  }

  async countTags(query: TagCountQuery): Promise<KeyCountRow[]> {
    const counts = new Map<string, number>();
    for (const entry of this.newestFirst()) {
      for (const tag of entry.tags) {
        if (query.prefix !== undefined && !tag.startsWith(query.prefix)) continue;
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return topCounts(counts, query.limit);
  }

  async count(): Promise<number> {
    return this.slots.length - this.head;
  }

  async prune(olderThan: Date, keepLast?: number): Promise<number> {
    // The doomed entries (older than the cutoff), newest-first.
    const doomed: Entry[] = [];
    for (const entry of this.newestFirst()) {
      if (entry.createdAt < olderThan) doomed.push(entry);
    }
    // Keep the newest N of the doomed set: since `doomed` is newest-first, the
    // first `keepLast` doomed entries are the newest doomed ones.
    const toDelete = keepLast !== undefined ? doomed.slice(keepLast) : doomed;
    if (toDelete.length === 0) return 0;
    const deleted = new Set<Entry>(toDelete);
    const kept: Entry[] = [];
    for (let i = this.head; i < this.slots.length; i++) {
      const entry = this.slots[i];
      if (entry === undefined) continue;
      if (deleted.has(entry)) this.byId.delete(entry.id);
      else kept.push(entry);
    }
    this.slots = kept;
    this.head = 0;
    return toDelete.length;
  }

  async clear(): Promise<void> {
    this.slots = [];
    this.head = 0;
    this.byId.clear();
  }

  /** Live entries, newest-first (the order every read returns). */
  private *newestFirst(): Generator<Entry> {
    for (let i = this.slots.length - 1; i >= this.head; i--) {
      const entry = this.slots[i];
      if (entry !== undefined) yield entry;
    }
  }

  /**
   * Keep {@link slots} ordered by `createdAt` (oldest-first): an entry recorded now goes at the
   * end; one recorded with an earlier `createdAt` is placed after every entry not newer than it.
   */
  private insertInOrder(entry: Entry): void {
    const last = this.slots[this.slots.length - 1];
    if (
      last === undefined ||
      this.slots.length === this.head ||
      last.createdAt <= entry.createdAt
    ) {
      this.slots.push(entry);
      return;
    }
    const at = entry.createdAt.getTime();
    let low = this.head;
    let high = this.slots.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const slot = this.slots[mid];
      if (slot !== undefined && slot.createdAt.getTime() <= at) low = mid + 1;
      else high = mid;
    }
    this.slots.splice(low, 0, entry);
  }

  private evictOverflow(): void {
    while (this.slots.length - this.head > this.maxEntries) {
      const removed = this.slots[this.head];
      this.slots[this.head] = undefined;
      this.head++;
      if (removed) this.byId.delete(removed.id);
    }
    // Compact once the evicted prefix is at least half the backing array, so memory
    // stays bounded at ~2x `maxEntries` and the copy cost amortizes to O(1) per write.
    if (this.head > 0 && this.head >= this.slots.length - this.head) {
      this.slots = this.slots.slice(this.head);
      this.head = 0;
    }
  }
}

/** Substring match against the entry's JSON content and its tags. */
function matchesSearch(entry: Entry, needle: string): boolean {
  if (entry.tags.some((tag) => tag.toLowerCase().includes(needle))) return true;
  try {
    return JSON.stringify(entry.content).toLowerCase().includes(needle);
  } catch {
    // Content with a circular reference / BigInt — fall back to no match.
    return false;
  }
}

/** The `limit` largest counts; ties keep the order the keys were first seen in. */
function topCounts(counts: Map<string, number>, limit: number): KeyCountRow[] {
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, Math.max(0, Math.floor(limit)));
}
