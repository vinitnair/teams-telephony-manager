import { useMemo, useState, useId } from 'react';
import { Check, ChevronsUpDown, Globe2, MapPin, Building2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  Command,
  CommandEmpty,
  CommandGroup,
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
  officeFilterValue,
  parseLocationFilter,
  type CountryMeta,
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

/**
 * Hierarchical country / office location picker. Countries are bold anchor rows
 * (select the whole country); their office locations are indented underneath
 * (select a single office). Typing filters across both levels and empty
 * countries collapse automatically.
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
  const listId = useId();

  const groups = useMemo(
    () => buildLocationFilterGroups(phones, countries),
    [phones, countries]
  );
  const label = useMemo(() => locationFilterLabel(value, countries), [value, countries]);

  const parsed = parseLocationFilter(value);
  const isAll = parsed.kind === 'all';

  const select = (next: string) => {
    onValueChange(next);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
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
        <Command>
          <CommandInput placeholder="Search country or office..." />
          <CommandList id={listId}>
            <CommandEmpty>No locations found.</CommandEmpty>

            <CommandGroup>
              <CommandItem value="all all locations" onSelect={() => select('all')}>
                <Globe2 className="h-4 w-4 text-muted-foreground" />
                <span>All Locations</span>
                <Check
                  className={cn('ml-auto h-4 w-4', isAll ? 'opacity-100' : 'opacity-0')}
                />
              </CommandItem>
            </CommandGroup>

            {groups.map((group) => {
              const countrySelected =
                parsed.kind !== 'all' && parsed.countryCode === group.countryCode;
              return (
                <CommandGroup
                  key={group.countryCode}
                  className="border-t border-border/50"
                >
                  <CommandItem
                    value={`${group.countryName} ${group.countryCode} all country`}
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
                          countrySelected && parsed.kind === 'country'
                            ? 'opacity-100'
                            : 'opacity-0'
                        )}
                      />
                    </span>
                  </CommandItem>

                  {group.offices.map((office) => {
                    const officeValue = officeFilterValue(group.countryCode, office);
                    const officeSelected =
                      parsed.kind === 'office' &&
                      parsed.countryCode === group.countryCode &&
                      parsed.officeLocation === office;
                    return (
                      <CommandItem
                        key={officeValue}
                        value={`${office} ${group.countryName} ${group.countryCode}`}
                        onSelect={() => select(officeValue)}
                        className="pl-6"
                      >
                        <MapPin className="h-4 w-4 text-muted-foreground" />
                        <span className="truncate">{office}</span>
                        <Check
                          className={cn(
                            'ml-auto h-4 w-4',
                            officeSelected ? 'opacity-100' : 'opacity-0'
                          )}
                        />
                      </CommandItem>
                    );
                  })}

                  {group.offices.length === 0 && (
                    <p className="px-2 py-1 pl-6 text-[11px] italic text-muted-foreground/70">
                      <Building2 className="mr-1 inline h-3 w-3" />
                      No offices
                    </p>
                  )}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
