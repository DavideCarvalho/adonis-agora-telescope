import { currentTraceId } from '../context_accessor.js';
import { EntryType, type RecordInput } from '../entry.js';
import { safeRecord } from './record.js';

/** The standard pino/AdonisJS log levels this watcher tees, lowest → highest. */
export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** A single pino-style log method: either `(message, ...values)` or
 *  `(mergingObject, message?, ...values)`. We read only the message string and a
 *  bounded slice of the merging object. */
type LogMethod = (...args: unknown[]) => void;

/**
 * The structural slice of the AdonisJS `Logger` (`@adonisjs/logger`) this watcher
 * taps — the level methods. Mirrored structurally (rather than importing the
 * class) so the watcher stays unit-testable with a plain double and has no
 * build-time coupling to a specific logger version.
 */
export type LoggerLike = {
  [Level in LogLevel]?: LogMethod;
} & {
  /**
   * Pino's / AdonisJS's own level gate. Optional: a stub logger without it simply
   * gets no filtering, which is the old behaviour.
   */
  isLevelEnabled?(level: string): boolean;
};

/** The recorded body of a `log` entry. */
export interface LogEntryContent {
  /** The log level (`'info'`, `'error'`, …). */
  level: LogLevel;
  /** The log message string, or `null` when the call carried only an object. */
  message: string | null;
  /** A bounded copy of the merging object's fields, or `null`. Redacted centrally. */
  context: Record<string, unknown> | null;
  /** The active trace id at log time, or `null`. */
  traceId: string | null;
}

/** Options for {@link LogsWatcher}. */
export interface LogsWatcherOptions {
  /** Only record at/above this level. Default `'trace'` (record everything). */
  minLevel?: LogLevel;
  /**
   * Record levels the LOGGER itself would discard. Default `false`.
   *
   * The watcher tees the level methods, so it sees a call even when the logger's own
   * level filter drops it — the app writes nothing and telescope stores everything.
   * In production that showed up as `logger.trace()` from inside Lucid arriving at
   * 243 entries/minute, none of which the app had chosen to log.
   *
   * Turn on to capture below the app's level on purpose (the console as a deeper
   * recorder than stdout); leave off to record what the app actually logs.
   */
  captureBelowLoggerLevel?: boolean;
  /** Extra tags appended to every recorded log entry. */
  tags?: readonly string[];
}

/** Marks a wrapped method so a logger instance is teed exactly once even if two
 *  watchers (or two package copies) wrap it. */
const TEED = Symbol.for('@agora/telescope:logMethodTeed');

interface TeedMethod extends LogMethod {
  [TEED]?: boolean;
  __telescopeOriginal__?: LogMethod;
}

/**
 * Reentrancy guard: while recording a log we may ourselves log on failure, which
 * would re-enter the tee. The flag makes a nested log call through to the
 * original WITHOUT recording, breaking the record→log→record loop.
 */
let recording = false;

/**
 * Records AdonisJS `Logger` output as `EntryType.Log` entries, correlated to the
 * active request via the trace id.
 *
 * ## How it taps the logger (non-invasive, reversible)
 * Rather than monkey-patching a global or a prototype, `start(logger)` tees the
 * level methods on the ONE logger instance resolved from the container. Each teed
 * method calls the original first (host output is untouched) and then records.
 * `stop()` restores the originals, so the tap fully unwinds on shutdown.
 *
 * Pino has no supported post-construction transport/hook for a live instance, so
 * instance-scoped method-teeing is the least-invasive option that captures logs
 * written through the app logger without owning its construction. The tee is
 * idempotent per instance (a `Symbol.for` marker) and a reentrancy guard prevents
 * an infinite record→log loop.
 *
 * Recording is fire-and-forget and fully guarded — a telescope failure can never
 * break the host's logging.
 */
/** A short, safe description of a non-logger value, for the warning above. */
function describeForWarning(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'object' && typeof (value as { then?: unknown }).then === 'function') {
    return 'a Promise';
  }
  return `a ${typeof value}`;
}

export class LogsWatcher {
  readonly type = EntryType.Log;
  private readonly minLevelIndex: number;
  private readonly captureBelowLoggerLevel: boolean;
  private readonly extraTags: readonly string[];
  private logger: LoggerLike | null = null;
  /** The levels THIS instance teed, so `stop()` never unwinds another watcher's tap. */
  private readonly teedLevels: LogLevel[] = [];

  constructor(options: LogsWatcherOptions = {}) {
    this.minLevelIndex = LOG_LEVELS.indexOf(options.minLevel ?? 'trace');
    this.captureBelowLoggerLevel = options.captureBelowLoggerLevel ?? false;
    this.extraTags = options.tags ?? [];
  }

  /**
   * Tee the level methods on `logger`. Idempotent per instance AND per logger: a
   * level already teed (by this watcher or another one) is left alone, so a logger
   * is never wrapped twice and a line is never recorded twice.
   *
   * The `'logs'` watcher can be enabled from TWO places — `config/telescope.ts`
   * (with `logs.minLevel` / `logs.tags`) and `config/telescope_watchers.ts` (with no
   * options). Only the first one to boot owns the tap; the second finds the logger
   * already teed, warns once naming both config keys, and becomes inert — including
   * its `stop()`, which would otherwise untee the owner's tap on shutdown.
   */
  start(logger: LoggerLike): void {
    if (this.logger) return;
    const watcher = this;
    let alreadyTeed = false;

    for (let index = 0; index < LOG_LEVELS.length; index++) {
      const level: LogLevel = LOG_LEVELS[index] as LogLevel;
      const original = logger[level] as TeedMethod | undefined;
      if (typeof original !== 'function') continue;
      if (original[TEED]) {
        alreadyTeed = true;
        continue;
      }

      const teed = function teedLevel(this: unknown, ...args: unknown[]): void {
        // Nested log (e.g. our own failure logging) — call the original but
        // don't record, breaking the record→log→record loop.
        if (recording) {
          original.apply(this, args);
          return;
        }
        original.apply(this, args);
        if (index < watcher.minLevelIndex) return;
        // Don't store what the app configured itself not to log. The tee sees the call
        // even when the logger's own level gate drops it, so without this telescope
        // records lines that were never written anywhere — in production that was
        // Lucid's `logger.trace()` at 243 entries/minute under LOG_LEVEL=info.
        if (!watcher.shouldRecordLevel(this, level)) return;
        recording = true;
        try {
          watcher.record(level, args);
        } finally {
          recording = false;
        }
      } as TeedMethod;
      teed[TEED] = true;
      teed.__telescopeOriginal__ = original;
      logger[level] = teed;
      this.teedLevels.push(level);
    }

    if (this.teedLevels.length === 0) {
      if (alreadyTeed) {
        console.warn(
          "Telescope: the 'logs' watcher is already tapping this logger, so this second " +
            'one records nothing (its minLevel/tags are ignored). Enable it in ONE place: ' +
            "either `watchers: ['logs']` in config/telescope.ts (which also accepts a `logs` " +
            "options block) or `watchers: ['logs']` in config/telescope_watchers.ts.",
        );
      } else {
        // Nothing to tee and nobody else holding the tap means we were handed
        // something that is not a logger at all. This used to return in silence, and
        // the silence is what made a caller passing an unawaited
        // `container.make('logger')` promise cost weeks of an empty Logs screen: no
        // error, no warning, just a watcher that never fired.
        console.warn(
          "Telescope: the 'logs' watcher was given a value with no log-level methods " +
            `(got ${describeForWarning(logger)}), so NO logs will be recorded. ` +
            'If you are wiring this by hand, note that `container.make("logger")` ' +
            'returns a Promise and has to be awaited.',
        );
      }
      return;
    }
    this.logger = logger;
  }

  /**
   * Restore the level methods THIS watcher teed. A watcher that never took the tap
   * (because another one already held it) restores nothing, so shutting it down
   * leaves the owner's tap intact.
   */
  stop(): void {
    const logger = this.logger;
    if (!logger) return;
    this.logger = null;
    for (const level of this.teedLevels.splice(0)) {
      const current = logger[level] as TeedMethod | undefined;
      if (current?.[TEED] && current.__telescopeOriginal__) {
        logger[level] = current.__telescopeOriginal__;
      }
    }
  }

  /**
   * Whether a level survives the LOGGER's own gate. Opt out with
   * {@link LogsWatcherOptions.captureBelowLoggerLevel} to record below the app's level
   * on purpose. A logger without `isLevelEnabled` is not filtered.
   */
  shouldRecordLevel(logger: unknown, level: LogLevel): boolean {
    if (this.captureBelowLoggerLevel) return true;
    const probe = (logger as LoggerLike | undefined)?.isLevelEnabled;
    if (typeof probe !== 'function') return true;
    try {
      return probe.call(logger, level) !== false;
    } catch {
      // A logger that throws on the probe is not a reason to lose the entry.
      return true;
    }
  }

  /** Build + record a log entry from the level method's arguments. */
  private record(level: LogLevel, args: unknown[]): void {
    safeRecord(() => buildLogEntry(level, args, this.extraTags), 'LogsWatcher');
  }
}

/** A plain object literal (`{}` / `Object.create(null)`) — the only `mergingObject`
 *  shape we copy as structured context. Class instances, arrays, etc. are skipped. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Parse a pino-style level call into `{ message, context }`, mirroring pino's own
 * argument convention: either `(message, ...)` or `(mergingObject, message?, ...)`.
 * The context object is shallow-copied and bounded to a handful of keys here; the
 * central redaction layer scrubs any sensitive values before storage.
 */
export function extractLog(args: unknown[]): {
  message: string | null;
  context: Record<string, unknown> | null;
} {
  const [first, second] = args;
  if (isPlainObject(first)) {
    const context = boundContext(first);
    const message = typeof second === 'string' ? formatLogMessage(second, args, 2) : null;
    return { message, context };
  }
  return {
    message: typeof first === 'string' ? formatLogMessage(first, args, 1) : null,
    context: null,
  };
}

/** Interpolate `template` with the arguments after `start`, skipping the slice when there is
 *  no placeholder to fill (kept out of {@link extractLog} so its hot path stays small). */
function formatLogMessage(template: string, args: unknown[], start: number): string {
  if (args.length <= start || !template.includes('%')) return template;
  return interpolate(template, args.slice(start));
}

/**
 * Fill printf-style placeholders the way pino does, so the recorded message is the
 * one a person would read.
 *
 * Without this the watcher stored the format string verbatim: a real production log
 * came out as `creating query client in %s mode` — the placeholder never filled and
 * the value (`dual`) discarded. Every formatted log in the app was being recorded as
 * a template, which is the one form in which a log message is useless.
 *
 * Handles pino's set (`%s`, `%d`/`%i`, `%o`/`%O`/`%j`, and `%%` for a literal
 * percent). A placeholder with no argument left is kept AS-IS rather than filled with
 * "undefined" — the template is a worse message, but inventing a value is a lie.
 */
export function interpolate(template: string, values: readonly unknown[]): string {
  // Só o `includes` como atalho: sair cedo por falta de valores deixaria `%%` sem
  // desescapar, e o mesmo template renderizaria diferente conforme os argumentos.
  if (!template.includes('%')) return template;
  let index = 0;
  return template.replace(/%([sdijoO%])/g, (match, kind: string) => {
    if (kind === '%') return '%';
    if (index >= values.length) return match;
    const value = values[index++];
    if (kind === 's') return String(value);
    if (kind === 'd' || kind === 'i') return String(Number(value));
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return String(value);
    }
  });
}

/** Shallow-copy at most the first 50 own keys of a merging object — a bound so a
 *  single log entry can't retain an unbounded structured payload. */
function boundContext(object: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let count = 0;
  for (const key of Object.keys(object)) {
    if (count >= 50) break;
    out[key] = object[key];
    count++;
  }
  return out;
}

/** Map a level + raw method args to a telescope {@link RecordInput}. Exported so
 *  the entry shape can be unit-tested without teeing a logger. */
export function buildLogEntry(
  level: LogLevel,
  args: unknown[],
  extraTags: readonly string[] = [],
): RecordInput<LogEntryContent> {
  const { message, context } = extractLog(args);
  const traceId = currentTraceId();
  const content: LogEntryContent = { level, message, context, traceId };
  return {
    type: EntryType.Log,
    familyHash: `log:${level}`,
    content,
    traceId,
    tags: ['log', `log:${level}`, ...extraTags],
  };
}
