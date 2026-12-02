import { useId, useState } from 'react';
import { AlertCircle, Check, ChevronDown, ChevronUp, Copy, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { summariseError } from '@/lib/error-text';
import { cn } from '@/lib/utils';

interface ErrorDetailProps {
  text: string | null | undefined;
  /** A smaller version for use inside a table cell. */
  compact?: boolean;
  /** `info` is for a note on something that worked, such as how many numbers were new. */
  tone?: 'error' | 'info';
  className?: string;
}

/**
 * Shows an error as a short headline, with the full technical text one click away in a scrollable,
 * copyable box, so a long run-together flow error never takes over the page.
 */
export function ErrorDetail({ text, compact = false, tone = 'error', className }: ErrorDetailProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const regionId = useId();
  const summary = summariseError(text);
  if (!summary) return null;
  const isError = tone === 'error';
  const Icon = isError ? AlertCircle : Info;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summary.full);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard access can be blocked inside the app frame; the text is still selectable.
    }
  };

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={cn(
        'rounded-md border',
        isError ? 'border-destructive/25 bg-destructive/5 text-destructive' : 'border-border bg-muted/40 text-muted-foreground',
        compact ? 'mt-1 px-2 py-1.5 text-xs' : 'px-3 py-2.5 text-sm',
        className
      )}
    >
      <div className="flex items-start gap-2">
        <Icon className={cn('mt-0.5 shrink-0', compact ? 'h-3.5 w-3.5' : 'h-4 w-4')} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className={cn('break-words leading-snug', isError && 'font-medium')}>{summary.headline}</p>
          {summary.hasMore && (
            <button
              type="button"
              className="mt-1 inline-flex items-center gap-1 text-xs font-medium underline-offset-2 hover:underline"
              aria-expanded={open}
              aria-controls={regionId}
              onClick={() => setOpen((value) => !value)}
            >
              {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              {open ? 'Hide technical detail' : 'Show technical detail'}
            </button>
          )}
        </div>
      </div>
      {open && (
        <div id={regionId} className="mt-2">
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded border border-border bg-muted/60 p-2 font-mono text-[11px] leading-relaxed text-foreground">
            {summary.full}
          </pre>
          <Button type="button" variant="ghost" size="sm" className="mt-1 h-7 px-2 text-xs text-foreground" onClick={() => void copy()}>
            {copied ? <Check className="mr-1 h-3 w-3" /> : <Copy className="mr-1 h-3 w-3" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      )}
    </div>
  );
}
