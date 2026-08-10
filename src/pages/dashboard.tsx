import { useMemo, useState, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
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
} from 'lucide-react';
import { Button } from '@/components/ui/button';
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
} from '@/data/hooks';
import type {
  TeamsPhoneNumberAssignments,
  TeamsApprovedLocations,
  TelephonyAssignmentExtension,
} from '@/data/models';
import {
  matchesLocationFilter,
  locationFilterLabel,
} from '@/lib/location-filter';

import { Skeleton } from '@/components/ui/skeleton';
import { useUser } from '@/hooks/use-user';
import { maskPhone } from '@/lib/mask';
import { cn } from '@/lib/utils';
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
  filteredData?: Array<{ id: string; name: string; value?: string }>;
  progress?: number;
}

function normalizeCountryCode(code?: string | null): string | null {
  return code?.trim().toUpperCase() ?? null;
}

function formatActivityDate(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

const ASSIGNED_STATUSES = new Set(['assigned', 'userassigned', 'active']);
const UNASSIGNED_STATUSES = new Set(['', 'available', 'unassigned', 'free', 'none']);
function isPhoneAssigned(p: TeamsPhoneNumberAssignments): boolean {
  const status = (p.assignmentstatus ?? '').trim().toLowerCase();
  if (UNASSIGNED_STATUSES.has(status)) return false;
  if (ASSIGNED_STATUSES.has(status)) return true;
  return p.assigneduser != null;
}

function KPICard({ title, value, subtitle, icon: Icon, iconClassName, iconWrapClassName, accentClassName, loading, filteredData }: KPICardProps) {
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
      <Popover>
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
              <p className="text-2xl font-bold leading-none tracking-tight tabular-nums">{value}</p>
              <p className="mt-1.5 truncate text-xs font-medium text-muted-foreground">{title}</p>
            </div>
          </div>
        </PopoverTrigger>
        {filteredData && filteredData.length > 0 && (
          <PopoverContent className="w-80 max-h-72 overflow-auto p-0" align="start">
            <div className="p-3 border-b bg-muted/50">
              <p className="font-medium text-sm">{title}</p>
              <p className="text-xs text-muted-foreground">{filteredData.length} items</p>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Name</TableHead>
                  {filteredData[0]?.value !== undefined && (
                    <TableHead className="text-xs">Value</TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredData.slice(0, 20).map((item: { id: string; name: string; value?: string }) => (
                  <TableRow key={item.id}>
                    <TableCell className="text-xs py-2">{item.name}</TableCell>
                    {item.value !== undefined && (
                      <TableCell className="text-xs py-2 font-mono">{item.value}</TableCell>
                    )}
                  </TableRow>
                ))}
                {filteredData.length > 20 && (
                  <TableRow>
                    <TableCell colSpan={2} className="text-xs text-muted-foreground text-center py-2">
                      +{filteredData.length - 20} more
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
  const { data: currentUser } = useUser();
  const { data: phoneNumbers, isLoading: phonesLoading, refetch: refetchPhones, isFetching: phonesFetching } = useTeamsPhoneNumberAssignmentsList();
  const { data: locations, isLoading: locationsLoading } = useTeamsApprovedLocationsList();
  const { data: assignments, isLoading: assignmentsLoading, refetch: refetchAssignments, isFetching: assignmentsFetching } = useTelephonyAssignmentExtensionList();


  const isLoading = phonesLoading || locationsLoading || assignmentsLoading;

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

  const filteredPhoneNumbers = useMemo(() => {
    if (!phoneNumbers) return [];
    if (selectedLocation === 'all') return phoneNumbers;
    return phoneNumbers.filter((p: TeamsPhoneNumberAssignments) =>
      matchesLocationFilter(p, selectedLocation)
    );
  }, [phoneNumbers, selectedLocation]);

  const filteredAssignments = useMemo(() => {
    if (!assignments) return [];
    if (selectedLocation === 'all') return assignments;
    const phoneNumbersInLocation = new Set(
      filteredPhoneNumbers.map((p: TeamsPhoneNumberAssignments) => p.telephonenumber)
    );
    return assignments.filter((a: TelephonyAssignmentExtension) => 
      a.phonenumberassignment?.telephonenumber && phoneNumbersInLocation.has(a.phonenumberassignment.telephonenumber)
    );
  }, [assignments, filteredPhoneNumbers, selectedLocation]);

  const uniqueCountries = useMemo(() => {
    return new Set(
      filteredPhoneNumbers
        .map((p: TeamsPhoneNumberAssignments) => normalizeCountryCode(p.isocountrycode))
        .filter((code): code is string => Boolean(code))
    );
  }, [filteredPhoneNumbers]);

  const totalLocations = useMemo(() => {
    return new Set(
      filteredPhoneNumbers
        .map((p: TeamsPhoneNumberAssignments) => p.locationname || normalizeCountryCode(p.isocountrycode) || 'Unknown')
    ).size;
  }, [filteredPhoneNumbers]);

  const uniqueCountriesAllCount = useMemo(() => {
    if (!phoneNumbers) return 0;
    return new Set(
      phoneNumbers
        .map((p: TeamsPhoneNumberAssignments) => normalizeCountryCode(p.isocountrycode))
        .filter((code): code is string => Boolean(code))
    ).size;
  }, [phoneNumbers]);

  const totalLocationsAll = useMemo(() => {
    if (!phoneNumbers) return 0;
    return new Set(
      phoneNumbers
        .map((p: TeamsPhoneNumberAssignments) => p.locationname || normalizeCountryCode(p.isocountrycode) || 'Unknown')
    ).size;
  }, [phoneNumbers]);

  const assignedNumbers = filteredPhoneNumbers.filter(isPhoneAssigned) || [];
  const unassignedNumbers = filteredPhoneNumbers.filter((p: TeamsPhoneNumberAssignments) => !isPhoneAssigned(p)) || [];
  const totalNumbers = filteredPhoneNumbers.length || 0;
  const totalNumbersAll = phoneNumbers?.length || 0;
  const assignedNumbersAll = (phoneNumbers || []).filter(isPhoneAssigned);
  const unassignedNumbersAll = (phoneNumbers || []).filter((p: TeamsPhoneNumberAssignments) => !isPhoneAssigned(p));

  const assignedPct = totalNumbers > 0 ? (assignedNumbers.length / totalNumbers) * 100 : 0;
  const unassignedPct = totalNumbers > 0 ? (unassignedNumbers.length / totalNumbers) * 100 : 0;
  const countriesPct = uniqueCountriesAllCount > 0 ? (uniqueCountries.size / uniqueCountriesAllCount) * 100 : 0;
  const locationsPct = totalLocationsAll > 0 ? (totalLocations / totalLocationsAll) * 100 : 0;

  const compactCount = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

  const phoneNumbersByLocationData = useMemo(() => {
    if (!filteredPhoneNumbers.length) return [];

    const countryNameByCode = new Map<string, string>();
    locations?.forEach((loc: TeamsApprovedLocations) => {
      const code = normalizeCountryCode(loc.countryabbreviation);
      if (code) {
        countryNameByCode.set(code, loc.countryname || loc.countryabbreviation);
      }
    });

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
  }, [filteredPhoneNumbers, locations, isFilteredByLocation]);

  const barChartConfig = {
    assigned: { label: 'Assigned', color: 'var(--chart-1)' },
    unassigned: { label: 'Unassigned', color: 'var(--chart-3)' },
  } satisfies ChartConfig;

  const assignmentTrendData = useMemo(() => {
    const dayMap = new Map<string, { label: string; changes: number }>();
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const label = new Intl.DateTimeFormat('en', { weekday: 'short' }).format(d);
      dayMap.set(key, { label, changes: 0 });
    }

    filteredAssignments.forEach((a: TelephonyAssignmentExtension) => {
      if (!a.assigneddatetime) return;
      const date = new Date(a.assigneddatetime);
      if (Number.isNaN(date.getTime())) return;
      date.setHours(0, 0, 0, 0);
      const key = date.toISOString().slice(0, 10);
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
    }).format(date);
  }, [recentActivity]);

  return (
    <div className="p-4 sm:p-6 lg:p-8 min-h-[calc(100vh-4rem)] flex flex-col overflow-auto brand-shell">
      {/* Header */}
      <PageHero
        icon={LayoutDashboard}
        title={`${dayPeriodGreeting}, ${firstName}`}
        subtitle={`Monitoring telephony operations for ${selectedLocationLabel}`}
        className="mb-4"
        actions={
          <>
            <Button
              variant="outline"
              size="icon"
              onClick={() => { refetchPhones(); refetchAssignments(); }}
              disabled={phonesFetching || assignmentsFetching}
              title="Refresh records"
            >
              <RefreshCw className={`h-4 w-4 ${phonesFetching || assignmentsFetching ? 'animate-spin' : ''}`} />
            </Button>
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
          subtitle={isFilteredByLocation ? `of ${totalNumbersAll}` : 'Inventory'}
          icon={Phone}
          iconClassName="text-chart-3"
          iconWrapClassName="bg-chart-3/10"
          accentClassName="bg-chart-3"
          loading={isLoading}
          progress={isFilteredByLocation && totalNumbersAll > 0 ? (totalNumbers / totalNumbersAll) * 100 : 100}
        />
        <KPICard
          title="Assigned"
          value={assignedNumbers.length}
          subtitle={isFilteredByLocation
            ? `of ${assignedNumbersAll.length}`
            : `${totalNumbers > 0 ? ((assignedNumbers.length / totalNumbers) * 100).toFixed(2) : '0.00'}%`}
          icon={User}
          iconClassName="text-chart-1"
          iconWrapClassName="bg-chart-1/10"
          accentClassName="bg-chart-1"
          loading={isLoading}
          progress={assignedPct}
        />
        <KPICard
          title="Unassigned"
          value={unassignedNumbers.length}
          subtitle={isFilteredByLocation ? `of ${unassignedNumbersAll.length}` : 'Available'}
          icon={PhoneOff}
          iconClassName="text-chart-4"
          iconWrapClassName="bg-chart-4/10"
          accentClassName="bg-chart-4"
          loading={isLoading}
          progress={unassignedPct}
          filteredData={unassignedNumbers.map((p: TeamsPhoneNumberAssignments) => ({
            id: p.id,
            name: p.telephonenumber,
            value: p.isocountrycode || '-',
          }))}
        />
        <KPICard
          title="Countries"
          value={uniqueCountries.size}
          subtitle={isFilteredByLocation ? `of ${uniqueCountriesAllCount}` : 'Coverage'}
          icon={Globe}
          iconClassName="text-chart-5"
          iconWrapClassName="bg-chart-5/10"
          accentClassName="bg-chart-5"
          loading={isLoading}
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
          loading={isLoading}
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
                {isLoading ? (
                  <div className="space-y-3 h-[260px] flex flex-col justify-center">
                    {[1, 2, 3, 4, 5].map((i: number) => (
                      <Skeleton key={i} className="h-8 w-full" />
                    ))}
                  </div>
                ) : phoneNumbersByLocationData.length === 0 ? (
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
                {isLoading ? (
                  <div className="space-y-3 h-[200px] flex flex-col justify-center">
                    {[1, 2, 3].map((i: number) => (
                      <Skeleton key={i} className="h-8 w-full" />
                    ))}
                  </div>
                ) : (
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
                )}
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
              {isLoading ? (
                <div className="space-y-4">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((i: number) => (
                    <div key={i} className="flex items-center gap-3 py-2">
                      <Skeleton className="h-10 w-10 rounded-full flex-shrink-0" />
                      <div className="flex-1 space-y-1.5">
                        <Skeleton className="h-3.5 w-36" />
                        <Skeleton className="h-3 w-28" />
                      </div>
                      <Skeleton className="h-5 w-16" />
                    </div>
                  ))}
                </div>
              ) : recentActivity.length === 0 ? (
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
                          {maskPhone(activity.phonenumberassignment?.telephonenumber) || 'No number assigned'}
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
  );
}
