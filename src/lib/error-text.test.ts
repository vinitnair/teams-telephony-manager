import { describe, expect, it } from 'vitest';
import { emptyDetailsMessage, summariseError } from '@/lib/error-text';

describe('summariseError', () => {
  it('returns null for nothing', () => {
    expect(summariseError(null)).toBeNull();
    expect(summariseError('  \n ')).toBeNull();
  });

  it('keeps a short single sentence as it is', () => {
    expect(summariseError('The reason is missing.')).toEqual({
      headline: 'The reason is missing.',
      full: 'The reason is missing.',
      hasMore: false,
    });
  });

  it('uses the first sentence as the headline and keeps everything else for the detail', () => {
    const text =
      'The add-ranges flow stopped with an error. Numbers may already have been added; check the inventory before retrying. Select_Plan: The execution of template action failed.';
    const result = summariseError(text)!;
    expect(result.headline).toBe('The add-ranges flow stopped with an error.');
    expect(result.hasMore).toBe(true);
    expect(result.full).toBe(text);
  });

  it('shortens a very long first sentence', () => {
    const result = summariseError('x'.repeat(500))!;
    expect(result.headline.length).toBeLessThanOrEqual(180);
    expect(result.headline.endsWith('…')).toBe(true);
    expect(result.hasMore).toBe(true);
  });

  it('tidies whitespace and line breaks', () => {
    const result = summariseError('First line.\r\n\r\n\r\n\r\nSecond   line.')!;
    expect(result.full).toBe('First line.\n\nSecond line.');
    expect(result.headline).toBe('First line.');
  });
});

describe('emptyDetailsMessage', () => {
  it('explains each situation', () => {
    expect(emptyDetailsMessage('AddRange', 'Running')).toMatch(/still running/);
    expect(emptyDetailsMessage('AddRange', 'Requested')).toMatch(/once the request has been checked/);
    expect(emptyDetailsMessage('AddRange', 'Failed')).toMatch(/stopped before any were processed/);
    expect(emptyDetailsMessage('Offboarding', 'Invalid')).toMatch(/reason is shown above/);
    expect(emptyDetailsMessage('DirectoryImport', 'Completed')).toMatch(/did not record any ranges/);
    expect(emptyDetailsMessage(undefined, undefined)).toMatch(/No numbers were recorded/);
  });
});
