import { useMemo, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useCreateOffboardingRequest, useImportedRangeSearch, type ImportedRange } from '@/data/hooks';
import { useUser } from '@/hooks/use-user';
import { SEARCH_MIN_CHARS } from '@/lib/utils';
import {
  MAX_REASON_LENGTH,
  buildOffboardingSpec,
  describeRange,
  parseOffboardingInput,
  textForTarget,
  type RemovalTarget,
} from '@/lib/offboarding';

interface OffboardingRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target?: RemovalTarget | null;
}

const MIN_REASON_LENGTH = 5;

export function OffboardingRequestDialog({ open, onOpenChange, target }: OffboardingRequestDialogProps) {
  const [typedText, setText] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [search, setSearch] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const { data: user } = useUser();
  const { data: matches, isFetching: searching } = useImportedRangeSearch(search);
  const createRequest = useCreateOffboardingRequest();
  const targeted = target ? textForTarget(target, from, to) : null;
  const text = targeted ? targeted.text : typedText;
  const parsed = useMemo(() => parseOffboardingInput(text), [text]);

  const canSubmit =
    parsed.ranges.length > 0 &&
    parsed.errors.length === 0 &&
    !targeted?.error &&
    reason.trim().length >= MIN_REASON_LENGTH &&
    confirmed &&
    !createRequest.isPending;

  const reset = () => {
    setText('');
    setFrom('');
    setTo('');
    setReason('');
    setSearch('');
    setConfirmed(false);
  };

  const addRange = (range: ImportedRange) => {
    const line = range.start === range.end ? range.start : `${range.start} - ${range.end}`;
    setText((current) => (current.trim() ? `${current.trimEnd()}\n${line}` : line));
  };

  const submit = async () => {
    try {
      const spec = buildOffboardingSpec(parsed.ranges, reason);
      const summary = target
        ? `Remove ${
            { number: 'number', range: 'range', subset: 'part of range', extension: 'extension', base: 'base number and all its extensions' }[
              target.kind
            ]
          }: ${parsed.ranges
            .map(describeRange)
            .join('; ')}`
        : `Offboard ${parsed.ranges.length} range${parsed.ranges.length === 1 ? '' : 's'}: ${parsed.ranges
            .slice(0, 3)
            .map(describeRange)
            .join('; ')}${parsed.ranges.length > 3 ? '…' : ''}`;
      await createRequest.mutateAsync({ spec, summary, requestedBy: user?.userPrincipalName });
      toast.success('Offboarding request submitted for approval. Nothing is removed until the approver approves it.');
      reset();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The request could not be submitted.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (createRequest.isPending ? undefined : onOpenChange(next))}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{target ? 'Request removal of numbers' : 'Request number offboarding'}</DialogTitle>
          <DialogDescription>
            {target
              ? 'Review what will be removed from Microsoft Teams and from this app. '
              : 'Choose individual numbers or whole ranges to remove from Microsoft Teams and from this app. '}
            The request goes to the configured approver; nothing changes until it is approved. Only unassigned numbers can be
            removed, up to 4,999 numbers per request.
          </DialogDescription>
        </DialogHeader>

        {target && (
          <div className="space-y-3 rounded-md border border-border bg-muted/30 p-3 text-sm">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">
                {
                  {
                    number: 'Number',
                    range: 'Whole range',
                    subset: 'Part of a range',
                    extension: 'Extension',
                    base: 'Base number and all its extensions',
                  }[target.kind]
                }
              </p>
              <p className="font-mono font-medium">
                {target.kind === 'base' ? `${target.start} and all its extensions` : describeRange({ s: target.start, e: target.end })}
              </p>
              {target.place && <p className="text-xs text-muted-foreground">{target.place}</p>}
            </div>
            {target.kind === 'subset' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="offboarding-from">First number to remove</Label>
                  <Input
                    id="offboarding-from"
                    className="font-mono"
                    inputMode="tel"
                    placeholder={target.start}
                    value={from}
                    onChange={(event) => setFrom(event.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="offboarding-to">Last number to remove</Label>
                  <Input
                    id="offboarding-to"
                    className="font-mono"
                    inputMode="tel"
                    placeholder={target.end}
                    value={to}
                    onChange={(event) => setTo(event.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">Leave blank to remove just the first number.</p>
                </div>
              </div>
            )}
            {targeted?.error && <p className="text-sm text-destructive">{targeted.error}</p>}
          </div>
        )}

        {!target && (
        <div className="space-y-2">
          <Label htmlFor="offboarding-range-search">Find an imported range</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              id="offboarding-range-search"
              className="pl-9"
              placeholder={`Site, country or number (at least ${SEARCH_MIN_CHARS} characters)`}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {search.trim().length >= SEARCH_MIN_CHARS && (
            <div className="max-h-44 overflow-y-auto rounded-md border border-border">
              {searching && !matches ? (
                <Skeleton className="m-2 h-8" />
              ) : matches && matches.length > 0 ? (
                matches.map((range) => (
                  <div
                    key={`${range.start}|${range.end}`}
                    className="flex items-center justify-between gap-3 border-b border-border/70 px-3 py-2 text-sm last:border-b-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono">{describeRange({ s: range.start, e: range.end })}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[range.location, range.country].filter(Boolean).join(' · ') || 'No site'}
                        {range.numberCount ? ` · ${range.numberCount} numbers` : ''}
                      </p>
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={() => addRange(range)}>
                      <Plus className="mr-1 h-3.5 w-3.5" /> Add
                    </Button>
                  </div>
                ))
              ) : (
                <p className="p-3 text-sm text-muted-foreground">No imported range matches that text.</p>
              )}
            </div>
          )}
        </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="offboarding-numbers">Numbers and ranges to remove</Label>
          <textarea
            id="offboarding-numbers"
            rows={target ? 2 : 5}
            readOnly={!!target}
            className="border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 w-full rounded-md border bg-transparent px-3 py-2 font-mono text-sm shadow-xs outline-none focus-visible:ring-[3px]"
            placeholder={'One per line, for example:\n+33157990710\n+33157990720 - +33157990799\n+912012345678;ext=2001 - 2010\n+912012345678;ext=*  (the base number and all its extensions)'}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {parsed.errors.length > 0 ? (
            <ul className="space-y-1 text-sm text-destructive">
              {parsed.errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          ) : parsed.ranges.length > 0 ? (
            <div className="flex items-start justify-between gap-3 rounded-md bg-muted/50 p-3 text-sm">
              <div>
                <p className="font-medium">
                  {parsed.ranges.length} range{parsed.ranges.length === 1 ? '' : 's'}, covering up to {parsed.span.toLocaleString()} numbers
                  {parsed.ranges.some((range) => range.x) ? ' (a base number with all its extensions is counted as about 1,000)' : ''}
                </p>
                <p className="text-muted-foreground">
                  The exact numbers, and whether each is eligible, are worked out when the request is checked.
                </p>
              </div>
              {!target && (
                <Button type="button" variant="ghost" size="icon" aria-label="Clear" onClick={() => setText('')}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          ) : null}
        </div>

        <div className="space-y-2">
          <Label htmlFor="offboarding-reason">Reason</Label>
          <Input
            id="offboarding-reason"
            maxLength={MAX_REASON_LENGTH}
            placeholder="Why are these numbers being removed?"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <span>
            I understand that, once approved, these numbers are permanently released from Microsoft Teams and deleted from Teams
            Telephony Manager.
          </span>
        </label>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={createRequest.isPending}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={!canSubmit}>
            {createRequest.isPending ? 'Submitting…' : 'Submit for approval'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
