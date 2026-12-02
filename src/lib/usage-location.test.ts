import { describe, expect, it } from 'vitest';
import { describeUsageLocation } from '@/lib/usage-location';

describe('describeUsageLocation', () => {
  it('names the country and keeps the code', () => {
    expect(describeUsageLocation('AU')).toBe('Australia (AU)');
    expect(describeUsageLocation(' fr ')).toBe('France (FR)');
  });

  it('returns null when nothing is set', () => {
    expect(describeUsageLocation(null)).toBeNull();
    expect(describeUsageLocation(undefined)).toBeNull();
    expect(describeUsageLocation('  ')).toBeNull();
  });

  it('keeps an unexpected value as it is', () => {
    expect(describeUsageLocation('Atlantis')).toBe('ATLANTIS');
  });
});
