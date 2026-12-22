import { cursorPage, InvalidColumnFilterError } from '@adonis-agora/filter';
import type { Entry } from '../entry.js';
import { EntryType } from '../entry.js';
import { MetricsService, type MetricsServiceOptions } from '../metrics/metrics_service.js';
import { PulseService, type PulseServiceOptions } from '../metrics/pulse.js';
import type { RequestEntryContent } from '../request_watcher.js';
import type { SamplingConfig } from '../sampling/sampling.js';
import type { TelescopeService } from '../service.js';
import type { UiHttpContext } from './http.js';
import {
  type EntryListRequest,
  encodeTraceCursor,
  entryFeedPage,
  parseEntryListRequest,
  parseTraceListRequest,
  readEntryPage,
  type TraceListRequest,
} from './list_api.js';
import { EndpointQuery } from './query_options.js';
import { type ReplayOptions, type ReplayResult, replayRequest } from './request_replay.js';

/** The resolved pruner slice the retention endpoint echoes (mirrors `ResolvedTelescopeConfig['prune']`). */
export interface RetentionPruneOptions {
  enabled: boolean;
  afterMs: number;
  keepLast?: number;
  intervalMs: number;
}

/** Constructor options for the additive `GET <path>/api/retention` endpoint. */
export interface RetentionOptions {
  /** The resolved pruner config, or `undefined` when no `prune` block was configured. */
  prune?: RetentionPruneOptions;
  /** The resolved per-type sampling config (empty ⇒ nothing is sampled). */
  sampling?: SamplingConfig;
}

/** One entry type recording below 100%, for the dashboard's "some data is sampled" note. */
export interface RetentionSamplingRate {
  type: string;
  rate: number;
}

/** `GET <path>/api/retention` payload — static retention/sampling posture, no live pruner state. */
export interface RetentionInfo {
  enabled: boolean;
  afterMs: number;
  keepLast: number | null;
  intervalMs: number;
  /** Only types sampled below 100% (rate < 1) are listed. */
  sampling: RetentionSamplingRate[];
}

/** Default for the top-N caps (`limit`, `top`, …) when the request sends none or junk. */
const DEFAULT_TOP = 50;

/**
 * The JSON-API handler functions over a {@link TelescopeService}. Each takes the
 * framework-light {@link UiHttpContext} (an Adonis `HttpContext` satisfies it) plus
 * the service, reads query/route params off the request, and writes a JSON body to
 * the response. No DI, no router — trivially unit-testable with a plain object.
 */
export class TelescopeApi {
  private readonly metrics: MetricsService;
  private readonly pulse: PulseService;
  /** Request-replay settings (additive). Replay is disabled unless `enabled`. */
  private readonly replay: { enabled: boolean } & ReplayOptions;
  /** Retention/sampling posture (additive). Empty when the host configured neither. */
  private readonly retentionOptions: RetentionOptions;
  /** For a viewer limited to some apps: counts a trace's spans in the apps it may not see. */
  private readonly hiddenSpans: ((traceId: string) => Promise<number>) | undefined;

  constructor(
    private readonly service: TelescopeService,
    metricsOptions: MetricsServiceOptions = {},
    replayOptions: ({ enabled?: boolean } & ReplayOptions) | undefined = undefined,
    pulseOptions: PulseServiceOptions = {},
    retentionOptions: RetentionOptions = {},
    hiddenSpans?: (traceId: string) => Promise<number>,
  ) {
    this.metrics = new MetricsService(service.telescopeStore, metricsOptions);
    this.pulse = new PulseService(service.telescopeStore, pulseOptions);
    this.replay = { enabled: false, ...replayOptions };
    this.retentionOptions = retentionOptions;
    this.hiddenSpans = hiddenSpans;
  }

  /**
   * `GET <path>/api/entries` — the entry feed, newest first, cursor-paged forward:
   * `filter[type|tag|traceId|familyHash|createdAt]`, `search`, `sort=-createdAt`, `after` + `first`.
   * Answers `{ data, meta: { nextCursor, prevCursor, hasNext, hasPrev } }`; `400` on an unknown
   * filter field, operator or sort, a `before` cursor, or a malformed cursor.
   */
  async list(ctx: UiHttpContext): Promise<unknown> {
    let request: EntryListRequest;
    try {
      request = await parseEntryListRequest(ctx.request.qs());
    } catch (err) {
      return rejectList(ctx, err);
    }
    const { rows, nextCursor } = await readEntryPage((q) => this.service.list(q), request);
    return ctx.response
      .status(200)
      .header('content-type', 'application/json')
      .send(entryFeedPage(rows.map(toSummary), nextCursor));
  }

  /** `GET <path>/api/entries/:id` — one entry with its full `content`, or 404. */
  async show(ctx: UiHttpContext, id: string): Promise<unknown> {
    const entry = await this.service.find(id);
    if (entry === null) {
      return ctx.response.status(404).send({ error: 'Entry not found' });
    }
    return ctx.response
      .status(200)
      .header('content-type', 'application/json')
      .send({ data: entry });
  }

  /** `GET <path>/api/trace/:traceId` — every entry under a trace, newest-first. */
  async trace(ctx: UiHttpContext, traceId: string): Promise<unknown> {
    const entries = await this.service.byTrace(traceId);
    return ctx.response
      .status(200)
      .header('content-type', 'application/json')
      .send({ data: entries.map(toSummary), meta: { traceId, count: entries.length } });
  }

  /**
   * `GET <path>/api/stats` — dashboard aggregates: total count, top families, and
   * top tags. `filter[limit]` caps each top-N list; `filter[type]` scopes `topFamilies`.
   */
  async stats(ctx: UiHttpContext): Promise<unknown> {
    let query: EndpointQuery;
    try {
      query = new EndpointQuery(ctx.request.qs(), { limit: 'number', type: 'string' });
    } catch (err) {
      return rejectList(ctx, err);
    }
    const limit = clampSize(query.number('limit') ?? 10, 50);
    const type = query.string('type');
    const [count, topFamilies, topTags] = await Promise.all([
      this.service.count(),
      type !== undefined ? this.service.topFamilies(limit, type) : this.service.topFamilies(limit),
      this.service.topTags(limit),
    ]);
    return ctx.response
      .status(200)
      .header('content-type', 'application/json')
      .send({ data: { count, topFamilies, topTags } });
  }

  /**
   * `GET <path>/api/metrics/stats` — per-type analytics (latency percentiles,
   * family/cache/status/exception breakdowns, throughput). Options: `filter[type]`
   * (required), `filter[windowMs]`, `filter[buckets]`, `filter[topExceptions]`.
   */
  async metricsStats(ctx: UiHttpContext): Promise<unknown> {
    let query: EndpointQuery;
    try {
      query = new EndpointQuery(ctx.request.qs(), {
        type: 'string',
        windowMs: 'number',
        buckets: 'number',
        topExceptions: 'number',
      });
    } catch (err) {
      return rejectList(ctx, err);
    }
    const type = query.string('type');
    if (type === undefined) {
      return ctx.response.status(400).send({ error: '`type` query parameter is required' });
    }
    const windowMs = query.number('windowMs') ?? 3_600_000;
    const buckets = query.number('buckets');
    const topExceptions = query.number('topExceptions');
    try {
      const data = await this.metrics.getStats({
        type,
        ...(topExceptions !== undefined ? { topExceptions: clampSize(topExceptions, 200) } : {}),
        windowMs,
        ...(buckets !== undefined ? { buckets } : {}),
      });
      return ctx.response.status(200).header('content-type', 'application/json').send({ data });
    } catch (err) {
      return ctx.response.status(400).send({ error: asMessage(err) });
    }
  }

  /**
   * `GET <path>/api/metrics/timeseries` — throughput over time (total + per-type per
   * bucket). Options: `filter[windowMs]`, `filter[buckets]`, `filter[type]`.
   */
  async metricsTimeseries(ctx: UiHttpContext): Promise<unknown> {
    let query: EndpointQuery;
    try {
      query = new EndpointQuery(ctx.request.qs(), {
        windowMs: 'number',
        buckets: 'number',
        type: 'string',
      });
    } catch (err) {
      return rejectList(ctx, err);
    }
    const windowMs = query.number('windowMs') ?? 3_600_000;
    const buckets = query.number('buckets');
    const type = query.string('type');
    try {
      const data = await this.metrics.getTimeseries({
        windowMs,
        ...(buckets !== undefined ? { buckets } : {}),
        ...(type !== undefined ? { type } : {}),
      });
      return ctx.response.status(200).header('content-type', 'application/json').send({ data });
    } catch (err) {
      return ctx.response.status(400).send({ error: asMessage(err) });
    }
  }

  /**
   * `GET <path>/api/metrics/traces` — recent traces, most recently active first, cursor-paged both
   * ways (`after`/`first`, `before`/`last`); `sort=-lastAt` is the only order and there are no
   * filters. Answers `{ data, meta: { nextCursor, prevCursor, hasNext, hasPrev } }`. A forward
   * cursor reads the next page by keyset from the last trace shown (see
   * {@link MetricsService.getTracesSlice}).
   *
   * No total: counting distinct traces means a `COUNT(DISTINCT trace_id)` over the same table this
   * endpoint exists to stop scanning. One extra trace id tells whether a next page exists.
   */
  async metricsTraces(ctx: UiHttpContext): Promise<unknown> {
    let request: TraceListRequest;
    try {
      request = await parseTraceListRequest(ctx.request.qs());
    } catch (err) {
      return rejectList(ctx, err);
    }
    const { offset, size, cursor } = request;
    const result =
      size > 0
        ? await this.metrics.getTracesSlice({
            offset,
            size,
            ...(cursor !== undefined ? { cursor } : {}),
          })
        : { rows: [], hasMore: false, last: null };
    const data = result.rows;
    const hasNext = result.hasMore;
    const end = offset + data.length;
    return ctx.response
      .status(200)
      .header('content-type', 'application/json')
      .send(
        cursorPage(data, {
          nextCursor: hasNext ? encodeTraceCursor(end, result.last) : null,
          prevCursor: offset > 0 ? encodeTraceCursor(offset) : null,
          hasNext,
          hasPrev: offset > 0,
        }),
      );
  }

  /**
   * `GET <path>/api/metrics/screens` — per-route traffic. Options: `filter[windowMs]`,
   * `filter[kind]`, `filter[limit]`.
   *
   * `kind` splits page visits from API calls, which the request list could not do:
   * a screen navigation and the dozen XHRs it fires were all `request` entries with
   * a url, so one list had to answer two different questions and answered neither.
   */
  async metricsScreens(ctx: UiHttpContext): Promise<unknown> {
    let query: EndpointQuery;
    try {
      query = new EndpointQuery(ctx.request.qs(), {
        windowMs: 'number',
        limit: 'number',
        kind: 'string',
      });
    } catch (err) {
      return rejectList(ctx, err);
    }
    const windowMs = query.number('windowMs') ?? 3_600_000;
    const limit = clampSize(query.number('limit') ?? 50, 200);
    const kind = query.string('kind');
    if (kind !== undefined && kind !== 'page' && kind !== 'api' && kind !== 'asset') {
      return ctx.response.status(400).send({ error: '`kind` must be page, api or asset' });
    }
    const data = await this.metrics.getScreens({
      windowMs,
      limit,
      ...(kind !== undefined ? { kind } : {}),
    });
    return ctx.response
      .status(200)
      .header('content-type', 'application/json')
      .send({ data, meta: { count: data.length, windowMs, kind: kind ?? null } });
  }

  /**
   * `GET <path>/api/metrics/ai` — the AI screen: spend (total, platform and estimated
   * shares, by feature / model / actor, over time), agent runs with their queue / model /
   * tools timings and per-step breakdown, and the calls that carried no cost. Options:
   * `filter[windowMs]`, `filter[buckets]`, `filter[top]`, `filter[runs]`.
   */
  async metricsAi(ctx: UiHttpContext): Promise<unknown> {
    let query: EndpointQuery;
    try {
      query = new EndpointQuery(ctx.request.qs(), {
        windowMs: 'number',
        buckets: 'number',
        top: 'number',
        runs: 'number',
      });
    } catch (err) {
      return rejectList(ctx, err);
    }
    const windowMs = query.number('windowMs') ?? 86_400_000;
    const buckets = query.number('buckets');
    const top = query.number('top');
    const runs = query.number('runs');
    try {
      const data = await this.metrics.getAi({
        windowMs,
        ...(buckets !== undefined ? { buckets } : {}),
        ...(top !== undefined ? { top: clampSize(top, 50) } : {}),
        ...(runs !== undefined ? { runs: clampSize(runs, 200) } : {}),
      });
      return ctx.response.status(200).header('content-type', 'application/json').send({ data });
    } catch (err) {
      return ctx.response.status(400).send({ error: asMessage(err) });
    }
  }

  /**
   * `GET <path>/api/metrics/waterfall/:traceId` — span waterfall for one trace, or 404. A trace the
   * viewer sees none of is a 404, whatever other apps recorded in it. For a viewer limited to some
   * apps, `hiddenSpans` counts the spans other apps recorded in it.
   */
  async metricsWaterfall(ctx: UiHttpContext, traceId: string): Promise<unknown> {
    const data = await this.metrics.getWaterfall(traceId);
    if (data === null) {
      return ctx.response.status(404).send({ error: 'Trace not found' });
    }
    if (this.hiddenSpans !== undefined) {
      try {
        data.hiddenSpans = await this.hiddenSpans(traceId);
      } catch {
        // The count is a note: the waterfall shows without it.
      }
    }
    return ctx.response
      .status(200)
      .header('content-type', 'application/json')
      .send({ data, meta: { traceId } });
  }

  /**
   * `GET <path>/api/metrics/n-plus-one/:traceId` — N+1 query-loop patterns within a trace
   * (loop attribution + wasted-time ranking). Option: `filter[threshold]`.
   */
  async metricsNPlusOne(ctx: UiHttpContext, traceId: string): Promise<unknown> {
    let query: EndpointQuery;
    try {
      query = new EndpointQuery(ctx.request.qs(), { threshold: 'number' });
    } catch (err) {
      return rejectList(ctx, err);
    }
    const threshold = query.number('threshold');
    const data = await this.metrics.getNPlusOne(traceId, threshold);
    return ctx.response
      .status(200)
      .header('content-type', 'application/json')
      .send({ data, meta: { traceId, count: data.length } });
  }

  /**
   * `GET <path>/api/metrics/pulse` — the aggregated "at a glance" health rollup (slowest,
   * error rate, throughput, top exceptions, cache hit ratio, slow route/outgoing/job
   * hotspots, N+1, load-by-user) over a window. Options: `filter[windowMs]`, `filter[topN]`,
   * `filter[cards]` (`filter[cards]=a,b` or repeated `filter[cards][]=a`) to compute only
   * those cards (of the configured ones).
   */
  async metricsPulse(ctx: UiHttpContext): Promise<unknown> {
    let query: EndpointQuery;
    try {
      query = new EndpointQuery(ctx.request.qs(), {
        windowMs: 'number',
        topN: 'number',
        cards: 'list',
      });
    } catch (err) {
      return rejectList(ctx, err);
    }
    const windowMs = query.number('windowMs');
    const topN = query.number('topN');
    const cards = query.list('cards');
    try {
      const data = await this.pulse.getHealth({
        ...(windowMs !== undefined ? { windowMs } : {}),
        ...(topN !== undefined ? { topN } : {}),
        ...(cards !== undefined ? { cards } : {}),
      });
      return ctx.response.status(200).header('content-type', 'application/json').send({ data });
    } catch (err) {
      return ctx.response.status(400).send({ error: asMessage(err) });
    }
  }

  /**
   * `GET <path>/api/retention` — the STATIC retention/sampling posture: the
   * configured pruner cutoff (age + optional keep-last floor + cycle interval)
   * and which entry types are being tail-sampled below 100%. No live pruner
   * state (last/next run) — the `TelescopePruner` instance is a per-process
   * runtime handle, not something this framework-light API layer reaches into;
   * a host wanting run history can read `TelescopePruner.getRuns()` directly.
   */
  async retention(ctx: UiHttpContext): Promise<unknown> {
    const prune = this.retentionOptions.prune;
    const sampling = this.retentionOptions.sampling ?? {};
    const rates: RetentionSamplingRate[] = Object.entries(sampling)
      .map(([type, rule]) => ({ type, rate: typeof rule === 'number' ? rule : rule.rate }))
      .filter((entry) => entry.rate < 1);
    const data: RetentionInfo = {
      enabled: prune?.enabled ?? false,
      afterMs: prune?.afterMs ?? 0,
      keepLast: prune?.keepLast ?? null,
      intervalMs: prune?.intervalMs ?? 0,
      sampling: rates,
    };
    return ctx.response.status(200).header('content-type', 'application/json').send({ data });
  }

  // — request replay (additive: kept in its own region for trivial merges) —
  /**
   * `POST <path>/api/requests/:id/replay` — re-issue a captured `request` entry
   * against the LOCAL server and report the outcome.
   *
   * This is a MUTATION (it actually hits the app, which may write), so it is
   * DISABLED BY DEFAULT: when `replay.enabled` is false the endpoint answers
   * `403` and never issues a call — mirroring the NestJS original's default-deny
   * mutation gate. `404` when there is no `request` entry with that id. The full
   * safety posture (same-origin only, credential stripping, bounded) lives in
   * `src/ui/request_replay.ts`.
   *
   * `requestPort` is the live dashboard request's local port (the provider reads it
   * off the incoming socket). It lets the replay target the same server the
   * dashboard is served from when the host hasn't pinned `replay.port`.
   */
  async replayRequest(ctx: UiHttpContext, id: string, requestPort?: number): Promise<unknown> {
    if (!this.replay.enabled) {
      return ctx.response
        .status(403)
        .send({ error: 'Request replay is disabled (set telescope_ui `replay.enabled: true`).' });
    }
    const entry = await this.service.find(id);
    if (entry === null || entry.type !== EntryType.Request) {
      return ctx.response.status(404).send({ error: 'No request entry with that id.' });
    }
    const { enabled: _enabled, ...replayOptions } = this.replay;
    const result: ReplayResult = await replayRequest(entry.content as RequestEntryContent, {
      ...replayOptions,
      ...(requestPort !== undefined ? { requestPort } : {}),
    });
    return ctx.response
      .status(200)
      .header('content-type', 'application/json')
      .send({ data: result });
  }
}

/** Answer a refused list request (unknown filter/sort, bad cursor) with `400`; rethrow the rest. */
export function rejectList(ctx: UiHttpContext, err: unknown): unknown {
  if (err instanceof InvalidColumnFilterError) {
    return ctx.response.status(400).send({ error: err.message });
  }
  throw err;
}

function asMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * A trimmed projection of an {@link Entry} for the list views — drops the
 * potentially-large `content` (the detail endpoint serves that) and derives a
 * short, human-readable `summary` line.
 */
export interface EntrySummary {
  id: string;
  type: string;
  familyHash: string | null;
  tags: string[];
  traceId: string | null;
  durationMs: number | null;
  sequence: number;
  createdAt: string;
  summary: string;
  /**
   * The entry's user (`email` ?? `id`), when its content carried a captured user
   * (e.g. a `request` or `client_exception`).
   */
  userLabel?: string;
}

/** Project an entry to its {@link EntrySummary}. */
export function toSummary(entry: Entry): EntrySummary {
  const userLabel = userLabelOf(entry);
  return {
    id: entry.id,
    type: entry.type,
    familyHash: entry.familyHash,
    tags: entry.tags,
    traceId: entry.traceId,
    durationMs: entry.durationMs,
    sequence: entry.sequence,
    createdAt:
      entry.createdAt instanceof Date ? entry.createdAt.toISOString() : String(entry.createdAt),
    summary: summarize(entry),
    ...(userLabel !== undefined ? { userLabel } : {}),
  };
}

/** Derive a display label from a request entry's `content.user` (`email` ?? `id`). */
function userLabelOf(entry: Entry): string | undefined {
  const content = entry.content as { user?: unknown } | null | undefined;
  const user = content?.user;
  if (typeof user !== 'object' || user === null) return undefined;
  const record = user as { id?: unknown; email?: unknown };
  if (typeof record.email === 'string' && record.email.length > 0) return record.email;
  return typeof record.id === 'string' ? record.id : undefined;
}

/** Build a short one-line description suited to a list row. */
function summarize(entry: Entry): string {
  const content = entry.content as Record<string, unknown> | null | undefined;
  if (content && typeof content === 'object') {
    const method = typeof content.method === 'string' ? content.method : undefined;
    const url = typeof content.url === 'string' ? content.url : undefined;
    if (method && url) {
      const status = typeof content.status === 'number' ? ` → ${content.status}` : '';
      return `${method} ${url}${status}`;
    }
    const event = typeof content.event === 'string' ? content.event : undefined;
    const lib = typeof content.lib === 'string' ? content.lib : undefined;
    if (event) return lib ? `${lib}:${event}` : event;
    const message = typeof content.message === 'string' ? content.message : undefined;
    if (message) return message;
  }
  return entry.familyHash ?? entry.type;
}

function clampSize(value: number, max: number): number {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_TOP;
  return Math.min(Math.floor(value), max);
}
