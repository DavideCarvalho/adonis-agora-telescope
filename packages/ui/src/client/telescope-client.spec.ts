import { describe, expect, it, vi } from 'vitest';
import { TelescopeApiError, TelescopeClient, xsrfHeader } from './telescope-client.js';

/** A `fetch` stub that records the requested URL and returns `body` wrapped in a JSON Response. */
function stubFetch(body: unknown, ok = true, status = 200) {
  const calls: string[] = [];
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
    calls.push(url);
    return {
      ok,
      status,
      json: async () => body,
    } as Response;
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const client = (fetch: typeof globalThis.fetch) =>
  new TelescopeClient({ baseUrl: '/telescope/api', fetch });

describe('TelescopeClient', () => {
  it('lists entries with filter[...] params and unwraps the data envelope', async () => {
    const { fetch, calls } = stubFetch({ data: [{ id: 'e1', type: 'request' }], meta: {} });
    const rows = await client(fetch).listEntries({ type: 'request', search: 'users', first: 25 });
    expect(rows).toEqual([{ id: 'e1', type: 'request' }]);
    expect(calls[0]).toContain('/telescope/api/entries?');
    const params = new URLSearchParams(String(calls[0]).split('?')[1]);
    expect(params.get('filter[type]')).toBe('request');
    expect(params.get('search')).toBe('users');
    expect(params.get('first')).toBe('25');
  });

  it('pages entries with the after cursor and returns the cursor envelope', async () => {
    const meta = { nextCursor: 'c3', prevCursor: null, hasNext: true, hasPrev: false };
    const { fetch, calls } = stubFetch({ data: [{ id: 'e2' }], meta });
    const page = await client(fetch).listEntriesPage({ after: 'c2', tag: 'lib:billing' });
    expect(page).toEqual({ data: [{ id: 'e2' }], meta });
    const params = new URLSearchParams(String(calls[0]).split('?')[1]);
    expect(params.get('after')).toBe('c2');
    expect(params.get('first')).toBe('50');
    expect(params.get('filter[tag]')).toBe('lib:billing');
  });

  it('pages traces both ways', async () => {
    const meta = { nextCursor: null, prevCursor: null, hasNext: false, hasPrev: false };
    const { fetch, calls } = stubFetch({ data: [], meta });
    await client(fetch).tracesPage({ after: 'n1', first: 10 });
    await client(fetch).tracesPage({ before: 'p1', first: 10 });
    const forward = new URLSearchParams(String(calls[0]).split('?')[1]);
    expect(forward.get('after')).toBe('n1');
    expect(forward.get('first')).toBe('10');
    const backward = new URLSearchParams(String(calls[1]).split('?')[1]);
    expect(backward.get('before')).toBe('p1');
    expect(backward.get('last')).toBe('10');
  });

  it('fetches a single entry by id', async () => {
    const { fetch, calls } = stubFetch({ data: { id: 'e1', type: 'request', content: {} } });
    const entry = await client(fetch).getEntry('e1');
    expect(entry.id).toBe('e1');
    expect(calls[0]).toBe('/telescope/api/entries/e1');
  });

  it('fetches the pulse rollup with filter[...] params', async () => {
    const { fetch, calls } = stubFetch({ data: { windowMs: 3600000, counts: {} } });
    await client(fetch).pulse(3_600_000, 5, ['requests', 'throughput']);
    expect(calls[0]).toContain('/telescope/api/metrics/pulse?');
    const params = new URLSearchParams(String(calls[0]).split('?')[1]);
    expect(params.get('filter[windowMs]')).toBe('3600000');
    expect(params.get('filter[topN]')).toBe('5');
    expect(params.getAll('filter[cards][]')).toEqual(['requests', 'throughput']);
    expect(params.get('windowMs')).toBeNull();
  });

  it('sends filter[...] params for analytics, n-plus-one and architecture', async () => {
    const { fetch, calls } = stubFetch({ data: {} });
    const c = client(fetch);
    await c.stats(15, 'request');
    await c.metricsStats('request', 60_000, 4, 7);
    await c.metricsTimeseries(120_000, 6, 'query');
    await c.screens(300_000, 'api', 25);
    await c.ai(86_400_000, 12);
    await c.nPlusOne('trace-1', 5);
    await c.architecture('24h');
    const params = (i: number) => new URLSearchParams(String(calls[i]).split('?')[1]);
    expect(params(0).get('filter[limit]')).toBe('15');
    expect(params(0).get('filter[type]')).toBe('request');
    expect(params(0).get('limit')).toBeNull();
    expect(params(1).get('filter[type]')).toBe('request');
    expect(params(1).get('filter[windowMs]')).toBe('60000');
    expect(params(1).get('filter[buckets]')).toBe('4');
    expect(params(1).get('filter[topExceptions]')).toBe('7');
    expect(params(2).get('filter[windowMs]')).toBe('120000');
    expect(params(2).get('filter[buckets]')).toBe('6');
    expect(params(2).get('filter[type]')).toBe('query');
    expect(params(3).get('filter[windowMs]')).toBe('300000');
    expect(params(3).get('filter[kind]')).toBe('api');
    expect(params(3).get('filter[limit]')).toBe('25');
    expect(params(4).get('filter[windowMs]')).toBe('86400000');
    expect(params(4).get('filter[buckets]')).toBe('12');
    expect(calls[5]).toContain('/telescope/api/metrics/n-plus-one/trace-1?');
    expect(params(5).get('filter[threshold]')).toBe('5');
    expect(calls[6]).toContain('/telescope/api/architecture?');
    expect(params(6).get('filter[window]')).toBe('24h');
  });

  it('fetches a trace waterfall', async () => {
    const { fetch, calls } = stubFetch({
      data: { traceStartMs: 0, totalDurationMs: 10, spans: [] },
    });
    await client(fetch).waterfall('trace-1');
    expect(calls[0]).toBe('/telescope/api/metrics/waterfall/trace-1');
  });

  it('builds the SSE stream URL', () => {
    const { fetch } = stubFetch({});
    expect(client(fetch).streamUrl()).toBe('/telescope/api/stream');
  });

  it('fetches the retention/sampling posture', async () => {
    const { fetch, calls } = stubFetch({
      data: {
        enabled: true,
        afterMs: 86_400_000,
        keepLast: null,
        intervalMs: 60_000,
        sampling: [],
      },
    });
    const info = await client(fetch).retention();
    expect(info.enabled).toBe(true);
    expect(calls[0]).toBe('/telescope/api/retention');
  });

  it('fetches extension meta (dashboards + entry types)', async () => {
    const { fetch, calls } = stubFetch({
      data: { entryTypes: [], dashboards: [{ id: 'durable.runs', label: 'Runs', panels: [] }] },
    });
    const meta = await client(fetch).meta();
    expect(meta.dashboards).toHaveLength(1);
    expect(calls[0]).toBe('/telescope/api/meta');
  });

  it('normalizes a 404 from /meta to an empty meta payload (no extensions installed)', async () => {
    const { fetch } = stubFetch({ error: 'not found' }, false, 404);
    const meta = await client(fetch).meta();
    expect(meta).toEqual({ entryTypes: [], dashboards: [] });
  });

  it('resolves an extension panel data provider under its owning namespace', async () => {
    const { fetch, calls } = stubFetch({ data: { value: 42 } });
    const result = await client(fetch).extData<{ value: number }>('durable', 'durable.state', {
      n: '3',
    });
    expect(result.value).toBe(42);
    expect(calls[0]).toContain('/telescope/api/ext/durable/data/durable.state?');
    expect(calls[0]).toContain('n=3');
  });

  it('diagnoses an exception entry (POST) and unwraps the data envelope', async () => {
    const { fetch, calls } = stubFetch({ data: { markdown: '## Probable cause', cached: false } });
    const outcome = await client(fetch).diagnoseException('e1');
    expect(outcome).toEqual({ ok: true, markdown: '## Probable cause', cached: false });
    expect(calls[0]).toBe('/telescope/api/exceptions/e1/diagnose');
  });

  it('passes force=true through to the diagnose route as filter[force]', async () => {
    const { fetch, calls } = stubFetch({ data: { markdown: 'x', cached: false } });
    await client(fetch).diagnoseException('e1', true);
    expect(calls[0]).toContain('/telescope/api/exceptions/e1/diagnose?');
    const params = new URLSearchParams(String(calls[0]).split('?')[1]);
    expect(params.get('filter[force]')).toBe('true');
    expect(params.get('force')).toBeNull();
  });

  it('normalizes a diagnose failure to { ok: false, message } instead of throwing', async () => {
    const { fetch } = stubFetch({ error: 'AI diagnosis is not configured.' }, false, 404);
    const outcome = await client(fetch).diagnoseException('e1');
    expect(outcome).toEqual({ ok: false, message: 'AI diagnosis is not configured.' });
  });

  it('replays a request entry (POST) and unwraps the data envelope', async () => {
    const { fetch, calls } = stubFetch({ data: { status: 200, durationMs: 12, body: 'ok' } });
    const outcome = await client(fetch).replayRequest('e1');
    expect(outcome).toEqual({ ok: true, status: 200, durationMs: 12, body: 'ok' });
    expect(calls[0]).toBe('/telescope/api/requests/e1/replay');
  });

  it('normalizes a replay failure to { ok: false, message } instead of throwing', async () => {
    const { fetch } = stubFetch({ error: 'Request replay is disabled.' }, false, 403);
    const outcome = await client(fetch).replayRequest('e1');
    expect(outcome).toEqual({ ok: false, message: 'Request replay is disabled.' });
  });

  it('throws TelescopeApiError with the status on a non-2xx response', async () => {
    const { fetch } = stubFetch({ error: 'nope' }, false, 403);
    await expect(client(fetch).listEntries()).rejects.toMatchObject({
      name: 'TelescopeApiError',
      status: 403,
    });
    await expect(client(fetch).listEntries()).rejects.toBeInstanceOf(TelescopeApiError);
  });

  // ── CPU profiling ──────────────────────────────────────────────────────

  it('fetches profiler status, normalizing a 404 (feature not installed) to null', async () => {
    const configured = client(stubFetch({ data: { enabled: true, sampleRate: 0.1 } }).fetch);
    expect(await configured.profilerStatus()).toEqual({ enabled: true, sampleRate: 0.1 });

    const unconfigured = client(stubFetch({ error: 'not installed' }, false, 404).fetch);
    expect(await unconfigured.profilerStatus()).toBeNull();
  });

  it('lists captured profiles', async () => {
    const { fetch, calls } = stubFetch({ data: [{ id: 'p1', type: 'cpu_profile' }] });
    const rows = await client(fetch).profiles(50);
    expect(rows).toEqual([{ id: 'p1', type: 'cpu_profile' }]);
    expect(calls[0]).toContain('/telescope/api/profiles?');
    expect(calls[0]).toContain('first=50');
  });

  it('fetches one profile by id', async () => {
    const { fetch, calls } = stubFetch({ data: { id: 'p1', content: {} } });
    await client(fetch).profile('p1');
    expect(calls[0]).toBe('/telescope/api/profiles/p1');
  });

  it('arms a capture with count and label in the JSON body, and unwraps pendingManual', async () => {
    const { fetch, calls } = stubFetch({ data: { pendingManual: 2 } });
    const outcome = await client(fetch).armProfile(2, 'GET /x');
    expect(outcome).toEqual({ ok: true, pendingManual: 2 });
    // The arm route reads `count`/`label` from the request body, not the query string.
    expect(calls[0]).toBe('/telescope/api/profiles/arm');
    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({ 'content-type': 'application/json' });
    expect(JSON.parse(String(init?.body))).toEqual({ count: 2, label: 'GET /x' });
  });

  it('arms a capture without a label', async () => {
    const { fetch } = stubFetch({ data: { pendingManual: 1 } });
    await client(fetch).armProfile(1);
    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toEqual({ count: 1 });
  });

  it('sends no body on a URL-only mutation', async () => {
    const { fetch } = stubFetch({ data: { status: 200 } });
    await client(fetch).replayRequest('e1');
    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    expect(init?.body).toBeUndefined();
  });

  it('normalizes an arm failure to { ok: false, message }', async () => {
    const { fetch } = stubFetch({ error: 'CPU profiling is disabled.' }, false, 400);
    const outcome = await client(fetch).armProfile(1);
    expect(outcome).toEqual({ ok: false, message: 'CPU profiling is disabled.' });
  });

  // ── live queue manager ───────────────────────────────────────────────────

  it('fetches the live queue list, normalizing a 404 (not configured) to null', async () => {
    const configured = client(
      stubFetch({ data: { queues: [], capabilities: { mutationsEnabled: false, actions: [] } } })
        .fetch,
    );
    expect(await configured.liveQueues()).toEqual({
      queues: [],
      capabilities: { mutationsEnabled: false, actions: [] },
    });

    const unconfigured = client(stubFetch({ error: 'not configured' }, false, 404).fetch);
    expect(await unconfigured.liveQueues()).toBeNull();
  });

  it('fetches one job by id, normalizing a 404 to null', async () => {
    const found = client(stubFetch({ data: { id: 'j1', name: 'Send' } }).fetch);
    expect(await found.queueJob('emails', 'j1')).toEqual({ id: 'j1', name: 'Send' });

    const missing = client(stubFetch({ error: 'no job' }, false, 404).fetch);
    expect(await missing.queueJob('emails', 'nope')).toBeNull();
  });

  it('retries a job (POST) and normalizes a failure to { ok: false, message }', async () => {
    const ok = client(stubFetch({ data: { ok: true } }).fetch);
    expect(await ok.retryJob('emails', 'j1')).toEqual({ ok: true });

    const failed = client(stubFetch({ error: 'does not support' }, false, 501).fetch);
    expect(await failed.retryJob('emails', 'j1')).toEqual({
      ok: false,
      message: 'does not support',
    });
  });

  it('enqueues a job (POST with a JSON body) and unwraps the assigned id', async () => {
    const { fetch, calls } = stubFetch({ data: { id: 'job-9' } });
    const outcome = await client(fetch).enqueueJob('emails', { to: 'a@b.com' }, 'SendWelcome');
    expect(outcome).toEqual({ ok: true, id: 'job-9' });
    expect(calls[0]).toBe('/telescope/api/queues/live/emails/enqueue');
  });

  it('normalizes an enqueue failure to { ok: false, message }', async () => {
    const { fetch } = stubFetch({ error: 'does not support enqueueing' }, false, 501);
    const outcome = await client(fetch).enqueueJob('emails', {});
    expect(outcome).toEqual({ ok: false, message: 'does not support enqueueing' });
  });

  // ── live schedules ───────────────────────────────────────────────────────

  it('fetches the live schedules list', async () => {
    const { fetch, calls } = stubFetch({ data: { tasks: [{ name: 'prune-sessions' }] } });
    const result = await client(fetch).liveSchedules();
    expect(result.tasks).toHaveLength(1);
    expect(calls[0]).toBe('/telescope/api/schedules/live');
  });
});

describe('TelescopeClient on a 401', () => {
  function stubLocation() {
    const location = { assign: vi.fn(), reload: vi.fn() };
    vi.stubGlobal('window', { location });
    return location;
  }

  it('follows the redirectTo that authorize asked for', async () => {
    const location = stubLocation();
    try {
      const { fetch } = stubFetch({ error: 'unauthenticated', redirectTo: '/login' }, false, 401);
      await expect(client(fetch).listEntries()).rejects.toBeInstanceOf(TelescopeApiError);
      expect(location.assign).toHaveBeenCalledWith('/login');
      expect(location.reload).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reloads the page when the 401 carries no redirectTo', async () => {
    const location = stubLocation();
    try {
      const { fetch } = stubFetch({ error: 'unauthenticated' }, false, 401);
      await expect(client(fetch).diagnoseException('e1')).resolves.toMatchObject({ ok: false });
      expect(location.reload).toHaveBeenCalledTimes(1);
      expect(location.assign).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('leaves the page alone on a 403', async () => {
    const location = stubLocation();
    try {
      const { fetch } = stubFetch({ error: 'forbidden' }, false, 403);
      await expect(client(fetch).listEntries()).rejects.toMatchObject({ status: 403 });
      expect(location.assign).not.toHaveBeenCalled();
      expect(location.reload).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('extAction + xsrf', () => {
  it('reads the XSRF-TOKEN cookie into a header', () => {
    expect(xsrfHeader('a=1; XSRF-TOKEN=abc%3D; b=2')).toEqual({ 'x-xsrf-token': 'abc=' });
    expect(xsrfHeader('a=1')).toEqual({});
  });

  it('POSTs { confirmed: true, input } to the action route', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ data: { ok: 1 } }), { status: 200 }));
    const client = new TelescopeClient({ baseUrl: '/telescope/api', fetch });
    const out = await client.extAction('resilience', 'resilience.reset-circuit', { key: 'k' });
    expect(out).toEqual({ ok: true, data: { ok: 1 } });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/telescope/api/ext/resilience/actions/resilience.reset-circuit');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ confirmed: true, input: { key: 'k' } });
  });
});
