import { currentTraceId } from '../context_accessor.js';
import type { RecordInput } from '../entry.js';
import { isHeartbeat } from '../origin_scope.js';
import { getTelescopeRuntime } from '../registry.js';
import { failureMessage, reportFailure } from '../report_failure.js';
import { isTelescopeWork } from '../self_scope.js';
import type { TelescopeStore } from '../store.js';

/**
 * Resolve the active telescope store WITHOUT dependency injection. `@adonis-agora/telescope`'s
 * provider publishes the live store on a cross-copy-stable global slot at boot
 * (see its `registry.ts`); the request middleware records through that same handle.
 * Reusing it here lets these watchers record from inside synchronous emitter
 * subscribers — where there is no container to `inject()` from — and degrade to a
 * no-op when telescope is disabled or not booted.
 */
export function resolveStore(): TelescopeStore | null {
  return getTelescopeRuntime().store;
}

/**
 * Record one entry through the runtime store, swallowing every failure. Watchers
 * run inside emitter subscribers on the host's hot paths, so this is strictly
 * fire-and-forget: a missing store, a throwing `record`, or a rejected promise can
 * never break (or block) the emit it is observing.
 *
 * Pass `input` as a function to build the entry only once it is known to be
 * recorded: while telescope is off, paused, or observing its own queries, nothing
 * is built at all.
 *
 * The active `@adonis-agora/context` trace id is backfilled when the caller did not set
 * `traceId` explicitly, mirroring how the core watchers correlate entries.
 */
export function safeRecord(input: RecordInput | (() => RecordInput), source: string): void {
  const runtime = getTelescopeRuntime();
  const store: TelescopeStore | null = runtime.store;
  if (!store) return;
  // Honour the overload guard's shed flag: while paused, drop new entries so a
  // lagging event loop is never made worse by telescope's own write path.
  if (runtime.paused) return;
  // Drop liveness probes. A producer only enters `runAsHeartbeat` to say "this read
  // asks whether there is work" — the answer is not an event either way, and the work
  // it finds is recorded on its own. Set `recordHeartbeat: true` in config/telescope.ts
  // to keep them (debugging the poll loop itself is the case that wants them).
  // Check the runtime flag first so the AsyncLocalStorage lookup is skipped when probes
  // are recorded (the default is to drop them, so the lookup still runs then).
  if (!runtime.recordHeartbeat && isHeartbeat()) return;
  // Telescope's own store queries (see self_scope.ts) are not app activity.
  if (isTelescopeWork()) return;

  try {
    const built = typeof input === 'function' ? input() : input;
    const resolved: RecordInput =
      built.traceId === undefined ? { ...built, traceId: currentTraceId() } : built;
    // Fire-and-forget: the store is async but the subscriber is sync. Swallow
    // rejections so an observed code path is never affected by telescope. Attach
    // the rejection handler directly (no extra `Promise.resolve` wrapper per entry).
    const pending = store.record(resolved) as PromiseLike<unknown> | unknown;
    if (
      pending !== null &&
      (typeof pending === 'object' || typeof pending === 'function') &&
      typeof (pending as PromiseLike<unknown>).then === 'function'
    ) {
      void (pending as Promise<unknown>).then(undefined, (err) => reportError(source, err));
    }
  } catch (err) {
    reportError(source, err);
  }
}

function reportError(source: string, err: unknown): void {
  const line = `${source}: failed to record telescope entry: ${failureMessage(err)}`;
  // Rate-limited: a broken store fails every entry, and one line per entry floods the logs.
  reportFailure(line, line);
}
