import { describe, expect, it } from 'vitest';
import {
  buildAddRangeRequest,
  cleanSiteName,
  findSimilarSites,
  foldSiteName,
  locationKey,
  normaliseNumber,
  parseRangeText,
  rangeTag,
  resolveRanges,
  submitBlocker,
  summariseRanges,
  type CountryOption,
  type SiteOption,
} from '@/lib/add-range';

const countries: CountryOption[] = [
  { code: 'AU', name: 'Australia' },
  { code: 'FR', name: 'France' },
];
const sites: SiteOption[] = [
  { key: 'au||sydney|4ac365', name: 'SYDNEY', countryCode: 'AU' },
  { key: 'au||melbourne|a46215', name: 'MELBOURNE', countryCode: 'AU' },
  { key: 'fr||london|aaaaaa', name: 'LONDON', countryCode: 'FR' },
  { key: 'fr||london|bbbbbb', name: 'London', countryCode: 'FR' },
  { key: 'fr||', name: '', countryCode: 'FR' },
];

describe('locationKey', () => {
  // These keys were written by the directory import, so a site made in the app is the same record.
  it('matches the keys the directory import produced', async () => {
    expect(await locationKey('AU', 'SYDNEY')).toBe('au||sydney|4ac365');
    expect(await locationKey('AU', 'MELBOURNE')).toBe('au||melbourne|a46215');
    expect(await locationKey('AT', 'Wien')).toBe('at||wien|10e0e9');
  });

  it('keeps different spellings apart and gives countrywide a bare key', async () => {
    expect(await locationKey('GB', 'LONDON')).not.toBe(await locationKey('GB', 'London'));
    expect(await locationKey('FR', '')).toBe('fr||');
  });
});

describe('site names', () => {
  it('folds case, accents and punctuation', () => {
    expect(foldSiteName('São Paulo')).toBe('saopaulo');
    expect(foldSiteName('  SYDNEY ')).toBe('sydney');
  });

  it('treats N/A, numbers and blanks as countrywide', () => {
    expect(cleanSiteName('N/A')).toBe('');
    expect(cleanSiteName('1234')).toBe('');
    expect(cleanSiteName('  ')).toBe('');
    expect(cleanSiteName(' Diegem ')).toBe('Diegem');
  });

  it('finds near-misses of a new site', () => {
    expect(findSimilarSites('Sydeny', sites.filter((s) => s.countryCode === 'AU'))).toEqual(['SYDNEY']);
    expect(findSimilarSites('Perth', sites)).toEqual([]);
  });
});

describe('parseRangeText', () => {
  it('reads positional lines', () => {
    const { inputs, errors } = parseRangeText('AU, Sydney, +61272270600, +61272270699\nFR\tParis\t+33157990710\t+33157990719');
    expect(errors).toEqual([]);
    expect(inputs).toEqual([
      { row: 1, country: 'AU', site: 'Sydney', start: '+61272270600', end: '+61272270699' },
      { row: 2, country: 'FR', site: 'Paris', start: '+33157990710', end: '+33157990719' },
    ]);
  });

  it('uses the directory workbook headers and prefers the code column', () => {
    const { inputs, errors } = parseRangeText(
      'StartNumber,EndNumber,Country,CountryCode,Location\n+61272270600,+61272270699,Australia,AU,Sydney'
    );
    expect(errors).toEqual([]);
    expect(inputs).toEqual([{ row: 2, country: 'AU', site: 'Sydney', start: '+61272270600', end: '+61272270699' }]);
  });

  it('reports short rows and skips blank lines', () => {
    const { inputs, errors } = parseRangeText('AU, Sydney, +61272270600\n\n');
    expect(inputs).toEqual([]);
    expect(errors[0]).toMatch(/Row 1/);
  });

  it('keeps quoted commas inside a cell', () => {
    const { inputs } = parseRangeText('AU,"Sydney, CBD",+61272270600,+61272270610');
    expect(inputs[0].site).toBe('Sydney, CBD');
  });
});

describe('resolveRanges', () => {
  it('matches an existing site ignoring case and uses its stored spelling and key', async () => {
    const [r] = await resolveRanges(
      [{ row: 1, country: 'au', site: 'sydney', start: '+61272270600', end: '+61272270699' }],
      countries,
      sites
    );
    expect(r.errors).toEqual([]);
    expect(r).toMatchObject({ site: 'SYDNEY', siteKey: 'au||sydney|4ac365', siteIsNew: false, countryIsNew: false, count: 100 });
    expect(r.tag).toBe('#0600 - #0699');
  });

  it('prefers the exact spelling when two sites differ only by case', async () => {
    const [r] = await resolveRanges(
      [{ row: 1, country: 'FR', site: 'London', start: '+33157990710', end: '+33157990719' }],
      countries,
      sites
    );
    expect(r.siteKey).toBe('fr||london|bbbbbb');
  });

  it('flags a new site, suggests similar ones, and computes its key', async () => {
    const [r] = await resolveRanges(
      [{ row: 1, country: 'AU', site: 'Sydeny', start: '+61272270600', end: '+61272270699' }],
      countries,
      sites
    );
    expect(r.siteIsNew).toBe(true);
    expect(r.similarSites).toEqual(['SYDNEY']);
    expect(r.siteKey).toBe(await locationKey('AU', 'Sydeny'));
  });

  it('uses the countrywide location for a blank site', async () => {
    const [r] = await resolveRanges(
      [{ row: 1, country: 'France', site: '', start: '+33157990710', end: '+33157990719' }],
      countries,
      sites
    );
    expect(r).toMatchObject({ siteKey: 'fr||', siteIsNew: false, countryCode: 'FR' });
  });

  it('can add a country the app has not used yet', async () => {
    const [r] = await resolveRanges(
      [{ row: 1, country: 'NZ', site: 'Auckland', start: '+6491234500', end: '+6491234599' }],
      countries,
      sites
    );
    expect(r.errors).toEqual([]);
    expect(r).toMatchObject({ countryCode: 'NZ', countryIsNew: true, siteIsNew: true });
    expect(r.countryName).toBe('New Zealand');
  });

  it('rejects bad numbers, unknown countries and oversized or boundary-crossing ranges', async () => {
    const result = await resolveRanges(
      [
        { row: 1, country: 'AU', site: 'Sydney', start: '0272270600', end: '0272270699' },
        { row: 2, country: 'Atlantis', site: 'Sydney', start: '+61272270600', end: '+61272270699' },
        { row: 3, country: 'AU', site: 'Sydney', start: '+61272270700', end: '+61272270600' },
        { row: 4, country: 'AU', site: 'Sydney', start: '+61272000000', end: '+61272010000' },
        { row: 5, country: 'AU', site: 'Sydney', start: '+61271999990', end: '+61272000010' },
        { row: 6, country: 'AU', site: 'Sydney', start: '+6127227060', end: '+61272270699' },
      ],
      countries,
      sites
    );
    expect(result[0].errors[0]).toMatch(/international/);
    expect(result[1].errors[0]).toMatch(/recognised country/);
    expect(result[2].errors[0]).toMatch(/after/);
    expect(result[3].errors[0]).toMatch(/at most 10,000/);
    expect(result[4].errors[0]).toMatch(/boundary/);
    expect(result[5].errors[0]).toMatch(/same length/);
  });

  it('flags overlapping ranges in one request', async () => {
    const result = await resolveRanges(
      [
        { row: 1, country: 'AU', site: 'Sydney', start: '+61272270600', end: '+61272270699' },
        { row: 2, country: 'AU', site: 'Melbourne', start: '+61272270650', end: '+61272270750' },
      ],
      countries,
      sites
    );
    expect(result[0].errors).toEqual([]);
    expect(result[1].errors[0]).toMatch(/Overlaps the range on row 1/);
  });
});

describe('rangeTag', () => {
  it('uses the last four digits of both ends', () => {
    expect(rangeTag('+431211638100', '+431211638999')).toBe('#8100 - #8999');
  });
});

describe('buildAddRangeRequest', () => {
  const one = async (start = '+61272270600', end = '+61272270699') =>
    resolveRanges([{ row: 1, country: 'AU', site: 'Sydney', start, end }], countries, sites);

  it('produces a compact spec the flow reads', async () => {
    const built = buildAddRangeRequest(await one(), ' new office ');
    if ('error' in built) throw new Error(built.error);
    expect(JSON.parse(built.spec)).toEqual({
      v: 1,
      t: 'add',
      n: 'new office',
      r: [{ c: 'AU', l: 'SYDNEY', k: 'au||sydney|4ac365', s: '+61272270600', e: '+61272270699' }],
    });
    expect(built.summary).toBe('Add 1 range (100 numbers): +61272270600 to +61272270699');
  });

  it('carries the country name only when the country is new', async () => {
    const resolved = await resolveRanges(
      [{ row: 1, country: 'NZ', site: 'Auckland', start: '+6491234500', end: '+6491234599' }],
      countries,
      sites
    );
    const built = buildAddRangeRequest(resolved, '');
    if ('error' in built) throw new Error(built.error);
    expect(JSON.parse(built.spec).r[0].cn).toBe('New Zealand');
  });

  it('refuses errors, empty input and over-limit requests', async () => {
    expect(buildAddRangeRequest([], '')).toEqual({ error: 'Add at least one range.' });
    const bad = await resolveRanges([{ row: 1, country: 'XX', site: '', start: '+1', end: '+2' }], countries, sites);
    expect(buildAddRangeRequest(bad, '')).toMatchObject({ error: expect.stringMatching(/Fix the rows/) });

    const many = await resolveRanges(
      Array.from({ length: 31 }, (_, i) => ({
        row: i + 1,
        country: 'AU',
        site: 'Sydney',
        start: `+612722${String(i).padStart(2, '0')}000`.padEnd(12, '0'),
        end: `+612722${String(i).padStart(2, '0')}009`.padEnd(12, '0'),
      })),
      countries,
      sites
    );
    expect(buildAddRangeRequest(many, '')).toMatchObject({ error: expect.stringMatching(/At most 30 ranges/) });
  });
});

describe('summariseRanges', () => {
  it('counts numbers, new sites and new countries from the valid rows only', async () => {
    const result = await resolveRanges(
      [
        { row: 1, country: 'AU', site: 'Sydney', start: '+61272270600', end: '+61272270699' },
        { row: 2, country: 'AU', site: 'Perth', start: '+61272271000', end: '+61272271009' },
        { row: 3, country: 'NZ', site: 'Auckland', start: '+6491234500', end: '+6491234509' },
        { row: 4, country: 'AU', site: 'Perth', start: 'oops', end: 'oops' },
      ],
      countries,
      sites
    );
    expect(summariseRanges(result)).toMatchObject({ numbers: 120, invalid: 1, newSites: 2, newCountries: 1 });
  });
});

describe('normaliseNumber', () => {
  it('restores the plus that Excel drops and ignores spaces and dashes', () => {
    expect(normaliseNumber('61272270600')).toBe('+61272270600');
    expect(normaliseNumber('+61 2 7227 0600')).toBe('+61272270600');
    expect(normaliseNumber('61-2-7227-0600')).toBe('+61272270600');
    expect(normaliseNumber('6.12722706E+10')).toBe('+61272270600');
  });

  it('leaves national numbers and junk alone so they are still refused', () => {
    expect(normaliseNumber('0272270600')).toBe('0272270600');
    expect(normaliseNumber('abc')).toBe('abc');
    expect(normaliseNumber('')).toBe('');
  });

  it('lets a file with plus-less numbers be accepted', async () => {
    const [range] = await resolveRanges([{ row: 2, country: 'AU', site: 'Sydney', start: '61272270600', end: '61272270699' }], countries, sites);
    expect(range.errors).toEqual([]);
    expect(range.start).toBe('+61272270600');
    expect(range.end).toBe('+61272270699');
    expect(range.count).toBe(100);
  });
});

describe('submitBlocker', () => {
  const base = { ranges: [], checking: false, problems: [] as string[], buildError: null, needsConfirmation: false, confirmed: false };
  const good = async () => resolveRanges([{ row: 2, country: 'AU', site: 'Brand New', start: '+61272270600', end: '+61272270699' }], countries, sites);

  it('asks for input when there is nothing yet', () => {
    expect(submitBlocker(base)).toMatch(/upload a file/);
  });

  it('shows a file problem first', () => {
    expect(submitBlocker({ ...base, problems: ['Row 3: expected country code, site, first number, last number.'] })).toMatch(/Row 3/);
  });

  it('names the rows with errors and says one bad row blocks the request', async () => {
    const ranges = await resolveRanges(
      [
        { row: 2, country: 'AU', site: 'Sydney', start: '+61272270600', end: '+61272270699' },
        { row: 3, country: 'ZZ', site: 'Sydney', start: '+61272270700', end: '+61272270799' },
      ],
      countries,
      sites
    );
    const message = submitBlocker({ ...base, ranges });
    expect(message).toMatch(/1 row has an error \(row 3\)/);
    expect(message).toMatch(/blocks the whole request/);
  });

  it('asks for the spelling confirmation when a new site is detected', async () => {
    const ranges = await good();
    expect(submitBlocker({ ...base, ranges, needsConfirmation: true })).toMatch(/Tick the spelling confirmation/);
    expect(submitBlocker({ ...base, ranges, needsConfirmation: true, confirmed: true })).toBeNull();
  });

  it('waits while the ranges are being checked', async () => {
    expect(submitBlocker({ ...base, ranges: await good(), checking: true })).toMatch(/Checking/);
  });
});
