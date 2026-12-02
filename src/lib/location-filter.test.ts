import { describe, expect, it } from 'vitest';
import {
  buildLocationFilterGroups,
  locationFilterLabel,
  locationSearchTerm,
  matchesLocationFilter,
  matchLocationGroup,
  normalizeCountryCode,
  officeFilterValue,
  parseLocationFilter,
} from '@/lib/location-filter';

const AU = { countryCode: 'AU', countryName: 'Australia', offices: ['Melbourne', 'Sydney HQ'] };
const AT = { countryCode: 'AT', countryName: 'Austria', offices: ['Vienna'] };
const GB = { countryCode: 'GB', countryName: 'United Kingdom', offices: ['London'] };

describe('locationSearchTerm', () => {
  it('ignores a single character', () => {
    expect(locationSearchTerm('a')).toBe('');
    expect(locationSearchTerm(' a ')).toBe('');
  });

  it('keeps a two-letter country code', () => {
    expect(locationSearchTerm('AU')).toBe('au');
    expect(locationSearchTerm(' gb ')).toBe('gb');
  });

  it('keeps terms at or above the search minimum', () => {
    expect(locationSearchTerm('Aus')).toBe('aus');
    expect(locationSearchTerm('Australia')).toBe('australia');
  });
});

describe('matchLocationGroup', () => {
  it('matches every group when there is no query', () => {
    const m = matchLocationGroup(AU, '');
    expect(m.countryHit).toBe(true);
    expect(m.offices).toEqual(['Melbourne', 'Sydney HQ']);
  });

  it('matches a two-letter query as an exact country code', () => {
    expect(matchLocationGroup(AU, 'au').countryHit).toBe(true);
    // 'au' is a substring of 'Australia' and 'Austria', but only the code wins.
    expect(matchLocationGroup(AT, 'au').countryHit).toBe(false);
    expect(matchLocationGroup(AT, 'au').offices).toEqual([]);
    expect(matchLocationGroup(AT, 'at').countryHit).toBe(true);
    expect(matchLocationGroup(GB, 'gb').countryHit).toBe(true);
  });

  it('matches country name or code substrings for longer queries', () => {
    expect(matchLocationGroup(AU, 'aus').countryHit).toBe(true);
    expect(matchLocationGroup(AT, 'aus').countryHit).toBe(true);
    expect(matchLocationGroup(GB, 'united').countryHit).toBe(true);
  });

  it('falls back to office matches when the country does not match', () => {
    const m = matchLocationGroup(AU, 'syd');
    expect(m.countryHit).toBe(false);
    expect(m.offices).toEqual(['Sydney HQ']);
  });
});

const countries = [
  { countryabbreviation: 'GB', countryname: 'United Kingdom' },
  { countryabbreviation: 'fr', countryname: 'France' },
];

describe('normalizeCountryCode', () => {
  it('upper-cases and trims', () => {
    expect(normalizeCountryCode('  gb ')).toBe('GB');
  });

  it('maps null and undefined to an empty string', () => {
    expect(normalizeCountryCode(null)).toBe('');
    expect(normalizeCountryCode(undefined)).toBe('');
  });
});

describe('parseLocationFilter', () => {
  it('reads the unfiltered value', () => {
    expect(parseLocationFilter('all')).toMatchObject({ kind: 'all' });
    expect(parseLocationFilter('')).toMatchObject({ kind: 'all' });
    expect(parseLocationFilter(null)).toMatchObject({ kind: 'all' });
  });

  it('reads a country value', () => {
    expect(parseLocationFilter('gb')).toMatchObject({ kind: 'country', countryCode: 'GB' });
  });

  it('round-trips an office value', () => {
    const value = officeFilterValue('gb', 'London HQ1');
    expect(parseLocationFilter(value)).toMatchObject({
      kind: 'office',
      countryCode: 'GB',
      officeLocation: 'London HQ1',
    });
  });

  it('keeps separators that appear inside an office name', () => {
    const value = officeFilterValue('FR', 'Paris::Annexe');
    expect(parseLocationFilter(value).officeLocation).toBe('Paris::Annexe');
  });
});

describe('matchesLocationFilter', () => {
  const target = { isocountrycode: 'gb', locationname: 'London HQ1' };

  it('passes everything when unfiltered', () => {
    expect(matchesLocationFilter(target, 'all')).toBe(true);
  });

  it('matches a country regardless of case', () => {
    expect(matchesLocationFilter(target, 'GB')).toBe(true);
    expect(matchesLocationFilter(target, 'FR')).toBe(false);
  });

  it('matches an office only within its own country', () => {
    expect(matchesLocationFilter(target, officeFilterValue('GB', 'London HQ1'))).toBe(true);
    expect(matchesLocationFilter(target, officeFilterValue('FR', 'London HQ1'))).toBe(false);
    expect(matchesLocationFilter(target, officeFilterValue('GB', 'Manchester'))).toBe(false);
  });
});

describe('buildLocationFilterGroups', () => {
  it('keeps reference countries that have no phones yet', () => {
    const groups = buildLocationFilterGroups([], countries);
    expect(groups.map((g) => g.countryCode).sort()).toEqual(['FR', 'GB']);
    expect(groups.every((g) => g.offices.length === 0)).toBe(true);
  });

  it('collects distinct offices per country, sorted', () => {
    const groups = buildLocationFilterGroups(
      [
        { isocountrycode: 'GB', locationname: 'Manchester' },
        { isocountrycode: 'gb', locationname: 'London' },
        { isocountrycode: 'GB', locationname: 'London' },
        { isocountrycode: 'GB', locationname: '  ' },
      ],
      countries
    );
    const gb = groups.find((g) => g.countryCode === 'GB');
    expect(gb?.offices).toEqual(['London', 'Manchester']);
  });

  it('includes countries present only in the phone data', () => {
    const groups = buildLocationFilterGroups([{ isocountrycode: 'JP', locationname: 'Tokyo' }], countries);
    expect(groups.find((g) => g.countryCode === 'JP')?.countryName).toBe('JP');
  });
});

describe('locationFilterLabel', () => {
  it('describes each kind of value', () => {
    expect(locationFilterLabel('all', countries)).toBe('All Locations');
    expect(locationFilterLabel('GB', countries)).toBe('United Kingdom (GB)');
    expect(locationFilterLabel(officeFilterValue('GB', 'London'), countries)).toBe('London');
  });

  it('falls back to the code for an unknown country', () => {
    expect(locationFilterLabel('ZZ', countries)).toBe('ZZ');
  });
});
