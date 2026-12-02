import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileUp, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useAddRangeOptions, useCreateAddRangeRequest, useCreateExtensionRequests, useExistingNumberCounts, useResolvedExtensions, useResolvedRanges } from '@/data/add-range-hooks';
import { useUser } from '@/hooks/use-user';
import {
  buildExtensionRequests,
  extensionBlocker,
  isExtensionInput,
  summariseExtensions,
} from '@/lib/add-extension';
import {
  ISO_COUNTRY_CODES,
  MAX_NOTE_LENGTH,
  MAX_NUMBERS_PER_REQUEST,
  MAX_RANGES_PER_REQUEST,
  MAX_RANGE_SIZE,
  buildAddRangeRequest,
  countryNameFor,
  parseRangeText,
  rowsToRangeInputs,
  submitBlocker,
  summariseRanges,
  type RangeInput,
} from '@/lib/add-range';
import { formatCount } from '@/lib/utils';
import { readWorkbookRows } from '@/lib/xlsx-reader';

interface AddRangeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type Mode = 'one' | 'many';

const NEW_SITE = '__new__';
const TEMPLATE_TEXT =
  'CountryCode,Location,StartNumber,EndNumber\nAU,Sydney,+61272270600,+61272270699\nIN,Noida,+912012345678;ext=2001,\n';

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE_TEXT], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Add number ranges.csv';
  link.click();
  URL.revokeObjectURL(url);
}

export function AddRangeDialog({ open, onOpenChange }: AddRangeDialogProps) {
  const [mode, setMode] = useState<Mode>('one');
  const [countryCode, setCountryCode] = useState('');
  const [siteChoice, setSiteChoice] = useState('');
  const [newSite, setNewSite] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [pasted, setPasted] = useState('');
  const [fileProblems, setFileProblems] = useState<string[]>([]);
  const [fileInputs, setFileInputs] = useState<RangeInput[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const { data: options, isLoading: optionsLoading, isError: optionsError } = useAddRangeOptions();
  const { data: user } = useUser();
  const createRequest = useCreateAddRangeRequest();
  const createExtensionRequests = useCreateExtensionRequests();
  const [submitting, setSubmitting] = useState(false);

  const countryOptions: ComboboxOption[] = useMemo(() => {
    const used = options?.countries ?? [];
    const usedCodes = new Set(used.map((c) => c.code));
    const others = ISO_COUNTRY_CODES.filter((code) => !usedCodes.has(code))
      .map((code) => ({ value: code, label: `${countryNameFor(code)} (${code}) · new country` }))
      .sort((a, b) => a.label.localeCompare(b.label));
    return [...used.map((c) => ({ value: c.code, label: `${c.name} (${c.code})` })), ...others];
  }, [options]);

  const sitesInCountry = useMemo(
    () => (options?.sites ?? []).filter((s) => s.countryCode === countryCode),
    [options, countryCode]
  );
  const siteOptions: ComboboxOption[] = useMemo(
    () => [
      ...sitesInCountry.map((s) => ({ value: s.key, label: s.name || 'Countrywide' })),
      { value: NEW_SITE, label: '+ Create a new site…' },
    ],
    [sitesInCountry]
  );

  // What the form or the file asks for, before it is checked.
  const inputs: RangeInput[] = useMemo(() => {
    if (mode === 'one') {
      const chosen = sitesInCountry.find((s) => s.key === siteChoice);
      const site = siteChoice === NEW_SITE ? newSite : chosen ? chosen.name : '';
      if (!countryCode || !start.trim()) return [];
      return [{ row: 1, country: countryCode, site, start, end: end.trim() || start }];
    }
    if (fileInputs) return fileInputs;
    return parseRangeText(pasted).inputs;
  }, [mode, countryCode, siteChoice, newSite, start, end, pasted, fileInputs, sitesInCountry]);
  const pasteErrors = useMemo(() => (mode === 'many' && !fileInputs ? parseRangeText(pasted).errors : []), [mode, pasted, fileInputs]);
  const rangeInputs = useMemo(() => inputs.filter((input) => !isExtensionInput(input)), [inputs]);
  const extensionInputs = useMemo(() => inputs.filter(isExtensionInput), [inputs]);

  const { data: resolvedData, isFetching: resolving } = useResolvedRanges(rangeInputs, options);
  const resolved = useMemo(() => (rangeInputs.length ? (resolvedData ?? []) : []), [rangeInputs, resolvedData]);
  const { data: extensionData, isFetching: resolvingExtensions, isError: extensionLookupFailed } = useResolvedExtensions(
    extensionInputs,
    options
  );
  const extensionRows = useMemo(() => (extensionInputs.length ? (extensionData ?? []) : []), [extensionInputs, extensionData]);
  const extensionSummary = useMemo(() => summariseExtensions(extensionRows), [extensionRows]);
  const extensionBuilt = useMemo(
    () => (extensionSummary.groups.length ? buildExtensionRequests(extensionSummary.groups, note) : null),
    [extensionSummary, note]
  );
  const extensionBuildError = extensionBuilt && 'error' in extensionBuilt ? extensionBuilt.error : null;

  const summary = useMemo(() => summariseRanges(resolved), [resolved]);
  const rangesToCount = useMemo(
    () => resolved.filter((r) => r.errors.length === 0).map((r) => ({ start: r.start, end: r.end })),
    [resolved]
  );
  const existingCounts = useExistingNumberCounts(rangesToCount);

  const built = useMemo(() => (resolved.length ? buildAddRangeRequest(resolved, note) : null), [resolved, note]);
  const buildError = built && 'error' in built ? built.error : null;
  const newSites = summary.newSites + extensionSummary.newSites;
  const newCountries = summary.newCountries + extensionSummary.newCountries;
  const needsConfirmation = newSites > 0 || newCountries > 0;
  const hasRanges = resolved.length > 0;
  const hasExtensions = extensionRows.length > 0;
  const problems = [...pasteErrors, ...fileProblems, ...(extensionLookupFailed ? ['The base numbers could not be checked. Try again.'] : [])];
  const blocker =
    problems[0] ??
    (!hasRanges && !hasExtensions
      ? 'Enter a range, or upload a file, to continue.'
      : (hasRanges
          ? submitBlocker({ ranges: resolved, checking: resolving, problems: [], buildError, needsConfirmation: false, confirmed: true })
          : null) ??
        (hasExtensions ? extensionBlocker(extensionRows, resolvingExtensions, extensionBuildError) : null) ??
        (needsConfirmation && !confirmed ? 'Tick the spelling confirmation above the buttons to continue.' : null));
  const rangeReady = !hasRanges || (!!built && !('error' in built));
  const extensionReady = !hasExtensions || (!!extensionBuilt && !('error' in extensionBuilt));
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const canSubmit = rangeReady && extensionReady && blocker === null && !submitting;
  const totalNumbers = summary.numbers + extensionSummary.numbers;

  const reset = () => {
    setCountryCode('');
    setSiteChoice('');
    setNewSite('');
    setStart('');
    setEnd('');
    setPasted('');
    setFileInputs(null);
    setFileProblems([]);
    setFileName('');
    setNote('');
    setConfirmed(false);
  };

  const readFile = async (file: File) => {
    setFileProblems([]);
    try {
      const rows = /\.xlsx$/i.test(file.name)
        ? await readWorkbookRows(await file.arrayBuffer(), 'startnumber')
        : (await file.text()).split(/\r?\n/).map((line) => line.split(','));
      const read = rowsToRangeInputs(rows);
      setFileInputs(read.inputs);
      setFileProblems(read.errors);
      setFileName(file.name);
      setConfirmed(false);
    } catch (error) {
      setFileInputs(null);
      setFileName('');
      setFileProblems([error instanceof Error ? error.message : 'That file could not be read.']);
    }
  };

  const submit = async () => {
    const rangeRequest = hasRanges && built && !('error' in built) ? built : null;
    const extensionRequests = hasExtensions && extensionBuilt && !('error' in extensionBuilt) ? extensionBuilt.requests : [];
    if (!rangeRequest && !extensionRequests.length) return;
    setSubmitting(true);
    try {
      const total = (rangeRequest ? 1 : 0) + extensionRequests.length;
      setProgress({ done: 0, total });
      if (rangeRequest) {
        await createRequest.mutateAsync({ spec: rangeRequest.spec, summary: rangeRequest.summary, requestedBy: user?.userPrincipalName });
        setProgress({ done: 1, total });
      }
      if (extensionRequests.length) {
        const offset = rangeRequest ? 1 : 0;
        await createExtensionRequests.mutateAsync({
          requests: extensionRequests,
          requestedBy: user?.userPrincipalName,
          onProgress: (done) => setProgress({ done: offset + done, total }),
        });
      }
      toast.success(
        `${total === 1 ? 'Request' : `${total} requests`} submitted for ${formatCount(totalNumbers)} numbers. They appear in the app when ${total === 1 ? 'it finishes' : 'they finish'}; you will get an email${total === 1 ? '' : ' for each'} and the result is in Inventory history.`
      );
      reset();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The request could not be submitted.');
    } finally {
      setSubmitting(false);
      setProgress(null);
    }
  };

  const showPreview = resolved.length > 0;
  const showExtensionPreview = extensionRows.length > 0;
  const busy = submitting;

  return (
    <Dialog open={open} onOpenChange={(next) => (busy ? undefined : onOpenChange(next))}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Add number ranges</DialogTitle>
          <DialogDescription>
            Add numbers to the inventory and upload them to Microsoft Teams. Numbers that already exist are left exactly as they
            are. Up to {formatCount(MAX_RANGE_SIZE)} numbers per range, {MAX_RANGES_PER_REQUEST} ranges and{' '}
            {formatCount(MAX_NUMBERS_PER_REQUEST)} numbers per request. Extension numbers are written{' '}
            <span className="font-mono">+912012345678;ext=2001</span>, one row each or a range of extensions of one base number; a
            large file is sent as several requests.
          </DialogDescription>
        </DialogHeader>

        <div role="tablist" aria-label="How to enter ranges" className="flex gap-1 rounded-md bg-muted p-1 text-sm">
          {(
            [
              ['one', 'One range'],
              ['many', 'Several ranges'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              className={`flex-1 rounded px-3 py-1.5 font-medium transition-colors ${
                mode === value ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
              onClick={() => {
                setMode(value);
                setConfirmed(false);
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {optionsError && (
          <p role="alert" className="text-sm text-destructive">
            The countries and sites could not be loaded. Close this window and try again.
          </p>
        )}

        {mode === 'one' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="add-range-country">Country</Label>
              {optionsLoading ? (
                <Skeleton className="h-9" />
              ) : (
                <Combobox
                  ariaLabel="Country"
                  value={countryCode}
                  onValueChange={(value) => {
                    setCountryCode(value);
                    setSiteChoice('');
                    setNewSite('');
                    setConfirmed(false);
                  }}
                  placeholder="Select a country"
                  searchPlaceholder="Search countries…"
                  options={countryOptions}
                />
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-range-site">Site</Label>
              <Combobox
                ariaLabel="Site"
                value={siteChoice}
                onValueChange={(value) => {
                  setSiteChoice(value);
                  setConfirmed(false);
                }}
                disabled={!countryCode}
                placeholder={countryCode ? 'Select a site' : 'Select a country first'}
                searchPlaceholder="Search sites…"
                emptyText="No site matches."
                options={siteOptions}
              />
            </div>
            {siteChoice === NEW_SITE && (
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="add-range-new-site">New site name</Label>
                <Input
                  id="add-range-new-site"
                  value={newSite}
                  maxLength={100}
                  placeholder="For example Sydney CBD"
                  onChange={(event) => {
                    setNewSite(event.target.value);
                    setConfirmed(false);
                  }}
                />
                <p className="text-xs text-muted-foreground">
                  Leave blank for a countrywide range. A name that matches an existing site is added to that site.
                </p>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="add-range-start">First number</Label>
              <Input
                id="add-range-start"
                className="font-mono"
                inputMode="tel"
                placeholder="+61272270600"
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-range-end">Last number</Label>
              <Input
                id="add-range-end"
                className="font-mono"
                inputMode="tel"
                placeholder="+61272270699"
                value={end}
                onChange={(event) => setEnd(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">Leave blank to add just the first number.</p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.csv"
                className="sr-only"
                aria-label="Upload a file of ranges"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void readFile(file);
                }}
              />
              <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                <FileUp className="mr-1.5 h-4 w-4" /> Upload a file
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={downloadTemplate}>
                <Download className="mr-1.5 h-4 w-4" /> Download template
              </Button>
              {fileName && (
                <span className="text-sm text-muted-foreground">
                  {fileName}{' '}
                  <button
                    type="button"
                    className="underline"
                    onClick={() => {
                      setFileInputs(null);
                      setFileName('');
                      setFileProblems([]);
                    }}
                  >
                    remove
                  </button>
                </span>
              )}
            </div>
            {!fileInputs && (
              <div className="space-y-1.5">
                <Label htmlFor="add-range-paste">Or paste ranges, one per line</Label>
                <textarea
                  id="add-range-paste"
                  rows={5}
                  className="border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 w-full rounded-md border bg-transparent px-3 py-2 font-mono text-sm shadow-xs outline-none focus-visible:ring-[3px]"
                  placeholder={'Country code, site, first number, last number\nAU, Sydney, +61272270600, +61272270699'}
                  value={pasted}
                  onChange={(event) => {
                    setPasted(event.target.value);
                    setConfirmed(false);
                  }}
                />
              </div>
            )}
            {[...pasteErrors, ...fileProblems].map((problem) => (
              <p key={problem} role="alert" className="text-sm text-destructive">
                {problem}
              </p>
            ))}
          </div>
        )}

        {showPreview && (
          <section aria-label="Preview" className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className="font-medium">
                {resolving ? 'Checking…' : `${formatCount(summary.valid.length)} of ${formatCount(resolved.length)} ranges ready`}
              </span>
              <span className="text-muted-foreground">{formatCount(summary.numbers)} numbers</span>
              {summary.newSites > 0 && <Badge variant="outline">{summary.newSites} new site{summary.newSites === 1 ? '' : 's'}</Badge>}
              {summary.newCountries > 0 && (
                <Badge variant="outline">{summary.newCountries} new countr{summary.newCountries === 1 ? 'y' : 'ies'}</Badge>
              )}
            </div>
            <div className="max-h-64 overflow-auto rounded-md border border-border">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-muted text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Row</th>
                    <th className="px-3 py-2">Site</th>
                    <th className="px-3 py-2">Range</th>
                    <th className="px-3 py-2 text-right">Numbers</th>
                    <th className="px-3 py-2">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {resolved.slice(0, 200).map((range) => {
                    const existing = existingCounts.get(`${range.start}|${range.end}`);
                    return (
                      <tr key={`${range.row}-${range.start}`} className="border-t border-border/70 align-top">
                        <td className="px-3 py-2 text-muted-foreground">{range.row}</td>
                        <td className="px-3 py-2">
                          {range.countryCode ? (
                            <>
                              <span className="font-medium">{range.site || 'Countrywide'}</span>
                              <span className="text-muted-foreground"> · {range.countryName}</span>
                              {range.errors.length === 0 && (
                                <Badge variant={range.siteIsNew ? 'outline' : 'secondary'} className="ml-2">
                                  {range.siteIsNew ? 'new site' : 'existing'}
                                </Badge>
                              )}
                              {range.similarSites.length > 0 && (
                                <p className="mt-0.5 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                                  <AlertTriangle className="h-3 w-3" /> Did you mean {range.similarSites.join(' or ')}?
                                </p>
                              )}
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono text-xs">
                          {range.start}
                          {range.end !== range.start ? ` – ${range.end}` : ''}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{range.count ? formatCount(range.count) : '—'}</td>
                        <td className="px-3 py-2">
                          {range.errors.length > 0 ? (
                            <ul className="space-y-0.5 text-xs text-destructive">
                              {range.errors.map((error) => (
                                <li key={error}>{error}</li>
                              ))}
                            </ul>
                          ) : (
                            <span className="flex items-center gap-1 text-xs">
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              {existing === undefined || existing === null
                                ? 'Ready'
                                : existing === 0
                                  ? 'All new'
                                  : `${formatCount(existing)} already exist; kept as they are`}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {resolved.length > 200 && <p className="text-xs text-muted-foreground">Showing the first 200 rows.</p>}
            {buildError && summary.invalid === 0 && (
              <p role="alert" className="text-sm text-destructive">
                {buildError}
              </p>
            )}
          </section>
        )}

        {showExtensionPreview && (
          <section aria-label="Extension numbers preview" className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className="font-medium">
                {resolvingExtensions
                  ? 'Checking the extension numbers…'
                  : `${formatCount(extensionSummary.valid.length)} of ${formatCount(extensionRows.length)} extension rows ready`}
              </span>
              <span className="text-muted-foreground">
                {formatCount(extensionSummary.numbers)} extension number{extensionSummary.numbers === 1 ? '' : 's'} on{' '}
                {formatCount(extensionSummary.bases)} base number{extensionSummary.bases === 1 ? '' : 's'}
              </span>
              {extensionSummary.basesToCreate > 0 && (
                <Badge variant="outline">
                  {formatCount(extensionSummary.basesToCreate)} base number{extensionSummary.basesToCreate === 1 ? '' : 's'} to create
                </Badge>
              )}
              {extensionBuilt && 'requests' in extensionBuilt && extensionBuilt.requests.length > 1 && (
                <Badge variant="outline">{extensionBuilt.requests.length} requests</Badge>
              )}
            </div>
            {extensionSummary.invalid > 0 && (
              <ul className="max-h-32 space-y-0.5 overflow-auto rounded-md border border-destructive/30 p-2 text-xs text-destructive">
                {extensionRows
                  .filter((row) => row.errors.length > 0)
                  .slice(0, 20)
                  .map((row) => (
                    <li key={`${row.row}-${row.base}`}>
                      Row {row.row}: {row.errors[0]}
                    </li>
                  ))}
                {extensionSummary.invalid > 20 && <li>…and {formatCount(extensionSummary.invalid - 20)} more rows with errors.</li>}
              </ul>
            )}
            <div className="max-h-64 overflow-auto rounded-md border border-border">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-muted text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Base number</th>
                    <th className="px-3 py-2">Site</th>
                    <th className="px-3 py-2 text-right">Extensions</th>
                    <th className="px-3 py-2">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {extensionSummary.groups.slice(0, 200).map((group) => (
                    <tr key={group.base} className="border-t border-border/70 align-top">
                      <td className="px-3 py-2 font-mono text-xs">{group.base}</td>
                      <td className="px-3 py-2">
                        <span className="font-medium">{group.site || 'Countrywide'}</span>
                        <span className="text-muted-foreground"> · {group.countryName}</span>
                        {group.siteIsNew && (
                          <Badge variant="outline" className="ml-2">
                            new site
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCount(group.extensions.length)}</td>
                      <td className="px-3 py-2 text-xs">
                        <span className="flex items-center gap-1">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                          {group.inherited ? 'Base number is in the inventory; the extensions take its site' : 'Base number will be created'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {extensionSummary.groups.length > 200 && <p className="text-xs text-muted-foreground">Showing the first 200 base numbers.</p>}
            {extensionBuildError && extensionSummary.invalid === 0 && (
              <p role="alert" className="text-sm text-destructive">
                {extensionBuildError}
              </p>
            )}
          </section>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="add-range-note">Note (optional)</Label>
          <Input
            id="add-range-note"
            maxLength={MAX_NOTE_LENGTH}
            placeholder="Why are these numbers being added?"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>

        {needsConfirmation && (summary.valid.length > 0 || extensionSummary.valid.length > 0) && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>
              I checked the spelling. This will create{' '}
              {[
                newCountries > 0 && `${newCountries} new countr${newCountries === 1 ? 'y' : 'ies'}`,
                newSites > 0 && `${newSites} new site${newSites === 1 ? '' : 's'}`,
              ]
                .filter(Boolean)
                .join(' and ')}
              .
            </span>
          </label>
        )}

        <DialogFooter>
          {blocker && !busy && (
            <p role="status" className="mr-auto self-center text-sm text-muted-foreground">
              {blocker}
            </p>
          )}
          {progress && progress.total > 1 && (
            <p role="status" className="mr-auto self-center text-sm text-muted-foreground">
              Submitting request {Math.min(progress.done + 1, progress.total)} of {progress.total}…
            </p>
          )}
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={!canSubmit}>
            {busy ? (
              <>
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> Submitting…
              </>
            ) : (
              <>
                <Plus className="mr-1.5 h-4 w-4" /> Add {totalNumbers ? `${formatCount(totalNumbers)} numbers` : 'numbers'}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
