import { describe, expect, it } from 'vitest';
import { isRetryableError } from '@/lib/query-client';

describe('isRetryableError', () => {
  it('retries service protection and transient gateway failures', () => {
    for (const status of [408, 429, 500, 502, 503, 504]) {
      expect(isRetryableError({ message: 'failed', status })).toBe(true);
    }
  });

  it('does not retry client errors', () => {
    for (const status of [400, 401, 403, 404, 412]) {
      expect(isRetryableError({ message: 'failed', status })).toBe(false);
    }
  });

  it('does not retry errors with no status', () => {
    // unwrap() throws a plain Error when the SDK reports no HTTP status; retrying
    // those would mask genuine bugs behind four slow attempts.
    expect(isRetryableError(new Error('Dataverse request failed'))).toBe(false);
    expect(isRetryableError(null)).toBe(false);
    expect(isRetryableError(undefined)).toBe(false);
  });
});
