import { useMemo, useState } from 'react';
import { Badge } from '../agora-kit/ui/badge';
import { Button } from '../agora-kit/ui/button';
import { formatDateTime, formatDuration } from '../client/format.js';
import type {
  DiagnoseOutcome,
  Entry,
  ReplayOutcome,
  RequestEntryContent,
} from '../client/types.js';
import { useAppActionsUnavailable } from './AppPicker.js';
import { ArrowLeftIcon } from './icons.js';
import { cn } from './primitives/cn.js';
import { AsyncBlock, Panel, SectionTitle, TypeBadge } from './ui.js';
import { useEntry, useMeta, useTelescopeClient } from './use-telescope.js';
import { useViewerLacks } from './viewer-capabilities.js';

const CODE_CLASS =
  'm-0 mt-3 max-w-full overflow-x-auto whitespace-pre rounded-lg border border-border bg-sunken/30 p-3.5 font-mono text-xs leading-relaxed text-foreground';

/** The full entry view: type-aware header, a metadata list, and the pretty-printed `content`. Plus,
 *  for exception/client_exception entries, the AI diagnosis panel, and for `request` entries, the
 *  replay action — both additive to the NestJS-parity layout above them. */
export function EntryDetail({
  id,
  onOpenTrace,
  onBack,
}: {
  id: string;
  onOpenTrace: (traceId: string) => void;
  onBack: () => void;
}) {
  const state = useEntry(id);
  const meta = useMeta();

  return (
    <div className="flex flex-col gap-4">
      <Button variant="ghost" size="sm" className="-ml-2 w-fit text-dim" onClick={onBack}>
        <ArrowLeftIcon />
        Back to entries
      </Button>
      <AsyncBlock state={state} empty="Entry not found." skeletonRows={5}>
        {(entry) => (
          <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Panel>
              <SectionTitle title="Content" hint={<TypeBadge type={entry.type} />} />
              {isRequest(entry) && <RequestHeader content={entry.content as RequestEntryContent} />}
              <EntryContent content={entry.content} />
              {isException(entry) && (
                <DiagnosePanel entryId={entry.id} aiEnabled={meta.data?.ai?.enabled ?? false} />
              )}
              {entry.type === 'request' && <ReplayPanel entryId={entry.id} />}
            </Panel>

            <Panel>
              <SectionTitle title="Details" />
              <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]">
                <dt className="text-faint">ID</dt>
                <dd className="mono m-0 wrap-break-word">{entry.id}</dd>
                <dt className="text-faint">Type</dt>
                <dd className="m-0">{entry.type}</dd>
                <dt className="text-faint">Family</dt>
                <dd className="mono m-0 wrap-break-word">{entry.familyHash ?? '—'}</dd>
                <dt className="text-faint">Duration</dt>
                <dd className="tnum m-0">{formatDuration(entry.durationMs)}</dd>
                <dt className="text-faint">Sequence</dt>
                <dd className="tnum m-0">{entry.sequence}</dd>
                <dt className="text-faint">Origin</dt>
                <dd className="m-0">{entry.origin}</dd>
                <dt className="text-faint">Created</dt>
                <dd className="m-0" title={entry.createdAt}>
                  {formatDateTime(entry.createdAt)}
                </dd>
                <dt className="text-faint">Trace</dt>
                <dd className="m-0">
                  {entry.traceId ? (
                    <button
                      type="button"
                      className="border-0 bg-transparent p-0 text-xs text-brand"
                      onClick={() => onOpenTrace(entry.traceId as string)}
                    >
                      {entry.traceId.slice(0, 12)} · view trace →
                    </button>
                  ) : (
                    '—'
                  )}
                </dd>
                <dt className="text-faint">User</dt>
                <dd className="m-0">{entryUserLabel(entry) ?? '—'}</dd>
              </dl>
              {entry.tags.length > 0 && (
                <div className="mt-3.5 flex flex-wrap gap-1">
                  {entry.tags.map((t) => (
                    <Badge key={t} variant="neutral">
                      {t}
                    </Badge>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        )}
      </AsyncBlock>
    </div>
  );
}

function isRequest(entry: Entry): boolean {
  return entry.type === 'request' && typeof entry.content === 'object' && entry.content !== null;
}

/** The captured authenticated user's label (`email` ?? `id`), when the entry's content carried one. */
function entryUserLabel(entry: Entry): string | null {
  const content = entry.content as { user?: { id?: string; email?: string } | null } | null;
  const user = content?.user;
  if (!user) return null;
  return user.email ?? user.id ?? null;
}

function isException(entry: Entry): boolean {
  return entry.type === 'exception' || entry.type === 'client_exception';
}

function RequestHeader({ content }: { content: RequestEntryContent }) {
  const status = content.status;
  const variant =
    status === null ? 'neutral' : status >= 500 ? 'destructive' : status >= 400 ? 'warn' : 'good';
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <Badge variant="neutral" className="mono">
        {content.method}
      </Badge>
      <span className="mono text-xs">{content.url}</span>
      <Badge variant={variant} className="mono">
        {status ?? '—'}
      </Badge>
      <span className="tnum text-xs text-muted-foreground">
        {formatDuration(content.durationMs)}
      </span>
    </div>
  );
}

/** Pretty-printed content, memoized so sibling state updates (meta, panels) do not
 *  re-serialize a large body on every render. */
function EntryContent({ content }: { content: unknown }) {
  const text = useMemo(() => stringify(content), [content]);
  return <pre className={CODE_CLASS}>{text}</pre>;
}

/** Pretty-print any JSON content; fall back to `String()` for a non-serializable value. */
function stringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

// ── AI exception diagnosis ────────────────────────────────────────────────

/**
 * "AI diagnosis" panel for exception/client_exception details, visible only when
 * `meta.ai.enabled` (the host configured `@adonis-agora/telescope/ai`). Matches
 * `@dudousxd/nestjs-telescope-ui`'s `entry-detail.tsx` `DiagnosePanel` — same placement (a bordered
 * block under the raw content), same button progression ("Diagnose with AI" → "Re-run"), same
 * markdown rendering — with one deliberate divergence: `DiagnosisCoordinator` here has no
 * side-effect-free "peek cached" verb, so there's no mount-time auto-fetch; the panel always starts
 * at the "Diagnose with AI" button rather than possibly showing an auto-mode diagnosis on open.
 */
function DiagnosePanel({ entryId, aiEnabled }: { entryId: string; aiEnabled: boolean }) {
  const client = useTelescopeClient();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<DiagnoseOutcome | null>(null);
  const lacks = useViewerLacks('telescope:console:write');

  if (!aiEnabled) return null;

  async function run(force: boolean): Promise<void> {
    setPending(true);
    try {
      setResult(await client.diagnoseException(entryId, force));
    } finally {
      setPending(false);
    }
  }

  const isCached = result?.ok && result.cached;

  return (
    <div className="mt-4 rounded-lg border border-border bg-panel-2 p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
          AI diagnosis
          {isCached && (
            <span className="rounded-full border border-warn/25 bg-warn/10 px-1.5 py-0.5 text-[10px] normal-case tracking-normal text-warn">
              cached
            </span>
          )}
        </h3>
        {result !== null ? (
          <Button
            variant="outline"
            size="micro"
            onClick={() => run(true)}
            disabled={pending || lacks !== undefined}
            title={lacks}
          >
            {pending ? 'Re-running…' : 'Re-run'}
          </Button>
        ) : (
          <Button
            variant="brand"
            size="micro"
            onClick={() => run(false)}
            disabled={pending || lacks !== undefined}
            title={lacks}
          >
            {pending ? 'Diagnosing…' : 'Diagnose with AI'}
          </Button>
        )}
      </div>
      {pending ? (
        <p className="text-xs text-muted-foreground">Asking the model…</p>
      ) : result !== null ? (
        result.ok ? (
          <Markdown source={result.markdown} />
        ) : (
          <p className="rounded-md border border-border bg-sunken/30 p-3 text-xs text-bad">
            {result.message}
          </p>
        )
      ) : (
        <p className="text-xs text-muted-foreground">
          Get an AI-generated probable cause, where to look, and a suggested fix.
        </p>
      )}
    </div>
  );
}

/**
 * Lightweight markdown renderer, ported verbatim from `entry-detail.tsx`'s `Markdown` in
 * `@dudousxd/nestjs-telescope-ui` — the UI deps carry no markdown library, and the diagnosis output
 * is a small, fixed-shape document (`## ` headings + paragraphs/bullets).
 */
type MarkdownBlock =
  | { id: string; kind: 'heading'; text: string }
  | { id: string; kind: 'paragraph'; text: string }
  | { id: string; kind: 'bullets'; items: { id: string; text: string }[] };

function parseMarkdownBlocks(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  let bullets: { id: string; text: string }[] = [];
  let counter = 0;
  const nextId = (): string => `block-${counter++}`;

  function flushParagraph(): void {
    if (paragraph.length === 0) return;
    blocks.push({ id: nextId(), kind: 'paragraph', text: paragraph.join('\n') });
    paragraph = [];
  }
  function flushBullets(): void {
    if (bullets.length === 0) return;
    blocks.push({ id: nextId(), kind: 'bullets', items: bullets });
    bullets = [];
  }

  for (const rawLine of source.split('\n')) {
    const line = rawLine.trimEnd();
    if (/^#{1,6}\s+/.test(line)) {
      flushParagraph();
      flushBullets();
      blocks.push({ id: nextId(), kind: 'heading', text: line.replace(/^#{1,6}\s+/, '') });
    } else if (/^[-*]\s+/.test(line)) {
      flushParagraph();
      bullets.push({ id: nextId(), text: line.replace(/^[-*]\s+/, '') });
    } else if (line.trim() === '') {
      flushParagraph();
      flushBullets();
    } else {
      flushBullets();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushBullets();
  return blocks;
}

function Markdown({ source }: { source: string }) {
  const blocks = parseMarkdownBlocks(source);
  return (
    <div className="rounded-md border border-border bg-sunken/30 p-3">
      {blocks.map((block) => {
        if (block.kind === 'heading') {
          return (
            <h4 key={block.id} className="mb-1 mt-3 text-xs font-semibold text-brand first:mt-0">
              {block.text}
            </h4>
          );
        }
        if (block.kind === 'bullets') {
          return (
            <ul key={block.id} className="ml-4 list-disc text-xs leading-relaxed text-foreground">
              {block.items.map((item) => (
                <li key={item.id}>{item.text}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={block.id} className="whitespace-pre-wrap text-xs leading-relaxed text-foreground">
            {block.text}
          </p>
        );
      })}
    </div>
  );
}

// ── request replay ──────────────────────────────────────────────────────────

/**
 * "Replay" action for `request` entries — re-issues the captured request against the live server via
 * `POST /requests/:id/replay` (backend already wired; this panel is the only missing piece). No
 * NestJS equivalent exists to mirror (confirmed: `packages/ui` there never built a replay UI for its
 * own — differently-shaped — replay route), so this layout follows the AI diagnosis panel's shape
 * for visual consistency within this dashboard: a bordered block, an action button, a result area.
 *
 * Always visible on request entries (unlike `DiagnosePanel`, which is meta-gated) because the
 * disabled-by-default posture is enforced server-side (`403`) and surfaced as the failure message,
 * not hidden — an operator who expects replay to work should see WHY it doesn't rather than a
 * vanished button.
 */
function ReplayPanel({ entryId }: { entryId: string }) {
  const client = useTelescopeClient();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ReplayOutcome | null>(null);
  const appUnavailable = useAppActionsUnavailable();
  const viewerLacks = useViewerLacks('telescope:console:replay');
  const unavailable = appUnavailable ?? viewerLacks;

  async function run(): Promise<void> {
    setPending(true);
    try {
      setResult(await client.replayRequest(entryId));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-4 rounded-lg border border-border bg-panel-2 p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">Replay</h3>
        <Button
          variant="outline"
          size="micro"
          onClick={run}
          disabled={pending || unavailable !== undefined}
          title={unavailable}
        >
          {pending ? 'Replaying…' : 'Replay request'}
        </Button>
      </div>
      {pending ? (
        <p className="text-xs text-muted-foreground">
          Re-issuing the request against the live server…
        </p>
      ) : result !== null ? (
        result.ok ? (
          <div className="rounded-md border border-border bg-sunken/30 p-3 text-xs">
            <div className="mono flex items-center gap-3">
              <span className={cn(statusToneClass(result.status))}>{result.status}</span>
              <span className="tnum text-muted-foreground">{result.durationMs}ms</span>
            </div>
            {result.error && <p className="mt-2 text-bad">{result.error}</p>}
            {result.body && <pre className={cn(CODE_CLASS, 'max-h-48')}>{result.body}</pre>}
          </div>
        ) : (
          <p className="rounded-md border border-border bg-sunken/30 p-3 text-xs text-bad">
            {result.message}
          </p>
        )
      ) : (
        <p className="text-xs text-muted-foreground">
          Re-issue this captured request against the live server and inspect the outcome.
        </p>
      )}
    </div>
  );
}

function statusToneClass(status: number): string {
  if (status >= 500) return 'text-bad';
  if (status >= 400) return 'text-warn';
  return 'text-good';
}
