/**
 * Structural reader for the `@adonis-agora/diagnostics` channel registry — WITHOUT
 * importing it.
 *
 * `@adonis-agora/diagnostics` publishes its registry on the cross-copy-stable global slot
 * `Symbol.for('@agora/diagnostics:registry')`: `{ channels: Set<string>,
 * listeners: Set<(name: string) => void> }`. Telescope is a separate repo and
 * cannot depend on `@adonis-agora/diagnostics`, so the {@link DiagnosticsWatcher} reads
 * this slot structurally to learn the current `agora:<lib>:<event>` channel names
 * and to be notified of future ones, then subscribes to each via the Node builtin
 * `node:diagnostics_channel` (which needs no import of the Agora package).
 */

/** The registry shape `@adonis-agora/diagnostics` publishes on the global slot. */
export interface DiagnosticsRegistry {
  /** Every channel name registered so far. */
  channels: Set<string>;
  /** Listeners notified once per newly-registered channel name. */
  listeners: Set<(name: string) => void>;
}

const REGISTRY_KEY = Symbol.for('@agora/diagnostics:registry');
const CLAIMS_KEY = Symbol.for('@agora/diagnostics:claims');

/**
 * The registry `@adonis-agora/diagnostics` published, or `undefined` when the package is
 * not loaded. Returned WITHOUT creating a slot — telescope only ever reads.
 */
export function getDiagnosticsRegistry(): DiagnosticsRegistry | undefined {
  return (globalThis as Record<symbol, unknown>)[REGISTRY_KEY] as DiagnosticsRegistry | undefined;
}

/**
 * Whether `lib:event` is CLAIMED by a lib-specific consumer — i.e. some sibling
 * watcher (nestjs-agent's, media's) already records it as a typed entry via
 * `@adonis-agora/diagnostics`'s `claimDiagnostics`. Read structurally, WITHOUT
 * importing `@adonis-agora/diagnostics`: the claim registry is a plain
 * `Map<string, number>` (`lib:event` → active claim count) on the cross-copy-stable
 * global slot `Symbol.for('@agora/diagnostics:claims')`. A key is claimed iff the
 * map has it. Returns `false` when the package is absent (no slot) — telescope
 * degrades to recording everything.
 *
 * MUST be consulted at RECORD time (not subscribe time) so claiming stays
 * order-independent — the claiming lib may register its claim before or after the
 * generic watcher started, and a released claim must un-skip the event again.
 */
export function isDiagnosticClaimed(lib: string, event: string): boolean {
  const claims = (globalThis as Record<symbol, unknown>)[CLAIMS_KEY] as
    | Map<string, number>
    | undefined;
  // Check for the slot before building the key: with no sibling claiming anything (the common
  // case) every diagnostic event skipped one string allocation here.
  if (claims === undefined) return false;
  return claims.has(`${lib}:${event}`);
}

/**
 * The envelope `@adonis-agora/diagnostics` publishes on each channel. Defined LOCALLY
 * (mirrors `DiagnosticEvent`) so telescope validates it structurally without an
 * import. `v` may be absent on legacy envelopes; `traceId` may be absent.
 */
export interface DiagnosticEvent<TPayload = unknown> {
  /** Envelope schema version, or absent on a legacy (pre-versioning) envelope. */
  v?: number;
  /** Epoch millis the producer stamped the event with. */
  ts: number;
  /** The emitting library, e.g. `'billing'`. */
  lib: string;
  /** The event within that library, e.g. `'invoice-paid'`. */
  event: string;
  /** The trace id the producer resolved, or absent when none. */
  traceId?: string;
  /** The library-defined payload. */
  payload: TPayload;
  /**
   * Wall-clock duration of the operation this event describes, in milliseconds,
   * when known — stamped by `@adonis-agora/diagnostics`'s `emit(..., { durationMs })`.
   * Absent on a point-in-time event with no associated duration, and on envelopes
   * from an `@adonis-agora/diagnostics` version that predates this field. Read by the
   * OTel bridge ({@link ./otel/mapper.js}) to decide span-vs-log; see its docs for
   * the full mapping (including the `payload.durationMs` fallback some libs use).
   */
  durationMs?: number;
  /**
   * The tenant app the event is about, when the process that coordinates an action emits it on
   * behalf of another app (a control plane running a job for `billing`). Absent: this app's own.
   * Recorded as the entry's `app:<app>` tag; anything but an app name (`[A-Za-z0-9_.-]{1,64}`)
   * is ignored.
   */
  app?: string;
}

/** Strict structural validation of a diagnostics envelope. */
export function isDiagnosticEvent(msg: unknown): msg is DiagnosticEvent {
  if (typeof msg !== 'object' || msg === null) return false;
  const m = msg as Record<string, unknown>;
  return (
    typeof m.ts === 'number' &&
    typeof m.lib === 'string' &&
    typeof m.event === 'string' &&
    'payload' in m &&
    (m.traceId === undefined || typeof m.traceId === 'string') &&
    // Tolerate legacy envelopes without `v`; reject a malformed (non-number) one.
    (m.v === undefined || typeof m.v === 'number') &&
    (m.durationMs === undefined || typeof m.durationMs === 'number')
  );
}
