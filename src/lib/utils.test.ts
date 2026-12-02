import { describe, expect, it } from 'vitest';
import { formatCount, formatDateTime, isSearchable, SEARCH_MIN_CHARS, userDateKey } from '@/lib/utils';

describe('formatCount', () => {
  it('groups thousands', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(999)).toBe('999');
    expect(formatCount(198045)).toBe('198,045');
    expect(formatCount(1234567)).toBe('1,234,567');
  });
});

describe('isSearchable', () => {
  it('requires at least three characters', () => {
    expect(SEARCH_MIN_CHARS).toBe(3);
    expect(isSearchable('')).toBe(false);
    expect(isSearchable('a')).toBe(false);
    expect(isSearchable('ab')).toBe(false);
    expect(isSearchable('abc')).toBe(true);
    expect(isSearchable('abcd')).toBe(true);
  });

  it('ignores surrounding whitespace', () => {
    expect(isSearchable('  ab  ')).toBe(false);
    expect(isSearchable('  abc  ')).toBe(true);
  });
});

describe('formatDateTime', () => {
  it('returns an empty string for missing input', () => {
    expect(formatDateTime(undefined)).toBe('');
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime('')).toBe('');
  });

  it('returns an empty string for an unparseable value', () => {
    expect(formatDateTime('not a date')).toBe('');
  });

  it('formats a valid ISO timestamp', () => {
    expect(formatDateTime('2026-09-21T15:30:00Z')).not.toBe('');
  });

  it('honours the requested fields', () => {
    const withYear = formatDateTime('2026-09-21T15:30:00Z');
    const withoutYear = formatDateTime('2026-09-21T15:30:00Z', {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    expect(withYear).toContain('2026');
    expect(withoutYear).not.toContain('2026');
  });
});

describe('userDateKey', () => {
  it('produces a sortable YYYY-MM-DD key', () => {
    expect(userDateKey(new Date('2026-09-21T12:00:00Z'))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
