import { configProvider } from '@adonisjs/core';
import type { ApplicationService } from '@adonisjs/core/types';
import {
  defineConfig,
  type ResolvedTelescopeCpuProfilingConfig,
  resolveConfig,
  type TelescopeCpuProfilingConfig,
} from '../src/profiling/define_config.js';
import { ProfilerService } from '../src/profiling/profiler_service.js';
import { setTelescopeCpuProfiler } from '../src/registry.js';

function isConfigProvider(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    (value as { type?: unknown }).type === 'provider' &&
    typeof (value as { resolver?: unknown }).resolver === 'function'
  );
}

/**
 * Wires `@adonis-agora/telescope/cpu_profiling` into the AdonisJS application.
 *
 * - `register()` reads `config/telescope_cpu_profiling.ts` (plain config or `configProvider`,
 *   falling back to `cpu_profiling_config` on `config/telescope.ts`), constructs the
 *   {@link ProfilerService} singleton and publishes it on the runtime slot the middleware + UI
 *   routes read. A `configProvider` resolves in `boot()`, updating the same service instance.
 * - `shutdown()` clears the slot.
 *
 * Live config reload: call `reload(nextConfig?)` on the container singleton `ProfilerService` (or
 * this provider). Without an argument it re-resolves the stored source; with an argument it
 * validates and applies that config. Validation happens before the swap and a failure throws while
 * keeping the previous config working. The service singleton stays the same.
 */
export default class TelescopeCpuProfilingProvider {
  private service: ProfilerService | null = null;
  private activeConfig:
    | { raw: TelescopeCpuProfilingConfig; config: ResolvedTelescopeCpuProfilingConfig }
    | undefined;
  private deferredSource = false;
  private reloadQueue: Promise<void> = Promise.resolve();

  constructor(protected app: ApplicationService) {}

  private sourceSync(): { raw: unknown; deferred: boolean } {
    const own = this.app.config.get<unknown>('telescope_cpu_profiling', undefined);
    if (own !== undefined) return { raw: own, deferred: isConfigProvider(own) };
    const coreRaw = this.app.config.get<unknown>('telescope', undefined);
    if (coreRaw !== undefined && isConfigProvider(coreRaw)) {
      return { raw: undefined, deferred: true };
    }
    const nested = this.app.config.get<unknown>('telescope.cpu_profiling_config', undefined);
    if (nested !== undefined) return { raw: nested, deferred: isConfigProvider(nested) };
    if (coreRaw !== null && typeof coreRaw === 'object') {
      const fallback = (coreRaw as { cpu_profiling_config?: unknown }).cpu_profiling_config;
      if (fallback !== undefined) {
        return { raw: fallback, deferred: isConfigProvider(fallback) };
      }
    }
    return { raw: undefined, deferred: false };
  }

  private async sourceValue(): Promise<unknown> {
    const own = this.app.config.get<unknown>('telescope_cpu_profiling', undefined);
    if (own !== undefined) return own;
    const nested = this.app.config.get<unknown>('telescope.cpu_profiling_config', undefined);
    if (nested !== undefined) return nested;
    const coreRaw = this.app.config.get<unknown>('telescope', undefined);
    if (coreRaw === undefined) return undefined;
    const resolvedCore = (await configProvider.resolve<unknown>(this.app, coreRaw)) ?? coreRaw;
    if (resolvedCore !== null && typeof resolvedCore === 'object') {
      return (resolvedCore as { cpu_profiling_config?: unknown }).cpu_profiling_config;
    }
    return undefined;
  }

  private async resolveConfigSource(
    input?: TelescopeCpuProfilingConfig,
  ): Promise<{ raw: TelescopeCpuProfilingConfig; config: ResolvedTelescopeCpuProfilingConfig }> {
    const source = input !== undefined ? input : await this.sourceValue();
    const resolvedValue = await configProvider.resolve<unknown>(this.app, source);
    const resolved = (resolvedValue === null ? source : resolvedValue) as
      | TelescopeCpuProfilingConfig
      | undefined;
    const raw =
      resolved !== null && typeof resolved === 'object'
        ? resolved
        : ({} as TelescopeCpuProfilingConfig);
    const defined = defineConfig(raw);
    return { raw: defined, config: resolveConfig(defined) };
  }

  private serviceInstance(): ProfilerService {
    if (this.service === null) {
      this.service = new ProfilerService(this.activeConfig?.config ?? resolveConfig({}), {
        configHooks: {
          reload: (nextConfig) => this.reload(nextConfig),
          config: () => this.activeConfig?.config,
        },
      });
    }
    return this.service;
  }

  register() {
    const source = this.sourceSync();
    this.deferredSource = source.deferred;
    if (!source.deferred) {
      const raw =
        source.raw !== null && typeof source.raw === 'object'
          ? (source.raw as TelescopeCpuProfilingConfig)
          : ({} as TelescopeCpuProfilingConfig);
      const defined = defineConfig(raw);
      this.activeConfig = { raw: defined, config: resolveConfig(defined) };
    }
    const service = this.serviceInstance();
    this.app.container.singleton(ProfilerService, () => service);
    setTelescopeCpuProfiler(service);
  }

  async boot() {
    if (!this.deferredSource || this.activeConfig !== undefined) return;
    const loaded = await this.resolveConfigSource();
    this.activeConfig = loaded;
    this.serviceInstance().applyConfig(loaded.config);
  }

  /**
   * Live reload entry point (also available on the container's `ProfilerService` singleton).
   * See {@link ProfilerService.reload}.
   */
  reload(nextConfig?: TelescopeCpuProfilingConfig): Promise<ResolvedTelescopeCpuProfilingConfig> {
    const run = this.reloadQueue.then(
      () => this.performReload(nextConfig),
      () => this.performReload(nextConfig),
    );
    this.reloadQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async performReload(
    nextInput?: TelescopeCpuProfilingConfig,
  ): Promise<ResolvedTelescopeCpuProfilingConfig> {
    if (this.activeConfig === undefined) {
      throw new Error(
        '[@adonis-agora/telescope/cpu_profiling] reload() is only available after TelescopeCpuProfilingProvider is booted',
      );
    }
    const loaded = await this.resolveConfigSource(nextInput);
    this.serviceInstance().applyConfig(loaded.config);
    this.activeConfig = loaded;
    return loaded.config;
  }

  async shutdown() {
    setTelescopeCpuProfiler(null);
    this.activeConfig = undefined;
    this.deferredSource = false;
    this.reloadQueue = Promise.resolve();
  }
}
