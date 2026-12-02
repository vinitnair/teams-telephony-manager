/**
 * Shared helpers for the location filter used across the Dashboard, Phone
 * Number Management and History pages. The filter is hierarchical: each country
 * can be selected as a whole, or narrowed to one of its office locations.
 *
 * Value scheme (kept backward compatible with the old country-only filter):
 *   - 'all'                      -> no filtering
 *   - '<COUNTRYCODE>'            -> filter by country (e.g. 'US')
 *   - 'office:<CODE>::<OFFICE>'  -> filter by a specific office within a country
 */

import { isSearchable } from './utils';

const OFFICE_PREFIX = 'office:';
const OFFICE_SEP = '::';

/** An ISO country code is exactly two letters, e.g. 'AU'. */
const COUNTRY_CODE_LENGTH = 2;

export function normalizeCountryCode(code?: string | null): string {
  return code?.trim().toUpperCase() ?? '';
}

/** Build the stable option value for an office location within a country. */
export function officeFilterValue(countryCode: string, officeLocation: string): string {
  return `${OFFICE_PREFIX}${normalizeCountryCode(countryCode)}${OFFICE_SEP}${officeLocation}`;
}

export interface ParsedLocationFilter {
  kind: 'all' | 'country' | 'office';
  countryCode: string;
  officeLocation: string | null;
}

export function parseLocationFilter(value: string | null | undefined): ParsedLocationFilter {
  if (!value || value === 'all') {
    return { kind: 'all', countryCode: '', officeLocation: null };
  }
  if (value.startsWith(OFFICE_PREFIX)) {
    const rest = value.slice(OFFICE_PREFIX.length);
    const sepIdx = rest.indexOf(OFFICE_SEP);
    if (sepIdx >= 0) {
      return {
        kind: 'office',
        countryCode: normalizeCountryCode(rest.slice(0, sepIdx)),
        officeLocation: rest.slice(sepIdx + OFFICE_SEP.length),
      };
    }
    return { kind: 'office', countryCode: '', officeLocation: rest };
  }
  return { kind: 'country', countryCode: normalizeCountryCode(value), officeLocation: null };
}

/** Minimal shape needed to match a phone/location record against a filter. */
export interface LocationFilterTarget {
  isocountrycode?: string | null;
  locationname?: string | null;
}

/** True when the record passes the given location filter value. */
export function matchesLocationFilter(
  target: LocationFilterTarget,
  value: string | null | undefined
): boolean {
  const parsed = parseLocationFilter(value);
  if (parsed.kind === 'all') return true;
  const country = normalizeCountryCode(target.isocountrycode);
  if (parsed.kind === 'country') return country === parsed.countryCode;
  return country === parsed.countryCode && (target.locationname ?? '') === parsed.officeLocation;
}

export interface CountryMeta {
  countryabbreviation: string;
  countryname: string;
}

export interface LocationFilterGroup {
  countryCode: string;
  countryName: string;
  /** Distinct office locations within the country, sorted alphabetically. */
  offices: string[];
}

/**
 * Normalise a typed term into the query the picker should act on, or '' when it
 * is too short. A two-letter term is kept so ISO country codes stay searchable
 * even though they never reach the normal minimum length.
 */
export function locationSearchTerm(rawTerm: string): string {
  const term = rawTerm.trim().toLowerCase();
  if (!term) return '';
  if (term.length === COUNTRY_CODE_LENGTH || isSearchable(term)) return term;
  return '';
}

export interface LocationGroupMatch {
  countryHit: boolean;
  offices: string[];
}

/**
 * Apply the picker's search rules to one country group. `query` must already
 * come from `locationSearchTerm`. A two-letter query matches the ISO code
 * exactly, so 'AU' selects Australia rather than every name containing 'au'.
 */
export function matchLocationGroup(
  group: LocationFilterGroup,
  query: string
): LocationGroupMatch {
  if (!query) return { countryHit: true, offices: group.offices };

  if (query.length === COUNTRY_CODE_LENGTH) {
    const countryHit = group.countryCode.toLowerCase() === query;
    return { countryHit, offices: countryHit ? group.offices : [] };
  }

  const countryHit =
    group.countryName.toLowerCase().includes(query) ||
    group.countryCode.toLowerCase().includes(query);
  return {
    countryHit,
    offices: countryHit
      ? group.offices
      : group.offices.filter((office) => office.toLowerCase().includes(query)),
  };
}

/**
 * Build a hierarchical model for the location filter: each country (sorted by
 * name) with its distinct office locations underneath, derived from the phone
 * records. Countries present in the reference list are always included even if
 * they have no phones yet.
 */
export function buildLocationFilterGroups(
  phones: readonly LocationFilterTarget[] | undefined,
  countries: readonly CountryMeta[] | undefined
): LocationFilterGroup[] {
  const countryNameByCode = new Map<string, string>();
  countries?.forEach((c) => {
    const code = normalizeCountryCode(c.countryabbreviation);
    if (code) countryNameByCode.set(code, c.countryname || c.countryabbreviation);
  });

  const officesByCountry = new Map<string, Set<string>>();
  const countryCodes = new Set<string>(countryNameByCode.keys());

  phones?.forEach((p) => {
    const code = normalizeCountryCode(p.isocountrycode);
    if (!code) return;
    countryCodes.add(code);
    const office = p.locationname?.trim();
    if (office) {
      const set = officesByCountry.get(code) ?? new Set<string>();
      set.add(office);
      officesByCountry.set(code, set);
    }
  });

  return Array.from(countryCodes)
    .sort((a, b) => (countryNameByCode.get(a) || a).localeCompare(countryNameByCode.get(b) || b))
    .map((code) => ({
      countryCode: code,
      countryName: countryNameByCode.get(code) || code,
      offices: Array.from(officesByCountry.get(code) ?? []).sort((a, b) => a.localeCompare(b)),
    }));
}

/** Human-readable label for the currently selected filter value. */
export function locationFilterLabel(
  value: string | null | undefined,
  countries: readonly CountryMeta[] | undefined
): string {
  const parsed = parseLocationFilter(value);
  if (parsed.kind === 'all') return 'All Locations';
  if (parsed.kind === 'office') return parsed.officeLocation || 'Unknown office';
  const name = countries?.find(
    (c) => normalizeCountryCode(c.countryabbreviation) === parsed.countryCode
  )?.countryname;
  return name ? `${name} (${parsed.countryCode})` : parsed.countryCode;
}
