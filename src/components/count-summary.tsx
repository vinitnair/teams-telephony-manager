import { cn, formatCount } from '@/lib/utils';

interface CountSummaryProps {
  total: number;
  assigned: number;
  className?: string;
}

/**
 * The one way the app shows how many numbers a country, site or range holds, so every
 * level of the tree reads the same: Total, Assigned, Available.
 */
export function CountSummary({ total, assigned, className }: CountSummaryProps) {
  const available = Math.max(0, total - assigned);
  return (
    <dl
      className={cn('flex shrink-0 items-center gap-4 text-xs tabular-nums', className)}
      aria-label={`${formatCount(total)} total, ${formatCount(assigned)} assigned, ${formatCount(available)} available`}
    >
      <CountItem label="Total" value={total} strong />
      <CountItem label="Assigned" value={assigned} />
      <CountItem label="Available" value={available} />
    </dl>
  );
}

function CountItem({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className="flex w-[4.25rem] flex-col items-end leading-tight">
      <dd className={cn('font-mono', strong ? 'text-sm font-semibold text-foreground' : 'text-sm text-foreground/80')}>
        {formatCount(value)}
      </dd>
      <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</dt>
    </div>
  );
}
