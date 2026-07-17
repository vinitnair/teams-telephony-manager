/**
 * PII masking for screenshots only.
 *
 * This exists solely to capture privacy-safe screenshots/demos — it is NOT a
 * security control and must not be relied on in production. When the
 * `VITE_MASK_PII` environment variable is set to `"true"`, phone numbers and
 * email addresses are masked and the signed-in identity is replaced with a
 * generic sample user before anything is rendered. When the flag is
 * unset/false (the default, including all normal production use), values
 * render unchanged.
 */
export const MASK_PII = import.meta.env.VITE_MASK_PII === 'true';

/** Sample identity shown in place of the real signed-in user when masking. */
export const SAMPLE_USER = {
  fullName: 'Admin User',
  userPrincipalName: 'admin@contoso.com',
} as const;

/**
 * Masks the middle of a phone number, keeping only the last two digits.
 * Returns the original value when masking is disabled.
 */
export function maskPhone(value?: string | null): string {
  if (!value) return value ?? '';
  if (!MASK_PII) return value;
  const digits = value.replace(/\D/g, '');
  if (digits.length < 2) return '•••';
  return `+•• ••• ••${digits.slice(-2)}`;
}

/**
 * Masks an email / UPN, keeping only the first character and the TLD.
 * Returns the original value when masking is disabled.
 */
export function maskEmail(value?: string | null): string {
  if (!value) return value ?? '';
  if (!MASK_PII) return value;
  const at = value.indexOf('@');
  if (at < 1) return '•••';
  const tld = value.slice(at + 1).match(/\.([a-z]{2,})$/i);
  return `${value[0]}•••@•••.${tld ? tld[1] : 'com'}`;
}

/**
 * Replaces the name of whoever performed an action (the signed-in operator)
 * with the sample user when masking, so live operator identities never appear.
 */
export function maskActor(value?: string | null): string {
  if (!MASK_PII) return value ?? '';
  return SAMPLE_USER.fullName;
}
