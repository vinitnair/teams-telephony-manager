/**
 * Insertion-ordered LRU map. `Map` preserves insertion order, so iteration
 * order is the eviction order: least recently used first, most recent last.
 *
 * Exists so caches stay bounded regardless of tenant size — a directory can
 * hold far more users than a browser should keep in memory or in storage.
 */
export interface LruEntry<T> {
  value: T;
  /** When the value was stored, for callers that expire entries. */
  storedAt: number;
}

export class LruCache<T> {
  private readonly entriesByKey = new Map<string, LruEntry<T>>();
  private readonly capacity: number;
  private readonly onEvict?: (key: string) => void;

  /** `onEvict` fires when a key is dropped, never when one is merely reordered. */
  constructor(capacity: number, onEvict?: (key: string) => void) {
    this.capacity = capacity;
    this.onEvict = onEvict;
  }

  get size(): number {
    return this.entriesByKey.size;
  }

  has(key: string): boolean {
    return this.entriesByKey.has(key);
  }

  get(key: string): T | undefined {
    return this.entriesByKey.get(key)?.value;
  }

  storedAt(key: string): number | undefined {
    return this.entriesByKey.get(key)?.storedAt;
  }

  /** Insert or replace, then evict the least recently used past capacity. */
  set(key: string, value: T, storedAt: number = Date.now()): void {
    this.entriesByKey.delete(key);
    this.entriesByKey.set(key, { value, storedAt });
    while (this.entriesByKey.size > this.capacity) {
      const oldest = this.entriesByKey.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest);
    }
  }

  /** Mark an existing key as most recently used, leaving its value untouched. */
  touch(key: string): void {
    const entry = this.entriesByKey.get(key);
    if (!entry) return;
    this.entriesByKey.delete(key);
    this.entriesByKey.set(key, entry);
  }

  delete(key: string): void {
    if (this.entriesByKey.delete(key)) this.onEvict?.(key);
  }

  /** Oldest first. Pass `limit` to take only the most recently used. */
  entries(limit?: number): [string, LruEntry<T>][] {
    const all = [...this.entriesByKey.entries()];
    if (limit === undefined) return all;
    // Guard the zero case: slice(-0) is slice(0), which returns everything.
    if (limit <= 0) return [];
    return all.slice(-limit);
  }

  /** Plain snapshot for consumers that only need the values. */
  toMap(): Map<string, T> {
    const out = new Map<string, T>();
    this.entriesByKey.forEach((entry, key) => out.set(key, entry.value));
    return out;
  }
}
