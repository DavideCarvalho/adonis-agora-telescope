import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gzip as gzipCallback } from 'node:zlib';
import { getTelescopeRuntime, resolveConfig as resolveCoreConfig } from '@adonis-agora/telescope';
import {
  type AuthorizeHook,
  enforceGuard,
  enforcePageGuard,
  type PageGuardOptions,
  resolveConfig as resolveUiConfig,
  runGuard,
  type TelescopeUiConfig,
  type UiHttpContext,
  viewerStore,
} from '@adonis-agora/telescope/ui';
import { configProvider } from '@adonisjs/core';
import type { HttpContext } from '@adonisjs/core/http';
import type { ApplicationService } from '@adonisjs/core/types';
import { type SearchableStore, telescopeConsoleSearch } from '../src/server/console_search.js';
import { resolveSignOut, resolveViewer } from '../src/server/console_shell.js';
import {
  type AgoraConsoleDecision,
  countOtherConsoles,
  listVisibleConsoles,
  readAgoraConsoles,
  registerAgoraConsole,
  searchConsoles,
} from '../src/server/console_switcher.js';
import {
  type ResolvedTelescopeDashboardConfig,
  resolveDashboardConfig,
  type TelescopeDashboardConfig,
} from '../src/server/define_config.js';
import {
  apiBaseFor,
  contentTypeFor,
  injectApiBase,
  mountPathFor,
  rewriteRelativeAssets,
  type ShellFields,
  safeAssetSegments,
} from '../src/server/paths.js';

/**
 * Serves the `@adonis-agora/telescope-ui` observability SPA (a Vite build in `dist/spa`) as static
 * assets under the SAME prefix the core `telescope_ui` provider mounts its JSON API + SSE stream
 * (`config('telescope_ui').path`, default `/telescope`), behind the SAME `authorize` guard via the
 * core {@link enforcePageGuard} (the page-flavoured `enforceGuard`: a refused browser gets the
 * access-denied page, not the API's JSON). This is a thin, idiomatic AdonisJS static server — no NestJS module, no
 * bundled API. The SPA calls the telescope core's own real read routes (`<path>/api/*`) and the SSE
 * live stream (`<path>/api/stream`).
 *
 * This provider owns the prefix root: the SPA serves `<path>` and `<path>/*`, while the core
 * provider keeps `<path>/api/*`. The core ships no page of its own, so without this package
 * `<path>` is a 404. Static route segments take precedence over the SPA's `<path>/*`
 * wildcard in the AdonisJS router, so the API routes always win.
 *
 * Routes (mount = `config('telescope_ui').path`, default `/telescope`):
 * - `GET <mount>`   → the SPA shell (`index.html`, with the resolved API base injected)
 * - `GET <mount>/*` → a built asset, or the SPA shell as a fallback (client-rendered console)
 *
 * There is deliberately no separate `<mount>/` route and no redirect between the two forms — see
 * {@link boot}'s note on why registering both would collide.
 *
 * Enable/disable and override the mount via the optional `config('telescope_ui').dashboard` block.
 */
/** Telescope's id in the `'agora.consoles'` registry. */
const CONSOLE_ID = 'telescope';

const gzip = promisify(gzipCallback);

/** Extensions worth gzipping; images/fonts are already compressed. */
const COMPRESSIBLE_EXTENSIONS = new Set(['js', 'mjs', 'css', 'svg', 'json', 'map', 'txt', 'html']);

interface CachedAsset {
  raw: Buffer;
  etag: string;
  /** Lazily-computed gzip body, shared across requests. */
  gzipBody?: Buffer;
  gzipPromise?: Promise<Buffer>;
}

export default class TelescopeUiDashboardProvider {
  constructor(protected app: ApplicationService) {}

  /** The built SPA directory (`dist/spa`) as a `file://` URL, next to this compiled provider. */
  private spaDirUrl = new URL('../spa/', import.meta.url);
  /** Content-hashed Vite assets, read from disk once and served from memory. */
  private assetCache = new Map<string, CachedAsset>();

  async boot() {
    const uiSource = this.app.config.get<TelescopeUiConfig | undefined>('telescope_ui', undefined);
    const resolvedUiValue = await configProvider.resolve<TelescopeUiConfig | null>(
      this.app,
      uiSource,
    );
    const resolvedUi = (resolvedUiValue === null ? uiSource : resolvedUiValue) as
      | TelescopeUiConfig
      | undefined;
    const uiConfig = resolveUiConfig(
      resolvedUi && typeof resolvedUi === 'object' ? resolvedUi : undefined,
      { inProduction: this.app.inProduction === true },
    );
    // If the core UI (JSON API) is off, there is no backend for the SPA to talk to — serve nothing.
    if (!uiConfig.enabled) return;

    const dashboardRaw =
      resolvedUi && typeof resolvedUi === 'object' && resolvedUi.dashboard !== undefined
        ? resolvedUi.dashboard
        : this.app.config.get<TelescopeDashboardConfig>('telescope_ui.dashboard', {});
    const dashboardConfig = resolveDashboardConfig(dashboardRaw);
    if (!dashboardConfig.enabled) return;

    const path = dashboardConfig.path ?? uiConfig.path;
    const mount = mountPathFor(path);
    const apiBase = apiBaseFor(path);
    const guard = uiConfig.authorize;
    // What a refused browser sees (the core guard's JSON is for the API). `basePath` is where THIS
    // SPA lives, which may differ from `telescope_ui.path` when `dashboard.path` overrides the mount.
    const denial: PageGuardOptions = { basePath: path, accessDenied: uiConfig.accessDenied };

    // Resolve the router from the container — NOT the `@adonisjs/core/services/router` façade,
    // whose default export is populated only inside `app.booted()` (which runs AFTER every
    // provider's boot()), so at boot() it is still `undefined` and crashes on `.get`.
    const router = await this.app.container.make('router');

    // The SPA shell, served at the bare mount. We do NOT register a separate `<mount>/` route and
    // redirect `<mount>` to it (the trailing-slash trick a `base: './'` build usually needs): the
    // AdonisJS router normalizes trailing slashes, so `<mount>` and `<mount>/` are the SAME pattern
    // and registering both throws "Duplicate route". Instead {@link sendIndex} rewrites the shell's
    // relative `./assets/*` URLs to absolute `<mount>/assets/*`, so they resolve regardless of the
    // trailing slash — no redirect, no collision.
    // The console switcher: telescope joins the shared `'agora.consoles'` registry, and the shell's
    // brand lists the other consoles this viewer may open (plus a global search across them).
    await this.registerConsole(mount, guard);
    router.get(`${apiBase}/consoles`, async (ctx) => {
      if (!(await enforceGuard(ctx as unknown as UiHttpContext, guard))) return;
      const body = await listVisibleConsoles(await readAgoraConsoles(this.app), CONSOLE_ID, ctx, {
        logger: ctx.logger,
      });
      ctx.response.header('cache-control', 'private, no-store');
      return ctx.response.json(body);
    });
    router.get(`${apiBase}/consoles/search`, async (ctx) => {
      if (!(await enforceGuard(ctx as unknown as UiHttpContext, guard))) return;
      // `search=` is the filter-wire spelling; the shared console switcher still sends `?q=`.
      const search = ctx.request.qs().search;
      const q = typeof search === 'string' ? search : ctx.request.input('q', '');
      const body = await searchConsoles(
        await readAgoraConsoles(this.app),
        CONSOLE_ID,
        ctx,
        typeof q === 'string' ? q : '',
        { logger: ctx.logger },
      );
      ctx.response.header('cache-control', 'private, no-store');
      return ctx.response.json(body);
    });

    router.get(mount, async (ctx) => {
      if (!(await this.gate(ctx, guard, denial))) return;
      await this.sendIndex(ctx, mount, apiBase, dashboardConfig);
    });

    // Built assets (JS/CSS/fonts/...), with an index fallback for any unmatched path so the
    // client-rendered console still boots on a deep link. The static `<mount>/api/*` routes the core
    // provider registers take precedence over this wildcard in the router.
    router.get(`${mount}/*`, async (ctx) => {
      if (!(await this.gate(ctx, guard, denial))) return;
      const segments = safeAssetSegments(ctx.params['*']);
      if (segments === null) {
        return ctx.response.status(400).json({ error: 'bad asset path' });
      }
      await this.sendAsset(ctx, segments, mount, apiBase, dashboardConfig);
    });
  }

  /** Add Telescope to the `'agora.consoles'` registry (never fails the boot). */
  private async registerConsole(mount: string, guard: AuthorizeHook): Promise<void> {
    const authorize = async (ctx: HttpContext): Promise<AgoraConsoleDecision> => {
      try {
        const result = await runGuard(ctx as unknown as UiHttpContext, guard);
        if (result.allowed) return { allowed: true };
        return {
          allowed: false,
          reason: result.message ?? 'forbidden',
          ...(result.redirectTo !== undefined ? { redirectTo: result.redirectTo } : {}),
        };
      } catch {
        return { allowed: false, reason: 'forbidden' };
      }
    };
    try {
      const logger = await this.app.container.make('logger').catch(() => undefined);
      await registerAgoraConsole(
        this.app,
        {
          id: CONSOLE_ID,
          title: 'Telescope',
          package: '@adonis-agora/telescope',
          icon: 'telescope',
          path: mount,
          order: 20,
          authorize,
          search: telescopeConsoleSearch(async (ctx) => {
            const store = getTelescopeRuntime().store;
            if (store === null) return null;
            // Only what this viewer may read: its organizations and apps.
            const decision = await runGuard(ctx as UiHttpContext, guard);
            if (!decision.allowed) return null;
            const coreSource = this.app.config.get('telescope', {});
            const resolvedCore = await configProvider.resolve(this.app, coreSource);
            const coreRaw = (resolvedCore === null ? coreSource : (resolvedCore ?? {})) as Record<
              string,
              unknown
            >;
            const tenancy = resolveCoreConfig(coreRaw).tenancy;
            return viewerStore(store, decision, tenancy) as unknown as SearchableStore;
          }, mount),
        },
        logger,
      );
    } catch (error) {
      console.warn(
        `[@adonis-agora/telescope-ui] console switcher unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * The console-shell fields of the page's data block (no `authorize` runs here): the switcher
   * (only when other consoles are registered), ⌘K search (whenever a console registry exists —
   * Telescope registers its own search, so it searches its own entries even when alone), the
   * signed-in viewer and the sign-out (the host's option, else the one an account console
   * announced on the registry). Each part fails closed: an error drops it, never the page.
   */
  private async shellConfig(
    apiBase: string,
    ctx: HttpContext,
    config: ResolvedTelescopeDashboardConfig,
  ): Promise<ShellFields> {
    const registry = await readAgoraConsoles(this.app).catch(() => null);
    const others = countOtherConsoles(registry, CONSOLE_ID);
    const viewer = await resolveViewer(ctx, config.viewer);
    const signOut = resolveSignOut(ctx, config.signOut, registry);
    return {
      ...(others > 0 ? { switcher: { endpoint: `${apiBase}/consoles`, others } } : {}),
      ...(registry ? { search: { endpoint: `${apiBase}/consoles/search` } } : {}),
      ...(viewer ? { viewer } : {}),
      ...(signOut ? { signOut } : {}),
    };
  }

  /**
   * Run `authorize` for a page navigation, mirroring the JSON API routes: a refused BROWSER gets
   * the access-denied page (or a `302` to `redirectTo`) rather than the API's JSON. Returns `true`
   * to proceed; on denial the guard has already written the response and this returns `false`.
   */
  private async gate(
    ctx: HttpContext,
    guard: AuthorizeHook,
    denial: PageGuardOptions,
  ): Promise<boolean> {
    const nonce = cspNonce(ctx);
    const options: PageGuardOptions = nonce !== undefined ? { ...denial, nonce } : denial;
    return enforcePageGuard(ctx as unknown as UiHttpContext, guard, options);
  }

  /**
   * Read `dist/spa/index.html`, rewrite its relative `./assets/*` URLs to absolute `<mount>/...`
   * (the SPA is a `base: './'` Vite build; see {@link rewriteRelativeAssets}), inject the API base,
   * and send it.
   */
  private async sendIndex(
    ctx: HttpContext,
    mount: string,
    apiBase: string,
    config: ResolvedTelescopeDashboardConfig,
  ): Promise<void> {
    const html = await readFile(new URL('index.html', this.spaDirUrl), 'utf8');
    ctx.response.header('content-type', 'text/html; charset=utf-8');
    ctx.response.header('cache-control', 'no-store, must-revalidate');
    const extra = await this.shellConfig(apiBase, ctx, config);
    ctx.response.send(injectApiBase(rewriteRelativeAssets(html, mount), apiBase, extra));
  }

  /** Send the requested built asset, or fall back to the SPA shell when it does not exist. */
  private async sendAsset(
    ctx: HttpContext,
    segments: string[],
    mount: string,
    apiBase: string,
    config: ResolvedTelescopeDashboardConfig,
  ): Promise<void> {
    const filename = segments[segments.length - 1] ?? 'index.html';
    const relative = segments.join('/');
    // Vite content-hashes everything under `assets/`: safe to cache forever.
    const hashed = segments[0] === 'assets';
    try {
      const asset = await this.loadAsset(relative, hashed);
      const ext = filename.includes('.')
        ? filename.slice(filename.lastIndexOf('.') + 1).toLowerCase()
        : '';
      const compressible = COMPRESSIBLE_EXTENSIONS.has(ext);
      const acceptEncoding = headerValue(ctx.request.header('accept-encoding')) ?? '';
      const useGzip = compressible && /\bgzip\b/i.test(acceptEncoding);

      let body = asset.raw;
      let etag = asset.etag;
      if (useGzip) {
        body = await this.gzipAsset(asset);
        etag = `${asset.etag.slice(0, -1)}-gzip"`;
        ctx.response.header('content-encoding', 'gzip');
      }
      ctx.response.header('content-type', contentTypeFor(filename));
      ctx.response.header(
        'cache-control',
        hashed ? 'private, max-age=31536000, immutable' : 'private, no-cache',
      );
      if (compressible) ctx.response.header('vary', 'accept-encoding');
      ctx.response.header('etag', etag);

      const ifNoneMatch = headerValue(ctx.request.header('if-none-match'));
      if (ifNoneMatch !== undefined && etagMatches(ifNoneMatch, etag)) {
        ctx.response.status(304).send(null);
        return;
      }
      ctx.response.send(body);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        await this.sendIndex(ctx, mount, apiBase, config);
        return;
      }
      throw error;
    }
  }

  /** Read an asset, caching content-hashed assets (and only those) in memory. */
  private async loadAsset(relative: string, cache: boolean): Promise<CachedAsset> {
    if (cache) {
      const cached = this.assetCache.get(relative);
      if (cached !== undefined) return cached;
    }
    const raw = await readFile(new URL(relative, this.spaDirUrl));
    const etag = `"${raw.byteLength.toString(16)}-${createHash('sha1').update(raw).digest('base64url')}"`;
    const asset: CachedAsset = { raw, etag };
    if (cache) this.assetCache.set(relative, asset);
    return asset;
  }

  /** Lazily gzip an asset once; concurrent first requests share the same promise. */
  private gzipAsset(asset: CachedAsset): Promise<Buffer> {
    if (asset.gzipBody !== undefined) return Promise.resolve(asset.gzipBody);
    asset.gzipPromise ??= gzip(asset.raw).then((body) => {
      asset.gzipBody = body;
      return body;
    });
    return asset.gzipPromise;
  }
}

/** First value of a header that may be a string or a string array. */
function headerValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

/** Whether an `If-None-Match` header lists `etag` (or `*`). */
function etagMatches(header: string, etag: string): boolean {
  return header
    .split(',')
    .map((tag) => tag.trim())
    .some((tag) => tag === '*' || tag === etag || tag === `W/${etag}`);
}

/**
 * The request's CSP nonce when the host runs `@adonisjs/shield` with `@nonce` in its policy (shield
 * exposes it as `response.nonce`). Read structurally: this package neither depends on shield nor
 * cares which middleware minted the nonce — only that the page's inline `<style>` carries it.
 */
function cspNonce(ctx: HttpContext): string | undefined {
  const nonce = (ctx.response as unknown as { nonce?: unknown }).nonce;
  return typeof nonce === 'string' && nonce !== '' ? nonce : undefined;
}
