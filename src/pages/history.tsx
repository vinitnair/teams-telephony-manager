import { useState, useMemo, useCallback, useDeferredValue, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import {
  Search,
  Phone,
  Calendar,
  Shield,
  History,
  ChevronLeft,
  ChevronRight,
  X,
  User,
  ArrowUpDown,
  Filter,
  Globe,
  Building2,
  RefreshCw,
  UserPlus,
  UserMinus,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Combobox } from '@/components/ui/combobox';
import { LocationFilter } from '@/components/location-filter';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/status-badge';
import { PageHero } from '@/components/page-hero';
import InventoryOperationsHistory from '@/components/inventory-operations-history';
import { usePersistentState } from '@/hooks/use-persistent-state';
import { formatDateTime, isSearchable, SEARCH_MIN_CHARS } from '@/lib/utils';
import { matchesSearch, numberDigits, parseSearch } from '@/lib/search';
import { isExtensionNumber } from '@/lib/extension';
import {
  useTelephonyAssignmentExtensionList,
  useTeamsApprovedLocationsList,
  useTelephonyLocationsList,
  useCachedPhoneNumberList,
  useUserProfiles,
  type ResolvedUserProfile,
} from '@/data/hooks';
import type {
  TelephonyAssignmentExtension,
  TeamsApprovedLocations,
  TeamsPhoneNumberAssignments,
} from '@/data/models';
import {
  matchesLocationFilter,
  locationFilterLabel,
  normalizeCountryCode,
} from '@/lib/location-filter';

type SortField = 'date' | 'assignedTo' | 'status' | 'country';
type SortOrder = 'asc' | 'desc';
type StatusFilter = 'all' | 'Initiated' | 'Processing' | 'Completed' | 'Failed';
type AssignmentTypeFilter = 'all' | 'Assign' | 'Unassign';

const PAGE_SIZE_OPTIONS = [5, 10, 25, 50, 100] as const;
type PageSize = typeof PAGE_SIZE_OPTIONS[number];

const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: 'date:desc', label: 'Newest first' },
  { value: 'date:asc', label: 'Oldest first' },
  { value: 'assignedTo:asc', label: 'Name (A–Z)' },
  { value: 'status:asc', label: 'Status' },
  { value: 'country:asc', label: 'Country' },
];


export default function HistoryPage() {
  const [showInventoryHistory, setShowInventoryHistory] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  // Keeps typing responsive: the re-filter and re-sort run at a lower priority.
  const deferredSearchQuery = useDeferredValue(searchQuery);
  // Nothing matches until the term is long enough, so one keystroke never scans
  // the full audit history.
  const activeSearchQuery = isSearchable(deferredSearchQuery) ? deferredSearchQuery.trim() : '';
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [assignmentTypeFilter, setAssignmentTypeFilter] = useState<AssignmentTypeFilter>('all');
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [sortField, setSortField] = useState<SortField>('date');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = usePersistentState<PageSize>('tm.history.pageSize', 10);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const { data: assignments, isLoading, refetch: refetchAssignments } = useTelephonyAssignmentExtensionList();
  const { data: locations } = useTeamsApprovedLocationsList();
  const { data: officeLocations } = useTelephonyLocationsList();
  // Only used to label a row with its country/office. Read from the cache if
  // another page has already loaded it; never downloads the inventory itself.
  const { data: phoneNumbers, refetch: refetchPhoneNumbers, isFetching: loadingInventory } = useCachedPhoneNumberList();

  // The location of an audit row comes from its phone number, so filtering by location needs the inventory.
  // It is loaded on demand the first time a location is chosen, never for plain browsing.
  const needsInventory = locationFilter !== 'all' && !phoneNumbers;
  useEffect(() => {
    if (needsInventory && !loadingInventory) void refetchPhoneNumbers();
  }, [needsInventory, loadingInventory, refetchPhoneNumbers]);

  // Name search and name sort match names already resolved by this or an
  // earlier page. Reading the cache instead of subscribing to it stops the
  // sort order feeding back into which page's names get fetched, which would
  // oscillate. See PERF-PLAN.md 5.5 / 5.10 for the proper replacement.
  const queryClient = useQueryClient();
  const cachedDisplayName = useCallback(
    (id?: string): string | undefined =>
      id
        ? queryClient.getQueryData<ResolvedUserProfile | null>(['user-profile', id])?.displayname ?? undefined
        : undefined,
    [queryClient]
  );

  const phoneToLocation = useMemo(() => {
    const lookup = new Map<string, { countryCode: string; officeLocation: string | null; locationName: string | null }>();
    phoneNumbers?.forEach((p: TeamsPhoneNumberAssignments) => {
      if (p.telephonenumber) {
        lookup.set(p.telephonenumber, {
          countryCode: normalizeCountryCode(p.isocountrycode),
          officeLocation: p.locationname || p.agency || p.hcode || null,
          locationName: p.locationname?.trim() || null,
        });
      }
    });
    return lookup;
  }, [phoneNumbers]);

  const countryNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    locations?.forEach((l: TeamsApprovedLocations) => {
      map.set(l.countryabbreviation, l.countryname || l.countryabbreviation);
    });
    return map;
  }, [locations]);

  const getCountryName = (abbr: string | null) => {
    if (!abbr) return null;
    return countryNameByCode.get(abbr) || abbr;
  };

  const getStatusLabel = (status: string | undefined): string => {
    return status?.trim() || 'Unknown';
  };

  const isUnassignType = (type: string | undefined): boolean => {
    return (type ?? '').trim().toLowerCase().startsWith('unassign');
  };

  const getActionTypeLabel = (type: string | undefined): string => {
    return isUnassignType(type) ? 'Unassignment' : 'Assignment';
  };

  // Parse each timestamp once, not once per comparison.
  const assignmentsWithTs = useMemo(
    () =>
      (assignments ?? []).map((a: TelephonyAssignmentExtension) => ({
        a,
        ts: a.assigneddatetime ? Date.parse(a.assigneddatetime) : 0,
      })),
    [assignments]
  );

  const filteredAndSortedAssignments = useMemo(() => {
    // getQueryData hashes its key on every call, so each row's names are
    // resolved once here rather than per predicate and per sort comparison.
    let result = assignmentsWithTs.map(({ a, ts }) => ({
      a,
      ts,
      sortName: cachedDisplayName(a.entraiduser?.id) ?? a.entraiduser?.displayname ?? '',
      digits: numberDigits(a.phonenumberassignment?.telephonenumber),
      statuses: [isUnassignType(a.assignmenttype) ? 'unassigned' : 'assigned', (a.assignmentstatus ?? '').trim().toLowerCase()],
      haystack: [
        cachedDisplayName(a.entraiduser?.id),
        a.entraiduser?.displayname,
        cachedDisplayName(a.assignedby?.id),
        a.assignedby?.displayname,
        a.phonenumberassignment?.telephonenumber,
        isExtensionNumber(a.phonenumberassignment?.telephonenumber) ? 'extension' : '',
        a.voiceroutingpolicy?.identity,
        a.callingpolicy?.identity,
        a.tenantdialplan?.identity,
      ]
        .filter(Boolean)
        .join('\u0000')
        .toLowerCase(),
    }));

    if (activeSearchQuery) {
      const query = parseSearch(activeSearchQuery);
      result = result.filter(({ haystack, digits, statuses }) => matchesSearch(query, haystack, digits, statuses));
    }

    if (statusFilter !== 'all') {
      result = result.filter(({ a }) => (a.assignmentstatus ?? '').trim().toLowerCase() === statusFilter.toLowerCase());
    }

    if (assignmentTypeFilter !== 'all') {
      result = result.filter(({ a }) =>
        assignmentTypeFilter === 'Unassign' ? isUnassignType(a.assignmenttype) : !isUnassignType(a.assignmenttype)
      );
    }

    if (locationFilter !== 'all') {
      result = result.filter(({ a }) => {
        const locInfo = a.phonenumberassignment?.telephonenumber ? phoneToLocation.get(a.phonenumberassignment.telephonenumber) : null;
        return matchesLocationFilter(
          {
            // The row's own country covers a number that is no longer in the inventory.
            isocountrycode: locInfo?.countryCode ?? a.approvedlocation?.countryabbreviation ?? null,
            locationname: locInfo?.locationName ?? null,
          },
          locationFilter
        );
      });
    }

    result.sort((first, second) => {
      const a = first.a;
      const b = second.a;
      let comparison = 0;
      switch (sortField) {
        case 'date':
          comparison = first.ts - second.ts;
          break;
        case 'assignedTo':
          comparison = first.sortName.localeCompare(second.sortName);
          break;
        case 'status':
          comparison = getStatusLabel(a.assignmentstatus).localeCompare(getStatusLabel(b.assignmentstatus));
          break;
        case 'country': {
          const locA = a.phonenumberassignment?.telephonenumber ? phoneToLocation.get(a.phonenumberassignment.telephonenumber) : null;
          const locB = b.phonenumberassignment?.telephonenumber ? phoneToLocation.get(b.phonenumberassignment.telephonenumber) : null;
          comparison = (locA?.countryCode || '').localeCompare(locB?.countryCode || '');
          break;
        }
      }
      return sortOrder === 'asc' ? comparison : -comparison;
    });

    return result;
  }, [assignmentsWithTs, activeSearchQuery, statusFilter, assignmentTypeFilter, locationFilter, sortField, sortOrder, phoneToLocation, cachedDisplayName]);

  const totalPages = Math.ceil(filteredAndSortedAssignments.length / pageSize);
  const paginatedAssignments = useMemo(
    () => filteredAndSortedAssignments.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(({ a }) => a),
    [filteredAndSortedAssignments, currentPage, pageSize]
  );

  // Resolve names for the page on screen plus the next one, so paging forward
  // does not wait on the connector.
  const pageUserIds = useMemo(
    () =>
      filteredAndSortedAssignments
        .slice((currentPage - 1) * pageSize, (currentPage + 1) * pageSize)
        .flatMap(({ a }) => [a.entraiduser?.id, a.assignedby?.id]),
    [filteredAndSortedAssignments, currentPage, pageSize]
  );
  const userById = useUserProfiles(pageUserIds);

  const handleSortChange = (value: string) => {
    const [field, order] = value.split(':');
    setSortField(field as SortField);
    setSortOrder((order as SortOrder) ?? 'asc');
  };

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setAssignmentTypeFilter('all');
    setLocationFilter('all');
    setCurrentPage(1);
  };

  const handleRefreshRecords = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([refetchAssignments(), refetchPhoneNumbers()]);
    } finally {
      setIsRefreshing(false);
    }
  };

  const hasActiveFilters = searchQuery || statusFilter !== 'all' || assignmentTypeFilter !== 'all' || locationFilter !== 'all';
  const activeFilterCount =
    (searchQuery ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0) +
    (assignmentTypeFilter !== 'all' ? 1 : 0) +
    (locationFilter !== 'all' ? 1 : 0);

  if (showInventoryHistory) {
    return <InventoryOperationsHistory onBackToAssignments={() => setShowInventoryHistory(false)} />;
  }

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 brand-shell">
      {/* Header */}
      <PageHero
        icon={History}
        title="Assignment History"
        subtitle="Track all telephony assignment actions"
        actions={
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="h-8 px-3 text-sm">
              {filteredAndSortedAssignments.length} records
            </Badge>
            <Button variant="outline" size="sm" onClick={() => setShowInventoryHistory(true)}>
              Inventory history
            </Button>
          </div>
        }
      />

      {/* Filters */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, delay: 0.1, ease: [0.25, 0.46, 0.45, 0.94] as const }}
      >
        <Card className="brand-card shadow-sm">
          <CardContent className="p-4">
            <div className="flex flex-col lg:flex-row gap-4">
              {/* Search */}
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search by user, phone number, policy..."
                  value={searchQuery}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="pl-9"
                />
                {/* Absolute so showing it cannot reflow the toolbar. */}
                {searchQuery.trim().length > 0 && !isSearchable(searchQuery) && (
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                    min {SEARCH_MIN_CHARS} characters
                  </span>
                )}
              </div>

              {/* Filters */}
              <div className="flex flex-wrap gap-2">
                <Combobox
                  value={statusFilter}
                  onValueChange={(val: string) => {
                    setStatusFilter(val as StatusFilter);
                    setCurrentPage(1);
                  }}
                  className="w-[140px]"
                  clearable={false}
                  icon={<Filter className="h-4 w-4 text-muted-foreground" />}
                  placeholder="Status"
                  searchPlaceholder="Search status..."
                  options={[
                    { value: 'all', label: 'All Status' },
                    { value: 'Initiated', label: 'Initiated' },
                    { value: 'Processing', label: 'Processing' },
                    { value: 'Completed', label: 'Completed' },
                    { value: 'Failed', label: 'Failed' },
                  ]}
                />

                <Combobox
                  value={assignmentTypeFilter}
                  onValueChange={(val: string) => {
                    setAssignmentTypeFilter(val as AssignmentTypeFilter);
                    setCurrentPage(1);
                  }}
                  className="w-[150px]"
                  clearable={false}
                  icon={<User className="h-4 w-4 text-muted-foreground" />}
                  placeholder="Type"
                  searchPlaceholder="Search type..."
                  options={[
                    { value: 'all', label: 'All Types' },
                    { value: 'Assign', label: 'Assignment' },
                    { value: 'Unassign', label: 'Unassignment' },
                  ]}
                />

                <LocationFilter
                  value={locationFilter}
                  onValueChange={(val: string) => {
                    setLocationFilter(val);
                    setCurrentPage(1);
                  }}
                  phones={officeLocations}
                  countries={locations}
                  className="w-[170px]"
                />

                <Combobox
                  value={`${sortField}:${sortOrder}`}
                  onValueChange={handleSortChange}
                  className="w-[160px]"
                  clearable={false}
                  icon={<ArrowUpDown className="h-4 w-4 text-muted-foreground" />}
                  placeholder="Sort by"
                  searchPlaceholder="Sort by..."
                  options={SORT_OPTIONS}
                />

                {hasActiveFilters && (
                  <Button variant="ghost" size="sm" onClick={clearFilters}>
                    <X className="h-4 w-4 mr-1" />
                    Clear all
                  </Button>
                )}
              </div>

              <Button
                variant="outline"
                size="icon"
                className="shrink-0 self-start lg:self-auto"
                onClick={handleRefreshRecords}
                disabled={isLoading || isRefreshing}
                title="Refresh records"
                aria-label="Refresh records"
              >
                <RefreshCw className={`h-4 w-4 ${(isLoading || isRefreshing) ? 'animate-spin' : ''}`} />
              </Button>
            </div>
            {hasActiveFilters && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{activeFilterCount} {activeFilterCount === 1 ? 'filter' : 'filters'} applied</Badge>
                {searchQuery && <Badge variant="outline">Search: {searchQuery}</Badge>}
                {statusFilter !== 'all' && <Badge variant="outline">Status: {statusFilter}</Badge>}
                {assignmentTypeFilter !== 'all' && (
                  <Badge variant="outline">Type: {assignmentTypeFilter === 'Unassign' ? 'Unassignment' : 'Assignment'}</Badge>
                )}
                {locationFilter !== 'all' && <Badge variant="outline">Location: {locationFilterLabel(locationFilter, locations)}</Badge>}
                {locationFilter !== 'all' && !phoneNumbers && <Badge variant="secondary">Loading locations…</Badge>}
              </div>
            )}
          </CardContent>
        </Card>
      </motion.div>

      {/* Table */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, delay: 0.15, ease: [0.25, 0.46, 0.45, 0.94] as const }}
      >
        <div className="space-y-3">
          {isLoading ? (
            Array.from({ length: pageSize }).map((_, i: number) => (
              <Card key={i} className="brand-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    <Skeleton className="h-10 w-10 rounded-full shrink-0" />
                    <div className="space-y-2 flex-1">
                      <Skeleton className="h-4 w-40" />
                      <Skeleton className="h-3 w-64 max-w-full" />
                    </div>
                  </div>
                  <Skeleton className="h-6 w-28 rounded-md shrink-0" />
                </div>
                <div className="mt-3 flex gap-2">
                  <Skeleton className="h-5 w-36" />
                  <Skeleton className="h-5 w-28" />
                </div>
              </Card>
            ))
          ) : paginatedAssignments.length === 0 ? (
            <Card className="brand-card">
              <div className="text-center py-16">
                <History className="h-12 w-12 mx-auto text-muted-foreground/50 mb-3" />
                {locationFilter !== 'all' && !phoneNumbers ? (
                  <>
                    <p className="text-muted-foreground">Loading locations to apply the filter…</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Each record's location comes from its phone number, so the inventory is read once. This can take a minute.
                    </p>
                  </>
                ) : (
                  <p className="text-muted-foreground">No assignment records found for the current filters</p>
                )}
                {hasActiveFilters && (
                  <Button variant="link" onClick={clearFilters} className="mt-2">
                    Clear filters
                  </Button>
                )}
              </div>
            </Card>
          ) : (
            paginatedAssignments.map((record: TelephonyAssignmentExtension, index: number) => {
              const locInfo = record.phonenumberassignment?.telephonenumber ? phoneToLocation.get(record.phonenumberassignment.telephonenumber) : null;
              const countryName = getCountryName(locInfo?.countryCode || null);
              const typeLabel = getActionTypeLabel(record.assignmenttype);
              const isUnassign = isUnassignType(record.assignmenttype);
              const assignedToName = record.entraiduser?.id
                ? (userById.get(record.entraiduser.id)?.displayname ?? record.entraiduser.displayname)
                : record.entraiduser?.displayname;
              const assignedByName = record.assignedby?.id
                ? (userById.get(record.assignedby.id)?.displayname ?? record.assignedby.displayname)
                : record.assignedby?.displayname;
              const dateLabel = formatDateTime(record.assigneddatetime);
              const hasPolicies = !!(record.voiceroutingpolicy?.identity || record.tenantdialplan?.identity || record.callingpolicy?.identity);

              return (
                <motion.div
                  key={record.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: Math.min(index * 0.03, 0.3), ease: 'easeOut' as const }}
                >
                  <Card className="brand-card p-4 hover:shadow-md transition-shadow">
                    <div className="flex items-start justify-between gap-3">
                      {/* Identity + meta */}
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                          <span className="text-sm font-semibold text-primary">
                            {assignedToName?.charAt(0).toUpperCase() || '?'}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-foreground truncate" title={assignedToName || undefined}>
                              {assignedToName || <span className="text-muted-foreground italic font-normal">Unknown user</span>}
                            </span>
                            {!isUnassign ? (
                              <Badge className="bg-emerald-500/15 text-emerald-600 border-emerald-500/30 shrink-0">
                                <UserPlus className="h-3 w-3 mr-1" />
                                {typeLabel}
                              </Badge>
                            ) : (
                              <Badge className="bg-slate-500/15 text-slate-600 border-slate-500/30 shrink-0">
                                <UserMinus className="h-3 w-3 mr-1" />
                                {typeLabel}
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-x-4 gap-y-1 flex-wrap mt-1.5 text-sm text-muted-foreground">
                            {record.phonenumberassignment?.telephonenumber && (
                              <span className="flex items-center gap-1.5 min-w-0">
                                <Phone className="h-3.5 w-3.5 text-chart-3 shrink-0" />
                                <span className="font-mono text-foreground truncate">{record.phonenumberassignment.telephonenumber}</span>
                              </span>
                            )}
                            {countryName && (
                              <span className="flex items-center gap-1.5 min-w-0">
                                <Globe className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">{countryName}</span>
                              </span>
                            )}
                            {locInfo?.officeLocation && (
                              <span className="flex items-center gap-1.5 min-w-0">
                                <Building2 className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">{locInfo.officeLocation}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      {/* Status + date */}
                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <StatusBadge status={record.assignmentstatus} />
                        {dateLabel && (
                          <span className="flex items-center gap-1 text-xs text-muted-foreground whitespace-nowrap">
                            <Calendar className="h-3 w-3" />
                            {dateLabel}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Policies */}
                    {hasPolicies && (
                      <div className="mt-3 flex flex-wrap gap-2 sm:pl-[52px]">
                        {record.voiceroutingpolicy?.identity && (
                          <Badge variant="outline" className="text-xs font-normal max-w-[260px] border-chart-2 text-chart-2" title={`Voice Routing: ${record.voiceroutingpolicy.identity}`}>
                            <Shield className="h-3 w-3 mr-1 shrink-0" />
                            <span className="truncate">Voice Routing: {record.voiceroutingpolicy.identity}</span>
                          </Badge>
                        )}
                        {record.tenantdialplan?.identity && (
                          <Badge variant="outline" className="text-xs font-normal max-w-[260px]" title={`Dial Plan: ${record.tenantdialplan.identity}`}>
                            <Calendar className="h-3 w-3 mr-1 shrink-0" />
                            <span className="truncate">Dial Plan: {record.tenantdialplan.identity}</span>
                          </Badge>
                        )}
                        {record.callingpolicy?.identity && (
                          <Badge variant="secondary" className="text-xs font-normal max-w-[260px]" title={`Calling Policy: ${record.callingpolicy.identity}`}>
                            <Phone className="h-3 w-3 mr-1 shrink-0" />
                            <span className="truncate">Calling Policy: {record.callingpolicy.identity}</span>
                          </Badge>
                        )}
                      </div>
                    )}

                    {/* Assigned by */}
                    {assignedByName && (
                      <div className="mt-2 sm:pl-[52px] text-xs text-muted-foreground">
                        {isUnassign ? 'Unassigned by' : 'Assigned by'} <span className="font-medium text-foreground/80">{assignedByName}</span>
                      </div>
                    )}
                  </Card>
                </motion.div>
              );
            })
          )}

          {/* Pagination */}
          <Card className="brand-card shadow-sm">
            <div className="flex flex-col sm:flex-row items-center justify-between px-4 py-3 gap-3">
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">Rows per page:</span>
                  <Combobox
                    value={pageSize.toString()}
                    onValueChange={(val: string) => {
                      setPageSize(Number(val) as PageSize);
                      setCurrentPage(1);
                    }}
                    className="w-[90px] h-8"
                    clearable={false}
                    searchPlaceholder="Search..."
                    options={PAGE_SIZE_OPTIONS.map((size: number) => ({
                      value: size.toString(),
                      label: size.toString(),
                    }))}
                  />
                </div>
                <p className="text-sm text-muted-foreground">
                  {filteredAndSortedAssignments.length > 0 ? (
                    <>
                      Showing {(currentPage - 1) * pageSize + 1} to{' '}
                      {Math.min(currentPage * pageSize, filteredAndSortedAssignments.length)} of{' '}
                      {filteredAndSortedAssignments.length} records
                    </>
                  ) : (
                    'No results'
                  )}
                </p>
              </div>
              {totalPages > 1 && (
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCurrentPage(1)}
                    disabled={currentPage === 1}
                  >
                    First
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCurrentPage((p: number) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="text-sm text-muted-foreground px-2">
                    Page {currentPage} of {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCurrentPage((p: number) => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCurrentPage(totalPages)}
                    disabled={currentPage === totalPages}
                  >
                    Last
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </div>
      </motion.div>
    </div>
  );
}
