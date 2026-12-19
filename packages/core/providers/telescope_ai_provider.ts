import { configProvider } from '@adonisjs/core';
import type { ApplicationService } from '@adonisjs/core/types';
import {
  defineConfig,
  type ResolvedTelescopeAiConfig,
  resolveConfig,
  type TelescopeAiConfig,
} from '../src/ai/define_config.js';
import {
  type DiagnoserLike,
  DiagnosisCoordinator,
  type DiagnosisCoordinatorConfigHooks,
} from '../src/ai/diagnosis_coordinator.js';
import { resolveDiagnoserOptions } from '../src/ai/factory.js';
import {
  type AnthropicMessagesClient,
  TelescopeAiDiagnoser,
  type TelescopeAiDiagnoserOptions,
} from '../src/ai/telescope_ai_diagnoser.js';
import { setTelescopeDiagnosisCoordinator } from '../src/registry.js';

/** An inert client used by the disabled/no-op diagnoser bound for injection. */
const DISABLED_CLIENT: AnthropicMessagesClient = {
  messages: {
    create: () => Promise.reject(new Error('disabled')),
  },
};

function isConfigProvider(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    (value as { type?: unknown }).type === 'provider' &&
    typeof (value as { resolver?: unknown }).resolver === 'function'
  );
}

/**
 * Wires `@adonis-agora/telescope/ai` into the AdonisJS application.
 *
 * - `register()` reads `config/telescope_ai.ts` (plain config or `configProvider`, falling back to
 *   `ai_config` on `config/telescope.ts`), constructs the {@link TelescopeAiDiagnoser} bound in the
 *   container (a no-op diagnoser when AI is disabled/unconfigured) and publishes a
 *   {@link DiagnosisCoordinator} in the core runtime slot so the MCP tool and the alerter see it
 *   before any provider's `boot()`. For a `configProvider` the async resolution happens in
 *   `boot()`; a lazy diagnoser keeps the coordinator usable in the meantime.
 * - `boot()` awaits a deferred `configProvider` source and applies its resolved config.
 * - `shutdown()` clears the runtime slot.
 *
 * Live config reload: call `reload(nextConfig?)` on the container singleton
 * `DiagnosisCoordinator` (or this provider). Without an argument it re-resolves
 * `config/telescope_ai.ts` (including a `configProvider`); with an argument it validates and applies
 * that config. Both the coordinator and the injected `TelescopeAiDiagnoser` stay the same instance
 * and get their options swapped in place; a validation/resolution failure throws and keeps the
 * previous config working.
 */
export default class TelescopeAiProvider {
  private diagnoser: TelescopeAiDiagnoser;
  private coordinator: DiagnosisCoordinator;
  private activeConfig: { raw: TelescopeAiConfig; config: ResolvedTelescopeAiConfig } | undefined;
  private deferredSource = false;
  private reloadQueue: Promise<void> = Promise.resolve();

  constructor(protected app: ApplicationService) {
    // Start inert; `register()`/`boot()` swap the real options in place.
    const empty = resolveConfig({});
    this.diagnoser = new TelescopeAiDiagnoser({
      client: DISABLED_CLIENT,
      model: empty.model,
      maxTokens: empty.maxTokens,
      enabled: false,
    });
    const hooks: DiagnosisCoordinatorConfigHooks = {
      reload: (nextConfig) => this.reload(nextConfig),
      config: () => this.activeConfig?.config,
    };
    this.coordinator = new DiagnosisCoordinator({
      diagnoser: null,
      timeoutMs: empty.timeoutMs,
      configHooks: hooks,
    });
  }

  /** Read the source synchronously when possible; `deferred` means it is behind a configProvider. */
  private sourceSync(): { raw: unknown; deferred: boolean } {
    const own = this.app.config.get<unknown>('telescope_ai', undefined);
    if (own !== undefined) return { raw: own, deferred: isConfigProvider(own) };
    const coreRaw = this.app.config.get<unknown>('telescope', undefined);
    if (coreRaw !== undefined && isConfigProvider(coreRaw)) {
      return { raw: undefined, deferred: true };
    }
    const nested = this.app.config.get<unknown>('telescope.ai_config', undefined);
    if (nested !== undefined) return { raw: nested, deferred: isConfigProvider(nested) };
    if (coreRaw !== null && typeof coreRaw === 'object') {
      const fallback = (coreRaw as { ai_config?: unknown }).ai_config;
      if (fallback !== undefined) return { raw: fallback, deferred: isConfigProvider(fallback) };
    }
    return { raw: undefined, deferred: false };
  }

  private async sourceValue(): Promise<unknown> {
    const own = this.app.config.get<unknown>('telescope_ai', undefined);
    if (own !== undefined) return own;
    const nested = this.app.config.get<unknown>('telescope.ai_config', undefined);
    if (nested !== undefined) return nested;
    const coreRaw = this.app.config.get<unknown>('telescope', undefined);
    if (coreRaw === undefined) return undefined;
    const resolvedCore = (await configProvider.resolve<unknown>(this.app, coreRaw)) ?? coreRaw;
    if (resolvedCore !== null && typeof resolvedCore === 'object') {
      return (resolvedCore as { ai_config?: unknown }).ai_config;
    }
    return undefined;
  }

  private async resolveConfigSource(
    input?: TelescopeAiConfig,
  ): Promise<{ raw: TelescopeAiConfig; config: ResolvedTelescopeAiConfig }> {
    const source = input !== undefined ? input : await this.sourceValue();
    const resolvedValue = await configProvider.resolve<unknown>(this.app, source);
    const resolved = (resolvedValue === null ? source : resolvedValue) as
      | TelescopeAiConfig
      | undefined;
    const raw =
      resolved !== null && typeof resolved === 'object' ? resolved : ({} as TelescopeAiConfig);
    const defined = defineConfig(raw);
    return { raw: defined, config: resolveConfig(defined) };
  }

  private buildDiagnoserOptions(config: ResolvedTelescopeAiConfig): TelescopeAiDiagnoserOptions {
    return (
      resolveDiagnoserOptions(config) ?? {
        client: DISABLED_CLIENT,
        model: config.model,
        maxTokens: config.maxTokens,
        enabled: false,
      }
    );
  }

  private applyConfig(config: ResolvedTelescopeAiConfig): void {
    const options = this.buildDiagnoserOptions(config);
    this.diagnoser.applyOptions(options);
    this.coordinator.applyOptions({
      diagnoser: config.enabled ? this.diagnoser : null,
      timeoutMs: config.timeoutMs,
    });
  }

  register() {
    const source = this.sourceSync();
    this.deferredSource = source.deferred;
    if (source.deferred) {
      // Resolve in boot(); until then the lazy diagnoser keeps the coordinator wired (and returns
      // null/no-op if called before boot or when the resolved config turns out disabled).
      const lazy: DiagnoserLike = {
        diagnose: async (entry, options) => {
          if (!this.activeConfig) await this.boot();
          const config = this.activeConfig?.config;
          if (config === undefined || !config.enabled) return null;
          return this.diagnoser.diagnose(entry, options);
        },
      };
      this.coordinator.applyOptions({ diagnoser: lazy });
    } else {
      const raw =
        source.raw !== null && typeof source.raw === 'object'
          ? (source.raw as TelescopeAiConfig)
          : ({} as TelescopeAiConfig);
      const defined = defineConfig(raw);
      const config = resolveConfig(defined);
      this.activeConfig = { raw: defined, config };
      this.applyConfig(config);
    }

    this.app.container.singleton(TelescopeAiDiagnoser, () => this.diagnoser);
    this.app.container.singleton(DiagnosisCoordinator, () => this.coordinator);
    setTelescopeDiagnosisCoordinator(this.coordinator);
  }

  async boot() {
    if (!this.deferredSource || this.activeConfig !== undefined) return;
    const loaded = await this.resolveConfigSource();
    this.activeConfig = loaded;
    this.applyConfig(loaded.config);
  }

  /**
   * Live reload entry point (also available on the container's `DiagnosisCoordinator` singleton).
   * See {@link DiagnosisCoordinator.reload}.
   */
  reload(nextConfig?: TelescopeAiConfig): Promise<ResolvedTelescopeAiConfig> {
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

  private async performReload(nextInput?: TelescopeAiConfig): Promise<ResolvedTelescopeAiConfig> {
    if (!this.activeConfig) {
      throw new Error(
        '[@adonis-agora/telescope/ai] reload() is only available after TelescopeAiProvider is booted',
      );
    }
    const loaded = await this.resolveConfigSource(nextInput);
    // Build the next options before mutating the live diagnoser/coordinator.
    const options = this.buildDiagnoserOptions(loaded.config);
    this.diagnoser.applyOptions(options);
    this.coordinator.applyOptions({
      diagnoser: loaded.config.enabled ? this.diagnoser : null,
      timeoutMs: loaded.config.timeoutMs,
    });
    this.activeConfig = loaded;
    return loaded.config;
  }

  async shutdown() {
    // Clear the slot so a re-registering app (tests / HMR) doesn't read a stale one.
    setTelescopeDiagnosisCoordinator(null);
    this.activeConfig = undefined;
    this.deferredSource = false;
    this.reloadQueue = Promise.resolve();
  }
}
