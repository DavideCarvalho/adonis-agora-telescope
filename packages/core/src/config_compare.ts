/**
 * Stable comparisons for live config reload. Two modes:
 *
 * - `configKey(value, 'structural')` compares what a config *says*: plain values, arrays,
 *   RegExp sources/flags, and treats every function as `[function]` (functions bound at boot
 *   are fixed at boot; a config provider that rebuilds a helper closure on every resolve is
 *   still the same config). Non-plain objects compare by constructor name only. Used for
 *   boot-wired sections where a reload refuses structural changes.
 * - `configKey(value, 'identity')` additionally distinguishes function instances and
 *   non-plain object instances (each gets a stable WeakMap id within the process), so a
 *   reloadable hook/transport/store instance that was actually replaced is seen as changed.
 *   Plain values, arrays and RegExp sources still compare by value.
 */

const identityIds = new WeakMap<object, number>();
let nextIdentityId = 1;

function identityOf(value: object): number {
  let id = identityIds.get(value);
  if (id === undefined) {
    id = nextIdentityId++;
    identityIds.set(value, id);
  }
  return id;
}

export type ConfigKeyMode = 'structural' | 'identity';

export function configKey(value: unknown, mode: ConfigKeyMode = 'structural'): string {
  return JSON.stringify(walk(value, mode, new WeakSet<object>()));
}

function walk(value: unknown, mode: ConfigKeyMode, seen: WeakSet<object>): unknown {
  if (value === undefined) return { $undefined: true };
  if (typeof value === 'function') {
    return mode === 'identity' ? { $fn: identityOf(value) } : { $fn: true };
  }
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && Object.is(value, -0)) return 0;
    if (typeof value === 'bigint') return { $bigint: String(value) };
    if (typeof value === 'symbol') return { $symbol: String(value) };
    return value;
  }
  if (value instanceof RegExp) {
    return { $regexp: value.source, flags: value.flags };
  }
  if (value instanceof Date) {
    return { $date: value.toISOString() };
  }
  if (seen.has(value)) return { $circular: true };
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => walk(item, mode, seen));
  }
  if (value instanceof Set) {
    return { $set: [...value].map((item) => walk(item, mode, seen)) };
  }
  if (value instanceof Map) {
    return {
      $map: [...value.entries()].map(([key, item]) => [
        walk(key, mode, seen),
        walk(item, mode, seen),
      ]),
    };
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return mode === 'identity'
      ? { $object: identityOf(value), constructor: (value as object).constructor?.name ?? null }
      : { $instance: (value as object).constructor?.name ?? 'Object' };
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    out[key] = walk((value as Record<string, unknown>)[key], mode, seen);
  }
  return out;
}

export function sameConfigValue(a: unknown, b: unknown, mode: ConfigKeyMode = 'identity'): boolean {
  if (a === b) return true;
  return configKey(a, mode) === configKey(b, mode);
}
