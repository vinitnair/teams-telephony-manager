import { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Phone,
  PhoneOff,
  Users,
  User,
  MapPin,
  Globe,
  X,
  Clock3,
  LayoutDashboard,
  RefreshCw,
  Loader2,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/status-badge';
import { PageHero } from '@/components/page-hero';
import { LocationFilter } from '@/components/location-filter';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import type { ChartConfig } from '@/components/ui/chart';
import { Bar, BarChart, XAxis, YAxis, CartesianGrid, Line, LineChart } from 'recharts';
import {
  useTeamsApprovedLocationsList,
  useTeamsPhoneNumberAssignmentsList,
  useTelephonyAssignmentExtensionList,
  useUserNames,
  usePhoneNumberStats,
  useLoadingProgress,
} from '@/data/hooks';
import { isPhoneAssigned } from '@/data/models';
import type {
  TeamsPhoneNumberAssignments,
  TeamsApprovedLocations,
  TelephonyAssignmentExtension,
} from '@/data/models';
import {
  matchesLocationFilter,
  locationFilterLabel,
  normalizeCountryCode,
} from '@/lib/location-filter';

import { Skeleton } from '@/components/ui/skeleton';
import { useUser } from '@/hooks/use-user';
import { cn, formatCount, formatDateTime, USER_TIME_ZONE, userDateKey } from '@/lib/utils';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';


const containerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.05,
    },
  },
} as const;

const itemVariants = {
  hidden: { opacity: 0, y: 16 },
  show: { opacity: 1, y: 0, transition: { duration: 0.3, ease: [0.25, 0.46, 0.45, 0.94] } },
} as const;

interface KPIDetailRow {
  id: string;
  name: string;
  value?: string;
}

/** Rows shown in a KPI popover, plus the full count behind them. */
interface KPIDetails {
  rows: KPIDetailRow[];
  total: number;
}

/** The popover lists at most this many rows, then "+N more". */
const KPI_DETAIL_ROWS = 20;

interface KPICardProps {
  title: string;
  value: string | number;
  subtitle: string;
  icon: React.ElementType;
  /** Icon foreground colour class, mirroring the assignment form field icons. */
  iconClassName?: string;
  /** Icon wrapper background class (tinted to match the icon colour). */
  iconWrapClassName?: string;
  /** Solid accent colour class (e.g. "bg-chart-3") used for the bar, top line and glow. */
  accentClassName?: string;
  trend?: 'up' | 'down' | 'neutral';
  loading?: boolean;
  /** Called when the popover opens, so the rows are never built up front. */
  getDetails?: () => KPIDetails;
  progress?: number;
}

/** The dashboard's activity feed omits the year; everything else matches the app default. */
function formatActivityDate(iso?: string): string {
  return formatDateTime(iso, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Stable identity for the unfiltered case, so dependent memos do not churn. */
const NO_PHONE_NUMBER_FILTER: Set<string> = new Set();

function KPICard({ title, value, subtitle, icon: Icon, iconClassName, iconWrapClassName, accentClassName, loading, getDetails }: KPICardProps) {
  const [details, setDetails] = useState<KPIDetails | null>(null);

  if (loading) {
    return (
      <motion.div variants={itemVariants} className="h-full">
        <div className="brand-kpi relative flex h-full flex-col gap-3 overflow-hidden rounded-xl p-4">
          <div className={cn('pointer-events-none absolute inset-y-0 left-0 w-[3px] opacity-80', accentClassName ?? 'bg-primary')} />
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-9 w-9 rounded-lg" />
            <Skeleton className="h-4 w-12 rounded-full" />
          </div>
          <div className="min-w-0 space-y-2">
            <Skeleton className="h-7 w-16" />
            <Skeleton className="h-3 w-20" />
          </div>
        </div>
      </motion.div>
    );
  }
  return (
    <motion.div variants={itemVariants} className="h-full">
      <Popover onOpenChange={(open: boolean) => setDetails(open && getDetails ? getDetails() : null)}>
        <PopoverTrigger asChild>
          <div className="brand-kpi group relative flex h-full flex-col gap-3 overflow-hidden rounded-xl p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-lg cursor-default">
            <div className={cn('pointer-events-none absolute inset-y-0 left-0 w-[3px] opacity-80', accentClassName ?? 'bg-primary')} />
            <div className={cn('pointer-events-none absolute -right-8 -top-8 h-20 w-20 rounded-full opacity-15 blur-2xl transition-opacity duration-200 group-hover:opacity-30', accentClassName ?? 'bg-primary')} />

            <div className="flex items-center justify-between gap-2">
              <div className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', iconWrapClassName ?? 'bg-muted')}>
                <Icon className={cn('h-[18px] w-[18px]', iconClassName ?? 'text-muted-foreground')} />
              </div>
              <span className="truncate rounded-full bg-muted/60 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                {subtitle}
              </span>
            </div>

            <div className="min-w-0">
              <p className="text-2xl font-bold leading-none tracking-tight tabular-nums">{typeof value === 'number' ? formatCount(value) : value}</p>
              <p className="mt-1.5 truncate text-xs font-medium text-muted-foreground">{title}</p>
            </div>
          </div>
        </PopoverTrigger>
        {details && details.rows.length > 0 && (
          <PopoverContent className="w-80 max-h-72 overflow-auto p-0" align="start">
            <div className="p-3 border-b bg-muted/50">
              <p className="font-medium text-sm">{title}</p>
              <p className="text-xs text-muted-foreground">{formatCount(details.total)} items</p>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Name</TableHead>
                  {details.rows[0]?.value !== undefined && (
                    <TableHead className="text-xs">Value</TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {details.rows.map((item: KPIDetailRow) => (
                  <TableRow key={item.id}>
                    <TableCell className="text-xs py-2">{item.name}</TableCell>
                    {item.value !== undefined && (
                      <TableCell className="text-xs py-2 font-mono">{item.value}</TableCell>
                    )}
                  </TableRow>
                ))}
                {details.total > details.rows.length && (
                  <TableRow>
                    <TableCell colSpan={2} className="text-xs text-muted-foreground text-center py-2">
                      +{details.total - details.rows.length} more
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </PopoverContent>
        )}
      </Popover>
    </motion.div>
  );
}

export default function Dashboard() {
  const [selectedLocation, setSelectedLocation] = useState<string>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const { data: currentUser } = useUser();
  
  // Loading progress for real-time feedback on large dataset fetching
  const loadingProgress = useLoadingProgress();
  
  // Each data source loads independently - no blocking
  const {
    data: allPhoneNumbers,
    isLoading: phonesLoading,
    isFetching: phonesFetching,
    refetch: refetchPhones,
  } = useTeamsPhoneNumberAssignmentsList();
  // A base number that has extensions is only a parent; its extensions are the numbers that count.
  const phoneNumbers = useMemo(() => allPhoneNumbers?.filter((phone) => !phone.hasExtensions), [allPhoneNumbers]);
  const {
    data: locations,
    isLoading: locationsLoading,
    isFetching: locationsFetching,
    refetch: refetchLocations,
  } = useTeamsApprovedLocationsList();
  const {
    data: assignments,
    isLoading: assignmentsLoading,
    isFetching: assignmentsFetching,
    refetch: refetchAssignments,
  } = useTelephonyAssignmentExtensionList();
  
  // Pre-computed phone stats for faster dashboard rendering
  const { data: precomputedStats, isLoading: statsLoading } = usePhoneNumberStats();

  // Individual loading states for each widget section
  const kpiLoading = phonesLoading || statsLoading;
  const chartLoading = phonesLoading || locationsLoading;
  const activityLoading = assignmentsLoading;
  
  // Combined fetching state for refresh indicator
  const isAnyFetching = phonesFetching || locationsFetching || assignmentsFetching;

  const handleRefreshAllData = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([refetchPhones(), refetchLocations(), refetchAssignments()]);
    } finally {
      setIsRefreshing(false);
    }
  };

  const isFilteredByLocation = selectedLocation !== 'all';

  const selectedLocationLabel = useMemo(
    () => locationFilterLabel(selectedLocation, locations),
    [selectedLocation, locations]
  );

  const firstName = useMemo(() => {
    const full = currentUser?.fullName?.trim();
    if (!full) return 'there';
    return full.split(/\s+/)[0] || 'there';
  }, [currentUser?.fullName]);

  const dayPeriodGreeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  }, []);

  // Optimized phone stats computation using pre-computed base stats
  // Only iterates over phone numbers when filtering is applied
  const phoneStats = useMemo(() => {
    // Use pre-computed stats for "all" values (no iteration needed)
    const totalAll = precomputedStats?.totalCount ?? 0;
    const allAssigned = precomputedStats?.assignedCount ?? 0;
    const allUnassigned = precomputedStats?.unassignedCount ?? 0;
    const allCountriesCount = precomputedStats?.countriesCount ?? 0;
    const allLocationsCount = precomputedStats?.locationsCount ?? 0;

    // Fast path: when no filter is applied, use pre-computed stats directly
    if (selectedLocation === 'all') {
      return {
        filteredPhones: phoneNumbers || [],
        assignedCount: allAssigned,
        unassignedCount: allUnassigned,
        // Only used to narrow the activity feed, which is unfiltered here.
        filteredPhoneNumbers: NO_PHONE_NUMBER_FILTER,
        totalAll,
        totalFiltered: totalAll,
        allAssigned,
        allUnassigned,
        filteredCountriesCount: allCountriesCount,
        filteredLocations: allLocationsCount,
        allCountries: allCountriesCount,
        allLocations: allLocationsCount,
        assignedPct: totalAll > 0 ? (allAssigned / totalAll) * 100 : 0,
        unassignedPct: totalAll > 0 ? (allUnassigned / totalAll) * 100 : 0,
        countriesPct: 100,
        locationsPct: 100,
      };
    }

    // Filtered path: only compute filtered stats (still need to iterate, but no need to re-compute "all" stats)
    const filteredCountries = new Set<string>();
    const filteredLocations = new Set<string>();
    const filteredPhones: TeamsPhoneNumberAssignments[] = [];
    const filteredPhoneNumbers = new Set<string>();
    let assignedCount = 0;
    let unassignedCount = 0;

    for (const p of phoneNumbers || []) {
      if (!matchesLocationFilter(p, selectedLocation)) continue;
      
      filteredPhones.push(p);
      const code = normalizeCountryCode(p.isocountrycode);
      const locationKey = p.locationname || code || 'Unknown';
      
      if (code) filteredCountries.add(code);
      filteredLocations.add(locationKey);
      filteredPhoneNumbers.add(p.telephonenumber);
      
      if (isPhoneAssigned(p)) {
        assignedCount++;
      } else {
        unassignedCount++;
      }
    }

    const totalFiltered = filteredPhones.length;

    return {
      filteredPhones,
      assignedCount,
      unassignedCount,
      filteredPhoneNumbers,
      totalAll,
      totalFiltered,
      allAssigned,
      allUnassigned,
      filteredCountriesCount: filteredCountries.size,
      filteredLocations: filteredLocations.size,
      allCountries: allCountriesCount,
      allLocations: allLocationsCount,
      assignedPct: totalFiltered > 0 ? (assignedCount / totalFiltered) * 100 : 0,
      unassignedPct: totalFiltered > 0 ? (unassignedCount / totalFiltered) * 100 : 0,
      countriesPct: allCountriesCount > 0 ? (filteredCountries.size / allCountriesCount) * 100 : 0,
      locationsPct: allLocationsCount > 0 ? (filteredLocations.size / allLocationsCount) * 100 : 0,
    };
  }, [phoneNumbers, selectedLocation, precomputedStats]);

  // Destructure for easier access
  const {
    filteredPhones: filteredPhoneNumbers,
    assignedCount: assignedNumbersCount,
    unassignedCount: unassignedNumbersCount,
    filteredPhoneNumbers: filteredPhoneNumbersSet,
    totalAll: totalNumbersAll,
    totalFiltered: totalNumbers,
    allAssigned: assignedNumbersAllCount,
    allUnassigned: unassignedNumbersAllCount,
    filteredCountriesCount: uniqueCountriesCount,
    filteredLocations: totalLocations,
    allCountries: uniqueCountriesAllCount,
    allLocations: totalLocationsAll,
    assignedPct,
    unassignedPct,
    countriesPct,
    locationsPct,
  } = phoneStats;

  // Built only when the Unassigned KPI popover is opened, and only the rows it
  // can actually show.
  const getUnassignedDetails = useCallback((): KPIDetails => {
    const rows: KPIDetailRow[] = [];
    for (const p of phoneNumbers ?? []) {
      if (selectedLocation !== 'all' && !matchesLocationFilter(p, selectedLocation)) continue;
      if (isPhoneAssigned(p)) continue;
      rows.push({ id: p.id, name: p.telephonenumber, value: p.isocountrycode || '-' });
      if (rows.length === KPI_DETAIL_ROWS) break;
    }
    return { rows, total: unassignedNumbersCount };
  }, [phoneNumbers, selectedLocation, unassignedNumbersCount]);

  const filteredAssignments = useMemo(() => {
    if (!assignments) return [];
    if (selectedLocation === 'all') return assignments;
    return assignments.filter((a: TelephonyAssignmentExtension) =>
      a.phonenumberassignment?.telephonenumber && filteredPhoneNumbersSet.has(a.phonenumberassignment.telephonenumber)
    );
  }, [assignments, filteredPhoneNumbersSet, selectedLocation]);

  const compactCount = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

  const countryNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    locations?.forEach((loc: TeamsApprovedLocations) => {
      const code = normalizeCountryCode(loc.countryabbreviation);
      if (code) {
        map.set(code, loc.countryname || loc.countryabbreviation);
      }
    });
    return map;
  }, [locations]);

  // Optimized: use pre-computed byCountry map when not filtering
  const phoneNumbersByLocationData = useMemo(() => {
    // Fast path: use pre-computed stats when no filter
    if (selectedLocation === 'all' && precomputedStats?.byCountry) {
      const data = Array.from(precomputedStats.byCountry.entries())
        .map(([code, value]) => ({
          name: countryNameByCode.get(code) || code,
          ...value,
        }))
        .sort((a, b) => b.total - a.total)
        .slice(0, 5);
      return data;
    }

    // Filtered path: compute from filtered phones
    if (!filteredPhoneNumbers.length) return [];

    const grouped = new Map<string, { assigned: number; unassigned: number; total: number }>();
    filteredPhoneNumbers.forEach((p: TeamsPhoneNumberAssignments) => {
      const code = normalizeCountryCode(p.isocountrycode) || 'UNKNOWN';
      const current = grouped.get(code) ?? { assigned: 0, unassigned: 0, total: 0 };
      current.total += 1;
      if (isPhoneAssigned(p)) {
        current.assigned += 1;
      } else {
        current.unassigned += 1;
      }
      grouped.set(code, current);
    });

    const data = Array.from(grouped.entries())
      .map(([code, value]) => ({
        name: countryNameByCode.get(code) || code,
        ...value,
      }))
      .sort((a, b) => b.total - a.total);

    return isFilteredByLocation ? data : data.slice(0, 5);
  }, [filteredPhoneNumbers, countryNameByCode, isFilteredByLocation, selectedLocation, precomputedStats]);

  const barChartConfig = {
    assigned: { label: 'Assigned', color: 'var(--chart-1)' },
    unassigned: { label: 'Unassigned', color: 'var(--chart-3)' },
  } satisfies ChartConfig;

  const assignmentTrendData = useMemo(() => {
    const dayMap = new Map<string, { label: string; changes: number }>();
    // Build the 7-day axis in the user's own time zone. Anchor at local noon so
    // day arithmetic is unaffected by daylight-saving midnight shifts.
    const base = new Date();
    base.setHours(12, 0, 0, 0);

    for (let i = 6; i >= 0; i--) {
      const d = new Date(base);
      d.setDate(base.getDate() - i);
      const key = userDateKey(d);
      const label = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: USER_TIME_ZONE }).format(d);
      dayMap.set(key, { label, changes: 0 });
    }

    filteredAssignments.forEach((a: TelephonyAssignmentExtension) => {
      if (!a.assigneddatetime) return;
      const date = new Date(a.assigneddatetime);
      if (Number.isNaN(date.getTime())) return;
      const key = userDateKey(date);
      const bucket = dayMap.get(key);
      if (bucket) {
        bucket.changes += 1;
      }
    });

    return Array.from(dayMap.values());
  }, [filteredAssignments]);

  const trendChartConfig = {
    changes: { label: 'Changes', color: 'var(--chart-2)' },
  } satisfies ChartConfig;

  const trendPeak = useMemo(() => {
    return assignmentTrendData.reduce(
      (acc, point) => (point.changes > acc.changes ? point : acc),
      assignmentTrendData[0] ?? { label: '-', changes: 0 }
    );
  }, [assignmentTrendData]);

  const recentActivity = useMemo(() => {
    if (!filteredAssignments.length) return [];
    return [...filteredAssignments]
      .sort((a: TelephonyAssignmentExtension, b: TelephonyAssignmentExtension) => {
        const dateA = a.assigneddatetime ? new Date(a.assigneddatetime).getTime() : 0;
        const dateB = b.assigneddatetime ? new Date(b.assigneddatetime).getTime() : 0;
        return dateB - dateA;
      })
      .slice(0, 30);
  }, [filteredAssignments]);

  // Render exactly as many activity rows as fit the card height (which matches the
  // adjacent charts column), so there is no inner scroll bar and no empty space.
  const RECENT_ROW_HEIGHT = 68; // px per row (avatar + vertical padding + gap)
  const recentListRef = useRef<HTMLDivElement>(null);
  const [recentVisibleRows, setRecentVisibleRows] = useState(8);
  useEffect(() => {
    const el = recentListRef.current;
    if (!el) return;
    const measure = () => {
      const rows = Math.max(1, Math.floor(el.clientHeight / RECENT_ROW_HEIGHT));
      setRecentVisibleRows(rows);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const visibleRecentActivity = useMemo(
    () => recentActivity.slice(0, recentVisibleRows),
    [recentActivity, recentVisibleRows]
  );

  const userNameById = useUserNames(
    visibleRecentActivity.map((a: TelephonyAssignmentExtension) => a.entraiduser?.id)
  );

  const summarySnapshotTime = useMemo(() => {
    const latest = recentActivity[0]?.assigneddatetime;
    const date = latest ? new Date(latest) : new Date();
    return new Intl.DateTimeFormat('en', {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: USER_TIME_ZONE,
    }).format(date);
  }, [recentActivity]);

  // The dashboard summarises the whole estate, so partial widgets are
  // misleading. Hold the page behind one loader until every source has landed.
  if (kpiLoading || chartLoading || activityLoading) {
    return (
      <div className="p-4 sm:p-6 lg:p-8 min-h-[calc(100vh-4rem)] flex flex-col items-center justify-center gap-4 brand-shell">
        <Loader2 className="h-10 w-10 animate-spin text-primary" />
        <p className="text-sm font-medium text-muted-foreground">Loading telephony data...</p>
      </div>
    );
  }

  return (
    <>
      <div className="p-4 sm:p-6 lg:p-8 min-h-[calc(100vh-4rem)] flex flex-col overflow-auto brand-shell">
        {/* Processing indicator for refreshes or background fetching */}
        <AnimatePresence>
          {(isRefreshing || isAnyFetching) && (
            <motion.div
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="fixed top-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-primary-foreground shadow-lg"
            >
              <Loader2 className="h-4 w-4 animate-spin" />
              <span className="text-sm font-medium">
                {loadingProgress.message || (isRefreshing ? 'Refreshing data...' : 'Loading data...')}
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Header */}
        <PageHero
        icon={LayoutDashboard}
        title={`${dayPeriodGreeting}, ${firstName}`}
        subtitle={`Monitoring telephony operations for ${selectedLocationLabel}`}
        className="mb-4"
        actions={
          <>
            <div className="hidden sm:flex items-center gap-2 rounded-lg border border-border/70 bg-card/80 px-3 py-2 text-xs text-muted-foreground">
              <Clock3 className="h-3.5 w-3.5 text-primary" />
              Updated {summarySnapshotTime}
            </div>

            <LocationFilter
              value={selectedLocation}
              onValueChange={setSelectedLocation}
              phones={phoneNumbers}
              countries={locations}
              className="w-[170px]"
              align="end"
            />

            <button
              type="button"
              onClick={handleRefreshAllData}
              disabled={isRefreshing || isAnyFetching}
              title="Refresh all data"
              aria-label="Refresh all data"
              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border bg-card hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RefreshCw className={`h-4 w-4 ${(isRefreshing || isAnyFetching) ? 'animate-spin' : ''}`} />
            </button>
          </>
        }
      />

      {isFilteredByLocation && (
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <Badge variant="secondary" className="h-7">
            Filters: {isFilteredByLocation ? 1 : 0}
          </Badge>
          {isFilteredByLocation && (
            <Badge variant="outline" className="h-7">
              Location: {selectedLocationLabel}
            </Badge>
          )}
          <button
            type="button"
            onClick={() => {
              setSelectedLocation('all');
            }}
            className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs text-muted-foreground hover:bg-muted"
          >
            <X className="h-3.5 w-3.5" />
            Clear all
          </button>
        </div>
      )}



      {/* Compact KPI Row */}
      <motion.div
        variants={containerVariants}
        initial="hidden"
        animate="show"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-4"
      >
        <KPICard
          title="Total Numbers"
          value={totalNumbers}
          subtitle={isFilteredByLocation ? `of ${formatCount(totalNumbersAll)}` : 'Inventory'}
          icon={Phone}
          iconClassName="text-chart-3"
          iconWrapClassName="bg-chart-3/10"
          accentClassName="bg-chart-3"
          loading={kpiLoading}
          progress={isFilteredByLocation && totalNumbersAll > 0 ? (totalNumbers / totalNumbersAll) * 100 : 100}
        />
        <KPICard
          title="Assigned"
          value={assignedNumbersCount}
          subtitle={isFilteredByLocation
            ? `of ${formatCount(assignedNumbersAllCount)}`
            : `${totalNumbers > 0 ? ((assignedNumbersCount / totalNumbers) * 100).toFixed(2) : '0.00'}%`}
          icon={User}
          iconClassName="text-chart-1"
          iconWrapClassName="bg-chart-1/10"
          accentClassName="bg-chart-1"
          loading={kpiLoading}
          progress={assignedPct}
        />
        <KPICard
          title="Unassigned"
          value={unassignedNumbersCount}
          subtitle={isFilteredByLocation ? `of ${formatCount(unassignedNumbersAllCount)}` : 'Available'}
          icon={PhoneOff}
          iconClassName="text-chart-4"
          iconWrapClassName="bg-chart-4/10"
          accentClassName="bg-chart-4"
          loading={kpiLoading}
          progress={unassignedPct}
          getDetails={getUnassignedDetails}
        />
        <KPICard
          title="Countries"
          value={uniqueCountriesCount}
          subtitle={isFilteredByLocation ? `of ${uniqueCountriesAllCount}` : 'Coverage'}
          icon={Globe}
          iconClassName="text-chart-5"
          iconWrapClassName="bg-chart-5/10"
          accentClassName="bg-chart-5"
          loading={kpiLoading}
          progress={countriesPct}
        />
        <KPICard
          title="Locations"
          value={totalLocations}
          subtitle={isFilteredByLocation ? `of ${totalLocationsAll}` : 'Offices'}
          icon={MapPin}
          iconClassName="text-chart-2"
          iconWrapClassName="bg-chart-2/10"
          accentClassName="bg-chart-2"
          loading={kpiLoading}
          progress={locationsPct}
        />
      </motion.div>

      {/* Main Content - Insights and activity */}
      <motion.div
        variants={containerVariants}
        initial="hidden"
        animate="show"
        className="grid gap-4 lg:grid-cols-[1.35fr_1fr]"
      >
        <div className="grid gap-4">
          {/* Phone Numbers by Location Bar Chart */}
          <motion.div variants={itemVariants}>
            <Card className="brand-card shadow-sm">
              <CardHeader className="pb-2 pt-4 px-5">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base font-semibold">Phone Numbers by Location</CardTitle>
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-3 text-[10px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1 rounded-full border border-border/60 px-2 py-0.5">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--chart-1)' }} />
                        Assigned
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-border/60 px-2 py-0.5">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--chart-3)' }} />
                        Unassigned
                      </span>
                    </div>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pb-4 px-5">
                {phoneNumbersByLocationData.length === 0 ? (
                  <div className="h-[260px] flex items-center justify-center">
                    <p className="text-sm text-muted-foreground">
                      No location data for {selectedLocationLabel}. Clear filters to see all locations.
                    </p>
                  </div>
                ) : (
                  <ChartContainer config={barChartConfig} className="h-[260px] w-full">
                    <BarChart
                      accessibilityLayer
                      data={phoneNumbersByLocationData}
                      layout="vertical"
                      margin={{ left: 90, right: 30, top: 10, bottom: 10 }}
                    >
                      <CartesianGrid horizontal={false} strokeDasharray="3 3" />
                      <XAxis
                        type="number"
                        tickLine={false}
                        axisLine={false}
                        tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                        tickFormatter={(value: number) => compactCount(value)}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        tickLine={false}
                        axisLine={false}
                        tick={{ fontSize: 12, fill: 'var(--foreground)' }}
                        width={85}
                      />
                      <ChartTooltip content={<ChartTooltipContent className="min-w-[12rem] gap-2" />} />
                      <Bar
                        dataKey="assigned"
                        stackId="a"
                        fill="var(--chart-1)"
                        radius={[0, 0, 0, 0]}
                        barSize={28}
                      />
                      <Bar
                        dataKey="unassigned"
                        stackId="a"
                        fill="var(--chart-3)"
                        radius={[0, 6, 6, 0]}
                        barSize={28}
                      />
                    </BarChart>
                  </ChartContainer>
                )}
              </CardContent>
            </Card>
          </motion.div>

          {/* 7-day Activity Trend */}
          <motion.div variants={itemVariants}>
            <Card className="brand-card shadow-sm">
              <CardHeader className="pb-2 pt-4 px-5">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base font-semibold">Assignment Activity (7 days)</CardTitle>
                  <Badge variant="outline" className="text-[10px] h-5">
                    Peak {trendPeak.label}: {trendPeak.changes}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="pb-4 px-5">
                <ChartContainer config={trendChartConfig} className="h-[200px] w-full">
                    <LineChart data={assignmentTrendData} margin={{ left: 8, right: 12, top: 10, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
                      <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={24} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <Line
                        type="monotone"
                        dataKey="changes"
                        stroke="var(--chart-2)"
                        strokeWidth={2.5}
                        dot={{ r: 3, fill: 'var(--chart-2)' }}
                        activeDot={{ r: 5 }}
                      />
                    </LineChart>
                  </ChartContainer>
              </CardContent>
            </Card>
          </motion.div>
        </div>

        {/* Recent Activity Feed */}
        <motion.div variants={itemVariants}>
          <Card className="brand-card shadow-sm h-full">
            <CardHeader className="pb-2 pt-4 px-5">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base font-semibold">Recent Assignments</CardTitle>
                <Badge variant="outline" className="text-[10px] h-5">
                  {visibleRecentActivity.length} latest
                </Badge>
              </div>
            </CardHeader>
            <CardContent ref={recentListRef} className="pb-4 px-5 flex-1 min-h-0 overflow-hidden">
              {recentActivity.length === 0 ? (
                <div className="h-full flex items-center justify-center">
                  <p className="text-sm text-muted-foreground">
                    No recent activity for {selectedLocationLabel}.
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  {visibleRecentActivity.map((activity: TelephonyAssignmentExtension) => (
                    <div key={activity.id} className="flex items-center gap-3 py-3 border-b border-border/40 last:border-0 hover:bg-muted/30 rounded-lg px-2 -mx-2 transition-colors">
                      <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                        <Users className="h-4 w-4 text-primary" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">
                          {(activity.entraiduser?.id ? userNameById.get(activity.entraiduser.id) : undefined)
                            || activity.entraiduser?.displayname
                            || 'Unknown User'}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">
                          {activity.phonenumberassignment?.telephonenumber || 'No number assigned'}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <StatusBadge status={activity.assignmentstatus || 'Initiated'} />
                        {formatActivityDate(activity.assigneddatetime) && (
                          <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                            {formatActivityDate(activity.assigneddatetime)}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </motion.div>
      </motion.div>
      </div>
    </>
  );
}
