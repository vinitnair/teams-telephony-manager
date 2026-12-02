/**
 * The number-range tag stored on each phone record keeps only the last four digits
 * (`#8100 - #8999`). The tree shows the whole range instead, worked out from the numbers
 * the group actually holds, so no stored data has to change.
 */

export interface RangeExtent {
  start: string;
  end: string;
}

/** Numbers of the same length order correctly as plain text; a shorter number is smaller. */
export function compareNumbers(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function rangeExtentKey(country: string, location: string, tag: string): string {
  return `${country}|${location}|${tag}`;
}

/** First and last number of every group, in one pass over the estate. */
export function buildRangeExtents(
  items: Iterable<{ key: string; telephonenumber: string }>
): Map<string, RangeExtent> {
  const extents = new Map<string, RangeExtent>();
  for (const { key, telephonenumber } of items) {
    if (!telephonenumber) continue;
    const current = extents.get(key);
    if (!current) {
      extents.set(key, { start: telephonenumber, end: telephonenumber });
      continue;
    }
    if (compareNumbers(telephonenumber, current.start) < 0) current.start = telephonenumber;
    if (compareNumbers(telephonenumber, current.end) > 0) current.end = telephonenumber;
  }
  return extents;
}

/** `+61272270600 – +61272270821`, a single number alone, or the stored tag when nothing better is known. */
export function formatRangeLabel(extent: RangeExtent | undefined, fallback: string): string {
  if (!extent) return fallback;
  return extent.start === extent.end ? extent.start : `${extent.start} – ${extent.end}`;
}
