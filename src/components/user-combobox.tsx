import { useState, useMemo, useEffect } from 'react';
import { Check, ChevronsUpDown, User, X } from 'lucide-react';
import { cn, isSearchable, SEARCH_MIN_CHARS } from '@/lib/utils';
import { Button } from '@/components/ui/button';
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
import { Badge } from '@/components/ui/badge';

export interface UserOption {
  id: string;
  displayname: string;
  mail?: string | null;
  isCurrent?: boolean;
}

interface UserComboboxProps {
  users: UserOption[];
  value: string;
  onValueChange: (value: string, option?: UserOption) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** When true (default), a selected user can be cleared via an inline ✕ button. */
  clearable?: boolean;
  /**
   * Async (type-ahead) mode. When provided, the component reports the search
   * term here (debounced) instead of filtering `users` client-side; `users`
   * is then treated as the live search results. Used to avoid loading the whole
   * directory — see `useUserSearch`.
   */
  onSearch?: (term: string) => void;
  /** Shows a loading hint in the dropdown while async results are in flight. */
  loading?: boolean;
  /**
   * The currently-selected user's details, used to render the trigger label when
   * `value` is not present in the current `users`/search results (async mode).
   */
  selectedOption?: UserOption;
}

export function UserCombobox({
  users,
  value,
  onValueChange,
  placeholder = 'Select a user...',
  disabled = false,
  className,
  clearable = true,
  onSearch,
  loading = false,
  selectedOption,
}: UserComboboxProps) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const isAsync = typeof onSearch === 'function';

  useEffect(() => {
    if (!isAsync) return;
    const term = searchQuery.trim();
    const handle = setTimeout(() => onSearch?.(isSearchable(term) ? term : ''), 250);
    return () => clearTimeout(handle);
  }, [isAsync, onSearch, searchQuery]);

  const selectedUser = useMemo(
    () =>
      users.find((user: UserOption) => user.id === value) ??
      (selectedOption && selectedOption.id === value ? selectedOption : undefined),
    [users, value, selectedOption]
  );

  const MAX_VISIBLE_USERS = 50;

  // Always apply client-side filtering, even in async mode.
  // This gives instant feedback on loaded results while server search is in flight.
  const filteredUsers = useMemo(() => {
    if (!searchQuery) return users;
    const query = searchQuery.toLowerCase();
    return users.filter(
      (user: UserOption) =>
        user.displayname.toLowerCase().includes(query) ||
        user.mail?.toLowerCase().includes(query)
    );
  }, [users, searchQuery]);

  const displayedUsers = useMemo(
    () => filteredUsers.slice(0, MAX_VISIBLE_USERS),
    [filteredUsers]
  );
  const hasMoreUsers = filteredUsers.length > MAX_VISIBLE_USERS;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn('w-full justify-between', className)}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {selectedUser ? (
              <>
                <div className="h-6 w-6 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                  <span className="text-xs font-semibold text-primary">
                    {selectedUser.displayname.charAt(0).toUpperCase()}
                  </span>
                </div>
                <span className="truncate" title={selectedUser.displayname}>{selectedUser.displayname}</span>
                {selectedUser.isCurrent && (
                  <Badge variant="secondary" className="text-xs ml-1 shrink-0">Current</Badge>
                )}
              </>
            ) : (
              <>
                <User className="h-4 w-4 text-muted-foreground shrink-0" />
                <span className="truncate text-muted-foreground" title={placeholder}>{placeholder}</span>
              </>
            )}
          </div>
          <span className="flex items-center gap-1 shrink-0 ml-2">
            {clearable && selectedUser && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                aria-label="Clear selection"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  event.preventDefault();
                  onValueChange('');
                }}
                className="rounded-sm opacity-60 hover:opacity-100 hover:bg-muted p-0.5 transition-opacity"
              >
                <X className="h-4 w-4" />
              </span>
            )}
            <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Search users..."
            value={searchQuery}
            onValueChange={setSearchQuery}
          />
          <CommandList>
            <CommandEmpty>
              {isAsync && loading
                ? 'Searching…'
                : isAsync && !isSearchable(searchQuery)
                  ? `Type at least ${SEARCH_MIN_CHARS} characters to search…`
                  : 'No users found.'}
            </CommandEmpty>
            <CommandGroup>
              {displayedUsers.map((user: UserOption) => (
                <CommandItem
                  key={user.id}
                  value={user.id}
                  onSelect={() => {
                    onValueChange(user.id, user);
                    setOpen(false);
                    setSearchQuery('');
                  }}
                  className="flex items-center gap-2"
                >
                  <div className="h-7 w-7 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <span className="text-xs font-semibold text-primary">
                      {user.displayname.charAt(0).toUpperCase()}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium truncate">{user.displayname}</span>
                      {user.isCurrent && (
                        <Badge variant="secondary" className="text-xs">Current</Badge>
                      )}
                    </div>
                    {user.mail && (
                      <p className="text-xs text-muted-foreground truncate">{user.mail}</p>
                    )}
                  </div>
                  <Check
                    className={cn(
                      'ml-auto h-4 w-4 flex-shrink-0',
                      value === user.id ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                </CommandItem>
              ))}
              {hasMoreUsers && (
                <div className="py-2 px-3 text-xs text-muted-foreground text-center border-t">
                  Showing {MAX_VISIBLE_USERS} of {filteredUsers.length} results. Type to refine.
                </div>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
