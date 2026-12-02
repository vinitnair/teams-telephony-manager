import { describe, expect, it } from 'vitest';
import type { CountryOption, RangeInput, SiteOption } from '@/lib/add-range';
import {
  buildExtensionRequests,
  groupExtensions,
  isExtensionInput,
  resolveExtensions,
  summariseExtensions,
  type KnownBase,
} from '@/lib/add-extension';

const countries: CountryOption[] = [
  { code: 'IN', name: 'India' },
  { code: 'AU', name: 'Australia' },
];
const noida: SiteOption = { key: 'in||noida|111111', name: 'NOIDA', countryCode: 'IN' };
const sites: SiteOption[] = [noida, { key: 'au||sydney|4ac365', name: 'SYDNEY', countryCode: 'AU' }];

const input = (row: number, start: string, extra: Partial<RangeInput> = {}): RangeInput => ({
  row,
  country: '',
  site: '',
  start,
  end: '',
  ...extra,
});

describe('resolveExtensions', () => {
  it('recognises extension rows and keeps the width of an extension', async () => {
    expect(isExtensionInput(input(1, '+912012345678;ext=0003'))).toBe(true);
    expect(isExtensionInput(input(1, '+912012345678'))).toBe(false);
    const [row] = await resolveExtensions([input(1, '+912012345678;ext=0003', { country: 'IN', site: 'Noida' })], countries, sites, new Map());
    expect(row.errors).toEqual([]);
    expect(row.extensions).toEqual(['0003']);
    expect(row.siteKey).toBe(noida.key);
  });

  it('expands an extension range and refuses a range that crosses bases or widths', async () => {
    const rows = await resolveExtensions(
      [
        input(1, '+912012345678;ext=0008', { country: 'IN', end: '+912012345678;ext=0011' }),
        input(2, '+912012345678;ext=1', { country: 'IN', end: '+912012345679;ext=5' }),
        input(3, '+912012345678;ext=9', { country: 'IN', end: '+912012345678;ext=10' }),
      ],
      countries,
      sites,
      new Map()
    );
    expect(rows[0].extensions).toEqual(['0008', '0009', '0010', '0011']);
    expect(rows[1].errors[0]).toMatch(/same base number/);
    expect(rows[2].errors[0]).toMatch(/same number of digits/);
  });

  it('puts an extension where its base number already is, and refuses a different site', async () => {
    const known = new Map<string, KnownBase>([['+912012345678', { site: noida }]]);
    const rows = await resolveExtensions(
      [
        input(1, '+912012345678;ext=2001'),
        input(2, '+912012345678;ext=2002', { country: 'IN', site: 'Noida' }),
        input(3, '+912012345678;ext=2003', { country: 'AU', site: 'Sydney' }),
      ],
      countries,
      sites,
      known
    );
    expect(rows[0]).toMatchObject({ inherited: true, countryCode: 'IN', siteKey: noida.key, errors: [] });
    expect(rows[1].errors).toEqual([]);
    expect(rows[2].errors[0]).toMatch(/already in the inventory at NOIDA/);
  });

  it('needs a country for a base that is not in the inventory, and shares it between its rows', async () => {
    const rows = await resolveExtensions(
      [
        input(1, '+912099999999;ext=1'),
        input(2, '+912088888888;ext=1', { country: 'IN', site: 'Noida' }),
        input(3, '+912088888888;ext=2'),
        input(4, '+912088888888;ext=3', { country: 'AU', site: 'Sydney' }),
      ],
      countries,
      sites,
      new Map()
    );
    expect(rows[0].errors[0]).toMatch(/not in the inventory yet/);
    expect(rows[1].errors).toEqual([]);
    expect(rows[2]).toMatchObject({ errors: [], siteKey: noida.key, siteIsNew: false });
    expect(rows[3].errors[0]).toMatch(/different country or site on row 2/);
  });

  it('creates a site that does not exist and refuses a repeated extension', async () => {
    const rows = await resolveExtensions(
      [
        input(1, '+912077777777;ext=1', { country: 'IN', site: 'Pune' }),
        input(2, '+912077777777;ext=1', { country: 'IN', site: 'Pune' }),
      ],
      countries,
      sites,
      new Map()
    );
    expect(rows[0]).toMatchObject({ siteIsNew: true, errors: [] });
    expect(rows[1].errors[0]).toMatch(/more than once/);
    expect(summariseExtensions(rows.slice(0, 1))).toMatchObject({ newSites: 1, basesToCreate: 1, numbers: 1 });
  });

  it('refuses text that is not an extension number', async () => {
    const [row] = await resolveExtensions([input(1, '+9120;ext=abc')], countries, sites, new Map());
    expect(row.errors[0]).toMatch(/Write extension numbers/);
  });
});

describe('buildExtensionRequests', () => {
  const group = (base: string, count: number, inherited = true) => ({
    base,
    extensions: Array.from({ length: count }, (_, i) => String(2000 + i)),
    countryCode: 'IN',
    countryName: 'India',
    countryIsNew: false,
    site: 'NOIDA',
    siteKey: noida.key,
    siteIsNew: false,
    inherited,
  });

  it('writes a compact request: a site table for new bases only', () => {
    const built = buildExtensionRequests([group('+912012345678', 2, false), group('+912012345679', 1)], ' note ');
    if ('error' in built) throw new Error(built.error);
    expect(built.requests).toHaveLength(1);
    const spec = JSON.parse(built.requests[0].spec);
    expect(spec).toMatchObject({ v: 1, t: 'ext', n: 'note' });
    expect(spec.s).toEqual([{ c: 'IN', l: 'NOIDA', k: noida.key }]);
    expect(spec.x).toEqual([
      { i: 0, b: '+912012345678', e: '2000,2001' },
      { b: '+912012345679', e: '2000' },
    ]);
  });

  it('splits a large file into requests that each fit in the request field', () => {
    const groups = Array.from({ length: 300 }, (_, i) => group(`+9120${String(10000000 + i)}`, 1));
    const built = buildExtensionRequests(groups, '');
    if ('error' in built) throw new Error(built.error);
    expect(built.requests.length).toBeGreaterThan(1);
    expect(built.requests.every((r) => r.spec.length <= 3900)).toBe(true);
    expect(built.requests.reduce((sum, r) => sum + r.numbers, 0)).toBe(300);
    expect(built.requests.every((r) => r.bases <= 150)).toBe(true);
  });

  it('splits one base with very many extensions across requests without losing any', () => {
    const built = buildExtensionRequests([group('+912012345678', 900)], '');
    if ('error' in built) throw new Error(built.error);
    expect(built.requests.length).toBeGreaterThan(1);
    const all = built.requests.flatMap((r) => JSON.parse(r.spec).x.flatMap((x: { e: string }) => x.e.split(',')));
    expect(all).toHaveLength(900);
    expect(new Set(all).size).toBe(900);
  });

  it('groups rows by base number', () => {
    const grouped = groupExtensions([
      { row: 1, base: '+91201', extensions: ['1'], countryCode: 'IN', countryName: 'India', countryIsNew: false, site: '', siteKey: 'k', siteIsNew: false, similarSites: [], inherited: false, errors: [] },
      { row: 2, base: '+91201', extensions: ['2', '3'], countryCode: 'IN', countryName: 'India', countryIsNew: false, site: '', siteKey: 'k', siteIsNew: false, similarSites: [], inherited: false, errors: [] },
    ]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0].extensions).toEqual(['1', '2', '3']);
  });
});
