import { filterQuery } from '@adonis-agora/filter-client';
import { resolveApiBase } from './api-base.js';
import type {
  AiUsageSummary,
  AppScope,
  ArchitectureView,
  ArchitectureWindow,
  ArmOutcome,
  ArmProfileResult,
  CursorPageResponse,
  DiagnoseOutcome,
  DiagnosisResult,
  EnqueueOutcome,
  EntriesQuery,
  Entry,
  EntrySummary,
  Envelope,
  FleetView,
  LiveQueues,
  LiveSchedules,
  NPlusOnePattern,
  ProfilerStatus,
  PulseSummary,
  QueueJobDetail,
  ReplayOutcome,
  ReplayResult,
  RetentionInfo,
  RetryJobOutcome,
  ScreenStats,
  StatsOverview,
  StatsResult,
  TelescopeMeta,
  TenantScope,
  TimeseriesReport,
  TraceSummary,
  TracesCursor,
  Waterfall,
} from './types.js';

/** Thrown on a non-2xx response, carrying the HTTP status for the UI to branch on. */
export class TelescopeApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'TelescopeApiError';
  }
}

type FetchLike = typeof fetch;

/** The `redirectTo` a `401` body carries when the console's `authorize` asked for a redirect. */
function readRedirectTo(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const target = (body as { redirectTo?: unknown }).redirectTo;
  return typeof target === 'string' && target !== '' ? target : undefined;
}

/**
 * On a `401`, go where `authorize` asked (`redirectTo`), else reload the page so the server
 * answers the navigation itself (its access-denied page, or its own redirect).
 */
function followUnauthenticated(body: unknown): void {
  if (typeof window === 'undefined') return;
  const target = readRedirectTo(body);
  if (target !== undefined) window.location.assign(target);
  else window.location.reload();
}

/**
 * The organization the console shows (`?tenant=<id>` in the page URL; `*` or absent = every
 * organization the viewer may see). Sent on every API call so the server narrows to it.
 */
export function selectedTenant(search?: string): string | undefined {
  const source = search ?? (typeof window !== 'undefined' ? window.location.search : '');
  const value = new URLSearchParams(source).get('tenant');
  return value === null || value === '' || value === '*' ? undefined : value;
}

/**
 * The app the console shows (`?app=<id>` in the page URL; `*` or absent = every app the viewer may
 * see), on a server that collects entries from several apps. Sent on every API call.
 */
export function selectedApp(search?: string): string | undefined {
  const source = search ?? (typeof window !== 'undefined' ? window.location.search : '');
  const value = new URLSearchParams(source).get('app');
  return value === null || value === '' || value === '*' ? undefined : value;
}

export interface TelescopeClientOptions {
  /** API base (e.g. `/telescope/api`). Defaults to the injected/derived base for the current page. */
  baseUrl?: string;
  /** Injectable `fetch` (tests pass a stub). Defaults to the global. */
  fetch?: FetchLike;
  /** Default page size for list feeds; the server clamps to 500. Defaults to 50. */
  size?: number;
  /** The organization to show (`?tenant=`). Defaults to the page URL's `tenant` parameter. */
  tenant?: string;
  /** The app to show (`?app=`). Defaults to the page URL's `app` parameter. */
  app?: string;
}

/**
 * The `X-XSRF-TOKEN` header for a write, read from AdonisJS shield's `XSRF-TOKEN` cookie when the
 * app enables it, so console writes pass CSRF without an `exceptRoutes` entry. Empty otherwise.
 */
export function xsrfHeader(cookie?: string): Record<string, string> {
  const source = cookie ?? (typeof document !== 'undefined' ? document.cookie : '');
  for (const part of source.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === 'XSRF-TOKEN' && rest.length > 0) {
      try {
        return { 'x-xsrf-token': decodeURIComponent(rest.join('=')) };
      } catch {
        return {};
      }
    }
  }
  return {};
}

/**
 * Build the `@adonis-agora/filter` wire query string for an endpoint's options:
 * `filter[field]=value`, or repeated `filter[field][]=…` for a list. Empty/undefined options
 * are omitted. The server still accepts the legacy flat params, but the dashboard sends this.
 */
function filterParams(
  params: Record<string, string | number | readonly string[] | undefined>,
): string {
  const builder = filterQuery();
  for (const [field, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue;
    if (Array.isArray(value)) {
      if (value.length > 0) builder.where(field, [...value]);
      continue;
    }
    builder.where(field, String(value));
  }
  return builder.toQueryString();
}

/**
 * A framework-free browser client for the `@adonis-agora/telescope` UI provider's READ surface: the
 * entries list + detail, per-trace list/waterfall/N+1, per-type metrics, and the Pulse health
 * rollup. Same-origin, `credentials: 'same-origin'` so the host's auth cookie / dev policy gates
 * every call exactly as it gates the routes server-side. No third-party HTTP dependency. The live
 * tail is a separate {@link streamUrl} consumed by an `EventSource` in the view layer.
 */
export class TelescopeClient {
  private readonly base: string;
  private readonly doFetch: FetchLike;
  private readonly size: number;
  private readonly tenant: string | undefined;
  private readonly app: string | undefined;

  constructor(options: TelescopeClientOptions = {}) {
    this.base = (options.baseUrl ?? resolveApiBase()).replace(/\/+$/, '');
    this.doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.size = options.size ?? 50;
    this.tenant = options.tenant ?? selectedTenant();
    this.app = options.app ?? selectedApp();
  }

  /** `query` plus the selected organization and app, when there are. */
  private withTenant(query: Record<string, string>): Record<string, string> {
    return {
      ...query,
      ...(this.tenant !== undefined ? { tenant: this.tenant } : {}),
      ...(this.app !== undefined ? { app: this.app } : {}),
    };
  }

  /** The absolute URL of the SSE live-stream route, for `new EventSource(url)`. */
  streamUrl(): string {
    const search = new URLSearchParams(this.withTenant({})).toString();
    return `${this.base}/stream${search ? `?${search}` : ''}`;
  }

  /**
   * GET `path` with `query` — a record, or a query string already built (the list routes' `filter[…]`
   * / cursor params, from `@adonis-agora/filter-client`).
   */
  private async get<T>(path: string, query: Record<string, string> | string = {}): Promise<T> {
    const tenant = new URLSearchParams(
      this.withTenant(typeof query === 'string' ? {} : query),
    ).toString();
    const search = [typeof query === 'string' ? query : '', tenant].filter(Boolean).join('&');
    const url = `${this.base}${path}${search ? `?${search}` : ''}`;
    const response = await this.doFetch(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
    });
    if (response.status === 401) {
      followUnauthenticated(await response.json().catch(() => null));
      throw new TelescopeApiError('Not signed in; redirecting.', 401);
    }
    if (!response.ok) {
      throw new TelescopeApiError(`GET ${path} failed (${response.status})`, response.status);
    }
    return (await response.json()) as T;
  }

  /** Unwrap the standard `{ data }` envelope. */
  private async data<T>(path: string, query: Record<string, string> | string = {}): Promise<T> {
    const body = await this.get<Envelope<T>>(path, query);
    return body.data;
  }

  /**
   * POST, with an optional JSON request body for routes that read their parameters from it (arming
   * a CPU capture). Routes that take theirs from the URL (diagnose, replay, retry) pass `query` and
   * no body. Reads the JSON response even on failure so a `{ error }` message can be surfaced
   * instead of a generic status line.
   */
  private async post<T>(
    path: string,
    query: Record<string, string> | string = {},
    body?: Record<string, unknown>,
  ): Promise<T> {
    const tenant = new URLSearchParams(
      this.withTenant(typeof query === 'string' ? {} : query),
    ).toString();
    const search = [typeof query === 'string' ? query : '', tenant].filter(Boolean).join('&');
    const url = `${this.base}${path}${search ? `?${search}` : ''}`;
    const response = await this.doFetch(url, {
      method: 'POST',
      headers:
        body === undefined
          ? { accept: 'application/json', ...xsrfHeader() }
          : { accept: 'application/json', 'content-type': 'application/json', ...xsrfHeader() },
      credentials: 'same-origin',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = (await response.json().catch(() => null)) as
      | (Partial<Envelope<T>> & { error?: string })
      | null;
    if (response.status === 401) {
      followUnauthenticated(json);
      throw new TelescopeApiError('Not signed in; redirecting.', 401);
    }
    if (!response.ok) {
      throw new TelescopeApiError(
        json?.error ?? `POST ${path} failed (${response.status})`,
        response.status,
      );
    }
    return (json as Envelope<T>).data;
  }

  // ── entries ──────────────────────────────────────────────────────────────

  /** The first page of entries (newest first) matching `query`. */
  async listEntries(query: EntriesQuery = {}): Promise<EntrySummary[]> {
    return (await this.listEntriesPage(query)).data;
  }

  /**
   * One page of entries, newest first, in the cursor envelope. Pass `meta.nextCursor` back as
   * `after` for the next page; the feed pages forward only, so keep the cursors you visited to go
   * back.
   */
  listEntriesPage(query: EntriesQuery = {}): Promise<CursorPageResponse<EntrySummary>> {
    const builder = filterQuery();
    if (query.type) builder.where('type', query.type);
    if (query.tag) builder.where('tag', query.tag);
    if (query.traceId) builder.where('traceId', query.traceId);
    if (query.search) builder.search(query.search);
    if (query.after) builder.after(query.after);
    builder.first(query.first ?? this.size);
    return this.get<CursorPageResponse<EntrySummary>>('/entries', builder.toQueryString());
  }

  getEntry(id: string): Promise<Entry> {
    return this.data<Entry>(`/entries/${encodeURIComponent(id)}`);
  }

  entriesByTrace(traceId: string): Promise<EntrySummary[]> {
    return this.data<EntrySummary[]>(`/trace/${encodeURIComponent(traceId)}`);
  }

  stats(limit = 10, type?: string): Promise<StatsOverview> {
    return this.data<StatsOverview>('/stats', filterParams({ limit, type }));
  }

  // ── metrics ──────────────────────────────────────────────────────────────

  metricsStats(
    type: string,
    windowMs?: number,
    buckets?: number,
    topExceptions?: number,
  ): Promise<StatsResult> {
    return this.data<StatsResult>(
      '/metrics/stats',
      filterParams({ type, windowMs, buckets, topExceptions }),
    );
  }

  metricsTimeseries(windowMs?: number, buckets?: number, type?: string): Promise<TimeseriesReport> {
    return this.data<TimeseriesReport>(
      '/metrics/timeseries',
      filterParams({ windowMs, buckets, type }),
    );
  }

  /** Per-route traffic over a window, optionally narrowed to page visits or API calls. */
  screens(windowMs?: number, kind?: string, limit?: number): Promise<ScreenStats[]> {
    return this.data<ScreenStats[]>('/metrics/screens', filterParams({ windowMs, kind, limit }));
  }

  /** AI spend, agent runs and unpriced calls over a window. */
  ai(windowMs?: number, buckets?: number): Promise<AiUsageSummary> {
    return this.data<AiUsageSummary>('/metrics/ai', filterParams({ windowMs, buckets }));
  }

  /** The most recently active traces (the first page). */
  async traces(first = this.size): Promise<TraceSummary[]> {
    return (await this.tracesPage({ first })).data;
  }

  /**
   * One page of traces, most recently active first, in the cursor envelope: `after` a
   * `meta.nextCursor` for the next page, `before` a `meta.prevCursor` for the previous one.
   */
  tracesPage(cursor: TracesCursor = {}): Promise<CursorPageResponse<TraceSummary>> {
    const builder = filterQuery();
    const size = cursor.first ?? this.size;
    if (cursor.before) builder.before(cursor.before).last(size);
    else {
      if (cursor.after) builder.after(cursor.after);
      builder.first(size);
    }
    return this.get<CursorPageResponse<TraceSummary>>('/metrics/traces', builder.toQueryString());
  }

  waterfall(traceId: string): Promise<Waterfall> {
    return this.data<Waterfall>(`/metrics/waterfall/${encodeURIComponent(traceId)}`);
  }

  nPlusOne(traceId: string, threshold?: number): Promise<NPlusOnePattern[]> {
    return this.data<NPlusOnePattern[]>(
      `/metrics/n-plus-one/${encodeURIComponent(traceId)}`,
      filterParams({ threshold }),
    );
  }

  /**
   * The Pulse rollup. `cards` asks for only those cards, so the server skips the reads the others
   * need (a server predating it ignores the parameter and computes them all).
   */
  pulse(windowMs?: number, topN?: number, cards?: readonly string[]): Promise<PulseSummary> {
    return this.data<PulseSummary>('/metrics/pulse', filterParams({ windowMs, topN, cards }));
  }

  // ── retention / extension dashboards ────────────────────────────────────

  /** The configured retention window + which entry types are sampled below 100%. */
  retention(): Promise<RetentionInfo> {
    return this.data<RetentionInfo>('/retention');
  }

  /**
   * The dashboards + entry types contributed by every registered extension. Only
   * registered server-side when at least one extension is configured — a `404`
   * (no extension registry booted) is treated as "nothing contributed" rather
   * than an error, so an install with zero extensions renders an empty state
   * instead of a fetch failure.
   */
  async meta(): Promise<TelescopeMeta> {
    try {
      return await this.data<TelescopeMeta>('/meta');
    } catch (err) {
      if (err instanceof TelescopeApiError && err.status === 404) {
        return { entryTypes: [], dashboards: [] };
      }
      throw err;
    }
  }

  /** Resolve one extension panel's named data provider (`{ext}/{provider}`). */
  extData<T>(ext: string, provider: string, query: Record<string, string> = {}): Promise<T> {
    return this.data<T>(
      `/ext/${encodeURIComponent(ext)}/data/${encodeURIComponent(provider)}`,
      query,
    );
  }

  /**
   * Run an extension action (`{ext}/{action}`) the viewer confirmed. Never throws on a 4xx/5xx:
   * resolves `{ ok: false, message }` so the table can show why inline.
   */
  async extAction(
    ext: string,
    action: string,
    input: Record<string, unknown>,
  ): Promise<{ ok: true; data: unknown } | { ok: false; message: string }> {
    try {
      const data = await this.post<unknown>(
        `/ext/${encodeURIComponent(ext)}/actions/${encodeURIComponent(action)}`,
        {},
        { confirmed: true, input },
      );
      return { ok: true, data };
    } catch (err) {
      if (err instanceof TelescopeApiError) return { ok: false, message: err.message };
      throw err;
    }
  }

  // ── AI exception diagnosis ──────────────────────────────────────────────

  /**
   * Diagnose (or re-diagnose, with `force`) an `exception`/`client_exception` entry via
   * `POST /exceptions/:id/diagnose`. Never throws — a 404 (not configured / not an exception) or a
   * 502 (model call failed/timed out) resolves to `{ ok: false, message }` so the panel can render
   * the failure inline instead of an error boundary.
   */
  async diagnoseException(entryId: string, force = false): Promise<DiagnoseOutcome> {
    try {
      const result = await this.post<DiagnosisResult>(
        `/exceptions/${encodeURIComponent(entryId)}/diagnose`,
        force ? filterParams({ force: 'true' }) : '',
      );
      return { ok: true, ...result };
    } catch (err) {
      if (err instanceof TelescopeApiError) return { ok: false, message: err.message };
      throw err;
    }
  }

  // ── request replay ──────────────────────────────────────────────────────

  /**
   * Re-issue a captured `request` entry against the live server via
   * `POST /requests/:id/replay`. Never throws — a 403 (disabled) or 404 (not a request entry)
   * resolves to `{ ok: false, message }` so the panel can render why inline.
   */
  async replayRequest(entryId: string): Promise<ReplayOutcome> {
    try {
      const result = await this.post<ReplayResult>(
        `/requests/${encodeURIComponent(entryId)}/replay`,
      );
      return { ok: true, ...result };
    } catch (err) {
      if (err instanceof TelescopeApiError) return { ok: false, message: err.message };
      throw err;
    }
  }

  // ── CPU profiling ────────────────────────────────────────────────────────

  /** The profiler's current sampling/arm state. `null` when the feature isn't installed. */
  async profilerStatus(): Promise<ProfilerStatus | null> {
    try {
      return await this.data<ProfilerStatus>('/profiles/status');
    } catch (err) {
      if (err instanceof TelescopeApiError && err.status === 404) return null;
      throw err;
    }
  }

  /** The newest `first` captured profiles, without their frame tree. */
  profiles(first = 100): Promise<EntrySummary[]> {
    return this.data<EntrySummary[]>('/profiles', filterQuery().first(first).toQueryString());
  }

  /** One captured profile's full entry (with its flamegraph tree + hot frames). */
  profile(id: string): Promise<Entry> {
    return this.data<Entry>(`/profiles/${encodeURIComponent(id)}`);
  }

  /** Arm an on-demand capture of the next `count` requests, optionally matching `label`. Never
   *  throws on a "disabled"/bad-input 4xx — resolves `{ ok: false, message }` instead. */
  async armProfile(count: number, label?: string): Promise<ArmOutcome> {
    try {
      const result = await this.post<ArmProfileResult>(
        '/profiles/arm',
        {},
        label !== undefined ? { count, label } : { count },
      );
      return { ok: true, ...result };
    } catch (err) {
      if (err instanceof TelescopeApiError) return { ok: false, message: err.message };
      throw err;
    }
  }

  // ── live queue manager ──────────────────────────────────────────────────

  /** Configured queues + capabilities. `null` when the capability isn't installed/configured. */
  async liveQueues(): Promise<LiveQueues | null> {
    try {
      return await this.data<LiveQueues>('/queues/live');
    } catch (err) {
      if (err instanceof TelescopeApiError && err.status === 404) return null;
      throw err;
    }
  }

  /** One job's detail, or `null` when unknown/not configured. */
  async queueJob(queue: string, id: string): Promise<QueueJobDetail | null> {
    try {
      return await this.data<QueueJobDetail>(
        `/queues/live/${encodeURIComponent(queue)}/jobs/${encodeURIComponent(id)}`,
      );
    } catch (err) {
      if (err instanceof TelescopeApiError && err.status === 404) return null;
      throw err;
    }
  }

  /** Retry a job by id. Never throws on a "disabled"/unsupported 4xx/501. */
  async retryJob(queue: string, id: string): Promise<RetryJobOutcome> {
    try {
      await this.post(
        `/queues/live/${encodeURIComponent(queue)}/jobs/${encodeURIComponent(id)}/retry`,
      );
      return { ok: true };
    } catch (err) {
      if (err instanceof TelescopeApiError) return { ok: false, message: err.message };
      throw err;
    }
  }

  /** Enqueue a new job onto `queue`. Never throws on a "disabled"/unsupported 4xx/501. */
  async enqueueJob(queue: string, payload: unknown, name?: string): Promise<EnqueueOutcome> {
    try {
      const search = new URLSearchParams(this.withTenant({})).toString();
      const url = `${this.base}/queues/live/${encodeURIComponent(queue)}/enqueue${search ? `?${search}` : ''}`;
      const response = await this.doFetch(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          ...xsrfHeader(),
        },
        credentials: 'same-origin',
        body: JSON.stringify(name !== undefined ? { name, payload } : { payload }),
      });
      const body = (await response.json().catch(() => null)) as
        | (Partial<Envelope<{ id: string | null }>> & { error?: string })
        | null;
      if (response.status === 401) followUnauthenticated(body);
      if (!response.ok) {
        return { ok: false, message: body?.error ?? `enqueue failed (${response.status})` };
      }
      return { ok: true, id: (body as Envelope<{ id: string | null }>).data.id };
    } catch (err) {
      if (err instanceof TelescopeApiError) return { ok: false, message: err.message };
      throw err;
    }
  }

  // ── organizations (tenancy) ─────────────────────────────────────────────

  /** What the organization picker shows. `{ enabled: false }` on a server without tenancy. */
  async tenants(): Promise<TenantScope> {
    try {
      return await this.data<TenantScope>('/tenants');
    } catch (err) {
      if (err instanceof TelescopeApiError && err.status === 404) {
        return { enabled: false, all: true, tenants: [] };
      }
      throw err;
    }
  }

  // ── apps (a server collecting several apps) ──────────────────────────────

  /** What the App picker shows. `{ enabled: false }` when no entry carries an app tag. */
  async apps(): Promise<AppScope> {
    try {
      return await this.data<AppScope>('/apps');
    } catch (err) {
      if (err instanceof TelescopeApiError && err.status === 404) {
        return { enabled: false, all: true, apps: [] };
      }
      throw err;
    }
  }

  // ── live schedules ───────────────────────────────────────────────────────

  liveSchedules(): Promise<LiveSchedules> {
    return this.data<LiveSchedules>('/schedules/live');
  }

  // ── fleet ────────────────────────────────────────────────────────────────

  /** The fleet: instances per app, deploys, restart loops, failing checks (`?app=` narrows). */
  fleet(): Promise<FleetView> {
    return this.data<FleetView>('/fleet');
  }

  /** The apps and what links them: calls in `window`, and grants when authkit runs there. */
  architecture(window: ArchitectureWindow = '1h'): Promise<ArchitectureView> {
    return this.data<ArchitectureView>('/architecture', filterParams({ window }));
  }
}
