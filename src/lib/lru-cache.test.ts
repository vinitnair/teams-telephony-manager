import { describe, expect, it, vi } from 'vitest';
import { LruCache } from '@/lib/lru-cache';

const keysOf = (cache: LruCache<unknown>) => cache.entries().map(([k]) => k);

describe('LruCache', () => {
  it('stores and reads values', () => {
    const cache = new LruCache<number>(3);
    cache.set('a', 1);
    expect(cache.get('a')).toBe(1);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('missing')).toBe(false);
    expect(cache.get('missing')).toBeUndefined();
  });

  it('never exceeds its capacity', () => {
    const cache = new LruCache<number>(3);
    for (let i = 0; i < 100; i++) cache.set(`k${i}`, i);
    expect(cache.size).toBe(3);
  });

  it('evicts the least recently used first', () => {
    const cache = new LruCache<number>(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    cache.set('d', 4);
    expect(keysOf(cache)).toEqual(['b', 'c', 'd']);
  });

  it('spares a touched key from eviction', () => {
    const cache = new LruCache<number>(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    cache.touch('a');
    cache.set('d', 4);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
  });

  it('treats re-setting a key as recent use', () => {
    const cache = new LruCache<number>(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    cache.set('a', 99);
    cache.set('d', 4);
    expect(cache.get('a')).toBe(99);
    expect(cache.has('b')).toBe(false);
    expect(cache.size).toBe(3);
  });

  it('ignores touching a key it does not hold', () => {
    const cache = new LruCache<number>(2);
    cache.set('a', 1);
    cache.touch('ghost');
    expect(cache.size).toBe(1);
    expect(keysOf(cache)).toEqual(['a']);
  });

  it('reports eviction exactly once per dropped key', () => {
    const onEvict = vi.fn();
    const cache = new LruCache<number>(2, onEvict);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    expect(onEvict).toHaveBeenCalledTimes(1);
    expect(onEvict).toHaveBeenCalledWith('a');
  });

  it('does not report eviction when a key is merely reordered', () => {
    const onEvict = vi.fn();
    const cache = new LruCache<number>(3, onEvict);
    cache.set('a', 1);
    cache.touch('a');
    cache.set('a', 2);
    expect(onEvict).not.toHaveBeenCalled();
  });

  it('reports eviction on an explicit delete, but not for an absent key', () => {
    const onEvict = vi.fn();
    const cache = new LruCache<number>(3, onEvict);
    cache.set('a', 1);
    cache.delete('a');
    cache.delete('a');
    expect(onEvict).toHaveBeenCalledTimes(1);
  });

  it('keeps the original stored-at through a touch', () => {
    const cache = new LruCache<number>(3);
    cache.set('a', 1, 1000);
    cache.touch('a');
    expect(cache.storedAt('a')).toBe(1000);
  });

  it('takes a new stored-at when the value is replaced', () => {
    const cache = new LruCache<number>(3);
    cache.set('a', 1, 1000);
    cache.set('a', 2, 2000);
    expect(cache.storedAt('a')).toBe(2000);
  });

  it('returns the most recently used when entries are limited', () => {
    const cache = new LruCache<number>(5);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    expect(cache.entries(2).map(([k]) => k)).toEqual(['b', 'c']);
  });

  it('handles a limit of zero or more than it holds', () => {
    const cache = new LruCache<number>(5);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.entries(0)).toEqual([]);
    expect(cache.entries(99).map(([k]) => k)).toEqual(['a', 'b']);
  });

  it('snapshots to a plain map of values', () => {
    const cache = new LruCache<string>(3);
    cache.set('a', 'one');
    cache.set('b', 'two');
    const snapshot = cache.toMap();
    expect(snapshot).toBeInstanceOf(Map);
    expect([...snapshot.entries()]).toEqual([['a', 'one'], ['b', 'two']]);
    // The snapshot must not alias the cache.
    snapshot.delete('a');
    expect(cache.has('a')).toBe(true);
  });

  it('survives a capacity of one', () => {
    const cache = new LruCache<number>(1);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.size).toBe(1);
    expect(cache.has('b')).toBe(true);
  });

  it('stays bounded under a directory far larger than it', () => {
    const evicted: string[] = [];
    const cache = new LruCache<number>(1000, (k) => evicted.push(k));
    for (let i = 0; i < 50_000; i++) cache.set(`user-${i}`, i);
    expect(cache.size).toBe(1000);
    expect(evicted).toHaveLength(49_000);
    expect(cache.has('user-49999')).toBe(true);
    expect(cache.has('user-0')).toBe(false);
  });
});
