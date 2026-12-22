import { InvalidColumnFilterError, parseFilterRequest } from '@adonis-agora/filter';

/**
 * How one endpoint query option is shaped on the wire.
 *
 * - `string`: one trimmed string value
 * - `number`: one finite number
 * - `boolean`: `true` or `false`
 * - `list`: one or more trimmed strings (`filter[x]=a,b` or repeated `filter[x][]=a`)
 */
export type QueryOptionKind = 'string' | 'number' | 'boolean' | 'list';

/** Operators a scalar or list endpoint option accepts: one value, or several for a list. */
const VALUE_OPERATORS = new Set(['equals', 'in', 'isAnyOf']);

/** A repeated param arrives as an array, a comma list as `a,b`; both mean a list. Blanks drop. */
function values(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [value];
  return raw
    .filter((v) => v !== undefined && v !== null)
    .map((v) => String(v).trim())
    .filter((v) => v !== '');
}

/**
 * The query options of a non-list JSON API endpoint (`/api/stats`, `/api/metrics/*`,
 * `/api/architecture`, diagnose's `force`).
 *
 * Options speak the [`@adonis-agora/filter`](https://github.com/DavideCarvalho/adonis-agora-filter)
 * wire format: `filter[field]=value` (or `filter[field][]=a&filter[field][]=b` for a list,
 * `filter[field]=a,b` for a list). Unknown fields and operators other than `equals` / `in` /
 * `isAnyOf` throw {@link InvalidColumnFilterError} (answered as `400`).
 *
 * The legacy flat query params (`?type=`, `?windowMs=`, `?limit=`, …) are still read additively
 * for 1.x compatibility. They are **deprecated and scheduled for removal** in the next iteration;
 * new callers must use `filter[...]`.
 */
export class EndpointQuery {
  private readonly filters = new Map<string, unknown>();

  constructor(
    private readonly qs: Record<string, unknown>,
    kinds: Record<string, QueryOptionKind>,
  ) {
    const parsed = parseFilterRequest(qs);
    for (const filter of parsed.filters ?? []) {
      const kind = kinds[filter.field];
      if (kind === undefined) {
        throw new InvalidColumnFilterError(`Unknown filter field: "${filter.field}".`);
      }
      if (!VALUE_OPERATORS.has(filter.operator)) {
        throw new InvalidColumnFilterError(
          `"${filter.field}" does not support the "${filter.operator}" operator.`,
        );
      }
      const list = values(filter.value);
      if (kind !== 'list' && list.length > 1) {
        throw new InvalidColumnFilterError(`"${filter.field}" accepts one value.`);
      }
      if (kind === 'number' && list.some((value) => !Number.isFinite(Number(value)))) {
        throw new InvalidColumnFilterError(`"${filter.field}" must be a number.`);
      }
      if (kind === 'boolean' && list.some((value) => value !== 'true' && value !== 'false')) {
        throw new InvalidColumnFilterError(`"${filter.field}" must be true or false.`);
      }
      this.filters.set(filter.field, filter.value);
    }
  }

  private structured(field: string): string[] | undefined {
    if (!this.filters.has(field)) return undefined;
    return values(this.filters.get(field));
  }

  /** One string value, from `filter[field]` or (deprecated) the flat `?field=`. */
  string(field: string): string | undefined {
    const structured = this.structured(field);
    if (structured !== undefined) return structured[0];
    return legacyString(this.qs, field);
  }

  /** One finite number, from `filter[field]` or (deprecated) the flat `?field=`. */
  number(field: string): number | undefined {
    const structured = this.structured(field);
    if (structured !== undefined) {
      const raw = structured[0];
      return raw === undefined ? undefined : Number(raw);
    }
    return legacyNumber(this.qs, field);
  }

  /** A boolean, from `filter[field]` or (deprecated) the flat `?field=true` spelling. */
  boolean(field: string): boolean | undefined {
    const structured = this.structured(field);
    if (structured !== undefined) {
      const raw = structured[0];
      if (raw === undefined) return undefined;
      return raw === 'true';
    }
    const raw = this.qs[field];
    if (raw === undefined) return undefined;
    return String(raw) === 'true';
  }

  /** A list of strings, from `filter[field]` (comma or repeated) or (deprecated) the flat `?field=a,b`. */
  list(field: string): string[] | undefined {
    const structured = this.structured(field);
    if (structured !== undefined) return structured.length > 0 ? structured : undefined;
    const raw = legacyString(this.qs, field);
    if (raw === undefined) return undefined;
    const list = raw
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value !== '');
    return list.length > 0 ? list : undefined;
  }

  /**
   * The structured value when `filter[field]` was sent, otherwise the legacy bare value unchanged.
   * Used by endpoints with bespoke validation (the architecture `window` names) that want to keep
   * the legacy error/fallback semantics intact.
   */
  raw(field: string): unknown {
    const structured = this.structured(field);
    if (structured !== undefined) return structured[0];
    return this.qs[field];
  }
}

/** @deprecated 1.x compatibility — flat query params are removed next iteration; use `filter[...]`. */
function legacyString(qs: Record<string, unknown>, field: string): string | undefined {
  const value = qs[field];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** @deprecated 1.x compatibility — flat query params are removed next iteration; use `filter[...]`. */
function legacyNumber(qs: Record<string, unknown>, field: string): number | undefined {
  const value = qs[field];
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
}
