/**
 * Extension numbers. Teams stores a Direct Routing extension number as one number, `+912066992000;ext=2070403`:
 * the part before `;ext=` is the base number and the digits after it are the extension. The base number is the
 * parent in the app; an extension is a row of its own that sits under it and shares its location.
 */

export const EXTENSION_MARKER = ';ext=';
const EXTENSION_PATTERN = /^(\+[1-9]\d{6,14});ext=(\d{1,8})$/;
export const BASE_NUMBER_PATTERN = /^\+[1-9]\d{6,14}$/;

export interface ExtensionParts {
  base: string;
  /** Digits as written, so a leading zero is kept. */
  extension: string;
}

export function isExtensionNumber(number: string | null | undefined): boolean {
  return !!number && number.includes(EXTENSION_MARKER);
}

/** The base number and extension of a valid extension number; null for any other number. */
export function splitExtension(number: string | null | undefined): ExtensionParts | null {
  const match = EXTENSION_PATTERN.exec((number ?? '').trim());
  return match ? { base: match[1], extension: match[2] } : null;
}

/** The base number of an extension number, or the number itself when it has no extension. */
export function baseNumberOf(number: string): string {
  const at = number.indexOf(EXTENSION_MARKER);
  return at < 0 ? number : number.slice(0, at);
}

export function joinExtension(base: string, extension: string): string {
  return `${base}${EXTENSION_MARKER}${extension}`;
}

/** Same-length numbers order as text; a shorter number is smaller. Extensions order by base, then by extension. */
export function compareNumbersWithExtensions(a: string, b: string): number {
  const baseA = baseNumberOf(a);
  const baseB = baseNumberOf(b);
  if (baseA !== baseB) {
    if (baseA.length !== baseB.length) return baseA.length - baseB.length;
    return baseA < baseB ? -1 : 1;
  }
  const extA = a.slice(baseA.length + EXTENSION_MARKER.length);
  const extB = b.slice(baseB.length + EXTENSION_MARKER.length);
  if (a.length === baseA.length) return b.length === baseB.length ? 0 : -1;
  if (b.length === baseB.length) return 1;
  if (extA.length !== extB.length) return extA.length - extB.length;
  return extA < extB ? -1 : extA > extB ? 1 : 0;
}

/**
 * The numbers that are only a parent: every base number that has at least one extension. They hold the
 * extensions, are never counted as numbers of their own and cannot be assigned or unassigned.
 */
export function baseNumbersWithExtensions(numbers: Iterable<string>): Set<string> {
  const bases = new Set<string>();
  for (const number of numbers) {
    const at = number.indexOf(EXTENSION_MARKER);
    if (at > 0) bases.add(number.slice(0, at));
  }
  return bases;
}

export const BASE_HAS_EXTENSIONS_MESSAGE =
  'This number has extensions. Assign or unassign one of its extensions instead.';

/** The range tag of a base number created only to hold extensions. It is a label, not a range of numbers. */
export const EXTENSION_BASE_TAG = 'Extension numbers';
