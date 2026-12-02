import { E164_PATTERN } from '@/lib/offboarding';
import { compareNumbers } from '@/lib/range-label';

/** A single range may hold at most this many numbers. */
export const MAX_RANGE_SIZE = 10_000;
/** One request is processed by the flow in one go, so it is bounded in ranges and in numbers. */
export const MAX_RANGES_PER_REQUEST = 30;
export const MAX_NUMBERS_PER_REQUEST = 30_000;
/** vn_requestsummary holds 4,000 characters. */
const MAX_SPEC_LENGTH = 3900;
export const MAX_NOTE_LENGTH = 200;
/** The flow builds numbers from the last six digits, so a range may not cross a 1,000,000 boundary. */
const SUFFIX_DIGITS = 6;

export interface RangeInput {
  /** 1-based row number in the pasted text or file, used in messages. */
  row: number;
  country: string;
  site: string;
  start: string;
  end: string;
}

export interface CountryOption {
  code: string;
  name: string;
}

export interface SiteOption {
  /** The value of vn_locationid, for example `au||sydney|4ac365`. */
  key: string;
  /** vn_city as stored, for example `SYDNEY`. */
  name: string;
  countryCode: string;
  /** The record id, which a phone number's location points at. */
  id?: string;
}

export interface ResolvedRange {
  row: number;
  countryCode: string;
  countryName: string;
  countryIsNew: boolean;
  /** The site as it will be stored. Blank means countrywide. */
  site: string;
  siteKey: string;
  siteIsNew: boolean;
  /** Existing sites in the same country that look like a mistyped version of a new one. */
  similarSites: string[];
  start: string;
  end: string;
  count: number;
  tag: string;
  errors: string[];
}

// ISO 3166-1 alpha-2 codes, so a range can be added in a country the app has not used before.
export const ISO_COUNTRY_CODES =
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(
    ' '
  );

export function countryNameFor(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Letter case, accents, spaces and punctuation are ignored when comparing sites. */
export function foldSiteName(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** The report writes N/A, a bare number or nothing where a site is unknown; all of those mean countrywide. */
export function cleanSiteName(value: string): string {
  const text = value.trim();
  if (!text || /^n\/a$/i.test(text) || /^[+\d\s().-]+$/.test(text)) return '';
  return text;
}

/**
 * The location key the directory import uses, so a site created here is the same record the import
 * would create: country, then the readable name, then a hash that keeps `LONDON` and `London` apart.
 */
export async function locationKey(countryCode: string, site: string): Promise<string> {
  const text = site.trim();
  const prefix = `${countryCode.trim().toLowerCase()}||`;
  if (!text) return prefix;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const hash = Array.from(new Uint8Array(digest).slice(0, 3), (b) => b.toString(16).padStart(2, '0')).join('');
  const readable = text.toLowerCase().replace(/[^\p{L}\p{N}\-_.]/gu, '');
  return `${prefix}${readable}|${hash}`;
}

/** Optimal string alignment distance: a swapped pair of letters ("Sydeny") counts as one edit. */
function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const rows = Array.from({ length: a.length + 1 }, (_, i) => {
    const row = new Array<number>(b.length + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
  }
  return rows[a.length][b.length];
}

/** Existing sites whose names are one or two characters away from a new one, such as `Sydeny` and `Sydney`. */
export function findSimilarSites(site: string, existing: SiteOption[]): string[] {
  const folded = foldSiteName(site);
  if (folded.length < 4) return [];
  return existing
    .filter((candidate) => {
      const other = foldSiteName(candidate.name);
      return other !== folded && editDistance(folded, other) <= (folded.length >= 8 ? 2 : 1);
    })
    .map((candidate) => candidate.name)
    .slice(0, 3);
}

// ── Reading pasted text and files ────────────────────────────────────────────

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (char === '"') quoted = false;
      else current += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) {
      cells.push(current.trim());
      current = '';
    } else current += char;
  }
  cells.push(current.trim());
  return cells;
}

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Turns rows of cells into ranges. A header row is used when there is one (the directory workbook's
 * `Country`, `CountryCode`, `Location`, `StartNumber`, `EndNumber` work as they are); otherwise the
 * order is country code, site, first number, last number.
 */
export function rowsToRangeInputs(rows: string[][]): { inputs: RangeInput[]; errors: string[] } {
  const errors: string[] = [];
  const inputs: RangeInput[] = [];
  const meaningful = rows.map((cells, index) => ({ cells, row: index + 1 })).filter(({ cells }) => cells.some((c) => c.trim()));
  if (!meaningful.length) return { inputs, errors };

  let columns = { country: 0, site: 1, start: 2, end: 3 };
  let body = meaningful;
  let positional = true;
  const header = meaningful[0].cells.map(squash);
  const find = (...names: string[]) => header.findIndex((cell) => names.includes(cell));
  const startAt = find('start', 'startnumber', 'rangestart', 'from', 'first');
  const endAt = find('end', 'endnumber', 'rangeend', 'to', 'last');
  if (startAt >= 0 && endAt >= 0) {
    positional = false;
    // A code column is preferred over a name column, because names are spelled in many ways.
    const codeAt = find('countrycode', 'code', 'iso', 'isocode');
    const nameAt = find('country', 'countryname');
    columns = {
      country: codeAt >= 0 ? codeAt : nameAt,
      site: find('site', 'location', 'city', 'office'),
      start: startAt,
      end: endAt,
    };
    body = meaningful.slice(1);
    if (columns.country < 0) errors.push('The first row must include a country column.');
  }

  for (const { cells, row } of body) {
    if (positional && cells.length < 4) {
      errors.push(`Row ${row}: expected country code, site, first number, last number.`);
      continue;
    }
    inputs.push({
      row,
      country: (cells[columns.country] ?? '').trim(),
      site: columns.site >= 0 ? (cells[columns.site] ?? '').trim() : '',
      start: (cells[columns.start] ?? '').trim(),
      end: (cells[columns.end] ?? '').trim(),
    });
  }
  return { inputs, errors };
}

/** Pasted lines: tab, semicolon or comma separated, decided line by line. */
export function parseRangeText(text: string): { inputs: RangeInput[]; errors: string[] } {
  const delimiterOf = (line: string) => (line.includes('\t') ? '\t' : line.includes(';') && !line.includes(',') ? ';' : ',');
  return rowsToRangeInputs(text.split(/\r?\n/).map((line) => splitCsvLine(line, delimiterOf(line))));
}

// ── Checking and resolving ───────────────────────────────────────────────────

export function rangeSize(start: string, end: string): number {
  return Number(BigInt(end.slice(1)) - BigInt(start.slice(1))) + 1;
}

/** `#0600 - #0821`, the same tag the directory import and Teams use. */
export function rangeTag(start: string, end: string): string {
  return `#${start.slice(-4)} - #${end.slice(-4)}`;
}

/**
 * Excel drops the leading "+" from a number cell and may show a long number as 6.12722706E+10, and people
 * type spaces or dashes. A number written as plain digits is read as international, because a national
 * number would start with 0 (and is still refused).
 */
export function normaliseNumber(text: string): string {
  let value = text.trim();
  if (/^\d+(\.\d+)?e\+?\d+$/i.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed)) value = String(parsed);
  }
  value = value.replace(/[\s().-]/g, '');
  return /^[1-9]\d{6,14}$/.test(value) ? `+${value}` : value;
}

export function findCountry(text: string, known: CountryOption[]): CountryOption | null {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return null;
  const listed = known.find((c) => c.code.toLowerCase() === wanted || c.name.toLowerCase() === wanted);
  if (listed) return listed;
  const code = wanted.toUpperCase();
  if (/^[A-Z]{2}$/.test(code) && ISO_COUNTRY_CODES.includes(code)) return { code, name: countryNameFor(code) };
  const byName = ISO_COUNTRY_CODES.find((c) => countryNameFor(c).toLowerCase() === wanted);
  return byName ? { code: byName, name: countryNameFor(byName) } : null;
}

export async function resolveRanges(
  inputs: RangeInput[],
  knownCountries: CountryOption[],
  knownSites: SiteOption[]
): Promise<ResolvedRange[]> {
  const known = new Set(knownCountries.map((c) => c.code));
  const resolved: ResolvedRange[] = [];

  for (const input of inputs) {
    const errors: string[] = [];
    const start = normaliseNumber(input.start);
    const end = input.end.trim() ? normaliseNumber(input.end) : start;

    if (!E164_PATTERN.test(start) || !E164_PATTERN.test(end)) {
      errors.push('Numbers must be in full international format, such as +61272270600.');
    } else if (start.length !== end.length) {
      errors.push('The first and last number must have the same length.');
    } else if (compareNumbers(start, end) > 0) {
      errors.push('The first number comes after the last number.');
    } else if (start.slice(0, -SUFFIX_DIGITS) !== end.slice(0, -SUFFIX_DIGITS)) {
      errors.push('The range crosses a 1,000,000 boundary. Split it into two ranges.');
    } else if (rangeSize(start, end) > MAX_RANGE_SIZE) {
      errors.push(`A range can hold at most ${MAX_RANGE_SIZE.toLocaleString('en-US')} numbers.`);
    }

    const country = findCountry(input.country, knownCountries);
    if (!country) errors.push(`"${input.country || 'blank'}" is not a recognised country. Use the two-letter code, for example AU.`);

    const typedSite = cleanSiteName(input.site);
    const sitesInCountry = country ? knownSites.filter((s) => s.countryCode.toUpperCase() === country.code) : [];
    // `LONDON` and `London` can both exist, so an exact spelling wins over a case-insensitive match.
    // A blank site is the country's countrywide location, which carries no name.
    const existing = typedSite
      ? (sitesInCountry.find((s) => s.name === typedSite) ??
        sitesInCountry.find((s) => foldSiteName(s.name) === foldSiteName(typedSite)))
      : sitesInCountry.find((s) => !s.name.trim());
    const site = existing ? existing.name : typedSite;
    const siteKey = country ? (existing ? existing.key : await locationKey(country.code, site)) : '';

    const valid = errors.length === 0;
    resolved.push({
      row: input.row,
      countryCode: country?.code ?? '',
      countryName: country?.name ?? '',
      countryIsNew: !!country && !known.has(country.code),
      site,
      siteKey,
      siteIsNew: !!country && !existing,
      similarSites: country && !existing && typedSite ? findSimilarSites(typedSite, sitesInCountry) : [],
      start,
      end,
      count: valid ? rangeSize(start, end) : 0,
      tag: valid ? rangeTag(start, end) : '',
      errors,
    });
  }

  // Two ranges in one request may not share a number.
  const usable = resolved.filter((r) => r.errors.length === 0).sort((a, b) => compareNumbers(a.start, b.start));
  for (let i = 1; i < usable.length; i++) {
    const before = usable[i - 1];
    const current = usable[i];
    if (before.start.length === current.start.length && compareNumbers(current.start, before.end) <= 0) {
      current.errors.push(`Overlaps the range on row ${before.row} (${before.start} to ${before.end}).`);
    }
  }

  return resolved;
}

export function summariseRanges(ranges: ResolvedRange[]) {
  const valid = ranges.filter((r) => r.errors.length === 0);
  return {
    valid,
    invalid: ranges.length - valid.length,
    numbers: valid.reduce((total, r) => total + r.count, 0),
    newSites: Array.from(new Set(valid.filter((r) => r.siteIsNew).map((r) => `${r.countryCode}|${r.site}`))).length,
    newCountries: Array.from(new Set(valid.filter((r) => r.countryIsNew).map((r) => r.countryCode))).length,
  };
}

/** The one request the flow processes; null with a reason when the input is too big or has errors. */
export function buildAddRangeRequest(
  ranges: ResolvedRange[],
  note: string
): { spec: string; summary: string } | { error: string } {
  if (!ranges.length) return { error: 'Add at least one range.' };
  if (ranges.some((r) => r.errors.length > 0)) return { error: 'Fix the rows marked with errors first.' };
  if (ranges.length > MAX_RANGES_PER_REQUEST) {
    return { error: `At most ${MAX_RANGES_PER_REQUEST} ranges can be added in one request. Split the file.` };
  }
  const total = ranges.reduce((sum, r) => sum + r.count, 0);
  if (total > MAX_NUMBERS_PER_REQUEST) {
    return { error: `At most ${MAX_NUMBERS_PER_REQUEST.toLocaleString('en-US')} numbers can be added in one request.` };
  }
  const spec = JSON.stringify({
    v: 1,
    t: 'add',
    n: note.trim().slice(0, MAX_NOTE_LENGTH),
    r: ranges.map((r) => ({
      c: r.countryCode,
      cn: r.countryIsNew ? r.countryName : undefined,
      l: r.site,
      k: r.siteKey,
      s: r.start,
      e: r.end,
    })),
  });
  if (spec.length > MAX_SPEC_LENGTH) return { error: 'The request is too large. Split it into smaller requests.' };
  const first = ranges[0];
  const summary = `Add ${ranges.length} range${ranges.length === 1 ? '' : 's'} (${total.toLocaleString('en-US')} numbers): ${first.start} to ${first.end}${
    ranges.length > 1 ? '…' : ''
  }`;
  return { spec, summary };
}

/** Why "Add numbers" cannot be pressed yet, in words the person can act on; null when nothing is in the way. */
export function submitBlocker(state: {
  ranges: ResolvedRange[];
  checking: boolean;
  problems: string[];
  buildError: string | null;
  needsConfirmation: boolean;
  confirmed: boolean;
}): string | null {
  if (state.problems.length) return state.problems[0];
  if (!state.ranges.length) return 'Enter a range, or upload a file, to continue.';
  if (state.checking) return 'Checking the ranges…';
  const invalid = state.ranges.filter((r) => r.errors.length > 0);
  if (invalid.length) {
    const rows = invalid.slice(0, 5).map((r) => r.row).join(', ');
    return `${invalid.length} row${invalid.length === 1 ? ' has' : 's have'} an error (row ${rows}${invalid.length > 5 ? ', …' : ''}). One bad row blocks the whole request: correct it in the file and upload it again.`;
  }
  if (state.buildError) return state.buildError;
  if (state.needsConfirmation && !state.confirmed) return 'Tick the spelling confirmation above the buttons to continue.';
  return null;
}
