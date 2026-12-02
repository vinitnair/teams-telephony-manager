/**
 * Search rules shared by the Phone Number Management and Assignment History pages.
 *
 *  - A phone-like term (digits with spaces, dashes, brackets or a leading +) matches the digits of a number,
 *    so `61 2 7227 0600`, `(61) 2-7227-0600` and `+61272270600` all find the same number.
 *  - Any other term is split into words and every word has to match (`sydney 0600` finds Sydney numbers that
 *    contain 0600), so word order does not matter.
 *  - A status word matches the start of a status the row has, so `assigned` no longer finds `Unassigned`.
 */

export interface SearchQuery {
  /** The trimmed, lower-case text as typed. */
  text: string;
  /** Lower-case words, for an ordinary term. */
  words: string[];
  /** The digits of a phone-like term; '' for an ordinary term. */
  digits: string;
}

const PHONE_LIKE = /^[+\d\s().-]+$/;

/** Splits a typed term into the form the matchers use. */
export function parseSearch(raw: string): SearchQuery {
  const text = raw.trim().toLowerCase();
  const digits = text.replace(/\D/g, '');
  const phoneLike = PHONE_LIKE.test(text) && digits.length >= 3;
  return { text, words: text.split(/\s+/).filter(Boolean), digits: phoneLike ? digits : '' };
}

/** True when the term is only a phone number, so a directory lookup by name would find nothing. */
export function isPhoneSearch(raw: string): boolean {
  return parseSearch(raw).digits !== '';
}

/**
 * The digits of a number for matching: the base number's digits, then `x`, then the extension's. The marker keeps
 * an extension's digits apart from the base's, so the two can be told apart when a number is shown.
 */
export function numberDigits(number: string | null | undefined): string {
  if (!number) return '';
  const at = number.indexOf(';ext=');
  if (at < 0) return number.replace(/\D/g, '');
  return `${number.slice(0, at).replace(/\D/g, '')}x${number.slice(at + 5).replace(/\D/g, '')}`;
}

const ASSIGNED_WORDS: readonly string[] = ['assigned'];
const FREE_WORDS: readonly string[] = ['available', 'unassigned'];
const ASSIGNED_LOCKED_WORDS: readonly string[] = ['assigned', 'processing'];
const FREE_LOCKED_WORDS: readonly string[] = ['available', 'unassigned', 'processing'];

/** The words a row's status can be searched by. Shared arrays, so indexing a large estate allocates nothing per row. */
export function statusWords(isAssigned: boolean, isLocked = false): readonly string[] {
  if (isLocked) return isAssigned ? ASSIGNED_LOCKED_WORDS : FREE_LOCKED_WORDS;
  return isAssigned ? ASSIGNED_WORDS : FREE_WORDS;
}

/**
 * Does a row match? `text` is the row's lower-case searchable text, `digits` its number from `numberDigits`, and
 * `statuses` its status words.
 */
export function matchesSearch(query: SearchQuery, text: string, digits: string, statuses: readonly string[] = []): boolean {
  if (!query.text) return true;
  if (query.digits) {
    // A + keeps the number whole (`+6127`); otherwise any run of the digits is enough.
    return digits.replace('x', '').includes(query.digits) || text.includes(query.text);
  }
  return query.words.every((word) => text.includes(word) || statuses.some((status) => status.startsWith(word)));
}
