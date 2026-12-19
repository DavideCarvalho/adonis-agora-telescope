import { configProvider } from '@adonisjs/core';
import { IgnitorFactory } from '@adonisjs/core/factories';
import type { ApplicationService } from '@adonisjs/core/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TelescopeAiProvider from '../providers/telescope_ai_provider.js';
import TelescopeAlertsProvider from '../providers/telescope_alerts_provider.js';
import TelescopeCpuProfilingProvider from '../providers/telescope_cpu_profiling_provider.js';
import TelescopeProvider from '../providers/telescope_provider.js';
import TelescopeUiProvider from '../providers/telescope_ui_provider.js';
import TelescopeWatchersProvider from '../providers/telescope_watchers_provider.js';
import { defineConfig as defineAiConfig } from '../src/ai/define_config.js';
import { type DiagnoserLike, DiagnosisCoordinator } from '../src/ai/diagnosis_coordinator.js';
import { TelescopeAiDiagnoser } from '../src/ai/telescope_ai_diagnoser.js';
import type { AlertChannel } from '../src/alerts/alert_channel.js';
import type { AlertPayload } from '../src/alerts/alert_rule.js';
import { defineConfig as defineAlertsConfig } from '../src/alerts/define_config.js';
import { TelescopeAlertsService } from '../src/alerts/service.js';
import { defineConfig as defineTelescopeConfig, storage } from '../src/define_config.js';
import { type Entry } from '../src/entry.js';
import { defineConfig as defineProfilingConfig } from '../src/profiling/define_config.js';
import { ProfilerService } from '../src/profiling/profiler_service.js';
import {
  getTelescopeRuntime,
  resetTelescopeRuntime,
  setTelescopeRuntime,
} from '../src/registry.js';
import { TelescopeService } from '../src/service.js';
import { InMemoryTelescopeStore } from '../src/stores/memory.js';
import type { TelescopeWatchersConfig } from '../src/watchers/define_config.js';
import { defineConfig as defineWatchersConfig } from '../src/watchers/define_config.js';
import { TelescopeWatchersService } from '../src/watchers/service.js';

class FakeEmitter {
  readonly listeners = new Map<string, Set<(data: unknown) => void>>();
  readonly unsubscribes: Array<() => void> = [];

  on(event: string, listener: (data: unknown) => void): () => void {
    let set = this.listeners.get(event);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    const unsubscribe = () => {
      set?.delete(listener);
    };
    this.unsubscribes.push(unsubscribe);
    return unsubscribe;
  }

  count(event?: string): number {
    if (event !== undefined) return this.listeners.get(event)?.size ?? 0;
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }
}

interface FakeAppOptions {
  config: Record<string, unknown>;
  bindings?: Record<string, unknown>;
}

function fakeApp(options: FakeAppOptions) {
  const singletons = new Map<unknown, () => unknown>();
  const aliases = new Map<string, unknown>();
  const instances = new Map<unknown, unknown>();
  const bound = new Map<string, unknown>(Object.entries(options.bindings ?? {}));

  const resolveKey = (token: unknown) =>
    typeof token === 'string' ? (aliases.get(token) ?? token) : token;
  const app = {
    inProduction: false,
    getEnvironment: () => 'web',
    config: {
      get: (key: string, fallback?: unknown) => {
        if (key in options.config) return options.config[key];
        const parts = key.split('.');
        let value: unknown = options.config;
        for (const part of parts) {
          if (value === null || typeof value !== 'object' || !(part in value)) return fallback;
          value = (value as Record<string, unknown>)[part];
        }
        return value === undefined ? fallback : value;
      },
    },
    container: {
      hasBinding: (key: string) => bound.has(key) || singletons.has(key) || aliases.has(key),
      addBinding: (key: string, value: unknown) => bound.set(key, value),
      bindValue: (key: string, value: unknown) => bound.set(key, value),
      singleton: (token: unknown, factory: () => unknown) => {
        singletons.set(token, factory);
      },
      alias: (key: string, token: unknown) => {
        aliases.set(key, token);
      },
      make: async (token: unknown) => {
        const key = resolveKey(token);
        if (singletons.has(key)) {
          if (!instances.has(key)) instances.set(key, await singletons.get(key)!());
          return instances.get(key);
        }
        if (bound.has(key as string)) return bound.get(key as string);
        if (typeof key === 'string' && key.startsWith('ace')) return undefined;
        throw new Error(`no binding for ${String(key)}`);
      },
    },
  };
  return { app: app as unknown as ApplicationService, appRaw: app, singletons, instances, bound };
}

const shutdowns: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const stop of shutdowns.splice(0).reverse()) await stop();
  resetTelescopeRuntime();
});

describe('TelescopeProvider live config reload (config/telescope.ts)', () => {
  it('boots from a configProvider, reload() re-resolves the source and applies new values in place', async () => {
    let current = defineTelescopeConfig({
      enabled: true,
      store: 'memory',
      maxEntries: 20,
      watchers: ['request', 'diagnostics'],
      overload: { enabled: false },
      fleet: false,
      discovery: false,
    });
    let resolutions = 0;
    const { app } = fakeApp({
      config: {
        telescope: configProvider.create(async () => {
          resolutions += 1;
          return current;
        }),
      },
    });
    const provider = new TelescopeProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());

    const service = await app.container.make(TelescopeService);
    expect(resolutions).toBe(1);
    expect(service.config?.maxEntries).toBe(20);
    expect(getTelescopeRuntime().requestWatcherEnabled).toBe(true);
    const firstStore = getTelescopeRuntime().store;
    expect(firstStore).toBeTruthy();

    // Change an unrelated-to-store section: watchers request off; the store singleton is reused.
    current = defineTelescopeConfig({
      enabled: true,
      store: 'memory',
      maxEntries: 20,
      watchers: ['diagnostics'],
      overload: { enabled: false },
      fleet: false,
      discovery: false,
    });
    const applied = await service.reload();
    expect(resolutions).toBe(2);
    expect(applied.maxEntries).toBe(20);
    expect(getTelescopeRuntime().requestWatcherEnabled).toBe(false);
    expect(getTelescopeRuntime().store).toBe(firstStore);
    expect(await app.container.make(TelescopeService)).toBe(service);

    // Store config change rebuilds the store and runtime reference; redaction change applies.
    current = defineTelescopeConfig({
      enabled: true,
      store: 'memory',
      maxEntries: 5,
      watchers: ['diagnostics'],
      overload: { enabled: false },
      fleet: false,
      discovery: false,
      redact: { keys: ['transcriptSecret'], allow: [] },
    });
    await service.reload();
    expect(resolutions).toBe(3);
    expect(service.config?.maxEntries).toBe(5);
    expect(getTelescopeRuntime().store).not.toBe(firstStore);
    await getTelescopeRuntime().store?.record({
      type: 'log',
      content: { transcriptSecret: 'shh', keep: 'ok' },
    });
    const entries = await getTelescopeRuntime().store?.list({ type: 'log' });
    const content = entries?.[0]?.content as { transcriptSecret: string; keep: string };
    expect(content.transcriptSecret).toBe('[REDACTED]');
    expect(content.keep).toBe('ok');
  });

  it('keeps the previous config when validation or building fails', async () => {
    let current: unknown = defineTelescopeConfig({
      store: 'memory',
      maxEntries: 10,
      watchers: ['request'],
      overload: { enabled: false },
      fleet: false,
      discovery: false,
    });
    const { app } = fakeApp({
      config: { telescope: configProvider.create(async () => current) },
    });
    const provider = new TelescopeProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const service = await app.container.make(TelescopeService);
    const previousStore = getTelescopeRuntime().store;

    // Invalid prune duration fails resolveConfig (validation) — previous config stays.
    current = { prune: { after: 'not-a-duration' } };
    await expect(service.reload()).rejects.toThrow(/Invalid duration/);
    expect(service.config?.maxEntries).toBe(10);
    expect(getTelescopeRuntime().store).toBe(previousStore);
    expect(getTelescopeRuntime().requestWatcherEnabled).toBe(true);

    // Unknown store name fails while building the next store — previous config stays.
    current = defineTelescopeConfig({
      store: 'missing-store',
      watchers: ['request'],
      overload: { enabled: false },
      fleet: false,
      discovery: false,
    });
    await expect(service.reload()).rejects.toThrow(/missing-store/);
    expect(service.config?.maxEntries).toBe(10);
    expect(getTelescopeRuntime().store).toBe(previousStore);
  });

  it('supports plain config objects and a direct reload(config) input', async () => {
    const { app } = fakeApp({
      config: {
        telescope: defineTelescopeConfig({
          store: 'memory',
          maxEntries: 12,
          watchers: ['request'],
          overload: { enabled: false },
          fleet: false,
          discovery: false,
        }),
      },
    });
    const provider = new TelescopeProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const service = await app.container.make(TelescopeService);
    expect(service.config?.maxEntries).toBe(12);

    const applied = await service.reload(
      defineTelescopeConfig({
        store: 'memory',
        maxEntries: 7,
        watchers: ['request', 'diagnostics'],
        overload: { enabled: false },
        fleet: false,
        discovery: false,
      }),
    );
    expect(applied.maxEntries).toBe(7);
    expect(service.config?.maxEntries).toBe(7);
    expect(service.config?.watchers.has('diagnostics')).toBe(true);

    await expect(
      service.reload(
        defineTelescopeConfig({
          store: 'unknown-store',
          watchers: ['request'],
          overload: { enabled: false },
          fleet: false,
          discovery: false,
        }),
      ),
    ).rejects.toThrow(/unknown-store/);
    expect(service.config?.maxEntries).toBe(7);
  });

  it('refuses boot-only structural changes and keeps the previous config', async () => {
    let current = defineTelescopeConfig({
      topology: 'control-plane',
      verifyTenant: async () => null,
      clientErrors: { enabled: false },
      store: 'memory',
      watchers: ['request'],
      overload: { enabled: false },
      fleet: false,
      discovery: false,
    });
    const router = {
      get: () => ({ as: () => undefined }),
      post: () => ({ as: () => undefined }),
    };
    const { app } = fakeApp({
      config: { telescope: configProvider.create(async () => current) },
      bindings: { router, logger: { warn() {}, info() {}, debug() {} } },
    });
    const provider = new TelescopeProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const service = await app.container.make(TelescopeService);
    const previousStore = getTelescopeRuntime().store;

    // Enabled toggle is boot-wired.
    current = defineTelescopeConfig({
      topology: 'control-plane',
      verifyTenant: async () => null,
      enabled: false,
      store: 'memory',
      overload: { enabled: false },
      fleet: false,
      discovery: false,
    });
    await expect(service.reload()).rejects.toThrow(/cannot change `enabled` without a restart/);

    // Routes/registrations wired at boot (clientErrors) refuse a change.
    current = defineTelescopeConfig({
      topology: 'control-plane',
      verifyTenant: async () => null,
      clientErrors: { enabled: true, path: '/errors' },
      store: 'memory',
      watchers: ['request'],
      overload: { enabled: false },
      fleet: false,
      discovery: false,
    });
    await expect(service.reload()).rejects.toThrow(
      /cannot change `clientErrors` without a restart/,
    );

    // Topology mode change refuses too.
    current = defineTelescopeConfig({
      topology: 'standalone',
      store: 'memory',
      watchers: ['request'],
      overload: { enabled: false },
      fleet: false,
      discovery: false,
    });
    await expect(service.reload()).rejects.toThrow(/cannot change `topology/);
    expect(service.config?.topology.topology).toBe('control-plane');
    expect(getTelescopeRuntime().store).toBe(previousStore);
  });

  it('boots and reloads a real AdonisJS app whose config/telescope.ts is a configProvider', async () => {
    let maxEntries = 30;
    let resolutions = 0;
    const ignitor = new IgnitorFactory()
      .merge({
        rcFileContents: {
          providers: [() => import('../providers/telescope_provider.js')],
        },
        config: {
          telescope: configProvider.create(async () => {
            resolutions += 1;
            return defineTelescopeConfig({
              store: 'memory',
              maxEntries,
              watchers: [],
              overload: { enabled: false },
              fleet: false,
              discovery: false,
            });
          }),
        },
      })
      .withCoreConfig()
      .withCoreProviders()
      .create(new URL('./tmp/', import.meta.url));
    const app = ignitor.createApp('console') as ApplicationService;
    await app.init();
    await app.boot();
    try {
      const service = await app.container.make(TelescopeService);
      expect(resolutions).toBe(1);
      expect(service.config?.maxEntries).toBe(30);
      expect(getTelescopeRuntime().store).toBeTruthy();

      maxEntries = 7;
      await service.reload();
      expect(resolutions).toBe(2);
      expect(service.config?.maxEntries).toBe(7);
      expect(await app.container.make(TelescopeService)).toBe(service);
    } finally {
      await app.terminate();
    }
  });

  it('the provider-bound service rejects reload before boot and a hand-built service explains why', async () => {
    const standalone = new TelescopeService(new InMemoryTelescopeStore());
    expect(() => standalone.reload()).toThrow(
      /only available on the TelescopeService bound by TelescopeProvider/,
    );

    const { app } = fakeApp({
      config: { telescope: { fleet: false, overload: { enabled: false } } },
    });
    const provider = new TelescopeProvider(app);
    provider.register();
    await expect(provider.reload()).rejects.toThrow(/only available after TelescopeProvider.boot/);
  });
});

describe('TelescopeWatchersProvider live config reload (config/telescope_watchers.ts)', () => {
  it('boots from a configProvider, reloads only changed watchers and keeps unaffected subscriptions', async () => {
    let current: TelescopeWatchersConfig = defineWatchersConfig({
      watchers: ['query', 'mail'],
      query: { slowMs: 500 },
    });
    let resolutions = 0;
    const emitter = new FakeEmitter();
    const logger = { info() {}, warn() {}, error() {}, debug() {}, trace() {}, fatal() {} };
    const { app } = fakeApp({
      config: {
        telescope_watchers: configProvider.create(async () => {
          resolutions += 1;
          return current;
        }),
      },
      bindings: { emitter, logger },
    });
    const provider = new TelescopeWatchersProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const service = await app.container.make(TelescopeWatchersService);
    expect(resolutions).toBe(1);
    expect(service.startedWatchers).toEqual(['mail', 'query']);
    expect(emitter.count('db:query')).toBe(1);
    expect(emitter.count('mail:sent')).toBe(1);

    // Disable mail only: query keeps its existing subscription.
    current = defineWatchersConfig({
      watchers: ['query'],
      query: { slowMs: 500 },
    });
    await service.reload();
    expect(resolutions).toBe(2);
    expect(service.startedWatchers).toEqual(['query']);
    expect(emitter.count('db:query')).toBe(1);
    expect(emitter.count('mail:sent')).toBe(0);
    expect(service.currentConfig?.query.slowMs).toBe(500);

    // Change query tuning: query is restarted with the new config.
    current = defineWatchersConfig({
      watchers: ['query'],
      query: { slowMs: 50 },
    });
    await service.reload();
    expect(resolutions).toBe(3);
    expect(service.currentConfig?.query.slowMs).toBe(50);
    expect(emitter.count('db:query')).toBe(1);
    expect(emitter.unsubscribes.length).toBe(3);
  });

  it('keeps the previous watcher config on an invalid reload', async () => {
    let current: unknown = defineWatchersConfig({ watchers: ['mail'] });
    const emitter = new FakeEmitter();
    const { app } = fakeApp({
      config: { telescope_watchers: configProvider.create(async () => current) },
      bindings: { emitter, logger: { info() {}, warn() {} } },
    });
    const provider = new TelescopeWatchersProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const service = await app.container.make(TelescopeWatchersService);
    expect(service.startedWatchers).toEqual(['mail']);

    current = { watchers: 123 };
    await expect(service.reload()).rejects.toThrow();
    expect(service.currentConfig?.watchers.has('mail')).toBe(true);
    expect(service.startedWatchers).toEqual(['mail']);
    expect(emitter.count('mail:sent')).toBe(1);
  });

  it('supports plain config objects and direct reload(nextConfig)', async () => {
    const emitter = new FakeEmitter();
    const { app } = fakeApp({
      config: { telescope_watchers: defineWatchersConfig({ watchers: ['mail'] }) },
      bindings: { emitter, logger: { info() {}, warn() {} } },
    });
    const provider = new TelescopeWatchersProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const service = await app.container.make(TelescopeWatchersService);
    expect(service.startedWatchers).toEqual(['mail']);

    await provider.reload(defineWatchersConfig({ watchers: ['mail', 'events'] }));
    expect(service.startedWatchers).toEqual(['events', 'mail']);
  });
});

describe('TelescopeAlertsProvider live config reload (config/telescope_alerts.ts)', () => {
  function capturingChannel(): { channel: AlertChannel; payloads: AlertPayload[] } {
    const payloads: AlertPayload[] = [];
    return {
      payloads,
      channel: { name: 'capture', send: async (alert) => void payloads.push(alert) },
    };
  }

  it('boots from a configProvider and reloads values in place; disabling stops polling', async () => {
    const store = new InMemoryTelescopeStore();
    setTelescopeRuntime(store, false);
    const { channel } = capturingChannel();
    let current = defineAlertsConfig({
      enabled: true,
      channels: [channel],
      rules: [{ type: 'new-exception', window: '1h' }],
      every: '30s',
      cooldown: '15m',
      instanceId: 'v1',
    });
    let resolutions = 0;
    const { app } = fakeApp({
      config: {
        telescope_alerts: configProvider.create(async () => {
          resolutions += 1;
          return current;
        }),
      },
    });
    const provider = new TelescopeAlertsProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const service = await app.container.make(TelescopeAlertsService);
    expect(resolutions).toBe(1);
    expect(service.currentConfig?.instanceId).toBe('v1');
    expect(service.currentConfig?.intervalMs).toBe(30_000);
    expect(service.polling).toBe(true);

    current = defineAlertsConfig({
      enabled: true,
      channels: [channel],
      rules: [{ type: 'new-exception', window: '2h' }],
      every: '1m',
      cooldown: '5m',
      instanceId: 'v2',
    });
    const applied = await service.reload();
    expect(resolutions).toBe(2);
    expect(applied.instanceId).toBe('v2');
    expect(applied.intervalMs).toBe(60_000);
    expect(service.currentConfig?.instanceId).toBe('v2');
    expect(service.polling).toBe(true);
    expect(await app.container.make(TelescopeAlertsService)).toBe(service);

    // Disabling stops the poller through reload too.
    current = defineAlertsConfig({ enabled: false, channels: [channel] });
    await service.reload();
    expect(service.currentConfig?.enabled).toBe(false);
    expect(service.polling).toBe(false);

    // Re-enabling starts it again (store still available).
    current = defineAlertsConfig({ enabled: true, channels: [channel], instanceId: 'v3' });
    await service.reload();
    expect(service.currentConfig?.enabled).toBe(true);
    expect(service.polling).toBe(true);
  });

  it('keeps the previous alerts config when validation fails', async () => {
    setTelescopeRuntime(new InMemoryTelescopeStore(), false);
    const { channel } = capturingChannel();
    let current: unknown = defineAlertsConfig({
      enabled: true,
      channels: [channel],
      instanceId: 'good',
    });
    const { app } = fakeApp({
      config: { telescope_alerts: configProvider.create(async () => current) },
    });
    const provider = new TelescopeAlertsProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const service = await app.container.make(TelescopeAlertsService);
    expect(service.currentConfig?.instanceId).toBe('good');
    expect(service.polling).toBe(true);

    current = { rules: [{ type: 'new-exception', window: 'eventually' }], channels: [channel] };
    await expect(service.reload()).rejects.toThrow(/Invalid duration/);
    expect(service.currentConfig?.instanceId).toBe('good');
    expect(service.polling).toBe(true);
  });

  it('supports plain config objects and direct reload(nextConfig)', async () => {
    setTelescopeRuntime(new InMemoryTelescopeStore(), false);
    const { channel } = capturingChannel();
    const { app } = fakeApp({
      config: {
        telescope_alerts: defineAlertsConfig({
          enabled: true,
          channels: [channel],
          instanceId: 'plain',
        }),
      },
    });
    const provider = new TelescopeAlertsProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const service = await app.container.make(TelescopeAlertsService);
    expect(service.currentConfig?.instanceId).toBe('plain');

    await provider.reload(defineAlertsConfig({ channels: [channel], instanceId: 'direct' }));
    expect(service.currentConfig?.instanceId).toBe('direct');
  });
});

describe('TelescopeAiProvider live config reload (config/telescope_ai.ts)', () => {
  it('resolves a configProvider in boot and reloads coordinator/diagnoser in place', async () => {
    const create = vi.fn(async () => ({
      content: [{ type: 'text', text: '{"cause":"c","fix":"f","confidence":"high"}' }],
    }));
    const client = { messages: { create } };
    let current = defineAiConfig({ client, model: 'model-v1', timeoutMs: 1000 });
    let resolutions = 0;
    const { app } = fakeApp({
      config: {
        telescope_ai: configProvider.create(async () => {
          resolutions += 1;
          return current;
        }),
      },
    });
    const provider = new TelescopeAiProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const coordinator = await app.container.make(DiagnosisCoordinator);
    const diagnoser = await app.container.make(TelescopeAiDiagnoser);
    expect(resolutions).toBe(1);
    expect(coordinator.config?.model).toBe('model-v1');
    expect(coordinator.isConfigured()).toBe(true);

    current = defineAiConfig({ client, model: 'model-v2', timeoutMs: 2000, maxTokens: 222 });
    const applied = await coordinator.reload();
    expect(resolutions).toBe(2);
    expect(applied.model).toBe('model-v2');
    expect(coordinator.config?.model).toBe('model-v2');
    expect(coordinator.config?.timeoutMs).toBe(2000);
    expect(await app.container.make(DiagnosisCoordinator)).toBe(coordinator);
    expect(await app.container.make(TelescopeAiDiagnoser)).toBe(diagnoser);

    const entry = {
      id: 'e1',
      type: 'exception',
      familyHash: 'fam',
      content: {
        name: 'Error',
        message: 'boom',
        stack: '',
        method: null,
        url: null,
        traceId: null,
      },
      tags: [],
      sequence: 0,
      durationMs: null,
      origin: 'http',
      traceId: null,
      createdAt: new Date(),
    } as unknown as Entry;
    const diagnosis = await coordinator.diagnose(entry as never);
    expect(diagnosis).not.toBeNull();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'model-v2', max_tokens: 222 }),
    );
  });

  it('keeps plain configs working synchronously in register and keeps previous config on reload failure', async () => {
    const fakeClient = { messages: { create: async () => ({ content: [] }) } };
    let fail = false;
    const raw = defineAiConfig({ client: fakeClient, model: 'plain', timeoutMs: 1000 });
    const { app } = fakeApp({
      config: {
        telescope_ai: configProvider.create(async () => {
          if (fail) throw new Error('config source down');
          return raw;
        }),
      },
    });
    // Plain config path: no configProvider.
    const plain = fakeApp({
      config: {
        telescope_ai: defineAiConfig({ client: fakeClient, model: 'sync', timeoutMs: 1000 }),
      },
    });
    const plainProvider = new TelescopeAiProvider(plain.app);
    plainProvider.register();
    const plainCoordinator = await plain.app.container.make(DiagnosisCoordinator);
    expect(plainCoordinator.config?.model).toBe('sync');
    await plainProvider.shutdown();

    const provider = new TelescopeAiProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const coordinator = await app.container.make(DiagnosisCoordinator);
    expect(coordinator.config?.model).toBe('plain');
    fail = true;
    await expect(provider.reload()).rejects.toThrow(/config source down/);
    expect(coordinator.config?.model).toBe('plain');
  });

  it('refuses reload on a hand-built coordinator', () => {
    const coord = new DiagnosisCoordinator({ diagnoser: null });
    expect(() => coord.reload()).toThrow(
      /only available on the DiagnosisCoordinator bound by TelescopeAiProvider/,
    );
    const fake: DiagnoserLike = { diagnose: async () => null };
    const withDiagnoser = new DiagnosisCoordinator({ diagnoser: fake });
    expect(withDiagnoser.isConfigured()).toBe(true);
  });
});

describe('TelescopeCpuProfilingProvider live config reload (config/telescope_cpu_profiling.ts)', () => {
  it('resolves a configProvider in boot and reloads the ProfilerService singleton in place', async () => {
    let current = defineProfilingConfig({ enabled: true, sampleRate: 0.25, maxConcurrent: 2 });
    let resolutions = 0;
    const { app } = fakeApp({
      config: {
        telescope_cpu_profiling: configProvider.create(async () => {
          resolutions += 1;
          return current;
        }),
      },
    });
    const provider = new TelescopeCpuProfilingProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const service = await app.container.make(ProfilerService);
    expect(resolutions).toBe(1);
    expect(service.config.sampleRate).toBe(0.25);
    expect(service.status().enabled).toBe(true);

    current = defineProfilingConfig({ enabled: true, sampleRate: 0.75, minDurationMs: 25 });
    const applied = await service.reload();
    expect(resolutions).toBe(2);
    expect(applied.sampleRate).toBe(0.75);
    expect(service.config.sampleRate).toBe(0.75);
    expect(service.config.minDurationMs).toBe(25);
    expect(await app.container.make(ProfilerService)).toBe(service);
  });

  it('supports plain configs and direct reload(config)', async () => {
    const { app } = fakeApp({
      config: {
        telescope_cpu_profiling: defineProfilingConfig({ enabled: false }),
      },
    });
    const provider = new TelescopeCpuProfilingProvider(app);
    provider.register();
    await provider.boot();
    shutdowns.push(() => provider.shutdown());
    const service = await app.container.make(ProfilerService);
    expect(service.config.enabled).toBe(false);

    await service.reload(defineProfilingConfig({ enabled: true, sampleRate: 1 }));
    expect(service.config.enabled).toBe(true);
    expect(service.config.sampleRate).toBe(1);
  });
});

describe('configProvider support on boot-only UI config', () => {
  it('TelescopeUiProvider resolves config/telescope_ui.ts through configProvider', async () => {
    const { app } = fakeApp({
      config: { telescope_ui: configProvider.create(async () => ({ enabled: false })) },
    });
    // Disabled returns before resolving a store/logger; it must not treat the provider object as config.
    const provider = new TelescopeUiProvider(app);
    await expect(provider.boot()).resolves.toBeUndefined();
  });
});

describe('store provider descriptors', () => {
  it('compares rebuilt built-in store factories by config, not closure identity', async () => {
    const { sameStoreProvider } = await import('../src/stores/factory.js');
    const a = storage.memory({ maxEntries: 100 });
    const b = storage.memory({ maxEntries: 100 });
    const c = storage.memory({ maxEntries: 200 });
    expect(sameStoreProvider(a, b)).toBe(true);
    expect(sameStoreProvider(a, c)).toBe(false);
    expect(sameStoreProvider(a, undefined)).toBe(false);
  });
});
