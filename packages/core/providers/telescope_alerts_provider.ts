import { configProvider } from '@adonisjs/core';
import type { ApplicationService } from '@adonisjs/core/types';
import type { ResolvedAlerts } from '../src/alerts/alert_rule.js';
import {
  defineConfig,
  resolveConfig,
  type TelescopeAlertsConfig,
} from '../src/alerts/define_config.js';
import { TelescopeAlertsService } from '../src/alerts/service.js';

declare module '@adonisjs/core/types' {
  interface ContainerBindings {
    'telescope.alerts': TelescopeAlertsService;
  }
}

/**
 * Wires `@adonis-agora/telescope/alerts` into the AdonisJS application.
 *
 * - `register()` binds the rebuildable {@link TelescopeAlertsService} singleton (alias
 *   `telescope.alerts`).
 * - `boot()` reads `config/telescope_alerts.ts` (plain config or `configProvider`, falling back to
 *   `alerts_config` on `config/telescope.ts`), resolves the live telescope store from the core's
 *   runtime slot and starts the exception poller, the metric/fleet alerter service and the uptime
 *   integrations.
 * - `shutdown()` stops every timer.
 *
 * Live config reload: call `reload(nextConfig?)` on the container singleton
 * `TelescopeAlertsService` (or this provider). Without an argument it re-resolves
 * `config/telescope_alerts.ts` (including a `configProvider`); with an argument it validates and
 * applies that config. Validation/builds happen before the swap; only components whose config
 * changed are restarted, and a failure keeps the previous config working.
 */
export default class TelescopeAlertsProvider {
  private service: TelescopeAlertsService | null = null;

  constructor(protected app: ApplicationService) {}

  private async resolveConfigSource(
    input?: TelescopeAlertsConfig,
  ): Promise<{ raw: TelescopeAlertsConfig; config: ResolvedAlerts }> {
    let source: unknown;
    if (input !== undefined) {
      source = input;
    } else {
      const own = this.app.config.get<unknown>('telescope_alerts', undefined);
      if (own !== undefined) {
        source = own;
      } else {
        const coreRaw = this.app.config.get<unknown>('telescope', undefined);
        if (coreRaw !== undefined) {
          const resolvedCore =
            (await configProvider.resolve<unknown>(this.app, coreRaw)) ?? coreRaw;
          source =
            resolvedCore !== null && typeof resolvedCore === 'object'
              ? (resolvedCore as { alerts_config?: unknown }).alerts_config
              : undefined;
        }
      }
    }
    const resolvedValue = await configProvider.resolve<unknown>(this.app, source);
    const resolved = (resolvedValue === null ? source : resolvedValue) as
      | TelescopeAlertsConfig
      | undefined;
    const raw =
      resolved !== null && typeof resolved === 'object' ? resolved : ({} as TelescopeAlertsConfig);
    const defined = defineConfig(raw);
    return { raw: defined, config: resolveConfig(defined) };
  }

  private serviceInstance(): TelescopeAlertsService {
    if (this.service === null) {
      this.service = new TelescopeAlertsService(this.app, {
        resolve: (input) => this.resolveConfigSource(input),
      });
    }
    return this.service;
  }

  register() {
    this.app.container.singleton(TelescopeAlertsService, () => this.serviceInstance());
    this.app.container.alias('telescope.alerts', TelescopeAlertsService);
  }

  async boot() {
    await this.serviceInstance().boot();
  }

  /**
   * Live reload entry point (also available on the container's `TelescopeAlertsService`
   * singleton). See {@link TelescopeAlertsService.reload}.
   */
  reload(nextConfig?: TelescopeAlertsConfig): Promise<ResolvedAlerts> {
    return this.serviceInstance().reload(nextConfig);
  }

  async shutdown() {
    this.service?.shutdown();
  }
}
