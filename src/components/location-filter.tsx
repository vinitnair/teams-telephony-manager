import { useMemo, useState, useId } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Check, ChevronsUpDown, Globe2, MapPin, Building2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  buildLocationFilterGroups,
  locationFilterLabel,
  locationSearchTerm,
  matchLocationGroup,
  officeFilterValue,
  parseLocationFilter,
  type CountryMeta,
  type LocationFilterGroup,
  type LocationFilterTarget,
} from '@/lib/location-filter';

interface LocationFilterProps {
  /** Current filter value ('all' | country code | office:<CODE>::<OFFICE>). */
  value: string;
  onValueChange: (value: string) => void;
  /** Phone records used to derive the office locations under each country. */
  phones: readonly LocationFilterTarget[] | undefined;
  /** Country reference list used for names and to seed the country options. */
  countries: readonly CountryMeta[] | undefined;
  className?: string;
  align?: 'start' | 'center' | 'end';
}

/** One rendered line in the flattened, virtualised list. */
type LocationRow =
  | { kind: 'all' }
  | { kind: 'country'; group: LocationFilterGroup }
  | { kind: 'office'; group: LocationFilterGroup; office: string }
  | { kind: 'empty'; group: LocationFilterGroup };

/** Roughly one CommandItem; the virtualiser measures the real height after mount. */
const ROW_ESTIMATE = 32;

/**
 * Hierarchical country / office location picker. Countries are bold anchor rows
 * (select the whole country); their office locations are indented underneath
 * (select a single office). Typing filters across both levels and empty
 * countries collapse automatically.
 *
 * The list is flattened and virtualised, so a tenant with thousands of offices
 * still mounts only the handful of rows on screen.
 */
export function LocationFilter({
  value,
  onValueChange,
  phones,
  countries,
  className,
  align = 'start',
}: LocationFilterProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  // State, not a ref: the popover mounts this lazily, and the virtualiser only
  // measures once attaching the node triggers a re-render.
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const listId = useId();

  const groups = useMemo(
    () => buildLocationFilterGroups(phones, countries),
    [phones, countries]
  );
  const label = useMemo(() => locationFilterLabel(value, countries), [value, countries]);

  const parsed = parseLocationFilter(value);
  const isAll = parsed.kind === 'all';

  // Filtering is done here rather than by cmdk, which can only match rows that
  // are currently mounted.
  const rows = useMemo<LocationRow[]>(() => {
    const q = locationSearchTerm(search);
    const out: LocationRow[] = [];
    if (!q || 'all locations'.includes(q)) out.push({ kind: 'all' });
    for (const group of groups) {
      const { countryHit, offices } = matchLocationGroup(group, q);
      if (!countryHit && offices.length === 0) continue;
      out.push({ kind: 'country', group });
      for (const office of offices) out.push({ kind: 'office', group, office });
      if (countryHit && group.offices.length === 0) out.push({ kind: 'empty', group });
    }
    return out;
  }, [groups, search]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollEl,
    estimateSize: () => ROW_ESTIMATE,
    overscan: 10,
  });

  const select = (next: string) => {
    onValueChange(next);
    setOpen(false);
  };

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setSearch('');
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-controls={listId}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label="Filter by location"
          className={cn(
            "border-input focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50 flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50",
            className
          )}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {isAll ? (
              <Globe2 className="h-4 w-4 shrink-0 text-muted-foreground" />
            ) : parsed.kind === 'office' ? (
              <MapPin className="h-4 w-4 shrink-0 text-primary" />
            ) : (
              <Globe2 className="h-4 w-4 shrink-0 text-primary" />
            )}
            <span
              className={cn('truncate', isAll && 'text-muted-foreground')}
              title={label}
            >
              {label}
            </span>
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align={align} className="w-[280px] p-0">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Search country or office..."
            value={search}
            onValueChange={setSearch}
          />
          <CommandList id={listId} className="max-h-none overflow-visible">
            {rows.length === 0 && <CommandEmpty>No locations found.</CommandEmpty>}

            {/* Own scroll container: the virtualiser needs a node it can measure. */}
            <div ref={setScrollEl} className="max-h-[300px] overflow-y-auto overflow-x-hidden">
            <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
              {virtualizer.getVirtualItems().map((virtualRow) => {
                const row = rows[virtualRow.index];
                const style: React.CSSProperties = {
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${virtualRow.start}px)`,
                };

                if (row.kind === 'all') {
                  return (
                    <div key="all" ref={virtualizer.measureElement} data-index={virtualRow.index} style={style}>
                      <CommandItem value="all" onSelect={() => select('all')}>
                        <Globe2 className="h-4 w-4 text-muted-foreground" />
                        <span>All Locations</span>
                        <Check className={cn('ml-auto h-4 w-4', isAll ? 'opacity-100' : 'opacity-0')} />
                      </CommandItem>
                    </div>
                  );
                }

                const { group } = row;
                const countrySelected = parsed.kind !== 'all' && parsed.countryCode === group.countryCode;

                if (row.kind === 'country') {
                  return (
                    <div
                      key={`c:${group.countryCode}`}
                      ref={virtualizer.measureElement}
                      data-index={virtualRow.index}
                      style={style}
                      className="border-t border-border/50 first:border-t-0"
                    >
                      <CommandItem
                        value={`c:${group.countryCode}`}
                        onSelect={() => select(group.countryCode)}
                      >
                        <Globe2 className="h-4 w-4 text-muted-foreground" />
                        <span className="truncate font-medium">{group.countryName}</span>
                        <span className="ml-1 shrink-0 text-xs text-muted-foreground">
                          {group.countryCode}
                        </span>
                        <span className="ml-auto flex shrink-0 items-center gap-2 pl-2">
                          {group.offices.length > 0 && (
                            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                              {group.offices.length}
                            </span>
                          )}
                          <Check
                            className={cn(
                              'h-4 w-4',
                              countrySelected && parsed.kind === 'country' ? 'opacity-100' : 'opacity-0'
                            )}
                          />
                        </span>
                      </CommandItem>
                    </div>
                  );
                }

                if (row.kind === 'empty') {
                  return (
                    <div key={`e:${group.countryCode}`} ref={virtualizer.measureElement} data-index={virtualRow.index} style={style}>
                      <p className="px-2 py-1 pl-6 text-[11px] italic text-muted-foreground/70">
                        <Building2 className="mr-1 inline h-3 w-3" />
                        No offices
                      </p>
                    </div>
                  );
                }

                const optionValue = officeFilterValue(group.countryCode, row.office);
                const officeSelected =
                  parsed.kind === 'office' &&
                  parsed.countryCode === group.countryCode &&
                  parsed.officeLocation === row.office;
                return (
                  <div key={optionValue} ref={virtualizer.measureElement} data-index={virtualRow.index} style={style}>
                    <CommandItem value={optionValue} onSelect={() => select(optionValue)} className="pl-6">
                      <MapPin className="h-4 w-4 text-muted-foreground" />
                      <span className="truncate">{row.office}</span>
                      <Check className={cn('ml-auto h-4 w-4', officeSelected ? 'opacity-100' : 'opacity-0')} />
                    </CommandItem>
                  </div>
                );
              })}
            </div>
            </div>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
