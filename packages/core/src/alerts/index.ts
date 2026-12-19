/** Keep in sync with this package's `version` in package.json. */
export const VERSION = '1.2.0';

export type { AlertChannel, ChannelFetch, ConsoleSink } from './alert_channel.js';
// — channels —
export {
  consoleChannel,
  customChannel,
  slackChannel,
  webhookChannel,
} from './alert_channel.js';
// — rules / payload —
export type {
  AlertDiagnosis,
  AlertGeoLocation,
  AlertMetric,
  AlertPayload,
  AlertRule,
  AlertRuleRouting,
  AlertSeverity,
  ExceptionAlertContext,
  FleetAlertContext,
  FleetAlertRule,
  GeoLookup,
  ResolvedAlerts,
} from './alert_rule.js';
export type { AlerterDeps } from './alerter.js';
// — alerter (exception source → tracker → channels) —
export { Alerter } from './alerter.js';
export type { AlerterServiceDeps, MetricSource } from './alerter_service.js';
// — alerter service (interval metric-threshold rules with raise/resolve) —
export { AlerterService, isFleetRule } from './alerter_service.js';
export type {
  ChannelConfig,
  ChannelSpec,
  SpecRouting,
  TelescopeAlertsConfig,
} from './define_config.js';
// — config —
export { DEFAULT_RULES, defineConfig, resolveConfig } from './define_config.js';
export type { ExceptionPollerDeps } from './exception_source.js';
// — exception source (the polling hook) —
export { ExceptionPoller } from './exception_source.js';
export type { FleetOutcome, FleetSource } from './fleet_rules.js';
export { FleetRuleEvaluator } from './fleet_rules.js';
// — integrations: on-call, chat, email, heartbeats, status pages, uptime endpoint —
export * from './integrations/index.js';
// — new-exception dedupe —
export { DEFAULT_MAX_FAMILIES, NewExceptionTracker } from './new_exception_tracker.js';
// — duration helper —
export { durationToMs } from './parse_duration.js';
export type { TelescopeAlertsConfigHooks } from './service.js';
// — live reloadable runtime (bound by TelescopeAlertsProvider) —
export { TelescopeAlertsService } from './service.js';
export type { SlackChannelOptions, SlackMessage } from './slack_format.js';
// — slack formatting —
export { formatSlackMessage } from './slack_format.js';
