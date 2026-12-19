import { configProvider } from '@adonisjs/core';
import type { ApplicationService } from '@adonisjs/core/types';
import { getTelescopeExtensionRegistry } from '../src/registry.js';
import {
  defineConfig,
  type ResolvedTelescopeWatchersConfig,
  resolveConfig,
  type TelescopeWatchersConfig,
} from '../src/watchers/define_config.js';
import { registerSchedule } from '../src/watchers/schedule_watcher.js';
import { TelescopeWatchersService } from '../src/watchers/service.js';

declare module '@adonisjs/core/types' {
  interface ContainerBindings {
    'telescope.watchers': TelescopeWatchersService;
  }
}

/**
 * Wires `@adonis-agora/telescope/watchers` into the AdonisJS application.
 *
 * - `register()` binds the {@link TelescopeWatchersService} singleton (alias `telescope.watchers`).
 * - `boot()` reads `config/telescope_watchers.ts` (plain config or `configProvider`, falling back
 *   to a `watchers` block on `config/telescope.ts`), resolves the emitter/optional peers and starts
 *   each enabled watcher through the service.
 * - `shutdown()` stops every started watcher (full unsubscribe).
 *
 * Live config reload: call `reload(nextConfig?)` on the container singleton
 * `TelescopeWatchersService` (or this provider). Without an argument it re-resolves
 * `config/telescope_watchers.ts` (including a `configProvider`); with an argument it validates and
 * applies that config. Only watchers whose enablement/tuning changed are restarted; validation and
 * dependency resolution happen before the swap, and a failure keeps the previous config running.
 */
export default class TelescopeWatchersProvider {
  private service: TelescopeWatchersService | null = null;

  constructor(protected app: ApplicationService) {}

  /** Resolve the watchers config from its own file or the telescope config block. */
  private async resolveConfigSource(
    input?: TelescopeWatchersConfig,
  ): Promise<ResolvedTelescopeWatchersConfig> {
    let source: unknown;
    if (input !== undefined) {
      source = input;
    } else {
      const own = this.app.config.get<unknown>('telescope_watchers', undefined);
      if (own !== undefined) {
        source = own;
      } else {
        // Fall back to a `watchers_config` block on the main telescope config. Resolve that file
        // through configProvider too, so a config/telescope.ts configProvider feeds the fallback.
        const coreRaw = this.app.config.get<unknown>('telescope', undefined);
        if (coreRaw !== undefined) {
          const resolvedCore =
            (await configProvider.resolve<unknown>(this.app, coreRaw)) ?? coreRaw;
          source =
            resolvedCore !== null && typeof resolvedCore === 'object'
              ? (resolvedCore as { watchers_config?: unknown }).watchers_config
              : undefined;
        }
      }
    }
    const resolvedValue = await configProvider.resolve<unknown>(this.app, source);
    const resolved = (resolvedValue === null ? source : resolvedValue) as
      | TelescopeWatchersConfig
      | undefined;
    const raw =
      resolved !== null && typeof resolved === 'object'
        ? resolved
        : ({} as TelescopeWatchersConfig);
    return resolveConfig(defineConfig(raw));
  }

  private serviceInstance(): TelescopeWatchersService {
    if (this.service === null) {
      this.service = new TelescopeWatchersService(this.app, {
        resolve: (input) => this.resolveConfigSource(input),
      });
    }
    return this.service;
  }

  register() {
    this.app.container.singleton(TelescopeWatchersService, () => this.serviceInstance());
    this.app.container.alias('telescope.watchers', TelescopeWatchersService);
  }

  async boot() {
    await this.serviceInstance().boot();
  }

  /**
   * Live reload entry point (also available on the container's `TelescopeWatchersService`
   * singleton). See {@link TelescopeWatchersService.reload}.
   */
  reload(nextConfig?: TelescopeWatchersConfig): Promise<ResolvedTelescopeWatchersConfig> {
    return this.serviceInstance().reload(nextConfig);
  }

  async shutdown() {
    this.service?.shutdown();
  }

  /**
   * Pull the schedules the extensions know about into the Live Schedules registry.
   *
   * In `ready()` and not `boot()` because both halves have to already exist: the
   * schedule watcher (started above) and the extension registry (published by the
   * telescope provider). It also means an extension can resolve a live scheduler
   * from the container instead of guessing at boot order.
   *
   * A no-op when the `schedule` watcher is off — `registerSchedule` no-ops then, and
   * the screen says as much.
   */
  async ready(): Promise<void> {
    const registry = getTelescopeExtensionRegistry();
    if (registry === null) return;
    for (const schedule of await registry.collectSchedules()) {
      registerSchedule(schedule);
    }
  }
}
