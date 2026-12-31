import { randomBytes } from 'node:crypto';
import { Emitter } from '@adonisjs/core/events';
import { Logger } from '@adonisjs/core/logger';
import { Database } from '@adonisjs/lucid/database';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MetricsService } from '../../src/metrics/metrics_service.js';
import { PulseService } from '../../src/metrics/pulse.js';
import type { TelescopeStore } from '../../src/store.js';
import { type LucidDatabaseLike, LucidTelescopeStore } from '../../src/stores/lucid.js';
import { scopedStore } from '../../src/tenancy_store.js';
import { makeHarness, type TestHarness } from '../lucid_helpers.js';

// mysql2 >= 3.26 asks for `allowPublicKeyRetrieval` to log in without TLS; the server is a local
// throwaway one.
const mysqlEnvUrl = process.env.TELESCOPE_TEST_MYSQL_URL;
const MYSQL_URL =
  mysqlEnvUrl &&
  `${mysqlEnvUrl}${mysqlEnvUrl.includes('?') ? '&' : '?'}allowPublicKeyRetrieval=true`;

/**
 * Pulse answers from SQL aggregates when the store has them, and from a scan of the window
 * otherwise. The two must give the same summary — these tests run both over one fixture, on
 * SQLite always and on Postgres / MySQL when `TELESCOPE_TEST_PG_URL` / `TELESCOPE_TEST_MYSQL_URL`
 * are set (CI sets both).
 */

const NOW = Date.UTC(2026, 10, 16, 12, 0);
const HOUR = 3_600_000;

/** The same store without the optional reads: a third-party store written before them. */
function legacy(store: TelescopeStore): TelescopeStore {
  return {
    record: (input) => store.record(input),
    get: (id) => store.get(id),
    list: (query) => store.list(query),
    count: () => store.count(),
    prune: (olderThan, keepLast) => store.prune(olderThan, keepLast),
    clear: () => store.clear(),
  };
}

async function seed(store: LucidTelescopeStore): Promise<void> {
  let at = NOW - 50 * 60_000;
  const next = () => {
    at += 1_000;
    return new Date(at);
  };
  const record = (input: Parameters<LucidTelescopeStore['record']>[0]) =>
    store.record({ ...input, createdAt: input.createdAt ?? next() });

  // Outside the window: must not count anywhere.
  await record({
    type: 'request',
    content: { method: 'GET', url: '/old', status: 500 },
    durationMs: 99_999,
    tags: ['app:a'],
    createdAt: new Date(NOW - 2 * HOUR),
  });

  for (let t = 0; t < 12; t++) {
    const traceId = `trace-${String(t).padStart(2, '0')}`;
    const app = t % 3 === 0 ? 'app:b' : 'app:a';
    await record({
      type: 'request',
      content: {
        method: t % 4 === 0 ? 'POST' : 'GET',
        url: `/orders/${t % 3}`,
        status: [200, 201, 302, 404, 500, null][t % 6] ?? null,
        body: { secret: 'x'.repeat(50) },
      },
      // Integer durations with ties, some past the slow-route threshold.
      durationMs: [1_500, 1_500, 30, 2_200, 1_500, 80][t % 6] ?? null,
      tags: [app, `user:u${t % 4}`, ...(t % 5 === 0 ? ['user:extra'] : [])],
      traceId,
    });
    // N+1: equal counts across several traces (tie-break by recency, then id).
    const loops = t % 2 === 0 ? 5 : t % 3 === 0 ? 7 : 3;
    for (let q = 0; q < loops; q++) {
      await record({
        type: 'query',
        familyHash: 'orders-by-user',
        content: { sql: `select * from orders where user_id = ${t * 10 + q}` },
        durationMs: q % 2 === 0 ? 4 : null,
        traceId,
        tags: [app],
      });
    }
    await record({
      type: 'query',
      familyHash: `report-${t % 2}`,
      content: { sql: `select sum(total) from orders /* ${t} */` },
      durationMs: 2_200,
      traceId,
      tags: [app],
    });
    await record({
      type: 'redis',
      content: { command: 'GET', args: ['k'] },
      durationMs: 2_200,
      tags: [app],
    });
    await record({
      type: 'cache',
      content: {
        operation: ['hit', 'miss', 'write', 'delete'][t % 4] ?? null,
        key: t % 5 === 0 ? null : `k${t % 3}`,
      },
      tags: [app],
    });
    await record({
      type: 'http-client',
      familyHash: `GET api-${t % 2}`,
      content: { method: 'GET', url: `https://api/${t % 2}` },
      durationMs: 900 + t * 50,
      tags: [app],
    });
    await record({
      type: 'job',
      familyHash: `job-${t % 3}`,
      content: { queue: 'q', name: `j${t % 3}` },
      durationMs: 10 + t,
      tags: [app, ...(t === 5 ? ['failed'] : [])],
    });
    // A durable step: the name in the family, completions and failures of one step together.
    await record({
      type: 'diagnostic',
      familyHash: `durable:step.${t % 4 === 0 ? 'failed' : 'completed'}:index-${t % 2}`,
      content: { lib: 'durable', event: 'step.completed', payload: { name: `index-${t % 2}` } },
      durationMs: 1_000 + t * 100,
      tags: [app, 'lib:durable'],
    });
  }
  // From an older durable: the step is unnamed.
  await record({
    type: 'diagnostic',
    familyHash: 'durable:step.completed',
    content: { lib: 'durable', event: 'step.completed' },
    durationMs: 40,
    tags: ['app:a', 'lib:durable'],
  });
  // Not durable steps: untimed, or another lib's timed event.
  await record({
    type: 'diagnostic',
    familyHash: 'durable:run.started',
    content: { lib: 'durable', event: 'run.started' },
    tags: ['app:a', 'lib:durable'],
  });
  await record({
    type: 'diagnostic',
    familyHash: 'billing:invoice-paid',
    content: { lib: 'billing', event: 'invoice-paid' },
    durationMs: 50_000,
    tags: ['app:a'],
  });
  await record({
    type: 'exception',
    familyHash: 'boom',
    content: { name: 'TypeError', message: 'boom', stack: 'at …' },
    tags: ['app:a'],
  });
  await record({
    type: 'exception',
    familyHash: null,
    content: { name: 'RangeError', message: 'bad' },
    tags: ['app:b'],
  });
  await record({
    type: 'client_exception',
    familyHash: 'ce',
    content: { name: 'Error', message: 'front' },
    tags: ['app:a'],
  });
  await record({ type: 'log', content: { message: 'no duration' }, tags: ['app:a'] });
  await store.flush();
}

interface Target {
  name: string;
  open(): Promise<{ store: LucidTelescopeStore; close(): Promise<void> }>;
}

const sqlite: Target = {
  name: 'sqlite',
  async open() {
    const harness: TestHarness = await makeHarness();
    const store = new LucidTelescopeStore(harness.lucid, { autoCreateTable: true });
    return { store, close: () => harness.cleanup() };
  },
};

function server(name: string, client: 'pg' | 'mysql2', url: string | undefined): Target | null {
  if (!url) return null;
  return {
    name,
    async open() {
      const db = new Database(
        { connection: 'main', connections: { main: { client, connection: url } as never } },
        new Logger({ enabled: false }),
        new Emitter(undefined as any),
      );
      // Its own schema (a MySQL database), dropped afterwards: nothing lands in the
      // connection's default one, which other suites share.
      const schema = `pulse_pushdown_${randomBytes(4).toString('hex')}`;
      const lucid = db.connection('main') as unknown as LucidDatabaseLike;
      const store = new LucidTelescopeStore(lucid, { schema, autoCreateTable: true });
      return {
        store,
        close: async () => {
          await db
            .connection('main')
            .rawQuery(
              client === 'mysql2'
                ? `DROP DATABASE IF EXISTS \`${schema}\``
                : `DROP SCHEMA IF EXISTS "${schema}" CASCADE`,
            );
          await db.manager.closeAll();
        },
      };
    },
  };
}

const targets = [
  sqlite,
  server('postgres', 'pg', process.env.TELESCOPE_TEST_PG_URL),
  server('mysql', 'mysql2', MYSQL_URL),
].filter((t): t is Target => t !== null);

for (const target of targets) {
  describe(`pulse SQL fast path matches the scan (${target.name})`, () => {
    let store: LucidTelescopeStore;
    let close: () => Promise<void>;

    beforeAll(async () => {
      ({ store, close } = await target.open());
      await seed(store);
    });
    afterAll(async () => {
      await close();
    });
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('the store offers the fast paths', () => {
      expect(typeof store.listRequestFacts).toBe('function');
      expect(typeof store.listSlowest).toBe('function');
      expect(typeof store.getMany).toBe('function');
      expect(typeof store.countTraceRepeats).toBe('function');
      expect(store.honorsTagGroups).toBe(true);
    });

    it('every card is identical on both paths', async () => {
      const fast = await new PulseService(store).getHealth({ windowMs: HOUR });
      const slow = await new PulseService(legacy(store)).getHealth({ windowMs: HOUR });
      expect(fast).toEqual(slow);
      // The fixture exercises every card.
      expect(fast.truncated).toBe(false);
      expect(fast.counts.request).toBe(12);
      expect(fast.nPlusOne[0]?.familyHash).toBe('orders-by-user');
      expect(fast.slowest).toHaveLength(5);
      expect(fast.slowRoutes.length).toBeGreaterThan(0);
      expect(fast.slowOutgoing.length).toBeGreaterThan(0);
      expect(fast.slowJobs.length).toBeGreaterThan(0);
      expect(fast.topExceptions).toHaveLength(3);
      expect(fast.loadByUser.length).toBeGreaterThan(0);
      expect(fast.cache?.topKeys.length).toBeGreaterThan(0);
      expect(fast.requests.status['5xx']).toBe(2);
    });

    it('slowest jobs merges queue jobs and durable steps by p95, from family and duration only', async () => {
      const fast = await new PulseService(store).getHealth({ windowMs: HOUR, cards: ['slowJobs'] });
      const list = vi.spyOn(store, 'list');
      const durations = vi.spyOn(store, 'listDurations');
      await new PulseService(store).getHealth({ windowMs: HOUR, cards: ['slowJobs'] });
      // The durable steps come from the family/duration read, never a content list.
      expect(durations).toHaveBeenCalledTimes(1);
      expect(list.mock.calls.every(([query]) => query?.type !== 'diagnostic')).toBe(true);
      list.mockRestore();
      durations.mockRestore();

      const rows = fast.slowWork;
      expect(rows.slice(0, 2).map((row) => [row.source, row.name])).toEqual([
        ['durable', 'index-1'],
        ['durable', 'index-0'],
      ]);
      // index-0 ran at t = 0, 2, …, 10; t = 0, 4, 8 failed.
      expect(rows[1]).toMatchObject({ count: 6, failures: 3, max: 2_000 });
      expect(rows[0]).toMatchObject({ count: 6, failures: 0, max: 2_100 });
      expect(rows.find((row) => row.name === '')).toMatchObject({ source: 'durable', count: 1 });
      expect(rows.find((row) => row.name === 'job-2')).toMatchObject({
        source: 'queue',
        failures: 1,
      });
      expect(rows.some((row) => row.name.includes('billing') || row.name === 'run.started')).toBe(
        false,
      );
    });

    it('a smaller topN and a subset of cards stay identical', async () => {
      const options = { cards: ['requests', 'nPlusOne', 'slowest'] as const, topN: 2 };
      const fast = await new PulseService(store, {
        ...options,
        cards: [...options.cards],
      }).getHealth({ windowMs: HOUR });
      const slow = await new PulseService(legacy(store), {
        ...options,
        cards: [...options.cards],
      }).getHealth({ windowMs: HOUR });
      expect(fast).toEqual(slow);
      expect(fast.cache).toBeUndefined();
    });

    it('a view narrowed to one app is identical on both paths and keeps the fast paths', async () => {
      const scopedFast = scopedStore(store, null, ['app:a']);
      const scopedSlow = scopedStore(legacy(store), null, ['app:a']);
      expect(typeof scopedFast.countTraceRepeats).toBe('function');
      expect(scopedSlow.countTraceRepeats).toBeUndefined();

      const fast = await new PulseService(scopedFast).getHealth({ windowMs: HOUR });
      const slow = await new PulseService(scopedSlow).getHealth({ windowMs: HOUR });
      expect(fast).toEqual(slow);
      expect(fast.counts.request).toBe(8);

      const tsFast = await new MetricsService(scopedFast).getTimeseries({
        windowMs: HOUR,
        buckets: 30,
      });
      const tsSlow = await new MetricsService(scopedSlow).getTimeseries({
        windowMs: HOUR,
        buckets: 30,
      });
      expect(tsFast).toEqual(tsSlow);
    });

    it('tenant AND app groups narrow the aggregates like the scan', async () => {
      const fast = scopedStore(store, ['app:a', 'app:b'], ['app:b']);
      const slow = scopedStore(legacy(store), ['app:a', 'app:b'], ['app:b']);
      expect(await new PulseService(fast).getHealth({ windowMs: HOUR })).toEqual(
        await new PulseService(slow).getHealth({ windowMs: HOUR }),
      );
      const nothing = scopedStore(store, [], null);
      expect((await new PulseService(nothing).getHealth({ windowMs: HOUR })).scanned).toBe(0);
    });

    it('contentFields returns only those fields, absent ones left out', async () => {
      const [request] = await store.list({
        type: 'request',
        size: 1,
        contentFields: ['status', 'url', 'missing'],
      });
      // The newest request (t = 11) has a JSON `null` status: kept as null, not dropped.
      expect(request?.content).toEqual({ status: null, url: '/orders/2' });
      const [, older] = await store.list({ type: 'request', size: 2, contentFields: ['status'] });
      expect(older?.content).toEqual({ status: 500 });
      const [cache] = await store.list({
        type: 'cache',
        size: 1,
        contentFields: ['operation', 'key'],
      });
      expect(cache?.content).toEqual({ operation: 'delete', key: 'k2' });
      // A field name that is not a plain identifier: the hint is ignored, whole content back.
      const [whole] = await store.list({ type: 'request', size: 1, contentFields: ["x') --"] });
      expect(whole?.content).toMatchObject({ method: 'GET', body: { secret: expect.any(String) } });
    });
  });
}

describe('pulse request facts (sqlite)', () => {
  it('derive the same summary with familyHash, missing fields, null content and scoping', async () => {
    const harness: TestHarness = await makeHarness();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      const store = new LucidTelescopeStore(harness.lucid, { autoCreateTable: true });
      const at = (s: number) => new Date(NOW - 60_000 + s * 1_000);
      const record = (input: Parameters<LucidTelescopeStore['record']>[0]) =>
        store.record({ ...input, createdAt: input.createdAt ?? at(0) });
      const first = await record({
        type: 'request',
        familyHash: 'orders.show',
        content: { method: 'GET', url: '/ignored', status: 201 },
        durationMs: 50,
        tags: ['app:a', 'user:first', 'user:second'],
        createdAt: at(0),
      });
      await record({
        type: 'request',
        content: { url: '/no-method', status: '500' },
        durationMs: null,
        tags: ['app:a'],
        createdAt: at(1),
      });
      const hidden = await record({
        type: 'request',
        content: null,
        durationMs: 12,
        tags: ['app:b'],
        createdAt: at(2),
      });
      await record({
        type: 'request',
        content: { method: 'POST', url: '/missing-status' },
        durationMs: 1_500,
        tags: ['app:a', 'user:u9'],
        createdAt: at(3),
      });
      await record({
        type: 'request',
        familyHash: '',
        content: { method: 'DELETE', url: '/empty-family', status: 404 },
        durationMs: 20,
        tags: ['app:a'],
        createdAt: at(4),
      });
      await store.flush();

      const facts = await store.listRequestFacts!({
        after: at(-1),
        before: at(10),
        limit: 100,
      });
      expect(facts).toEqual([
        { durationMs: 20, familyHash: '', route: '', status: 404, user: null },
        {
          durationMs: 1_500,
          familyHash: null,
          route: 'POST /missing-status',
          status: null,
          user: 'u9',
        },
        { durationMs: 12, familyHash: null, route: null, status: null, user: null },
        { durationMs: null, familyHash: null, route: '/no-method', status: null, user: null },
        {
          durationMs: 50,
          familyHash: 'orders.show',
          route: 'orders.show',
          status: 201,
          user: 'first',
        },
      ]);

      const fast = await new PulseService(store).getHealth({ windowMs: HOUR });
      const slow = await new PulseService(legacy(store)).getHealth({ windowMs: HOUR });
      expect(fast).toEqual(slow);

      const scopedFast = scopedStore(store, null, ['app:a']);
      const scopedSlow = scopedStore(legacy(store), null, ['app:a']);
      expect(await new PulseService(scopedFast).getHealth({ windowMs: HOUR })).toEqual(
        await new PulseService(scopedSlow).getHealth({ windowMs: HOUR }),
      );
      // getMany obeys the scope too.
      expect((await scopedFast.getMany!([first.id, hidden.id])).map((e) => e.id)).toEqual([
        first.id,
      ]);
    } finally {
      vi.useRealTimers();
      await harness.cleanup();
    }
  });
});
