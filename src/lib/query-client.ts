import { QueryClient } from '@tanstack/react-query';

/** 429 is Dataverse service protection; the rest are transient gateway failures. */
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const MAX_QUERY_RETRIES = 3;

// The SDK surfaces the HTTP status on PowerDataRuntimeHttpError but not the
// Retry-After header, so backoff is exponential rather than server-directed.
export function isRetryableError(error: unknown): boolean {
  const status = (error as { status?: number } | null | undefined)?.status;
  return typeof status === 'number' && RETRYABLE_STATUSES.has(status);
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
      refetchOnMount: true,
      retry: (failureCount, error) => failureCount < MAX_QUERY_RETRIES && isRetryableError(error),
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000) + Math.random() * 250,
      refetchOnWindowFocus: false,
      retryOnMount: false,
    },
    mutations: {
      // Assign/unassign write audit rows and record locks, so a blind retry
      // could double-apply. Left off deliberately.
      retry: false,
    },
  },
});
