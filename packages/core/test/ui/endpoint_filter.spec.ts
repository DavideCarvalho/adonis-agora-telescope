import { InvalidColumnFilterError } from '@adonis-agora/filter';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RecordInput } from '../../src/entry.js';
import { TelescopeService } from '../../src/service.js';
import { InMemoryTelescopeStore } from '../../src/stores/memory.js';
import { TelescopeApi } from '../../src/ui/api.js';
import { FleetApi } from '../../src/ui/fleet_api.js';
import { makeRequest, RecordingResponse, type UiHttpContext } from '../../src/ui/http.js';
import { EndpointQuery, type QueryOptionKind } from '../../src/ui/query_options.js';

function ctx(qs: Record<string, unknown> = {}): { ctx: UiHttpContext; res: RecordingResponse } {
  const res = new RecordingResponse();
  return { ctx: { request: makeRequest('GET', qs), response: res }, res };
}

describe('EndpointQuery', () => {
  it('reads filter[...] values with the legacy coercions', () => {
    const query = new EndpointQuery(
      { filter: { type: ' request ', limit: '25', cards: 'a, b' } },
      { type: 'string', limit: 'number', cards: 'list' },
    );
    expect(query.string('type')).toBe('request');
    expect(query.number('limit')).toBe(25);
    expect(query.list('cards')).toEqual(['a', 'b']);
  });

  it('reads a repeated list param (filter[cards][]=a&filter[cards][]=b)', () => {
    const query = new EndpointQuery({ filter: { cards: ['a', 'b'] } }, { cards: 'list' });
    expect(query.list('cards')).toEqual(['a', 'b']);
  });

  it('prefers filter[...] over a legacy flat param of the same name', () => {
    const query = new EndpointQuery(
      { type: 'request', filter: { type: 'diagnostic' } },
      { type: 'string' },
    );
    expect(query.string('type')).toBe('diagnostic');
  });

  it('still reads deprecated flat params when no filter[...] was sent', () => {
    const query = new EndpointQuery(
      { type: ' request ', limit: '25', cards: 'a, b', force: 'true' },
      { type: 'string', limit: 'number', cards: 'list', force: 'boolean' },
    );
    expect(query.string('type')).toBe('request');
    expect(query.number('limit')).toBe(25);
    expect(query.list('cards')).toEqual(['a', 'b']);
    expect(query.boolean('force')).toBe(true);
  });

  it('keeps legacy invalid/blank numbers as undefined instead of refusing them', () => {
    expect(
      new EndpointQuery({ limit: 'nope' }, { limit: 'number' }).number('limit'),
    ).toBeUndefined();
    expect(new EndpointQuery({ limit: '' }, { limit: 'number' }).number('limit')).toBeUndefined();
  });

  it('reads booleans from filter[force] and the legacy force=true spelling', () => {
    const spec: Record<string, QueryOptionKind> = { force: 'boolean' };
    expect(new EndpointQuery({ filter: { force: 'true' } }, spec).boolean('force')).toBe(true);
    expect(new EndpointQuery({ filter: { force: 'false' } }, spec).boolean('force')).toBe(false);
    expect(new EndpointQuery({ force: 'true' }, spec).boolean('force')).toBe(true);
    expect(new EndpointQuery({ force: 'yes' }, spec).boolean('force')).toBe(false);
    expect(new EndpointQuery({}, spec).boolean('force')).toBeUndefined();
  });

  it.each([
    [{ filter: { nope: 'x' } }, 'Unknown filter field: "nope".'],
    [{ filter: { windowMs: { gte: '10' } } }, '"windowMs" does not support the "gte" operator.'],
    [{ filter: { type: ['request', 'diagnostic'] } }, '"type" accepts one value.'],
    [{ filter: { windowMs: 'later' } }, '"windowMs" must be a number.'],
    [{ filter: { force: 'yes' } }, '"force" must be true or false.'],
  ])('refuses %j with an InvalidColumnFilterError', (qs, message) => {
    const spec: Record<string, QueryOptionKind> = {
      type: 'string',
      windowMs: 'number',
      force: 'boolean',
    };
    expect(() => new EndpointQuery(qs, spec)).toThrow(InvalidColumnFilterError);
    expect(() => new EndpointQuery(qs, spec)).toThrow(message);
  });
});

describe('endpoint query filters', () => {
  let store: InMemoryTelescopeStore;
  let api: TelescopeApi;

  beforeEach(async () => {
    store = new InMemoryTelescopeStore();
    api = new TelescopeApi(new TelescopeService(store));
    const inputs: RecordInput[] = [
      {
        type: 'request',
        content: { method: 'GET', url: '/home', status: 200 },
        tags: ['method:GET', 'status:200'],
        familyHash: 'GET /home',
        traceId: 'trace-a',
        durationMs: 12,
        origin: 'http',
      },
      {
        type: 'request',
        content: { method: 'POST', url: '/api/login', status: 500 },
        tags: ['method:POST', 'status:500'],
        familyHash: 'POST /api/login',
        traceId: 'trace-b',
        durationMs: 40,
        origin: 'http',
      },
      {
        type: 'diagnostic',
        content: { lib: 'billing', event: 'invoice-paid' },
        tags: ['lib:billing', 'event:invoice-paid'],
        familyHash: 'billing:invoice-paid',
        traceId: 'trace-a',
        origin: 'manual',
      },
      ...Array.from({ length: 4 }, (_, i) => ({
        type: 'query' as const,
        content: { sql: 'select * from users where id = ?' },
        familyHash: 'select users',
        traceId: 'trace-np1',
        durationMs: 3,
        origin: 'manual' as const,
        tags: [`i:${i}`],
      })),
    ];
    for (const input of inputs) await store.record(input);
  });

  it('stats accepts filter[type]/filter[limit] and matches the legacy flat body', async () => {
    const filtered = ctx({ filter: { type: 'diagnostic', limit: '5' } });
    await api.stats(filtered.ctx);
    const legacy = ctx({ type: 'diagnostic', limit: '5' });
    await api.stats(legacy.ctx);
    expect(filtered.res.statusCode).toBe(200);
    expect(filtered.res.body).toEqual(legacy.res.body);

    const bad = ctx({ filter: { nope: 'x' } });
    await api.stats(bad.ctx);
    expect(bad.res.statusCode).toBe(400);
    expect((bad.res.body as { error: string }).error).toContain('Unknown filter field');

    const badOperator = ctx({ filter: { type: { contains: 'diag' } } });
    await api.stats(badOperator.ctx);
    expect(badOperator.res.statusCode).toBe(400);
    expect((badOperator.res.body as { error: string }).error).toContain('does not support');

    const badNumber = ctx({ filter: { limit: 'ten' } });
    await api.stats(badNumber.ctx);
    expect(badNumber.res.statusCode).toBe(400);
    expect((badNumber.res.body as { error: string }).error).toContain('must be a number');
  });

  it('metricsStats reads its required type and options from filter[...]', async () => {
    const missing = ctx({});
    await api.metricsStats(missing.ctx);
    expect(missing.res.statusCode).toBe(400);
    expect((missing.res.body as { error: string }).error).toContain(
      '`type` query parameter is required',
    );

    const { ctx: c, res } = ctx({
      filter: { type: 'request', windowMs: '60000', buckets: '5', topExceptions: '3' },
    });
    await api.metricsStats(c);
    expect(res.statusCode).toBe(200);
    const data = (res.body as { data: { type: string; windowMs: number; total: number } }).data;
    expect(data.type).toBe('request');
    expect(data.windowMs).toBe(60_000);
    expect(data.total).toBe(2);
  });

  it('metricsTimeseries reads filter[windowMs], filter[buckets] and filter[type]', async () => {
    const { ctx: c, res } = ctx({
      filter: { windowMs: '60000', buckets: '4', type: 'request' },
    });
    await api.metricsTimeseries(c);
    expect(res.statusCode).toBe(200);
    const data = (
      res.body as {
        data: {
          bucketMs: number;
          buckets: Array<{ total: number; byType: Record<string, number> }>;
        };
      }
    ).data;
    expect(data.buckets).toHaveLength(4);
    expect(data.buckets.reduce((sum, b) => sum + b.total, 0)).toBe(2);
  });

  it('metricsScreens reads filter[kind] and filter[limit] and keeps its kind validation', async () => {
    const apiScreens = ctx({ filter: { kind: 'api', limit: '10', windowMs: '60000' } });
    await api.metricsScreens(apiScreens.ctx);
    expect(apiScreens.res.statusCode).toBe(200);
    expect(
      (apiScreens.res.body as { meta: { kind: string; windowMs: number } }).meta,
    ).toMatchObject({
      kind: 'api',
      windowMs: 60_000,
    });

    const badKind = ctx({ filter: { kind: 'nope' } });
    await api.metricsScreens(badKind.ctx);
    expect(badKind.res.statusCode).toBe(400);
    expect((badKind.res.body as { error: string }).error).toBe('`kind` must be page, api or asset');
  });

  it('metricsAi reads filter[...] options and answers 400 on a bad window', async () => {
    const ok = ctx({ filter: { windowMs: '60000', buckets: '2', top: '5', runs: '10' } });
    await api.metricsAi(ok.ctx);
    expect(ok.res.statusCode).toBe(200);

    const bad = ctx({ filter: { windowMs: '-1' } });
    await api.metricsAi(bad.ctx);
    expect(bad.res.statusCode).toBe(400);
  });

  it('metricsNPlusOne reads filter[threshold]', async () => {
    const flagged = ctx({ filter: { threshold: '3' } });
    await api.metricsNPlusOne(flagged.ctx, 'trace-np1');
    expect(flagged.res.statusCode).toBe(200);
    expect((flagged.res.body as { data: unknown[] }).data.length).toBeGreaterThan(0);

    const quiet = ctx({ filter: { threshold: '99' } });
    await api.metricsNPlusOne(quiet.ctx, 'trace-np1');
    expect(quiet.res.statusCode).toBe(200);
    expect((quiet.res.body as { data: unknown[] }).data).toEqual([]);

    const bad = ctx({ filter: { threshold: 'many' } });
    await api.metricsNPlusOne(bad.ctx, 'trace-np1');
    expect(bad.res.statusCode).toBe(400);
  });

  it('metricsPulse reads filter[cards] as a list and refuses unknown fields', async () => {
    const filtered = ctx({ filter: { cards: ['requests', 'throughput'], windowMs: '60000' } });
    await api.metricsPulse(filtered.ctx);
    expect(filtered.res.statusCode).toBe(200);
    const data = (
      filtered.res.body as {
        data: { cache?: unknown; requests: { total: number }; throughput: { total: number } };
      }
    ).data;
    expect(data.cache).toBeUndefined();
    expect(data.requests.total).toBe(2);
    expect(data.throughput.total).toBeGreaterThan(0);

    const unknown = ctx({ filter: { nope: 'x' } });
    await api.metricsPulse(unknown.ctx);
    expect(unknown.res.statusCode).toBe(400);
    expect((unknown.res.body as { error: string }).error).toContain('Unknown filter field');
  });

  it('architecture reads filter[window] and keeps the legacy flat window/default', async () => {
    const fleetApi = new FleetApi(store, false);
    const scope = { apps: null };

    const filtered = ctx({ filter: { window: '6h' } });
    await fleetApi.architecture(filtered.ctx, scope);
    expect(filtered.res.statusCode).toBe(200);
    expect((filtered.res.body as { data: { windowMs: number } }).data.windowMs).toBe(
      6 * 60 * 60 * 1000,
    );

    const legacy = ctx({ window: '24h' });
    await fleetApi.architecture(legacy.ctx, scope);
    expect((legacy.res.body as { data: { windowMs: number } }).data.windowMs).toBe(
      24 * 60 * 60 * 1000,
    );

    const fallback = ctx({});
    await fleetApi.architecture(fallback.ctx, scope);
    expect((fallback.res.body as { data: { windowMs: number } }).data.windowMs).toBe(
      60 * 60 * 1000,
    );

    const badWindow = ctx({ filter: { window: '2h' } });
    await fleetApi.architecture(badWindow.ctx, scope);
    expect(badWindow.res.statusCode).toBe(400);
    expect((badWindow.res.body as { error: string }).error).toBe('`window` must be 1h, 6h or 24h.');

    const unknown = ctx({ filter: { nope: 'x' } });
    await fleetApi.architecture(unknown.ctx, scope);
    expect(unknown.res.statusCode).toBe(400);
    expect((unknown.res.body as { error: string }).error).toContain('Unknown filter field');
  });
});
