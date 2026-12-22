import type { HttpContext } from '@adonisjs/core/http';
import type { NextFn } from '@adonisjs/core/types/http';
import { recordExceptionInStore } from './exception_watcher.js';
import type { ProfileHandle } from './profiling/profiler_service.js';
import { getTelescopeRuntime } from './registry.js';
import { failureMessage, reportFailure } from './report_failure.js';
import { type HttpContextLike, recordRequest } from './request_watcher.js';
import { traceScopeForRequest } from './tracing/index.js';
import { runInTraceScope } from './tracing/scope.js';

/** The bit of AdonisJS's real `HttpContext` a route-labelled profile needs beyond
 *  {@link HttpContextLike} — the matched route's pattern (e.g. `/users/:id`), when the router has
 *  resolved one at this point in the pipeline. Structural, so it degrades to the raw URL when absent
 *  (e.g. a 404, or a context built without the router). */
interface RouteMatchedContext {
  route?: { pattern?: string } | null;
}

/** `"GET /users/:id"` when the router matched a route, else `"GET <raw url>"`. Mirrors the NestJS
 *  sibling's `normalizeRoute` label closely enough for `ProfilerService`'s manual-arm `label` match
 *  and the `cpu_profile` entry's `familyHash` to be genuinely useful for grouping repeated captures
 *  of the same endpoint — without adding a whole route-normalization module for one label. */
function profileLabel(ctx: HttpContextLike): string {
  const method = ctx.request.method();
  const pattern = (ctx as unknown as RouteMatchedContext).route?.pattern;
  return `${method} ${pattern ?? ctx.request.url()}`;
}

/** Let a recording settle on its own; a failure is reported, never thrown. */
function recordInBackground(recording: Promise<unknown>): void {
  recording.catch(reportRecordFailure);
}

function reportRecordFailure(error: unknown): void {
  const line = `TelescopeMiddleware: failed to record telescope entry: ${failureMessage(error)}`;
  reportFailure(line, line);
}

/**
 * Whether `url` is the dashboard prefix itself or something under it.
 *
 * Boundary-aware on purpose: a plain `startsWith('/telescope')` would also swallow an
 * app route called `/telescopes` or `/telescope-pricing`, silently making real traffic
 * invisible — the exact failure this function exists to avoid causing.
 */
export function isUnder(url: string, prefix: string): boolean {
  const query = url.indexOf('?');
  const path = query === -1 ? url : url.slice(0, query);
  if (path === prefix) return true;
  return path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);
}

/**
 * Whether `url`'s path matches one of `ignoreRequestPaths`: a string as a
 * segment-boundary prefix (see {@link isUnder}), a RegExp tested against the path
 * without its query string.
 */
export function isIgnoredRequestPath(url: string, patterns: Array<string | RegExp>): boolean {
  if (patterns.length === 0) return false;
  const query = url.indexOf('?');
  const path = query === -1 ? url : url.slice(0, query);
  for (const pattern of patterns) {
    if (typeof pattern === 'string') {
      // An empty prefix (e.g. an unset env var) would match every path and silently
      // stop all request recording — skip it instead.
      if (pattern.trim() === '') continue;
      if (isUnder(path, pattern)) return true;
    } else {
      // A /g or /y pattern keeps `lastIndex` between calls; reset it so each test starts fresh.
      pattern.lastIndex = 0;
      if (pattern.test(path)) return true;
    }
  }
  return false;
}

/**
 * Records each inbound HTTP request as a `request` telescope entry (method, url,
 * status, duration, traceId), and auto-captures any exception thrown by the
 * downstream pipeline as an `exception` entry (message, name, stack, a stable
 * family hash, traceId, method/url) BEFORE re-throwing — so HTTP exceptions are
 * captured with zero app changes. Registered on the **server** middleware stack
 * so it wraps the whole pipeline and observes the final response status.
 *
 * Reads the active store from the global runtime slot rather than via DI, so the
 * middleware needs no constructor wiring and is a no-op (zero overhead) when
 * telescope is disabled or not booted. Both recordings are wrapped so they can
 * never break a request and never swallow the original error.
 */
export default class TelescopeMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    if (getTelescopeRuntime().store === null) return next();
    // Continue the caller's trace (`traceparent`), or start one when propagation is configured,
    // so this request's entries, outgoing calls and jobs carry it. Before the recording checks:
    // a request telescope does not record still passes its trace on.
    let scope: ReturnType<typeof traceScopeForRequest>;
    try {
      scope = traceScopeForRequest((ctx as unknown as HttpContextLike).request);
    } catch {
      scope = undefined;
    }
    return scope === undefined
      ? this.observe(ctx, next)
      : runInTraceScope(scope, () => this.observe(ctx, next));
  }

  private async observe(ctx: HttpContext, next: NextFn) {
    const runtime = getTelescopeRuntime();
    // `runtime.paused` is the overload guard's shed flag: while set, skip recording
    // entirely (request + auto-captured exception) so telescope can't amplify load.
    if (!runtime.store || !runtime.requestWatcherEnabled || runtime.paused) {
      return next();
    }

    // Read the url once for all the skip checks below (the recording path re-reads it).
    const url = ctx.request.url();
    // The console does not measure itself. Its aggregation endpoints are among the
    // slowest the process serves — that is their job — so opening the Overview or
    // Pulse recorded two more slow requests into the APP's ranking and p99. Opt back in with `recordOwnRequests: true` in config/telescope_ui.ts.
    if (runtime.selfPath !== null && isUnder(url, runtime.selfPath)) {
      return next();
    }
    // A kubelet or uptime monitor probing every few seconds is not the app's traffic.
    if (runtime.probePaths.size > 0) {
      const query = url.indexOf('?');
      const path = query === -1 ? url : url.slice(0, query);
      if (runtime.probePaths.has(path)) return next();
    }
    if (isIgnoredRequestPath(url, runtime.ignoreRequestPaths)) {
      return next();
    }

    const startedAt = Date.now();
    const store = runtime.store;

    // Opt-in CPU profiling (`@adonis-agora/telescope/cpu_profiling`): a single cheap boolean gate
    // when the feature isn't installed/enabled (`runtime.cpuProfiler` is `null`, or its
    // `shouldProfile` returns `false`). When a request IS selected, `begin` starts a real
    // `node:inspector` capture now and `end` stops+records it in the `finally` below, so the
    // captured `cpu_profile` entry shares this request's trace context.
    const httpCtx = ctx as unknown as HttpContextLike;
    const label = runtime.cpuProfiler ? profileLabel(httpCtx) : null;
    const profile: ProfileHandle | null =
      label !== null && runtime.cpuProfiler?.shouldProfile(label)
        ? runtime.cpuProfiler.begin(label)
        : null;

    try {
      return await next();
    } catch (error: unknown) {
      // Auto-capture the exception, then re-throw the ORIGINAL error untouched.
      // Recording is wrapped so it can never mask the error it observes.
      try {
        const request = (ctx as unknown as HttpContextLike).request;
        recordInBackground(
          recordExceptionInStore(store, error, {
            method: request.method(),
            url: request.url(),
          }),
        );
      } catch (recordError) {
        reportRecordFailure(recordError);
      }
      throw error;
    } finally {
      // Post-response phase: record the now-complete request. Not awaited — Adonis
      // writes the response only once the middleware chain resolves, so waiting on
      // the store here would put its write latency on every request. Everything
      // read from `ctx` is read synchronously, before this returns.
      try {
        recordInBackground(
          recordRequest(store, ctx as unknown as HttpContextLike, startedAt, {
            // Body capture is opt-in: only pass `capture` when configured, so the
            // default stays "no body field" and zero body-read overhead.
            ...(runtime.requestCapture !== null ? { capture: runtime.requestCapture } : {}),
            // Host enrichment (screen tag, tenant, …). Absent unless configured.
            ...(runtime.requestEnrichment !== null ? { enrich: runtime.requestEnrichment } : {}),
          }),
        );
      } catch (recordError) {
        reportRecordFailure(recordError);
      }
      // Stop + record the profile (if one was armed/sampled) within the same
      // `finally` so its `cpu_profile` entry shares this request's trace context.
      // Fire-and-forget: `end` never throws and never blocks the response.
      if (profile !== null) {
        void runtime.cpuProfiler?.end(profile, label);
      }
    }
  }
}
