/** Turns an Entra usage-location code (`AU`) into text a person can read (`Australia (AU)`). */
export function describeUsageLocation(code: string | null | undefined): string | null {
  const trimmed = code?.trim().toUpperCase();
  if (!trimmed) return null;
  if (!/^[A-Z]{2}$/.test(trimmed)) return trimmed;
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'region' }).of(trimmed);
    return name && name !== trimmed ? `${name} (${trimmed})` : trimmed;
  } catch {
    return trimmed;
  }
}
