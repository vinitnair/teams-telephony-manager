import { describe, expect, it } from 'vitest';
import { buildRangeExtents, compareNumbers, formatRangeLabel, rangeExtentKey } from '@/lib/range-label';

describe('compareNumbers', () => {
  it('orders equal-length numbers as text and shorter numbers first', () => {
    expect(compareNumbers('+61272270600', '+61272270821')).toBeLessThan(0);
    expect(compareNumbers('+61272270821', '+61272270600')).toBeGreaterThan(0);
    expect(compareNumbers('+6127227060', '+61272270600')).toBeLessThan(0);
    expect(compareNumbers('+1', '+1')).toBe(0);
  });
});

describe('buildRangeExtents', () => {
  it('finds the first and last number of each group', () => {
    const key = rangeExtentKey('AU', 'SYDNEY', '#0600 - #0821');
    const other = rangeExtentKey('FR', 'PARIS', '#0710 - #0799');
    const extents = buildRangeExtents([
      { key, telephonenumber: '+61272270700' },
      { key, telephonenumber: '+61272270600' },
      { key, telephonenumber: '+61272270821' },
      { key: other, telephonenumber: '+33157990710' },
    ]);
    expect(extents.get(key)).toEqual({ start: '+61272270600', end: '+61272270821' });
    expect(extents.get(other)).toEqual({ start: '+33157990710', end: '+33157990710' });
  });

  it('ignores blank numbers', () => {
    const key = rangeExtentKey('AU', 'X', 'tag');
    expect(buildRangeExtents([{ key, telephonenumber: '' }]).size).toBe(0);
  });
});

describe('formatRangeLabel', () => {
  it('shows the full start and end', () => {
    expect(formatRangeLabel({ start: '+61272270600', end: '+61272270821' }, '#0600 - #0821')).toBe(
      '+61272270600 – +61272270821'
    );
  });

  it('shows a single number once', () => {
    expect(formatRangeLabel({ start: '+61249987760', end: '+61249987760' }, '#7760 - #7760')).toBe('+61249987760');
  });

  it('falls back to the stored tag', () => {
    expect(formatRangeLabel(undefined, 'Unranged')).toBe('Unranged');
  });
});
