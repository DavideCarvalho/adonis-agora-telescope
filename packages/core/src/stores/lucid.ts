import { createHash, randomUUID } from 'node:crypto';
import { currentTraceId } from '../context_accessor.js';
import {
  type BatchOrigin,
  type Entry,
  EntryType,
  isBatchOrigin,
  type RecordInput,
  resolveCreatedAt,
  resolveEntryId,
} from '../entry.js';
import { resolveOrigin } from '../origin_scope.js';
import { runAsTelescopeWork } from '../self_scope.js';
import type {
  BucketCountQuery,
  BucketCountRow,
  DurationQuery,
  DurationRow,
  EntryQuery,
  FamilyCountQuery,
  KeyCountRow,
  RequestPulseFact,
  RequestPulseQuery,
  SlowestQuery,
  TagCountQuery,
  TagGroups,
  TelescopeStore,
  TraceIdQuery,
  TraceIdRow,
  TracePageQuery,
  TraceRepeatQuery,
  TraceRepeatRow,
} from '../store.js';
import {
  ensureSchema,
  isMysqlDialect,
  qualifiedName,
  qualifiedSql,
  quoteIdentifier,
  rowsOf,
  schemaExists,
  validateSchema,
} from './sql_schema.js';

/**
 * The table {@link LucidTelescopeStore} reads and writes. Override via
 * {@link LucidStoreOptions.tableName} when `telescope_entries` collides with an
 * existing table.
 */
export const DEFAULT_TABLE_NAME = 'telescope_entries';

/**
 * The column layout, kept in one place so the DDL helper, the migration stub and
 * the store's queries can never drift apart.
 *
 * - `content` / `tags` are JSON text columns (portable across every Lucid dialect).
 * - `family_hash` is the grouping key used by `topFamilies`; `trace_id` powers
 *   trace correlation; `created_at` is stored as epoch milliseconds so newest-first
 *   ordering and age-based pruning are a plain integer comparison (no timezone or
 *   string-format ambiguity across drivers).
 */
export interface TelescopeColumns {
  id: string;
  type: string;
  family_hash: string | null;
  content: string;
  tags: string;
  sequence: number;
  duration_ms: number | null;
  origin: string;
  trace_id: string | null;
  created_at: number;
}

/**
 * `CREATE TABLE IF NOT EXISTS` DDL for the telescope entries table, plus the
 * indexes `list` / `prune` / `topFamilies` lean on, as one statement per array
 * element so each can be issued through Lucid's `rawQuery`.
 *
 * Identifiers are double-quoted (sqlite / Postgres) unless `dialect` is a Lucid
 * MySQL dialect name (`mysql` / `mysql2`), which gets backticks and plain
 * `CREATE INDEX`; the column types are portable. With `schema`, the table is
 * created as `"schema"."table"` (its indexes live next to it). A real deployment
 * should still prefer the bundled migration stub so the schema is versioned, but
 * this lets a store stand itself up in tests and scripts without a migration runner.
 */
export function createTableStatements(
  tableName: string = DEFAULT_TABLE_NAME,
  dialect?: string,
  schema?: string,
): string[] {
  const mysql = isMysql(dialect);
  const q = (identifier: string) => quoteIdentifier(identifier, dialect);
  const table = qualifiedSql(tableName, schema, dialect);
  // MySQL has no `CREATE INDEX IF NOT EXISTS`; an index that already exists fails with
  // ER_DUP_KEYNAME, which the store's reconcile treats as done. An index name is never
  // schema-qualified: Postgres and MySQL both put it in its table's schema.
  const index = (suffix: string, columns: string[]) =>
    `CREATE INDEX ${mysql ? '' : 'IF NOT EXISTS '}${q(`${tableName}_${suffix}`)} ON ${table} (${columns.map(q).join(', ')})`;
  return [
    `CREATE TABLE IF NOT EXISTS ${table} (
      ${q('id')} VARCHAR(255) PRIMARY KEY NOT NULL,
      ${q('type')} VARCHAR(255) NOT NULL,
      ${q('family_hash')} VARCHAR(255) NULL,
      ${q('content')} TEXT NOT NULL,
      ${q('tags')} TEXT NOT NULL,
      ${q('sequence')} INTEGER NOT NULL,
      ${q('duration_ms')} INTEGER NULL,
      ${q('origin')} VARCHAR(255) NOT NULL,
      ${q('trace_id')} VARCHAR(255) NULL,
      ${q('created_at')} BIGINT NOT NULL
    )`,
    index('created_at_idx', ['created_at']),
    index('trace_id_idx', ['trace_id']),
    // The dashboard's per-type reads are `WHERE type = ? AND created_at > ? ORDER BY
    // created_at DESC, sequence DESC LIMIT n`: this one index answers them in order.
    index('type_created_at_sequence_idx', ['type', 'created_at', 'sequence']),
    index('family_hash_created_at_idx', ['family_hash', 'created_at']),
  ];
}

/** MySQL (and MariaDB) quote identifiers with backticks; a double-quoted name is a string there. */
function isMysql(dialect: string | undefined): boolean {
  return isMysqlDialect(dialect);
}

/** The Lucid dialect name of `db`, from the client itself or the facade's default connection. */
export function dialectOf(db: LucidDatabaseLike): string | undefined {
  return db.dialect?.name ?? db.connection?.().dialect?.name;
}

/** Whether `error` is MySQL's "index already exists". */
function isDuplicateIndex(error: unknown): boolean {
  const { code, errno } = (error ?? {}) as { code?: unknown; errno?: unknown };
  return code === 'ER_DUP_KEYNAME' || errno === 1061;
}

/**
 * Whether `error` is a concurrent `CREATE ... IF NOT EXISTS` losing a race. `IF NOT
 * EXISTS` is not atomic in Postgres: when two processes boot against a fresh database
 * at once (several pods / a web + a worker), the slower CREATE fails with a unique
 * violation on the catalog (`pg_type_typname_nsp_index` / `pg_class_relname_nsp_index`)
 * or "relation already exists" instead of being a no-op. The winner's DDL is in
 * flight, so re-issuing the statement a moment later is the no-op it was meant to be.
 */
function isConcurrentDdlRace(error: unknown): boolean {
  const { code, errno } = (error ?? {}) as { code?: unknown; errno?: unknown };
  return (
    code === '23505' || // unique_violation on a pg catalog index
    code === '42P07' || // duplicate_table
    code === '42710' || // duplicate_object (index)
    code === '42P06' || // duplicate_schema
    code === 'ER_TABLE_EXISTS_ERROR' ||
    errno === 1050
  );
}

/** Whether `error` is a primary-key collision on insert (pg / mysql / sqlite). */
function isDuplicateKey(error: unknown): boolean {
  const { code, errno } = (error ?? {}) as { code?: unknown; errno?: unknown };
  return (
    code === '23505' ||
    code === 'ER_DUP_ENTRY' ||
    errno === 1062 ||
    code === 'SQLITE_CONSTRAINT_PRIMARYKEY' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
}

/** Attempts (including the first) for one idempotent DDL statement racing another process. */
const DDL_RACE_ATTEMPTS = 4;

/** Issue one idempotent (`IF NOT EXISTS`) DDL statement, retrying when it loses a concurrent race. */
export async function runIdempotentDdl(db: LucidDatabaseLike, stmt: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await db.rawQuery(stmt);
      return;
    } catch (error) {
      if (attempt >= DDL_RACE_ATTEMPTS || !isConcurrentDdlRace(error)) throw error;
      // Let the winning process commit its CREATE, then re-check.
      await new Promise((resolve) => setTimeout(resolve, 25 * 2 ** attempt));
    }
  }
}

/** Run the DDL for `tableName` (in `schema`, when set) on `db`, in its dialect. */
async function runTableStatements(
  db: LucidDatabaseLike,
  tableName: string,
  schema: string | undefined,
): Promise<void> {
  const dialect = dialectOf(db);
  for (const stmt of createTableStatements(tableName, dialect, schema)) {
    try {
      await runIdempotentDdl(db, stmt);
    } catch (error) {
      if (!(isMysql(dialect) && isDuplicateIndex(error))) throw error;
    }
  }
}

// ── Schema fingerprint gate ──────────────────────────────────────────────────
//
// With `autoCreateTable`, `doInit` used to re-issue every `createTableStatements`
// (a CREATE TABLE + four CREATE INDEX) on the first use of each fresh store —
// harmless (`IF NOT EXISTS`) but five DDL round-trips of pure no-op in steady
// state, on every boot / reconnect. The gate replaces that with: maintain a
// `telescope_schema_meta` marker, read its one fingerprint row, and compare it
// against one computed purely in memory from the DDL. When they match we SKIP the
// create statements entirely; only an absent/mismatched fingerprint (fresh DB,
// column/index change, or SCHEMA_REVISION bump) pays for the DDL, then re-caches.

/**
 * Hand-bump escape hatch for schema changes the fingerprint below can't see.
 * Nothing today needs it — the `createTableStatements` array already encodes the
 * whole table + index shape — but bumping this invalidates every stored
 * fingerprint, forcing each process to re-run the (idempotent) DDL once.
 */
const SCHEMA_REVISION = 1;

/**
 * The marker table backing the fingerprint gate. One row PER owned entries table
 * (keyed by that table's name, so two telescope tables in one database never
 * clobber each other's marker) records the fingerprint of the schema the store
 * last reconciled. Deliberately NOT fingerprinted itself, so its own shape can
 * never invalidate the gate.
 */
export const SCHEMA_META_TABLE_NAME = 'telescope_schema_meta';

/** How long a failed store init is shared by callers before the next call retries it. */
export const INIT_RETRY_DELAY_MS = 5_000;

/**
 * `CREATE TABLE IF NOT EXISTS` DDL for the fingerprint marker table. Idempotent
 * and introspection-free, portable across sqlite / Postgres / MySQL (quoted
 * identifiers, portable types) — mirroring {@link createTableStatements}' style.
 */
function createSchemaMetaTableStatement(dialect?: string, schema?: string): string {
  const q = (identifier: string) => quoteIdentifier(identifier, dialect);
  return `CREATE TABLE IF NOT EXISTS ${qualifiedSql(SCHEMA_META_TABLE_NAME, schema, dialect)} (
      ${q('id')} VARCHAR(255) PRIMARY KEY NOT NULL,
      ${q('fingerprint')} VARCHAR(64) NOT NULL,
      ${q('applied_at')} BIGINT NOT NULL
    )`;
}

/**
 * Pure, in-memory sha256 of the owned table's schema. The
 * {@link createTableStatements} array IS the canonical schema definition here —
 * it encodes the table name plus every column and index — so hashing it, folded
 * with {@link SCHEMA_REVISION}, re-heals on any column/index/name change or a
 * manual revision bump and matches byte-for-byte otherwise.
 */
function computeSchemaFingerprint(tableName: string, schema: string | undefined): string {
  const payload = JSON.stringify({
    revision: SCHEMA_REVISION,
    statements: createTableStatements(tableName, undefined, schema),
  });
  return createHash('sha256').update(payload).digest('hex');
}

/**
 * The slice of an AdonisJS Lucid `Database` (or `QueryClientContract`) this store
 * uses. Typed structurally so `@adonisjs/lucid` stays an *optional peer* dependency
 * and the store works against either the `Database` facade or a single connection /
 * transaction client.
 */
export interface LucidDatabaseLike {
  /** Start a SELECT/DELETE query builder on a table. */
  from(table: string): LucidQueryBuilderLike;
  /** Start an INSERT query builder on a table. */
  table(table: string): LucidInsertBuilderLike;
  /** Run a raw SQL statement (DDL, `MAX(sequence)` seed). */
  rawQuery(sql: string, bindings?: unknown[]): Promise<unknown>;
  /** A raw SQL fragment for `select()`. Optional: without it `contentFields` is ignored. */
  raw?(sql: string, bindings?: unknown[]): unknown;
  /** The dialect, when this is a single connection client. Picks the DDL's identifier quoting. */
  dialect?: { name: string };
  /** The default connection, when this is the `Database` facade. */
  connection?(): { dialect?: { name: string } };
}

/**
 * What {@link LucidTelescopeStore} takes: the Lucid `Database` (`@adonisjs/lucid/services/db`),
 * one of its connections or a transaction client, or anything shaped like
 * {@link LucidDatabaseLike}. Lucid's query builders are typed with overloads and generics no
 * structural interface matches, so the argument is checked this far and the store reads it
 * through {@link LucidDatabaseLike}.
 */
export interface LucidClientLike {
  from(table: string): unknown;
  table(table: string): unknown;
  // biome-ignore lint/suspicious/noExplicitAny: must accept Lucid's `RawQueryBindings` parameter.
  rawQuery(sql: string, bindings?: any): unknown;
}

/** The structural query-builder surface the store leans on (Knex-shaped). */
export interface LucidQueryBuilderLike {
  where(column: string, value: unknown): this;
  where(column: string, operator: string, value: unknown): this;
  whereRaw(sql: string, bindings?: unknown[]): this;
  whereIn(column: string, values: readonly unknown[]): this;
  whereNotNull(column: string): this;
  orderBy(column: string, direction: 'asc' | 'desc'): this;
  groupBy(...columns: string[]): this;
  /** Group by an expression. Optional: without it, `countByBucket` buckets rows in JS. */
  groupByRaw?(sql: string, bindings?: unknown[]): this;
  limit(value: number): this;
  offset(value: number): this;
  /** Aggregate MAX with an alias, e.g. `max('created_at as last_at')`. Chainable so it
   *  composes with `select()` in a grouped query. */
  max(expression: string): this;
  /** Aggregate SUM with an alias. Optional: without it `countTraceRepeats` sums in JS. */
  sum?(expression: string): this;
  /** A raw HAVING clause. Optional: without it `countTraceRepeats` filters groups in JS. */
  havingRaw?(sql: string, bindings?: unknown[]): this;
  /** Columns, or raw fragments from {@link LucidDatabaseLike.raw}. */
  select(...columns: unknown[]): Promise<Record<string, unknown>[]>;
  count(column: string, alias: string): Promise<Record<string, unknown>[]>;
  delete(): Promise<number>;
  first(): Promise<Record<string, unknown> | null>;
}

export interface LucidInsertBuilderLike {
  /** Insert one row, or several in one statement. */
  insert(row: Record<string, unknown> | Record<string, unknown>[]): Promise<unknown>;
}

/** What {@link LucidTelescopeStore.inspectSchema} reports. */
export interface SchemaInspection {
  schema: string;
  /** Whether the schema exists (and this connection can see it). */
  exists: boolean;
  /** The store's tables not found in the schema. */
  missingTables: string[];
  /** Why a no-op write to the entries table failed, or `null` when it went through. */
  writeError: string | null;
}

/** Options for {@link LucidTelescopeStore} (and the `storage.lucid` factory). */
export interface LucidStoreOptions {
  /** Table name. Defaults to `telescope_entries`. */
  tableName?: string;
  /**
   * Hard cap on retained entries enforced on each {@link LucidTelescopeStore.prune}
   * by `keepLast`-style trimming when set. The store never auto-evicts on `record`
   * (that would add a query per write); prune on a schedule instead. Default unset.
   */
  maxEntries?: number;
  /**
   * Run {@link createTableStatements} on first use so the table exists without a
   * migration. Convenient for tests/scripts; production should run the migration.
   * Default `false`.
   */
  autoCreateTable?: boolean;
  /**
   * Database schema the tables live in (a Postgres schema, a MySQL database), e.g.
   * `'telescope'` for `"telescope"."telescope_entries"`. Every statement names it, so
   * the connection's own default schema is never used. With `autoCreateTable` the
   * schema is created when missing. Not supported on SQLite (boot fails). Default:
   * unset, the connection's current schema.
   */
  schema?: string;
  /**
   * Only read: the store never creates its tables, never seeds its sequence (no
   * `MAX(sequence)` read at first use) and refuses `record`, `prune` and `clear`. For a
   * console reading another app's entries. Default `false`.
   */
  readOnly?: boolean;
}

/** Why a write was refused by a read-only store. */
export const READ_ONLY_STORE_ERROR = 'This telescope store is read-only.';

/** Rows per multi-row INSERT. Ten columns each keeps a statement at 900 bound values,
 *  under the smallest limit of any dialect Lucid drives (999 on older SQLite builds). */
const INSERT_BATCH_ROWS = 90;
/** Serialized bytes per INSERT, so a batch of large entries stays far below MySQL's
 *  default `max_allowed_packet`. A single entry over it is still written, alone. */
const INSERT_BATCH_BYTES = 4 * 1024 * 1024;
/** Entries waiting to be written. Past this, new entries are dropped and counted
 *  rather than queued: a database that stopped keeping up must not grow the heap. */
const MAX_PENDING_WRITES = 10_000;
/** Rows deleted per statement while pruning. */
const PRUNE_BATCH_ROWS = 5_000;
/** Rows read per page while counting tags. */
const TAG_SCAN_PAGE_ROWS = 5_000;
/** Every column but `content`, for reads that set {@link EntryQuery.omitContent}. */
const COLUMNS_WITHOUT_CONTENT = [
  'id',
  'type',
  'family_hash',
  'tags',
  'sequence',
  'duration_ms',
  'origin',
  'trace_id',
  'created_at',
];

/** One entry waiting in {@link LucidTelescopeStore}'s write buffer. */
interface PendingWrite {
  row: TelescopeColumns;
  bytes: number;
  /** The entry came with an explicit id, so a duplicate-key failure means it is already stored. */
  idempotent: boolean;
  resolve: (persisted?: Entry) => void;
  reject: (error: unknown) => void;
}

/** A row's position in newest-first order. */
interface RowPosition {
  createdAt: number;
  sequence: number;
}

/**
 * A persistent, SQL-backed {@link TelescopeStore} on AdonisJS Lucid. Uses Lucid's
 * **async** query builder directly, so it works on every dialect Lucid supports
 * (sqlite / Postgres / MySQL) — no synchronous driver handle, no dialect lock-in.
 *
 * `content` and `tags` are stored as JSON text and round-tripped on read;
 * `created_at` is epoch-ms so ordering and age-pruning are integer comparisons.
 * `sequence` is seeded from `MAX(sequence)` on first use so it keeps climbing
 * across process restarts.
 *
 * Writes are buffered: every entry recorded during one tick of the event loop goes
 * out in one multi-row INSERT (split to stay under each dialect's bind limit), one
 * statement at a time, so the store never holds more than one pooled connection
 * for writing and a burst of watcher events costs a handful of round trips instead
 * of one each. `record()` still resolves once its entry is persisted.
 *
 * Every query the store runs is marked as telescope's own work (see
 * `self_scope.ts`), so the query watcher never records them.
 *
 * Usually you don't construct this directly: `config/telescope.ts` selects it via
 * `storage.lucid({ ... })` and the provider builds it for you, lazily importing
 * `@adonisjs/lucid` only when the `lucid` driver is the active one.
 */
export class LucidTelescopeStore implements TelescopeStore {
  /** {@link countByBucket}, {@link listSlowest}, {@link countTraceRepeats} and {@link listDurations} filter by `tagGroups`. */
  readonly honorsTagGroups = true;
  private readonly tableName: string;
  /** The configured `schema`, or `undefined` for the connection's current one. */
  readonly schema: string | undefined;
  /** {@link tableName} as the query builder takes it (`schema.table` when a schema is set). */
  private readonly table: string;
  /** The marker table, likewise qualified. */
  private readonly metaTable: string;
  private readonly maxEntries: number | null;
  private readonly autoCreateTable: boolean;
  /** Only read (see {@link LucidStoreOptions.readOnly}). */
  readonly readOnly: boolean;
  /** Lazily-resolved init (table creation + sequence seed), run once — re-run after a failure. */
  private ready: Promise<void> | null = null;
  /** Whether the current {@link ready} attempt has resolved, so callers can skip the `await`. */
  private initialized = false;
  /** When the current {@link ready} attempt failed (epoch ms), or null while it has not. */
  private initFailedAt: number | null = null;
  private sequence = 0;
  private pending: PendingWrite[] = [];
  /** The running drain, while one is scheduled or writing. */
  private draining: Promise<void> | null = null;
  private dropped = 0;
  private warnedDrop = false;

  private readonly db: LucidDatabaseLike;

  constructor(db: LucidClientLike, options: LucidStoreOptions = {}) {
    this.db = db as LucidDatabaseLike;
    this.tableName = options.tableName ?? DEFAULT_TABLE_NAME;
    this.schema = validateSchema(options.schema, dialectOf(this.db), 'storage.lucid()');
    this.table = qualifiedName(this.tableName, this.schema);
    this.metaTable = qualifiedName(SCHEMA_META_TABLE_NAME, this.schema);
    this.maxEntries =
      options.maxEntries !== undefined && options.maxEntries > 0 ? options.maxEntries : null;
    this.readOnly = options.readOnly ?? false;
    this.autoCreateTable = !this.readOnly && (options.autoCreateTable ?? false);
  }

  /**
   * The same table on the same connection, only read: no DDL, no sequence seed, every write
   * refused. What a console reading another app's entries builds from that app's store.
   */
  readOnlyView(): LucidTelescopeStore {
    if (this.readOnly) return this;
    return new LucidTelescopeStore(this.db, {
      tableName: this.tableName,
      ...(this.schema !== undefined ? { schema: this.schema } : {}),
      readOnly: true,
    });
  }

  /**
   * The connection, schema and table-creation setting this store runs on, so telescope's other
   * tables (the fleet's instances) live next to the entries.
   */
  connectionInfo(): {
    db: LucidDatabaseLike;
    schema: string | undefined;
    autoCreateTable: boolean;
  } {
    return { db: this.db, schema: this.schema, autoCreateTable: this.autoCreateTable };
  }

  async record<TContent>(input: RecordInput<TContent>): Promise<Entry<TContent>> {
    if (this.readOnly) throw new Error(READ_ONLY_STORE_ERROR);
    if (!this.initialized) await this.init();
    const traceId = input.traceId !== undefined ? input.traceId : currentTraceId();
    const origin: BatchOrigin = resolveOrigin(input.origin);
    const entry: Entry<TContent> = {
      id: input.id !== undefined ? resolveEntryId(input.id) : randomUUID(),
      type: input.type,
      familyHash: input.familyHash ?? null,
      content: input.content,
      tags: input.tags ?? [],
      sequence: this.sequence++,
      // Coerce to an integer: `duration_ms` is an INTEGER column, and watchers that measure with
      // `performance.now()` (redis / http-client / query / …) produce fractional milliseconds that
      // Postgres rejects outright ("invalid input syntax for type integer: 6.38…"). Round here — the
      // one sink to the column — so every watcher is safe without each having to remember to floor.
      durationMs: input.durationMs != null ? Math.round(input.durationMs) : null,
      origin,
      traceId,
      createdAt: input.createdAt !== undefined ? resolveCreatedAt(input.createdAt) : new Date(),
    };

    if (this.pending.length >= MAX_PENDING_WRITES) {
      this.dropped += 1;
      if (!this.warnedDrop) {
        this.warnedDrop = true;
        console.warn(
          `@adonis-agora/telescope: ${MAX_PENDING_WRITES} entries are waiting to be written to ` +
            `"${this.table}"; new entries are dropped until the database catches up.`,
        );
      }
      return entry;
    }

    // Serialize only after the drop check: an entry shed under overload never needs
    // its content JSON-stringified.
    const row: TelescopeColumns = {
      id: entry.id,
      type: entry.type,
      family_hash: entry.familyHash,
      content: safeJson(entry.content),
      tags: JSON.stringify(entry.tags),
      sequence: entry.sequence,
      duration_ms: entry.durationMs,
      origin: entry.origin,
      trace_id: entry.traceId,
      created_at: entry.createdAt.getTime(),
    };

    try {
      const persisted = await new Promise<Entry | undefined>((resolve, reject) => {
        this.pending.push({
          row,
          bytes: row.content.length + row.tags.length,
          idempotent: input.id !== undefined,
          resolve,
          reject,
        });
        this.scheduleDrain();
      });
      return (persisted as Entry<TContent> | undefined) ?? entry;
    } catch (error) {
      // A given id already stored: the same entry again (a retried send), stored once.
      if (input.id !== undefined && isDuplicateKey(error)) {
        return ((await this.get(entry.id)) as Entry<TContent> | null) ?? entry;
      }
      throw error;
    }
  }

  /** Entries dropped because the write buffer was full. */
  get droppedCount(): number {
    return this.dropped;
  }

  /** Resolves once every entry recorded so far has been written (or has failed). */
  async flush(): Promise<void> {
    while (this.draining !== null) await this.draining;
  }

  get(id: string): Promise<Entry | null> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      const row = await this.db.from(this.table).where('id', id).first();
      return row ? hydrate(row as unknown as TelescopeColumns) : null;
    });
  }

  /**
   * The stored entries for these ids — see {@link TelescopeStore.getMany}. Chunked so a large
   * list stays under every dialect's bind limit; unknown ids are simply absent from the result.
   */
  getMany(ids: string[]): Promise<Entry[]> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      if (ids.length === 0) return [];
      const unique = [...new Set(ids)];
      const entries: Entry[] = [];
      for (let i = 0; i < unique.length; i += GET_MANY_CHUNK) {
        const rows = await this.db
          .from(this.table)
          .whereIn('id', unique.slice(i, i + GET_MANY_CHUNK))
          .select('*');
        for (const row of rows) entries.push(hydrate(row as unknown as TelescopeColumns));
      }
      return entries;
    });
  }

  list(query: EntryQuery = {}): Promise<Entry[]> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      let builder = this.db.from(this.table);
      if (query.type !== undefined) builder = builder.where('type', query.type);
      if (query.familyHash !== undefined) builder = builder.where('family_hash', query.familyHash);
      if (query.traceId !== undefined) builder = builder.where('trace_id', query.traceId);
      if (query.traceIds !== undefined) {
        // An empty list means "no traces", not "no filter" — whereIn([]) already yields
        // zero rows, but being explicit keeps a caller's empty page from becoming a scan.
        if (query.traceIds.length === 0) return [];
        builder = builder.whereIn('trace_id', query.traceIds);
      }
      if (query.before !== undefined)
        builder = builder.where('created_at', '<', query.before.getTime());
      if (query.after !== undefined)
        builder = builder.where('created_at', '>', query.after.getTime());
      if (query.tag !== undefined) {
        // A tag is one element of the JSON array text, e.g. `["lib:billing",...]`.
        // Match the quoted token so `lib:bill` never matches `lib:billing`.
        builder = builder.whereRaw(`?? LIKE ? ESCAPE '!'`, [
          'tags',
          `%${likeEscape(JSON.stringify(query.tag))}%`,
        ]);
      }
      if (query.anyTags !== undefined) {
        // At least one of these tags: an OR of the same quoted-token match as `tag`.
        if (query.anyTags.length === 0) return [];
        const clauses = query.anyTags.map(() => `?? LIKE ? ESCAPE '!'`).join(' OR ');
        const bindings = query.anyTags.flatMap((tag) => [
          'tags',
          `%${likeEscape(JSON.stringify(tag))}%`,
        ]);
        builder = builder.whereRaw(`(${clauses})`, bindings);
      }
      if (query.search !== undefined) {
        const needle = `%${likeEscape(query.search.toLowerCase())}%`;
        builder = builder.whereRaw(`(LOWER(??) LIKE ? ESCAPE '!' OR LOWER(??) LIKE ? ESCAPE '!')`, [
          'content',
          needle,
          'tags',
          needle,
        ]);
      }
      // Newest-first: created_at desc, sequence desc as a deterministic tiebreaker.
      builder = builder.orderBy('created_at', 'desc').orderBy('sequence', 'desc');
      // `{ page, size }` in, `LIMIT/OFFSET` out: the 1-based page becomes `(page - 1) * size`.
      if (query.size !== undefined && query.size > 0) {
        const size = Math.floor(query.size);
        const page = Math.max(1, Math.floor(query.page ?? 1));
        builder = builder.limit(size);
        if (page > 1) builder = builder.offset((page - 1) * size);
      }

      if (query.omitContent === true) {
        const rows = await builder.select(...COLUMNS_WITHOUT_CONTENT);
        return rows.map((r) => hydrate(r as unknown as TelescopeColumns));
      }
      const fields = this.contentFieldColumns(query.contentFields);
      if (fields === null) {
        const rows = await builder.select('*');
        return rows.map((r) => hydrate(r as unknown as TelescopeColumns));
      }
      const rows = await builder.select(...COLUMNS_WITHOUT_CONTENT, ...fields.map((f) => f.column));
      return rows.map((r) => {
        const entry = hydrate(r as unknown as TelescopeColumns);
        const content: Record<string, unknown> = {};
        for (const { field, alias } of fields) {
          const text = r[alias];
          // Absent field: SQL NULL. A JSON `null` comes back as the text `null`.
          if (text !== null && text !== undefined) content[field] = parseJson(String(text));
        }
        entry.content = content;
        return entry;
      });
    });
  }

  /**
   * One raw select column per requested content field, extracting the field's JSON text
   * in this dialect, or `null` when the hint cannot be served here (no raw builder, an
   * unsupported dialect, a field name that is not a plain identifier): the caller then
   * reads the whole content.
   */
  private contentFieldColumns(
    fields: string[] | undefined,
  ): Array<{ field: string; alias: string; column: unknown }> | null {
    if (fields === undefined || fields.length === 0 || typeof this.db.raw !== 'function') {
      return null;
    }
    if (!fields.every((field) => CONTENT_FIELD.test(field))) return null;
    const dialect = dialectOf(this.db);
    const extract = jsonFieldSql(dialect);
    if (extract === null) return null;
    const raw = this.db.raw.bind(this.db);
    return fields.map((field, index) => {
      const alias = `content_field_${index}`;
      return { field, alias, column: raw(`${extract.sql} AS ${alias}`, extract.bindings(field)) };
    });
  }

  /**
   * The compact facts Pulse's request cards read — see {@link TelescopeStore.listRequestFacts}.
   * Reads only `family_hash`, `duration_ms`, `tags` and the three content fields (`method`,
   * `url`, `status`), newest first, and derives the route/user label here so the full row is
   * never hydrated. Falls back to parsing `content` when this client cannot extract JSON fields.
   */
  listRequestFacts(query: RequestPulseQuery): Promise<RequestPulseFact[]> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      const limit = Math.max(0, Math.floor(query.limit));
      if (limit === 0) return [];
      let builder = this.db
        .from(this.table)
        .where('type', EntryType.Request)
        .where('created_at', '>', query.after.getTime())
        .where('created_at', '<=', query.before.getTime());
      const scoped = withTagGroups(builder, query.tagGroups);
      if (scoped === null) return [];
      builder = scoped;

      const rawMethod = this.db.raw;
      const extraction = jsonFieldsSql(dialectOf(this.db), REQUEST_FACT_FIELDS);
      if (extraction === null || typeof rawMethod !== 'function') {
        const rows = (await builder
          .orderBy('created_at', 'desc')
          .orderBy('sequence', 'desc')
          .limit(limit)
          .select('family_hash', 'duration_ms', 'tags', 'content')) as unknown as Array<{
          family_hash: string | null;
          duration_ms: unknown;
          tags: string;
          content: string;
        }>;
        return rows.map((row) => {
          const content = parseJson(row.content);
          const record =
            typeof content === 'object' && content !== null
              ? (content as Record<string, unknown>)
              : null;
          return requestPulseFactOf(
            row.family_hash,
            durationMsOf(row.duration_ms),
            row.tags,
            record?.method,
            record?.url,
            record?.status,
          );
        });
      }

      const raw = rawMethod.bind(this.db);
      const rows = (await builder
        .orderBy('created_at', 'desc')
        .orderBy('sequence', 'desc')
        .limit(limit)
        .select(
          'family_hash',
          'duration_ms',
          'tags',
          raw(`${extraction.sql} AS request_facts`, extraction.bindings),
        )) as unknown as Array<{
        family_hash: string | null;
        duration_ms: unknown;
        tags: string;
        request_facts: string | null | undefined;
      }>;
      return rows.map((row) => {
        const parsed =
          row.request_facts === null || row.request_facts === undefined
            ? null
            : parseJson(String(row.request_facts));
        const values = Array.isArray(parsed) ? parsed : [];
        return requestPulseFactOf(
          row.family_hash ?? null,
          durationMsOf(row.duration_ms),
          row.tags,
          values[0],
          values[1],
          values[2],
        );
      });
    });
  }

  /**
   * The slowest entries of a window — see {@link TelescopeStore.listSlowest}. Ordered in
   * SQL, so one page of rows leaves the database whatever the window holds.
   */
  listSlowest(query: SlowestQuery): Promise<Entry[]> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      const limit = Math.max(0, Math.floor(query.limit));
      if (limit === 0) return [];
      let builder = this.db
        .from(this.table)
        .where('created_at', '>', query.after.getTime())
        .where('created_at', '<=', query.before.getTime())
        .whereNotNull('duration_ms');
      const scoped = withTagGroups(builder, query.tagGroups);
      if (scoped === null) return [];
      builder = scoped;
      const rows = await builder
        .orderBy('duration_ms', 'desc')
        .orderBy('id', 'asc')
        .limit(limit)
        .select(...COLUMNS_WITHOUT_CONTENT);
      return rows.map((r) => hydrate(r as unknown as TelescopeColumns));
    });
  }

  /**
   * The family and duration of the timed entries of one type in a window — see
   * {@link TelescopeStore.listDurations}. Only `type`, `created_at`, `family_hash` and
   * `duration_ms` are read, all of them in the covering `(type, created_at) INCLUDE
   * (family_hash, duration_ms)` index on Postgres, so the table is not visited (unless a tag
   * scope is asked for).
   */
  listDurations(query: DurationQuery): Promise<DurationRow[]> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      const limit = Math.max(0, Math.floor(query.limit));
      const prefixes = query.familyPrefixes;
      if (limit === 0 || (prefixes !== undefined && prefixes.length === 0)) return [];
      let builder = this.db
        .from(this.table)
        .where('type', query.type)
        .where('created_at', '>', query.after.getTime())
        .where('created_at', '<=', query.before.getTime())
        .whereNotNull('family_hash')
        .whereNotNull('duration_ms');
      if (prefixes !== undefined) {
        const clauses = prefixes.map(() => `?? LIKE ? ESCAPE '!'`).join(' OR ');
        const bindings = prefixes.flatMap((prefix) => ['family_hash', `${likeEscape(prefix)}%`]);
        builder = builder.whereRaw(`(${clauses})`, bindings);
      }
      const scoped = withTagGroups(builder, query.tagGroups);
      if (scoped === null) return [];
      const rows = (await scoped
        .orderBy('created_at', 'desc')
        .limit(limit)
        .select('family_hash', 'duration_ms')) as unknown as Array<{
        family_hash: string;
        duration_ms: unknown;
      }>;
      return rows.map((row) => ({
        familyHash: row.family_hash,
        durationMs: toInt(row.duration_ms),
      }));
    });
  }

  /**
   * Per `(trace, family)` counts of one entry type in a window — see
   * {@link TelescopeStore.countTraceRepeats}. Grouped (and filtered by `HAVING`) in SQL,
   * so only the pairs that repeat leave the database.
   */
  countTraceRepeats(query: TraceRepeatQuery): Promise<TraceRepeatRow[]> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      const minCount = Math.max(1, Math.floor(query.minCount));
      let builder = this.db
        .from(this.table)
        .where('type', query.type)
        .where('created_at', '>', query.after.getTime())
        .where('created_at', '<=', query.before.getTime())
        .whereNotNull('trace_id')
        .whereNotNull('family_hash');
      const scoped = withTagGroups(builder, query.tagGroups);
      if (scoped === null) return [];
      builder = scoped;
      // The GROUP BY columns are selected through MAX() (see countByBucket for why).
      builder = builder
        .groupBy('trace_id', 'family_hash')
        .max('trace_id as trace_key')
        .max('family_hash as family_key')
        .max('created_at as last_at');
      const summed = typeof builder.sum === 'function';
      if (summed) builder = builder.sum!('duration_ms as total_duration');
      const having = typeof builder.havingRaw === 'function';
      if (having) builder = builder.havingRaw!('COUNT(*) >= ?', [minCount]);
      const rows = (await builder.count('*', 'total')) as unknown as Array<{
        trace_key: string;
        family_key: string;
        last_at: unknown;
        total_duration?: unknown;
        total: unknown;
      }>;
      const repeats: TraceRepeatRow[] = [];
      for (const row of rows) {
        const count = toInt(row.total);
        if (count < minCount) continue;
        repeats.push({
          traceId: row.trace_key,
          familyHash: row.family_key,
          count,
          totalDurationMs: summed ? toNumber(row.total_duration) : 0,
          lastAt: toInt(row.last_at),
        });
      }
      if (!summed && repeats.length > 0) await this.sumRepeatDurations(query, repeats);
      return repeats;
    });
  }

  /** Durations for {@link countTraceRepeats} on a builder without `sum()`. */
  private async sumRepeatDurations(query: TraceRepeatQuery, repeats: TraceRepeatRow[]) {
    const byKey = new Map(repeats.map((r) => [`${r.traceId}\u0000${r.familyHash}`, r]));
    const traceIds = [...new Set(repeats.map((r) => r.traceId))];
    for (let i = 0; i < traceIds.length; i += TRACE_ID_CHUNK) {
      let builder = this.db
        .from(this.table)
        .where('type', query.type)
        .where('created_at', '>', query.after.getTime())
        .where('created_at', '<=', query.before.getTime())
        .whereIn('trace_id', traceIds.slice(i, i + TRACE_ID_CHUNK));
      const scoped = withTagGroups(builder, query.tagGroups);
      if (scoped === null) return;
      builder = scoped;
      const rows = (await builder.select('trace_id', 'family_hash', 'duration_ms')) as Array<{
        trace_id: string;
        family_hash: string | null;
        duration_ms: unknown;
      }>;
      for (const row of rows) {
        const repeat = byKey.get(`${row.trace_id}\u0000${row.family_hash}`);
        if (repeat !== undefined && row.duration_ms !== null && row.duration_ms !== undefined) {
          repeat.totalDurationMs += toNumber(row.duration_ms);
        }
      }
    }
  }

  /**
   * The page of distinct trace ids, most-recently-seen first — the SQL fast path
   * described on {@link TelescopeStore.listTraceIds}.
   *
   * `GROUP BY trace_id` with `MAX(created_at)` lets the database do the grouping and
   * the paging, so the traces screen reads ~`size` rows instead of every entry in
   * the window. Entries with a NULL `trace_id` are excluded: they belong to no trace
   * and would collapse into one meaningless bucket.
   */
  listTraceIds(query: TraceIdQuery): Promise<TraceIdRow[]> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      let builder = this.db.from(this.table);
      if (query.before !== undefined)
        builder = builder.where('created_at', '<', query.before.getTime());
      if (query.after !== undefined)
        builder = builder.where('created_at', '>', query.after.getTime());

      // `select()` resolves the query, so it goes LAST — every chainable clause
      // (including the MAX aggregate) has to be applied before it.
      const rows = await builder
        .whereNotNull('trace_id')
        .groupBy('trace_id')
        .max('created_at as last_at')
        .orderBy('last_at', 'desc')
        .limit(query.size)
        .offset(
          (Math.max(1, Math.floor(query.page ?? 1)) - 1) * Math.max(0, Math.floor(query.size)),
        )
        .select('trace_id');

      return (rows as unknown as Array<{ trace_id: string; last_at: unknown }>).map((row) => ({
        traceId: row.trace_id,
        lastAt: new Date(toInt(row.last_at)),
      }));
    });
  }

  /**
   * The next page of traces, most recently active first — see {@link TelescopeStore.pageTraceIds}.
   *
   * Walks the entries newest-first on the `created_at` index (from the cursor down), reading only
   * `id`, `trace_id` and `created_at`, in batches that grow until `size` traces are known. The first
   * time a trace shows up in that walk is its newest entry, so no `GROUP BY` over the window is
   * needed. Past a cursor, the candidates are checked once against the `trace_id` index for an
   * entry newer than the cursor: such a trace sorts before the cursor (it was on an earlier page,
   * or it became active again) and is left out.
   */
  pageTraceIds(query: TracePageQuery): Promise<TraceIdRow[]> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      const size = Math.max(0, Math.floor(query.size));
      if (size === 0) return [];
      if (query.tagGroups?.some((group) => group.length === 0)) return [];
      const cursor = query.cursor;
      const cursorAt = cursor?.lastAt.getTime();

      /** Each trace's newest entry, in the order the walk met them. */
      const seen = new Map<string, number>();
      /** Traces kept for the page (not newer than the cursor). */
      const kept: TraceIdRow[] = [];
      let last: { at: number; id: string } | null = null;
      let batch = Math.min(TRACE_WALK_MAX_BATCH, Math.max(TRACE_WALK_MIN_BATCH, size * 30));

      for (;;) {
        let builder = this.db.from(this.table).whereNotNull('trace_id');
        if (last !== null) {
          // Keyset continuation on (created_at, id): rows of the boundary millisecond the
          // previous batch did not reach are read, none twice.
          const { at, id } = last;
          builder = builder
            .where('created_at', '<=', at)
            .whereRaw('(?? < ? OR ?? < ?)', ['created_at', at, 'id', id]);
        } else if (cursorAt !== undefined) {
          builder = builder.where('created_at', '<=', cursorAt);
        }
        const scoped = withTagGroups(builder, query.tagGroups);
        if (scoped === null) return [];
        const rows = (await scoped
          .orderBy('created_at', 'desc')
          .orderBy('id', 'desc')
          .limit(batch)
          .select('id', 'trace_id', 'created_at')) as unknown as Array<{
          id: string;
          trace_id: string;
          created_at: unknown;
        }>;

        const fresh: TraceIdRow[] = [];
        for (const row of rows) {
          if (seen.has(row.trace_id)) continue;
          const at = toInt(row.created_at);
          seen.set(row.trace_id, at);
          // A trace whose newest entry sits on the cursor's millisecond comes after the cursor
          // only when its id is smaller.
          if (cursor !== undefined && at === cursorAt && !(row.trace_id < cursor.traceId)) {
            continue;
          }
          fresh.push({ traceId: row.trace_id, lastAt: new Date(at) });
        }
        kept.push(...(await this.withoutNewerThan(fresh, cursorAt, query.tagGroups)));

        const tail = rows[rows.length - 1];
        const exhausted = rows.length < batch || tail === undefined;
        if (tail !== undefined) last = { at: toInt(tail.created_at), id: tail.id };
        kept.sort(compareTraceRows);
        // Every trace the walk has not met yet is no newer than `last.at`: once the size-th kept
        // trace is strictly newer, nothing unseen can sort before it.
        const boundary = kept[size - 1];
        if (
          exhausted ||
          (boundary !== undefined && last !== null && boundary.lastAt.getTime() > last.at)
        ) {
          return kept.slice(0, size);
        }
        batch = Math.min(TRACE_WALK_MAX_BATCH, batch * 2);
      }
    });
  }

  /**
   * `rows` minus the traces with an entry newer than `cursorAt` (in the tag groups): those sort
   * before the cursor. Reads the newest entry of each candidate on the `trace_id` index, with no
   * `created_at` bound, so the cost follows the page and not how deep the cursor is. Nothing to
   * check when there is no cursor.
   */
  private async withoutNewerThan(
    rows: TraceIdRow[],
    cursorAt: number | undefined,
    tagGroups: TagGroups | undefined,
  ): Promise<TraceIdRow[]> {
    if (cursorAt === undefined || rows.length === 0) return rows;
    const newer = new Set<string>();
    for (let i = 0; i < rows.length; i += TRACE_ID_CHUNK) {
      const ids = rows.slice(i, i + TRACE_ID_CHUNK).map((row) => row.traceId);
      const scoped = withTagGroups(this.db.from(this.table).whereIn('trace_id', ids), tagGroups);
      if (scoped === null) return [];
      const found = (await scoped
        .groupBy('trace_id')
        .max('created_at as last_at')
        .select('trace_id')) as unknown as Array<{ trace_id: string; last_at: unknown }>;
      for (const row of found) if (toInt(row.last_at) > cursorAt) newer.add(row.trace_id);
    }
    return newer.size === 0 ? rows : rows.filter((row) => !newer.has(row.traceId));
  }

  /**
   * Per-bucket, per-type counts for the throughput chart, grouped in SQL so one row
   * per `(bucket, type)` leaves the database instead of one per entry.
   *
   * The bucket is `(created_at - start) - ((created_at - start) % bucketMs)`: integer
   * arithmetic every dialect evaluates the same way, where `/` would be integer
   * division on some and decimal on MySQL. Each group reports its newest
   * `created_at`, and the bucket index is computed from that in JS. A builder
   * without `groupByRaw` gets the per-row projection, bucketed here.
   */
  countByBucket(query: BucketCountQuery): Promise<BucketCountRow[]> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      const startMs = query.after.getTime();
      const bucketMs = Math.max(1, Math.floor(query.bucketMs));

      let builder = this.db
        .from(this.table)
        .where('created_at', '>', startMs)
        .where('created_at', '<=', query.before.getTime());
      if (query.type !== undefined) builder = builder.where('type', query.type);
      const scoped = withTagGroups(builder, query.tagGroups);
      if (scoped === null) return [];
      builder = scoped;

      const tally = new Map<string, BucketCountRow>();
      const add = (createdAt: unknown, type: string, count: number) => {
        const index = Math.floor((toInt(createdAt) - startMs) / bucketMs);
        const key = `${index}\u0000${type}`;
        const seen = tally.get(key);
        if (seen === undefined) tally.set(key, { index, type, count });
        else seen.count += count;
      };

      if (typeof builder.groupByRaw === 'function') {
        // `type` is a GROUP BY column; MAX() is how this builder surface selects it
        // next to the aggregates. Aliased apart from the column so MySQL, which
        // resolves GROUP BY names to select aliases first, still groups by the column.
        const rows = (await builder
          .groupByRaw('(?? - ?) - ((?? - ?) % ?)', [
            'created_at',
            startMs,
            'created_at',
            startMs,
            bucketMs,
          ])
          .groupBy('type')
          .max('type as entry_type')
          .max('created_at as last_at')
          .count('*', 'total')) as unknown as Array<{
          entry_type: string;
          last_at: unknown;
          total: unknown;
        }>;
        for (const row of rows) add(row.last_at, row.entry_type, toInt(row.total));
      } else {
        const rows = (await builder.select('created_at', 'type')) as unknown as Array<{
          created_at: unknown;
          type: string;
        }>;
        for (const row of rows) add(row.created_at, row.type, 1);
      }
      return [...tally.values()];
    });
  }

  /**
   * The busiest families, counted by `GROUP BY family_hash` — see
   * {@link TelescopeStore.countFamilies}.
   */
  countFamilies(query: FamilyCountQuery): Promise<KeyCountRow[]> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      const limit = Math.max(0, Math.floor(query.limit));
      if (limit === 0) return [];
      let builder = this.db
        .from(this.table)
        .whereNotNull('family_hash')
        .where('family_hash', '<>', '');
      if (query.type !== undefined) builder = builder.where('type', query.type);
      // `family_hash` is the GROUP BY column; MAX() selects it next to the aggregates
      // (see countByBucket for the alias).
      const rows = (await builder
        .groupBy('family_hash')
        .max('family_hash as family_key')
        .max('created_at as last_at')
        .max('sequence as last_sequence')
        .orderBy('total', 'desc')
        .orderBy('last_at', 'desc')
        .orderBy('last_sequence', 'desc')
        .limit(limit)
        .count('*', 'total')) as unknown as Array<{ family_key: string; total: unknown }>;
      return rows.map((row) => ({ key: row.family_key, count: toInt(row.total) }));
    });
  }

  /**
   * The most common tags — see {@link TelescopeStore.countTags}. Tags are JSON text,
   * so they are counted here, reading only the `tags` column a page at a time in
   * primary-key order.
   */
  countTags(query: TagCountQuery): Promise<KeyCountRow[]> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      const limit = Math.max(0, Math.floor(query.limit));
      if (limit === 0) return [];
      const tally = new Map<string, { count: number; newest: RowPosition }>();
      let afterId: string | null = null;
      for (;;) {
        let builder = this.db.from(this.table);
        if (afterId !== null) builder = builder.where('id', '>', afterId);
        const rows = (await builder
          .orderBy('id', 'asc')
          .limit(TAG_SCAN_PAGE_ROWS)
          .select('id', 'tags', 'created_at', 'sequence')) as unknown as Array<{
          id: unknown;
          tags: string;
          created_at: unknown;
          sequence: unknown;
        }>;
        for (const row of rows) {
          const position = { createdAt: toInt(row.created_at), sequence: toInt(row.sequence) };
          for (const tag of parseTags(row.tags)) {
            if (query.prefix !== undefined && !tag.startsWith(query.prefix)) continue;
            const seen = tally.get(tag);
            if (seen === undefined) {
              tally.set(tag, { count: 1, newest: position });
            } else {
              seen.count += 1;
              if (isNewer(position, seen.newest)) seen.newest = position;
            }
          }
        }
        if (rows.length < TAG_SCAN_PAGE_ROWS) break;
        afterId = String(rows[rows.length - 1]!.id);
      }
      return [...tally.entries()]
        .sort(([, a], [, b]) => b.count - a.count || (isNewer(a.newest, b.newest) ? -1 : 1))
        .slice(0, limit)
        .map(([key, { count }]) => ({ key, count }));
    });
  }

  count(): Promise<number> {
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      const rows = await this.db.from(this.table).count('*', 'total');
      return toInt(rows[0]?.total);
    });
  }

  /**
   * Deletes oldest-first, {@link PRUNE_BATCH_ROWS} rows per statement, each batch
   * addressed by its newest row's position rather than by id: a backlog of any size
   * is pruned in bounded statements that never approach a bind limit.
   */
  prune(olderThan: Date, keepLast?: number): Promise<number> {
    if (this.readOnly) return Promise.reject(new Error(READ_ONLY_STORE_ERROR));
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      const cutoff = olderThan.getTime();
      // With `keepLast`, the doomed rows end at the first one past the newest
      // `keepLast` of those older than the cutoff.
      let newestDoomed: RowPosition | null = null;
      if (keepLast !== undefined) {
        newestDoomed = await this.position(
          this.db
            .from(this.table)
            .where('created_at', '<', cutoff)
            .orderBy('created_at', 'desc')
            .orderBy('sequence', 'desc')
            .offset(Math.max(0, Math.floor(keepLast))),
        );
        if (newestDoomed === null) return 0;
      }
      const doomed = (): LucidQueryBuilderLike => {
        const builder = this.db.from(this.table);
        return newestDoomed === null
          ? builder.where('created_at', '<', cutoff)
          : atOrBefore(builder, newestDoomed);
      };

      let deleted = 0;
      for (;;) {
        const batchEdge = await this.position(
          doomed()
            .orderBy('created_at', 'asc')
            .orderBy('sequence', 'asc')
            .offset(PRUNE_BATCH_ROWS - 1),
        );
        if (batchEdge === null) return deleted + toInt(await doomed().delete());
        deleted += toInt(await atOrBefore(doomed(), batchEdge).delete());
      }
    });
  }

  clear(): Promise<void> {
    if (this.readOnly) return Promise.reject(new Error(READ_ONLY_STORE_ERROR));
    return runAsTelescopeWork(async () => {
      if (!this.initialized) await this.init();
      await this.flush();
      await this.db.from(this.table).whereRaw('1 = 1').delete();
    });
  }

  /**
   * Where the configured {@link schema} stands, for `agora:doctor`: whether it exists, which
   * of the store's tables are missing from it, and whether this connection may write to the
   * entries table (an `INSERT … SELECT … WHERE 1 = 0` and a `DELETE … WHERE 1 = 0`, which
   * change nothing but need the privileges). `null` without a schema.
   */
  inspectSchema(): Promise<SchemaInspection | null> {
    const schema = this.schema;
    if (schema === undefined) return Promise.resolve(null);
    return runAsTelescopeWork(async () => {
      if (!(await schemaExists(this.db, schema))) {
        return { schema, exists: false, missingTables: [], writeError: null };
      }
      const expected = this.autoCreateTable
        ? [this.tableName, SCHEMA_META_TABLE_NAME]
        : [this.tableName];
      const found = rowsOf(
        await this.db.rawQuery(
          `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = ? AND table_name IN (${expected.map(() => '?').join(', ')})`,
          [schema, ...expected],
        ),
      ).map((row) => String(row.name ?? row.NAME ?? row.TABLE_NAME));
      const missingTables = expected.filter((name) => !found.includes(name));
      let writeError: string | null = null;
      if (!missingTables.includes(this.tableName)) {
        const table = qualifiedSql(this.tableName, schema, dialectOf(this.db));
        try {
          await this.db.rawQuery(`INSERT INTO ${table} SELECT * FROM ${table} WHERE 1 = 0`);
          await this.db.rawQuery(`DELETE FROM ${table} WHERE 1 = 0`);
        } catch (error) {
          writeError = error instanceof Error ? error.message : String(error);
        }
      }
      return { schema, exists: true, missingTables, writeError };
    });
  }

  /** Cap enforcement helper for callers running a scheduled trim. */
  get capacity(): number | null {
    return this.maxEntries;
  }

  /** The first row of an ordered query, as a position. */
  private async position(builder: LucidQueryBuilderLike): Promise<RowPosition | null> {
    const rows = await builder.limit(1).select('created_at', 'sequence');
    const row = rows[0];
    return row === undefined
      ? null
      : { createdAt: toInt(row.created_at), sequence: toInt(row.sequence) };
  }

  /** Start a drain on the next tick unless one is already running. */
  private scheduleDrain(): void {
    if (this.draining !== null) return;
    this.draining = new Promise<void>((resolve) => {
      setImmediate(() => {
        void runAsTelescopeWork(() => this.drain()).finally(() => {
          this.draining = null;
          resolve();
          // A write can arrive between the drain emptying the buffer and this callback.
          if (this.pending.length > 0) this.scheduleDrain();
        });
      });
    });
  }

  /** Write the buffer out, batch by batch, until it is empty. */
  private async drain(): Promise<void> {
    while (this.pending.length > 0) {
      await this.writeBatch(this.takeBatch());
    }
    this.warnedDrop = false;
  }

  /** The oldest pending writes that fit one INSERT. */
  private takeBatch(): PendingWrite[] {
    let count = 0;
    let bytes = 0;
    for (const write of this.pending) {
      if (count === INSERT_BATCH_ROWS) break;
      if (count > 0 && bytes + write.bytes > INSERT_BATCH_BYTES) break;
      count += 1;
      bytes += write.bytes;
    }
    return this.pending.splice(0, count);
  }

  /**
   * One multi-row INSERT. When it fails, its rows are retried one at a time, so a
   * row the database rejects fails only its own `record()`.
   */
  private async writeBatch(batch: PendingWrite[]): Promise<void> {
    try {
      await this.db
        .table(this.table)
        .insert(batch.map((write) => write.row as unknown as Record<string, unknown>));
      for (const write of batch) write.resolve();
      return;
    } catch (error) {
      if (batch.length === 1) {
        batch[0]!.reject(error);
        return;
      }
      // A retried idempotent send can collide on any row of the batch, which makes the
      // whole multi-row INSERT fail. Resolve the already-stored rows in ONE select and
      // insert the rest in one statement instead of replaying every row one by one
      // (which cost two sequential queries per duplicate).
      if (isDuplicateKey(error)) {
        const stored = await this.resolveStoredIds(batch);
        if (stored !== null) {
          const remaining: PendingWrite[] = [];
          for (const write of batch) {
            const existing = write.idempotent ? stored.get(write.row.id) : undefined;
            if (existing !== undefined) write.resolve(existing);
            else remaining.push(write);
          }
          if (remaining.length === 0) return;
          try {
            await this.db
              .table(this.table)
              .insert(remaining.map((write) => write.row as unknown as Record<string, unknown>));
            for (const write of remaining) write.resolve();
            return;
          } catch {
            // Still failing (a race duplicate or a row the DB rejects): isolate per row.
          }
          for (const write of remaining) {
            try {
              await this.db
                .table(this.table)
                .insert(write.row as unknown as Record<string, unknown>);
              write.resolve();
            } catch (rowError) {
              write.reject(rowError);
            }
          }
          return;
        }
      }
    }
    for (const write of batch) {
      try {
        await this.db.table(this.table).insert(write.row as unknown as Record<string, unknown>);
        write.resolve();
      } catch (error) {
        write.reject(error);
      }
    }
  }

  /**
   * The already-stored entries for the idempotent rows of a failed batch, keyed by id;
   * `null` when the lookup itself failed (fall back to the per-row retry).
   */
  private async resolveStoredIds(batch: PendingWrite[]): Promise<Map<string, Entry> | null> {
    const ids = batch.filter((write) => write.idempotent).map((write) => write.row.id);
    if (ids.length === 0) return new Map();
    try {
      const rows = await this.db.from(this.table).whereIn('id', ids).select('*');
      const stored = new Map<string, Entry>();
      for (const row of rows) {
        const columns = row as unknown as TelescopeColumns;
        stored.set(columns.id, hydrate(columns));
      }
      return stored;
    } catch {
      return null;
    }
  }

  /**
   * Run table creation (optional) + sequence seeding once. A FAILED init is not cached
   * forever: after {@link INIT_RETRY_DELAY_MS} the next call tries again, so a transient
   * error at boot (database not reachable yet, a concurrent-DDL race with another
   * process) no longer leaves this store failing every entry for the life of the
   * process. Inside the delay, callers share the failed attempt instead of each
   * re-issuing the DDL.
   */
  private init(): Promise<void> {
    if (this.initialized) return Promise.resolve();
    if (
      this.ready !== null &&
      this.initFailedAt !== null &&
      Date.now() - this.initFailedAt >= INIT_RETRY_DELAY_MS
    ) {
      this.ready = null;
    }
    if (!this.ready) {
      this.initFailedAt = null;
      const attempt = runAsTelescopeWork(() => this.doInit());
      const ready = attempt.then(() => {
        this.initialized = true;
      });
      this.ready = ready;
      ready.catch(() => {
        if (this.ready === ready) this.initFailedAt = Date.now();
      });
    }
    return this.ready;
  }

  private async doInit(): Promise<void> {
    // A read-only store writes nothing, so it needs no sequence: and seeding one would read
    // `MAX(sequence)`, which no index answers (a scan of another app's whole table).
    if (this.readOnly) return;
    if (this.autoCreateTable) {
      await this.reconcileSchema();
    }
    // Seed the in-process counter from the persisted maximum so sequence keeps
    // climbing monotonically across restarts. `MAX(sequence)` needs no sort (the
    // previous `ORDER BY sequence DESC LIMIT 1` scanned and sorted the whole table).
    const dialect = dialectOf(this.db);
    const table = qualifiedSql(this.tableName, this.schema, dialect);
    const rows = rowsOf(
      await this.db.rawQuery(
        `SELECT MAX(${quoteIdentifier('sequence', dialect)}) AS max_sequence FROM ${table}`,
      ),
    );
    const raw = rows[0]?.max_sequence ?? rows[0]?.MAX_SEQUENCE;
    this.sequence = raw === null || raw === undefined ? 0 : toInt(raw) + 1;
  }

  /**
   * Fingerprint-gated table creation. Maintains the {@link SCHEMA_META_TABLE_NAME}
   * marker, compares the stored fingerprint against one computed in memory from
   * the DDL, and SKIPS re-issuing the (five-statement) CREATE TABLE + index DDL
   * when they match. Only an absent/mismatched fingerprint (fresh DB, column/index
   * change, or a {@link SCHEMA_REVISION} bump) runs the DDL, then re-caches.
   */
  private async reconcileSchema(): Promise<void> {
    // (1) Idempotent, introspection-free marker table (race-safe across processes).
    // (0) With a schema, it must exist before anything is created in it.
    const dialect = dialectOf(this.db);
    if (this.schema !== undefined) {
      await ensureSchema(this.db, this.schema, dialect, (stmt) => runIdempotentDdl(this.db, stmt));
    }
    await runIdempotentDdl(this.db, createSchemaMetaTableStatement(dialect, this.schema));
    // (2) Read the stored fingerprint + (3) compute the expected one in memory.
    const stored = await this.readStoredFingerprint();
    const expected = computeSchemaFingerprint(this.tableName, this.schema);
    // (4) Steady state: identical fingerprint ⇒ skip the entries-table DDL.
    if (stored === expected) return;
    // (5) Absent/mismatch ⇒ (re)create the table + indexes, then re-cache.
    await runTableStatements(this.db, this.tableName, this.schema);
    await this.writeStoredFingerprint(expected);
  }

  /** Reads this table's stored fingerprint, or null when the marker row is absent. */
  private async readStoredFingerprint(): Promise<string | null> {
    const row = await this.db.from(this.metaTable).where('id', this.tableName).first();
    return row && typeof row.fingerprint === 'string' ? row.fingerprint : null;
  }

  /** Upserts this table's marker row (delete + insert, portable across dialects). */
  private async writeStoredFingerprint(fingerprint: string): Promise<void> {
    await this.db.from(this.metaTable).where('id', this.tableName).delete();
    try {
      await this.db.table(this.metaTable).insert({
        id: this.tableName,
        fingerprint,
        applied_at: Date.now(),
      });
    } catch (error) {
      // Another process reconciled the same table concurrently and wrote its marker
      // between our delete and insert — the schema is in place either way.
      if (!isDuplicateKey(error)) throw error;
    }
  }
}

/** Options for {@link createTelescopeTable}. */
export interface CreateTableOptions {
  /** Table to create. Defaults to `telescope_entries`. */
  tableName?: string;
  /** Schema to create it in (created when missing). Default: the connection's current one. */
  schema?: string;
}

/**
 * Stand up the telescope entries table (and its indexes) through Lucid's async
 * query runner, idempotently (`CREATE TABLE IF NOT EXISTS`). Works on every Lucid
 * dialect. Handy for tests, scripts and quick-starts where running a full
 * migration is overkill.
 *
 * Production apps should prefer the bundled migration stub so the schema is
 * versioned and runs through `node ace migration:run`.
 */
export async function createTelescopeTable(
  db: LucidDatabaseLike,
  options: CreateTableOptions = {},
): Promise<void> {
  const dialect = dialectOf(db);
  const schema = validateSchema(options.schema, dialect, 'createTelescopeTable()');
  if (schema !== undefined) {
    await ensureSchema(db, schema, dialect, (stmt) => runIdempotentDdl(db, stmt));
  }
  await runTableStatements(db, options.tableName ?? DEFAULT_TABLE_NAME, schema);
}

/** Parse JSON text columns back into an {@link Entry}. */
function hydrate(row: TelescopeColumns): Entry {
  return {
    id: row.id,
    type: row.type,
    familyHash: row.family_hash ?? null,
    content: 'content' in row ? parseJson(row.content) : null,
    tags: parseTags(row.tags),
    sequence: toInt(row.sequence),
    durationMs:
      row.duration_ms === null || row.duration_ms === undefined ? null : toInt(row.duration_ms),
    origin: isBatchOrigin(row.origin) ? row.origin : 'manual',
    traceId: row.trace_id ?? null,
    createdAt: new Date(toInt(row.created_at)),
  };
}

/** Restrict `builder` to rows at or before `position` in oldest-first order. */
function atOrBefore(builder: LucidQueryBuilderLike, position: RowPosition): LucidQueryBuilderLike {
  return builder.whereRaw('(?? < ? OR (?? = ? AND ?? <= ?))', [
    'created_at',
    position.createdAt,
    'created_at',
    position.createdAt,
    'sequence',
    position.sequence,
  ]);
}

/** Whether `a` comes before `b` in newest-first order. */
function isNewer(a: RowPosition, b: RowPosition): boolean {
  return a.createdAt > b.createdAt || (a.createdAt === b.createdAt && a.sequence > b.sequence);
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? 'null';
  } catch {
    return 'null';
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function parseTags(text: string): string[] {
  const parsed = parseJson(text);
  if (!Array.isArray(parsed)) return [];
  // The stored tags are almost always a plain string[]; only filter (allocating a
  // second array) when a row actually carries a non-string element.
  for (let index = 0; index < parsed.length; index++) {
    if (typeof parsed[index] !== 'string') {
      return parsed.filter((tag): tag is string => typeof tag === 'string');
    }
  }
  return parsed as string[];
}

/** A content field `contentFields` may name: a plain identifier, safe in a JSON path. */
const CONTENT_FIELD = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Ids per `whereIn` in {@link LucidTelescopeStore.getMany}. */
const GET_MANY_CHUNK = 500;
/** The content fields {@link LucidTelescopeStore.listRequestFacts} projects. */
const REQUEST_FACT_FIELDS = ['method', 'url', 'status'] as const;
/** Trace ids per `whereIn` when summing durations without `sum()`. */
const TRACE_ID_CHUNK = 500;
/** First batch of the traces walk is `size * 30` rows within these bounds; each next batch doubles, up to the max. */
const TRACE_WALK_MIN_BATCH = 200;
const TRACE_WALK_MAX_BATCH = 20_000;

/** Most recently active first, then the larger trace id: the traces list order. */
function compareTraceRows(a: TraceIdRow, b: TraceIdRow): number {
  const at = b.lastAt.getTime() - a.lastAt.getTime();
  if (at !== 0) return at;
  return a.traceId < b.traceId ? 1 : a.traceId > b.traceId ? -1 : 0;
}

/**
 * SQL giving a content field's value as JSON text (`200`, `"GET"`, `null`), or SQL NULL
 * when the field is absent, in `dialect`; `null` for a dialect without JSON functions here.
 */
function jsonFieldSql(
  dialect: string | undefined,
): { sql: string; bindings: (field: string) => unknown[] } | null {
  if (dialect === 'postgres' || dialect === 'redshift') {
    return { sql: '(??::json -> ?)::text', bindings: (field) => ['content', field] };
  }
  if (isMysql(dialect)) {
    return {
      sql: 'CAST(JSON_EXTRACT(??, ?) AS CHAR)',
      bindings: (field) => ['content', `$.${field}`],
    };
  }
  if (dialect === 'better-sqlite3' || dialect === 'sqlite3' || dialect === 'libsql') {
    return { sql: '?? -> ?', bindings: (field) => ['content', `$.${field}`] };
  }
  return null;
}

/**
 * SQL giving one JSON array text with the values of `fields` (in order) in `dialect`, or `null`
 * where this dialect has no single-expression array form (the caller falls back to `content`).
 * Absent and JSON-null fields both become JSON null, which is enough for request facts.
 */
function jsonFieldsSql(
  dialect: string | undefined,
  fields: readonly string[],
): { sql: string; bindings: unknown[] } | null {
  if (fields.length === 0) return null;
  if (dialect === 'postgres') {
    const args = fields.map(() => '??::json -> ?').join(', ');
    return {
      sql: `json_build_array(${args})::text`,
      bindings: fields.flatMap((field) => ['content', field]),
    };
  }
  if (isMysql(dialect)) {
    const args = fields.map(() => 'JSON_EXTRACT(??, ?)').join(', ');
    return {
      sql: `CAST(JSON_ARRAY(${args}) AS CHAR)`,
      bindings: fields.flatMap((field) => ['content', `$.${field}`]),
    };
  }
  if (dialect === 'better-sqlite3' || dialect === 'sqlite3' || dialect === 'libsql') {
    const paths = fields.map(() => '?').join(', ');
    return {
      sql: `json_extract(??, ${paths})`,
      bindings: ['content', ...fields.map((field) => `$.${field}`)],
    };
  }
  return null;
}

/**
 * `builder` narrowed to rows carrying, for each group, one of its tags (the quoted-token
 * match `list` uses for `tag` / `anyTags`), or `null` when a group is empty (nothing matches).
 */
function withTagGroups(
  builder: LucidQueryBuilderLike,
  groups: TagGroups | undefined,
): LucidQueryBuilderLike | null {
  if (groups === undefined) return builder;
  let scoped = builder;
  for (const group of groups) {
    if (group.length === 0) return null;
    const clauses = group.map(() => `?? LIKE ? ESCAPE '!'`).join(' OR ');
    const bindings = group.flatMap((tag) => ['tags', `%${likeEscape(JSON.stringify(tag))}%`]);
    scoped = scoped.whereRaw(`(${clauses})`, bindings);
  }
  return scoped;
}

function durationMsOf(value: unknown): number | null {
  return value === null || value === undefined ? null : toInt(value);
}

/** The first `user:<id>` label of a stored tags JSON text, or `null`. */
function userFromTagsText(tagsText: string): string | null {
  const parsed = parseJson(tagsText);
  if (!Array.isArray(parsed)) return null;
  for (const tag of parsed) {
    if (typeof tag === 'string' && tag.startsWith('user:')) return tag.slice('user:'.length);
  }
  return null;
}

/** Build one {@link RequestPulseFact} from the row's scalar columns and projected content fields. */
function requestPulseFactOf(
  familyHash: string | null,
  durationMs: number | null,
  tagsText: string,
  method: unknown,
  url: unknown,
  status: unknown,
): RequestPulseFact {
  const route =
    familyHash !== null
      ? familyHash
      : typeof url !== 'string'
        ? null
        : typeof method === 'string'
          ? `${method} ${url}`
          : url;
  return {
    durationMs,
    familyHash,
    route,
    status: typeof status === 'number' ? status : null,
    user: userFromTagsText(tagsText),
  };
}

/** A numeric aggregate (`SUM` comes back as a string from pg / mysql), `0` when absent. */
function toNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string') return Number(value) || 0;
  return 0;
}

function toInt(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string') return Number.parseInt(value, 10) || 0;
  return 0;
}

/**
 * Escape LIKE wildcards so user input matches literally. The escape character is `!`
 * rather than a backslash, which MySQL would read as escaping the closing quote of
 * `ESCAPE '\'`.
 */
function likeEscape(value: string): string {
  return value.replace(/[!%_]/g, (ch) => `!${ch}`);
}
