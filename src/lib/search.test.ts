import { describe, expect, it } from 'vitest';
import { isPhoneSearch, matchesSearch, numberDigits, parseSearch, statusWords } from '@/lib/search';

const row = (number: string, words: string, assigned = false) => {
  const text = `${number} ${words}`.toLowerCase();
  return { text, digits: numberDigits(number), statuses: statusWords(assigned) };
};
const find = (term: string, r: ReturnType<typeof row>) => matchesSearch(parseSearch(term), r.text, r.digits, r.statuses);

describe('search', () => {
  it('finds a number however it is typed', () => {
    const r = row('+61272270600', 'au australia sydney #0600 - #0699');
    for (const term of ['+61272270600', '61272270600', '+61 2 7227 0600', '(61) 2-7227-0600', '7227 06', '270600']) {
      expect(find(term, r), term).toBe(true);
    }
    expect(find('+61 2 7228', r)).toBe(false);
  });

  it('needs every word, in any order', () => {
    const r = row('+61272270600', 'au australia sydney');
    expect(find('sydney 0600', r)).toBe(true);
    expect(find('0600 sydney', r)).toBe(true);
    expect(find('sydney melbourne', r)).toBe(false);
  });

  it('keeps assigned and unassigned apart, and understands available', () => {
    const free = row('+61272270600', 'sydney', false);
    const used = row('+61272270601', 'sydney', true);
    expect(find('assigned', used)).toBe(true);
    expect(find('assigned', free)).toBe(false);
    expect(find('unassigned', free)).toBe(true);
    expect(find('unassigned', used)).toBe(false);
    expect(find('available', free)).toBe(true);
    expect(find('sydney assigned', free)).toBe(false);
    expect(find('unass', free)).toBe(true);
  });

  it('finds an extension by its base, its digits or the words ext and extension', () => {
    const ext = row('+912012345678;ext=2001', 'in india noida extension');
    expect(find('+912012345678', ext)).toBe(true);
    expect(find('912012345678', ext)).toBe(true);
    expect(find('+912012345678;ext=2001', ext)).toBe(true);
    expect(find('ext 2001', ext)).toBe(true);
    expect(find('extension noida', ext)).toBe(true);
    expect(find('ext 2002', ext)).toBe(false);
    expect(numberDigits('+912012345678;ext=2001')).toBe('912012345678x2001');
  });

  it('knows a phone-like term, so no directory lookup is made for it', () => {
    expect(isPhoneSearch('+61 2 7227')).toBe(true);
    expect(isPhoneSearch('12')).toBe(false);
    expect(isPhoneSearch('sydney')).toBe(false);
    expect(isPhoneSearch('joni 123')).toBe(false);
  });
});
