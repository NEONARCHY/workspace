type RecordValue = Record<string, unknown>;
const isRecord = (value: unknown): value is RecordValue => typeof value === "object" && value !== null
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const identity = (value: unknown) => isRecord(value) && typeof value.id === "string" ? value.id : undefined;

/**
 * Return `next`, keeping every object from `current` whose content did not change.
 * Background reads deliver equal data as new objects; without this each poll would
 * rebuild every message, person and chat row on screen. Records are matched by id,
 * so adding or evicting a row does not invalidate its neighbours.
 */
export function shareUnchanged<T>(current: unknown, next: T): T {
  if (Object.is(current, next)) return next;
  if (Array.isArray(current) && Array.isArray(next)) {
    const known = new Map<string, unknown>();
    for (const item of current) { const id = identity(item); if (id !== undefined) known.set(id, item); }
    const shared = next.map((item: unknown, index) => {
      const id = identity(item);
      return shareUnchanged(id === undefined ? current[index] : known.get(id), item);
    });
    return (shared.length === current.length && shared.every((item, index) => Object.is(item, current[index])) ? current : shared) as T;
  }
  if (isRecord(current) && isRecord(next)) {
    const keys = Object.keys(next);
    const shared: RecordValue = {};
    let same = keys.length === Object.keys(current).length;
    for (const key of keys) {
      shared[key] = shareUnchanged(current[key], next[key]);
      if (!(key in current) || !Object.is(shared[key], current[key])) same = false;
    }
    return (same ? current : shared) as T;
  }
  return next;
}
