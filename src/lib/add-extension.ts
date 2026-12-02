import {
  cleanSiteName,
  findCountry,
  findSimilarSites,
  foldSiteName,
  locationKey,
  MAX_NOTE_LENGTH,
  normaliseNumber,
  type CountryOption,
  type RangeInput,
  type SiteOption,
} from '@/lib/add-range';
import { BASE_NUMBER_PATTERN, joinExtension } from '@/lib/extension';

/** One request is processed by the flow in one go, so it is bounded. */
export const MAX_EXTENSIONS_PER_BASE = 1000;
export const MAX_BASES_PER_EXTENSION_REQUEST = 150;
export const MAX_EXTENSIONS_PER_REQUEST = 3000;
/** vn_requestsummary holds 4,000 characters. */
const MAX_SPEC_LENGTH = 3900;

/** A base number that is already in the inventory, and the site it sits in (null: it has no site). */
export interface KnownBase {
  site: SiteOption | null;
}

export interface ResolvedExtension {
  row: number;
  base: string;
  extensions: string[];
  countryCode: string;
  countryName: string;
  countryIsNew: boolean;
  /** The site as it will be stored. Blank means countrywide. */
  site: string;
  siteKey: string;
  siteIsNew: boolean;
  similarSites: string[];
  /** The base number is already in the inventory, so the extensions take its site. */
  inherited: boolean;
  errors: string[];
}

export interface ExtensionBase {
  base: string;
  extensions: string[];
  countryCode: string;
  countryName: string;
  countryIsNew: boolean;
  site: string;
  siteKey: string;
  siteIsNew: boolean;
  inherited: boolean;
}

const EXTENSION_TEXT = /^(.*?)\s*;\s*ext\s*=\s*(\d+)\s*$/i;

/** A row is about extension numbers when its first number carries `;ext=`. */
export function isExtensionInput(input: RangeInput): boolean {
  return /;\s*ext\s*=/i.test(input.start);
}

interface ParsedNumber {
  base: string;
  extension: string;
}

function parseExtensionNumber(text: string): ParsedNumber | null {
  const match = EXTENSION_TEXT.exec(text.trim());
  if (!match) return null;
  return { base: normaliseNumber(match[1]), extension: match[2] };
}

/** The extension digits from the first to the last, keeping the width so `0003` stays `0003`. */
function expandExtensions(first: string, last: string): string[] | string {
  if (first.length !== last.length) return 'The first and last extension must have the same number of digits.';
  const from = Number(first);
  const to = Number(last);
  if (to < from) return 'The first extension comes after the last extension.';
  if (to - from + 1 > MAX_EXTENSIONS_PER_BASE) {
    return `A row can hold at most ${MAX_EXTENSIONS_PER_BASE.toLocaleString('en-US')} extensions.`;
  }
  const width = first.length;
  return Array.from({ length: to - from + 1 }, (_, index) => String(from + index).padStart(width, '0'));
}

/**
 * Checks rows of extension numbers. An extension always sits where its base number sits, so a base number
 * that is already in the inventory decides the site, and a different site on the row is an error. A base
 * number that is not in the inventory yet needs a country (and a site, or none for countrywide), which
 * every row of that base may repeat or leave to the first row that names it.
 */
export async function resolveExtensions(
  inputs: RangeInput[],
  knownCountries: CountryOption[],
  knownSites: SiteOption[],
  knownBases: Map<string, KnownBase>
): Promise<ResolvedExtension[]> {
  const known = new Set(knownCountries.map((c) => c.code));
  const rows: ResolvedExtension[] = [];

  for (const input of inputs) {
    const errors: string[] = [];
    const first = parseExtensionNumber(input.start);
    const last = input.end.trim() ? parseExtensionNumber(input.end) : first;
    let base = first?.base ?? '';
    let extensions: string[] = [];

    if (!first || !last) {
      errors.push('Write extension numbers as +912012345678;ext=2001.');
    } else if (!BASE_NUMBER_PATTERN.test(first.base)) {
      errors.push('The base number must be in full international format, such as +912012345678.');
    } else if (first.base !== last.base) {
      errors.push('The first and last number must have the same base number.');
    } else if (first.extension.length > 8 || last.extension.length > 8) {
      errors.push('An extension can have at most 8 digits.');
    } else {
      const expanded = expandExtensions(first.extension, last.extension);
      if (typeof expanded === 'string') errors.push(expanded);
      else extensions = expanded;
    }
    if (!first) base = '';

    rows.push({
      row: input.row,
      base,
      extensions,
      countryCode: '',
      countryName: '',
      countryIsNew: false,
      site: '',
      siteKey: '',
      siteIsNew: false,
      similarSites: [],
      inherited: false,
      errors,
    });
  }

  // A base number that is not in the inventory takes its country and site from the first row that names one.
  const donor = new Map<string, RangeInput>();
  inputs.forEach((input, index) => {
    const base = rows[index].base;
    if (base && !donor.has(base) && input.country.trim()) donor.set(base, input);
  });

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const input = inputs[index];
    if (!row.base || row.errors.length) continue;

    const inventory = knownBases.get(row.base);
    if (inventory?.site) {
      const typed = cleanSiteName(input.site);
      const country = input.country.trim() ? findCountry(input.country, knownCountries) : null;
      if (
        (typed && foldSiteName(typed) !== foldSiteName(inventory.site.name)) ||
        (country && country.code !== inventory.site.countryCode.toUpperCase())
      ) {
        row.errors.push(
          `${row.base} is already in the inventory at ${inventory.site.name || 'Countrywide'} (${inventory.site.countryCode}). An extension sits where its base number sits: leave the country and site blank, or use the same ones.`
        );
        continue;
      }
      row.inherited = true;
      row.countryCode = inventory.site.countryCode.toUpperCase();
      row.countryName = knownCountries.find((c) => c.code === row.countryCode)?.name ?? row.countryCode;
      row.site = inventory.site.name;
      row.siteKey = inventory.site.key;
      continue;
    }

    const source = input.country.trim() ? input : donor.get(row.base);
    const country = source ? findCountry(source.country, knownCountries) : null;
    if (!country) {
      row.errors.push(
        source
          ? `"${source.country}" is not a recognised country. Use the two-letter code, for example IN.`
          : `${row.base} is not in the inventory yet. Give the country and site it belongs to, on this row or on another row of the same base number.`
      );
      continue;
    }
    const typedSite = cleanSiteName(source!.site);
    const sitesInCountry = knownSites.filter((s) => s.countryCode.toUpperCase() === country.code);
    const existing = typedSite
      ? (sitesInCountry.find((s) => s.name === typedSite) ??
        sitesInCountry.find((s) => foldSiteName(s.name) === foldSiteName(typedSite)))
      : sitesInCountry.find((s) => !s.name.trim());
    const site = existing ? existing.name : typedSite;
    row.countryCode = country.code;
    row.countryName = country.name;
    row.countryIsNew = !known.has(country.code);
    row.site = site;
    row.siteKey = existing ? existing.key : await locationKey(country.code, site);
    row.siteIsNew = !existing;
    row.similarSites = !existing && typedSite ? findSimilarSites(typedSite, sitesInCountry) : [];

    // A row of the same base that names a different country or site contradicts the one used.
    if (input.country.trim() && source === input) {
      const owner = donor.get(row.base);
      if (owner && owner !== input) {
        const other = findCountry(owner.country, knownCountries);
        if (other?.code !== country.code || foldSiteName(cleanSiteName(owner.site)) !== foldSiteName(typedSite)) {
          row.errors.push(`${row.base} is given a different country or site on row ${owner.row}. Use one site for every extension of a base number.`);
        }
      }
    }
  }

  // The same extension twice would be two requests for one number.
  const seen = new Map<string, number>();
  for (const row of rows) {
    if (row.errors.length) continue;
    const duplicated = row.extensions.find((extension) => {
      const key = joinExtension(row.base, extension);
      const before = seen.get(key);
      if (before !== undefined) return true;
      seen.set(key, row.row);
      return false;
    });
    if (duplicated) row.errors.push(`${joinExtension(row.base, duplicated)} appears more than once in the file.`);
  }

  return rows;
}

/** Why "Add numbers" cannot be pressed for the extension rows yet; null when nothing is in the way. */
export function extensionBlocker(rows: ResolvedExtension[], checking: boolean, buildError: string | null): string | null {
  if (checking) return 'Checking the extension numbers…';
  const invalid = rows.filter((r) => r.errors.length > 0);
  if (invalid.length) {
    const list = invalid.slice(0, 5).map((r) => r.row).join(', ');
    return `${invalid.length} extension row${invalid.length === 1 ? ' has' : 's have'} an error (row ${list}${invalid.length > 5 ? ', …' : ''}). One bad row blocks the whole request: correct it in the file and upload it again.`;
  }
  return buildError;
}
export function summariseExtensions(rows: ResolvedExtension[]) {
  const valid = rows.filter((r) => r.errors.length === 0);
  const groups = groupExtensions(valid);
  return {
    valid,
    invalid: rows.length - valid.length,
    groups,
    bases: groups.length,
    numbers: valid.reduce((total, r) => total + r.extensions.length, 0),
    basesToCreate: groups.filter((g) => !g.inherited).length,
    newSites: new Set(groups.filter((g) => g.siteIsNew).map((g) => `${g.countryCode}|${g.siteKey}`)).size,
    newCountries: new Set(groups.filter((g) => g.countryIsNew).map((g) => g.countryCode)).size,
  };
}

/** One entry per base number, with every extension asked for it. */
export function groupExtensions(rows: ResolvedExtension[]): ExtensionBase[] {
  const groups = new Map<string, ExtensionBase>();
  for (const row of rows) {
    if (row.errors.length || !row.base) continue;
    const existing = groups.get(row.base);
    if (existing) {
      existing.extensions.push(...row.extensions);
      continue;
    }
    groups.set(row.base, {
      base: row.base,
      extensions: [...row.extensions],
      countryCode: row.countryCode,
      countryName: row.countryName,
      countryIsNew: row.countryIsNew,
      site: row.site,
      siteKey: row.siteKey,
      siteIsNew: row.siteIsNew,
      inherited: row.inherited,
    });
  }
  return Array.from(groups.values());
}

interface SiteSpec {
  c: string;
  cn?: string;
  l: string;
  k: string;
}
interface EntrySpec {
  i?: number;
  b: string;
  e: string;
}

function specText(sites: SiteSpec[], entries: EntrySpec[], note: string): string {
  return JSON.stringify({ v: 1, t: 'ext', n: note, s: sites, x: entries });
}

export interface ExtensionRequest {
  spec: string;
  summary: string;
  numbers: number;
  bases: number;
}

/**
 * Packs the base numbers into as few requests as the limits allow. A request is a small JSON text, so a large
 * file becomes several requests; a base number with more extensions than fit is split across requests, which
 * is safe because the second part finds the base number already there.
 */
export function buildExtensionRequests(
  groups: ExtensionBase[],
  note: string
): { requests: ExtensionRequest[] } | { error: string } {
  if (!groups.length) return { error: 'Add at least one extension number.' };
  const trimmedNote = note.trim().slice(0, MAX_NOTE_LENGTH);

  const requests: ExtensionRequest[] = [];
  let sites: SiteSpec[] = [];
  let entries: EntrySpec[] = [];
  let numbers = 0;
  let first = '';

  const flush = () => {
    if (!entries.length) return;
    const bases = new Set(entries.map((e) => e.b)).size;
    requests.push({
      spec: specText(sites, entries, trimmedNote),
      summary: `Add ${numbers.toLocaleString('en-US')} extension number${numbers === 1 ? '' : 's'} on ${bases.toLocaleString('en-US')} base number${bases === 1 ? '' : 's'}: ${first}${bases > 1 ? '…' : ''}`,
      numbers,
      bases,
    });
    sites = [];
    entries = [];
    numbers = 0;
    first = '';
  };

  const siteSpec = (group: ExtensionBase): SiteSpec => ({
    c: group.countryCode,
    ...(group.countryIsNew ? { cn: group.countryName } : {}),
    l: group.site,
    k: group.siteKey,
  });

  for (const group of groups) {
    let remaining = group.extensions;
    while (remaining.length) {
      let take = Math.min(remaining.length, MAX_EXTENSIONS_PER_BASE, MAX_EXTENSIONS_PER_REQUEST);
      for (;;) {
        const candidateSites = [...sites];
        let index = -1;
        if (!group.inherited) {
          index = candidateSites.findIndex((s) => s.k === group.siteKey);
          if (index < 0) {
            candidateSites.push(siteSpec(group));
            index = candidateSites.length - 1;
          }
        }
        const entry: EntrySpec = {
          ...(index >= 0 ? { i: index } : {}),
          b: group.base,
          e: remaining.slice(0, take).join(','),
        };
        const candidate = [...entries, entry];
        const fits =
          specText(candidateSites, candidate, trimmedNote).length <= MAX_SPEC_LENGTH &&
          new Set(candidate.map((e) => e.b)).size <= MAX_BASES_PER_EXTENSION_REQUEST &&
          numbers + take <= MAX_EXTENSIONS_PER_REQUEST;
        if (fits) {
          sites = candidateSites;
          entries = candidate;
          numbers += take;
          if (!first) first = `${group.base};ext=${remaining[0]}`;
          remaining = remaining.slice(take);
          break;
        }
        if (entries.length) {
          flush();
          continue;
        }
        // Alone in an empty request and still too large: send fewer extensions of it now.
        take = Math.floor(take / 2);
        if (take < 1) return { error: 'An extension number request is too large to send.' };
      }
    }
  }
  flush();
  return { requests };
}
