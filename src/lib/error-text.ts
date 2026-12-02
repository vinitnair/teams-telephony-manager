export interface ErrorSummary {
  /** One short sentence a person can act on. */
  headline: string;
  /** The complete text, tidied, shown only when the person asks for the technical detail. */
  full: string;
  /** True when the full text says more than the headline. */
  hasMore: boolean;
}

const HEADLINE_MAX = 180;

/** Flow and runbook errors arrive as long run-together text; this keeps the first sentence as the headline. */
export function summariseError(text: string | null | undefined): ErrorSummary | null {
  const full = (text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!full) return null;

  const oneLine = full.replace(/\s*\n\s*/g, ' ');
  const sentence = /^.*?[.!?](?=\s|$)/.exec(oneLine)?.[0] ?? oneLine;
  let headline = sentence.length > HEADLINE_MAX ? `${sentence.slice(0, HEADLINE_MAX - 1).trimEnd()}…` : sentence;
  headline = headline.trim();
  return { headline, full, hasMore: oneLine.length > headline.length };
}

/** The empty-details message, depending on what the operation was and how it ended. */
export function emptyDetailsMessage(type: string | undefined, status: string | undefined): string {
  const state = (status ?? '').toLowerCase();
  if (['requested', 'validating'].includes(state)) return 'Numbers are listed here once the request has been checked.';
  if (['running', 'approved'].includes(state)) return 'The request is still running. Numbers are listed here as they are processed.';
  if (state === 'pendingapproval') return 'Waiting for the approver. The numbers are listed here once the request has been checked.';
  if (['failed', 'invalid', 'rejected', 'expired'].includes(state)) {
    return 'No numbers were recorded because the request stopped before any were processed. The reason is shown above.';
  }
  if ((type ?? '').toLowerCase() === 'directoryimport') return 'This import did not record any ranges.';
  return 'No numbers were recorded for this operation.';
}
