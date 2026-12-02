/** The request text a user types or pastes, turned into the exact ranges that are sent for approval. */
import { compareNumbers } from '@/lib/range-label';

export interface OffboardingRange {
  s: string;
  e: string;
  /** 1: `s` is a base number, and the request is for it together with every one of its extensions. */
  x?: 1;
}

export interface ParsedOffboardingInput {
  ranges: OffboardingRange[];
  errors: string[];
  /** Upper bound on how many numbers the ranges can cover; the server decides what actually exists. */
  span: number;
}

export const E164_PATTERN = /^\+[1-9]\d{6,14}$/;
const EXTENSION_NUMBER = /^(\+[1-9]\d{6,14});ext=(\d{1,8})$/;
const ALL_EXTENSIONS = /^(\+[1-9]\d{6,14});ext=\*$/;
/** What the extensions of one base number are assumed to add up to when a request names all of them. */
const ASSUMED_EXTENSIONS_PER_BASE = 1_001;
export const MAX_RANGES = 90;
/** Wider than any directory range; stops a typo from asking for millions of numbers. */
export const MAX_SPAN = 10_000;
export const MAX_REASON_LENGTH = 200;
const MAX_SPEC_LENGTH = 3900;

const SEPARATORS = /\s*(?:–|—|-|\.\.|\bto\b)\s*/i;

function spanOf(range: OffboardingRange): number {
  if (range.x) return ASSUMED_EXTENSIONS_PER_BASE;
  const first = EXTENSION_NUMBER.exec(range.s);
  const last = EXTENSION_NUMBER.exec(range.e);
  if (first && last) return Number(last[2]) - Number(first[2]) + 1;
  return Number(BigInt(range.e.slice(1)) - BigInt(range.s.slice(1))) + 1;
}

/** Extension ranges of one base number and width that overlap or touch become one. */
function mergeExtensionRanges(ranges: OffboardingRange[]): OffboardingRange[] {
  const key = (range: OffboardingRange) => {
    const parts = EXTENSION_NUMBER.exec(range.s)!;
    return { base: parts[1], width: parts[2].length, from: Number(parts[2]), to: Number(EXTENSION_NUMBER.exec(range.e)![2]) };
  };
  const sorted = [...ranges].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka.base !== kb.base ? (ka.base < kb.base ? -1 : 1) : ka.width !== kb.width ? ka.width - kb.width : ka.from - kb.from;
  });
  const merged: { base: string; width: number; from: number; to: number }[] = [];
  for (const range of sorted) {
    const current = key(range);
    const last = merged[merged.length - 1];
    if (last && last.base === current.base && last.width === current.width && current.from <= last.to + 1) {
      last.to = Math.max(last.to, current.to);
    } else {
      merged.push(current);
    }
  }
  return merged.map(({ base, width, from, to }) => ({
    s: `${base};ext=${String(from).padStart(width, '0')}`,
    e: `${base};ext=${String(to).padStart(width, '0')}`,
  }));
}

/** Overlapping or touching ranges of the same length become one, so the approver sees the real set. */
function mergeRanges(ranges: OffboardingRange[]): OffboardingRange[] {
  const sorted = [...ranges].sort((a, b) =>
    a.s.length !== b.s.length ? a.s.length - b.s.length : a.s < b.s ? -1 : a.s > b.s ? 1 : 0
  );
  const merged: OffboardingRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && last.s.length === range.s.length && BigInt(range.s.slice(1)) <= BigInt(last.e.slice(1)) + 1n) {
      if (BigInt(range.e.slice(1)) > BigInt(last.e.slice(1))) last.e = range.e;
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

export function parseOffboardingInput(text: string): ParsedOffboardingInput {
  const errors: string[] = [];
  const plain: OffboardingRange[] = [];
  const extensions: OffboardingRange[] = [];
  const withAll = new Set<string>();
  // A semicolon separates entries, except the one inside `;ext=`.
  const entries = text
    .split(/[\r\n,]+|;(?!ext=)/)
    .map((entry) => entry.trim())
    .filter(Boolean);

  for (const entry of entries) {
    const all = ALL_EXTENSIONS.exec(entry);
    if (all) {
      withAll.add(all[1]);
      continue;
    }
    const parts = entry.split(SEPARATORS).map((part) => part.trim()).filter(Boolean);
    if (parts.length === 0 || parts.length > 2) {
      errors.push(`"${entry}" is not a number or a range.`);
      continue;
    }
    const [start, rawEnd = start] = parts;
    const first = EXTENSION_NUMBER.exec(start);
    if (first || start.includes(';ext=') || rawEnd.includes(';ext=')) {
      // `+base;ext=0001 - 0099` is shorthand for `+base;ext=0001 - +base;ext=0099`.
      const end = first && /^\d{1,8}$/.test(rawEnd) ? `${first[1]};ext=${rawEnd}` : rawEnd;
      const last = EXTENSION_NUMBER.exec(end);
      if (!first || !last) {
        errors.push(`"${entry}" must use extension numbers such as +912012345678;ext=2001.`);
      } else if (first[1] !== last[1]) {
        errors.push(`"${entry}": both ends of a range of extensions must have the same base number.`);
      } else if (first[2].length !== last[2].length) {
        errors.push(`"${entry}": both ends of a range of extensions must have the same number of digits.`);
      } else if (Number(first[2]) > Number(last[2])) {
        errors.push(`"${entry}": the range starts after it ends.`);
      } else {
        extensions.push({ s: start, e: end });
      }
      continue;
    }
    if (!E164_PATTERN.test(start) || !E164_PATTERN.test(rawEnd)) {
      errors.push(`"${entry}" must use full international numbers such as +33157990710.`);
      continue;
    }
    if (start.length !== rawEnd.length) {
      errors.push(`"${entry}": both ends of a range must have the same length.`);
      continue;
    }
    if (BigInt(start.slice(1)) > BigInt(rawEnd.slice(1))) {
      errors.push(`"${entry}": the range starts after it ends.`);
      continue;
    }
    plain.push({ s: start, e: rawEnd });
  }

  // Naming a base number with all its extensions covers any single extension of it.
  const ranges: OffboardingRange[] = [
    ...mergeRanges(plain),
    ...mergeExtensionRanges(extensions.filter((range) => !withAll.has(EXTENSION_NUMBER.exec(range.s)![1]))),
    ...Array.from(withAll).sort().map((base): OffboardingRange => ({ s: base, e: base, x: 1 })),
  ];
  const span = ranges.reduce((total, range) => total + spanOf(range), 0);
  if (ranges.length > MAX_RANGES) errors.push(`Too many ranges (${ranges.length}); the limit is ${MAX_RANGES} per request.`);
  if (span > MAX_SPAN) errors.push(`The ranges cover up to ${span.toLocaleString()} numbers; narrow them to ${MAX_SPAN.toLocaleString()} or fewer.`);
  return { ranges, errors, span };
}

export function buildOffboardingSpec(ranges: OffboardingRange[], reason: string): string {
  const spec = JSON.stringify({ v: 1, ranges, reason: reason.trim().slice(0, MAX_REASON_LENGTH) });
  if (spec.length > MAX_SPEC_LENGTH) throw new Error('The request is too large. Split it into smaller requests.');
  return spec;
}

export function describeRange(range: OffboardingRange): string {
  if (range.x) return `${range.s} and all its extensions`;
  return range.s === range.e ? range.s : `${range.s} to ${range.e}`;
}

/** What the tree asks to remove: one number, a whole range, part of a range, one extension or a base with all its extensions. */
export interface RemovalTarget {
  kind: 'number' | 'range' | 'subset' | 'extension' | 'base';
  start: string;
  end: string;
  /** Where the numbers sit, shown to the requester, for example "SYDNEY · Australia". */
  place?: string;
}

/** The request text for a target, or why a partly typed subset cannot be used yet. */
export function textForTarget(target: RemovalTarget, from: string, to: string): { text: string; error: string | null } {
  if (target.kind === 'number' || target.kind === 'extension') return { text: target.start, error: null };
  if (target.kind === 'base') return { text: `${target.start};ext=*`, error: null };
  if (target.kind === 'range') {
    return { text: target.start === target.end ? target.start : `${target.start} - ${target.end}`, error: null };
  }
  const start = from.trim();
  const end = to.trim() || start;
  if (!start) return { text: '', error: null };
  if (start.length !== target.start.length || end.length !== target.start.length) {
    return { text: '', error: `Use full numbers of the same length as the range, for example ${target.start}.` };
  }
  if (compareNumbers(start, end) > 0) return { text: '', error: 'The first number comes after the last number.' };
  if (compareNumbers(start, target.start) < 0 || compareNumbers(end, target.end) > 0) {
    return { text: '', error: `Choose numbers inside ${target.start} to ${target.end}.` };
  }
  return { text: start === end ? start : `${start} - ${end}`, error: null };
}
