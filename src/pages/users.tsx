import {
  useState,
  useMemo,
  useRef,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  createContext,
  startTransition,
} from 'react';
import { useNavigate } from 'react-router';
import { motion, AnimatePresence } from 'motion/react';
import {
  Search,
  Phone,
  PhoneOff,
  MapPin,
  Shield,
  X,
  Plus,
  Pencil,
  Loader2,
  CheckCircle2,
  Filter,
  Trash2,
  User as UserIcon,
  ChevronRight,
  ChevronLeft,
  CornerDownRight,
  Globe,
  Building2,
  Hash,
  Layers,
  Lock,
  RotateCcw,
  Route,
  PhoneCall,
  RefreshCw,
  Upload,
  Download,
  Scissors,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Combobox } from '@/components/ui/combobox';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from 'sonner';
import { UserCombobox, type UserOption } from '@/components/user-combobox';
import { StatusBadge } from '@/components/status-badge';
import { CountSummary } from '@/components/count-summary';
import { UserUsageLocation } from '@/components/usage-location';
import { PolicyDefault } from '@/components/policy-default';
import { buildRangeExtents, formatRangeLabel, rangeExtentKey, type RangeExtent } from '@/lib/range-label';
import { BASE_HAS_EXTENSIONS_MESSAGE, EXTENSION_BASE_TAG, EXTENSION_MARKER, isExtensionNumber } from '@/lib/extension';
import { OffboardingRequestDialog } from '@/components/offboarding-request-dialog';
import { AddRangeDialog } from '@/components/add-range-dialog';
import type { RemovalTarget } from '@/lib/offboarding';
import { PageHero } from '@/components/page-hero';
import { LocationFilter } from '@/components/location-filter';
import { usePersistentState } from '@/hooks/use-persistent-state';
import {
  useUserSearch,
  useUserProfiles,
  useTeamsPhoneNumberAssignmentsList,
  usePhoneNumberDetails,
  usePhoneIdsByAssignedUsers,
  useUserIdsHoldingNumbers,
  fetchAssignedUsers,
  useUpdateTeamsPhoneNumberAssignments,
  useTeamsApprovedLocationsList,
  useTeamsCallingPoliciesList,
  useTeamsTenantDialPlansList,
  useTeamsOnlineVoiceRoutingPoliciesList,
  useTelephonyAssignmentExtensionList,
  useCreateTelephonyAssignmentExtension,
  useDeleteTelephonyAssignmentExtension,
  acquireRecordLock,
  releaseRecordLock,
  type PhoneLookupDetails,
  type ResolvedUserProfile,
} from '@/data/hooks';
import { useUser } from '@/hooks/use-user';
import {
  matchesLocationFilter,
  locationFilterLabel,
} from '@/lib/location-filter';
import teamsNumberAssignmentTemplate from '@/assets/Teams Number Assignment.xlsx?url';
import { Office365UsersService } from '@/generated';
import { isPhoneAssigned } from '@/data/models';
import { formatCount, isSearchable, SEARCH_MIN_CHARS } from '@/lib/utils';
import { isPhoneSearch, matchesSearch, numberDigits, parseSearch, statusWords } from '@/lib/search';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { readWorkbookRows, rowsToCsv } from '@/lib/xlsx-reader';
import type {
  MicrosoftEntraID,
  TeamsPhoneNumberAssignments,
  TeamsApprovedLocations,
  TeamsCallingPolicies,
  TeamsTenantDialPlans,
  TeamsOnlineVoiceRoutingPolicies,
  TelephonyAssignmentExtension,
  PhonePolicies,
} from '@/data/models';

type StatusFilter = 'all' | 'assigned' | 'unassigned';
type BulkAssignmentAction = 'Assigned' | 'Unassigned';

interface BulkUploadPreviewRow {
  csvRowNumber: number;
  phoneNumber: string;
  assigneeInput: string;
  assignmentTypeInput: string;
  action: BulkAssignmentAction | null;
  phone: PhoneNumberRow | null;
  resolvedUser: MicrosoftEntraID | null;
  resolvedLocation: TeamsApprovedLocations | null;
  voicePolicy: TeamsOnlineVoiceRoutingPolicies | null;
  dialPlan: TeamsTenantDialPlans | null;
  callingPolicy: TeamsCallingPolicies | null;
  issues: string[];
}

/** Reduce a phone number to digits only so values from different tables match. */
function normalizePhone(num?: string | null): string {
  if (!num) return '';
  const [base, extension] = num.split(EXTENSION_MARKER);
  const digits = base.replace(/\D/g, '');
  // The extension stays distinct, so it can never collide with another number's digits.
  return extension === undefined ? digits : `${digits}x${extension.replace(/\D/g, '')}`;
}

/**
 * Audit statuses that mean the flow has finished (terminal). The audit table has
 * exactly four text statuses: 'Initiated' (set by the app on row creation),
 * 'Processing' (set by the flow while running) — both keep the row locked — and
 * 'Completed' / 'Failed' (set by the flow at the end), which unlock the row.
 */
const COMPLETED_HISTORY_STATUSES = new Set(['completed', 'failed']);

/** Extracts the lowercased domain (the part after '@') from an email / UPN. */
function getEmailDomain(value?: string | null): string | null {
  if (!value) return null;
  const at = value.lastIndexOf('@');
  if (at < 0) return null;
  return value.slice(at + 1).trim().toLowerCase() || null;
}

/**
 * The organization label of a domain — the first label before the public
 * suffix (e.g. 'contoso' for both 'contoso.com' and 'contoso.co.uk'). Used so
 * that a company's sibling vanity domains are treated as the same organization.
 */
function getOrgLabel(domain?: string | null): string | null {
  if (!domain) return null;
  const label = domain.split('.')[0]?.trim().toLowerCase();
  return label || null;
}

/**
 * Only actual, internal accounts belong in the assignee pickers. This excludes:
 *  - disabled accounts,
 *  - non-"Member" account types (e.g. 'Guest'),
 *  - external / B2B guest accounts (their UPN contains '#EXT#'). This is the
 *    real guard against "someone creating an account to gain access" — such
 *    accounts are guests in the directory and are always rejected here.
 *
 * When `adminDomain` is provided, the user must also belong to the same
 * organization as the signed-in admin, matched by organization label so that
 * all of the company's vanity domains (e.g. contoso.com + contoso.co.uk) are
 * included. Derived at runtime, so it adapts to whichever tenant deploys it.
 */
function isRealUser(u: MicrosoftEntraID, adminDomain?: string | null): boolean {
  if (u.microsoftentraidaccountenabled === false) return false;
  const type = (u.usertype ?? '').trim().toLowerCase();
  if (type && type !== 'member') return false;
  if (u.userprincipalname?.toLowerCase().includes('#ext#')) return false;
  if (adminDomain) {
    const userDomain = getEmailDomain(u.mail) ?? getEmailDomain(u.userprincipalname);
    if (getOrgLabel(userDomain) !== getOrgLabel(adminDomain)) return false;
  }
  return true;
}

interface AssignmentFormData {
  userId: string;
  /**
   * The full picker selection for `userId`. Captured so the assignment/audit
   * write can read the chosen display name without loading the whole directory.
   */
  selectedUserOption: UserOption | null;
  locationId: string;
  phoneNumberId: string;
  voiceRoutingPolicyId: string;
  dialPlanId: string;
  callingPolicyId: string;
}

interface PhoneNumberRow {
  id: string;
  telephonenumber: string;
  isocountrycode: string | null;
  locationname: string | null;
  /** The saved number-range tag value, shown verbatim in the expand view. */
  numberRangeTag: string | null;
  assignmentstatus: string | null;
  assignedUser: MicrosoftEntraID | null;
  assignment: TelephonyAssignmentExtension | null;
  /**
   * The currently applied policies for this number, sourced from the Assigned
   * Telephony Policies table (the single source of truth for policies). The
   * audit `assignment` above is kept only for status/lock/history signals.
   */
  policies: PhonePolicies | null;
  /** True when the number is currently assigned (phone lookup, status, or audit). */
  isAssigned: boolean;
  /** True once the on-demand lookup for this row has answered, so an empty policy means "default", not "not loaded yet". */
  policiesResolved?: boolean;
  /**
   * True when a history (audit) record exists for this number whose status is not
   * "Completed" — i.e. an assign/unassign is still being processed. Locked rows
   * cannot be edited/assigned/unassigned until processing finishes.
   */
  isLocked: boolean;
  /** An extension number (`+base;ext=NNN`); it sits under its base number. */
  isExtension?: boolean;
  /** For an extension: its base number. */
  baseNumber?: string;
  /** A base number that has extensions: a parent row that is never assigned or counted. */
  hasExtensions?: boolean;
  /** A parent shown for extensions whose base number is not in the inventory. */
  isVirtual?: boolean;
}

type PhoneNumberNode = PhoneNumberRow;

interface RangeNode {
  rangeKey: string;
  rangeLabel: string;
  /** First and last number of the range across the whole estate; null for the unranged group. */
  extent: RangeExtent | null;
  phoneNumbers: PhoneNumberNode[];
  totalCount: number;
  assignedCount: number;
  /** The range holds a base number with extensions, so it cannot be removed as a range. */
  hasExtensionBases: boolean;
}

interface LocationNode {
  countryabbreviation: string;
  countryname: string;
  ranges: RangeNode[];
  totalCount: number;
  assignedCount: number;
}

interface CountryNode {
  country: string;
  countryabbreviation: string;
  locations: LocationNode[];
  totalCount: number;
  assignedCount: number;
}

const UNRANGED_LABEL = 'Unranged';
function getRangeValue(row: { numberRangeTag: string | null; telephonenumber: string }): string {
  const tag = row.numberRangeTag?.trim();
  if (tag) return tag;
  return UNRANGED_LABEL;
}

/** A bulk upload may cover at most this many phone numbers in one go. */
const BULK_MAX_NUMBERS = 10;

/**
 * On-demand lookups, resolved only for the rows on screen. Shared via context
 * so the hierarchy components can merge them into their own page of rows
 * instead of the parent rebuilding the whole 50k-row array.
 */
interface PhoneLookups {
  phoneDetails: Map<string, PhoneLookupDetails>;
  assignedProfiles: Map<string, ResolvedUserProfile>;
}

const PhoneLookupsContext = createContext<PhoneLookups>({
  phoneDetails: new Map(),
  assignedProfiles: new Map(),
});

/** Reports which expanded range blocks are near the viewport. */
const RangeVisibilityContext = createContext<(rangeKey: string, inView: boolean) => void>(() => {});

/** Measured height of one rendered phone row, including its vertical margin. */
const PHONE_ROW_HEIGHT = 60;
/** Column header plus pagination chrome wrapped around a range's rows. */
const RANGE_CHROME_HEIGHT = 85;
/** Last rendered height per range, so the spacer matches what it replaces. */
const rangeHeightCache = new Map<string, number>();

/**
 * Windows one expanded range: its rows are mounted only while the block is near
 * the viewport, and swapped for an equally tall spacer when it is not. Without
 * this, Expand All mounts every row at once (~298k DOM nodes on a 35k estate).
 * Visibility is also what bounds which rows resolve their lookups.
 */
function VirtualRangeBody({
  rangeKey,
  rowCount,
  children,
}: {
  rangeKey: string;
  rowCount: number;
  children: React.ReactNode;
}) {
  const onChange = useContext(RangeVisibilityContext);
  const ref = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        // Measure before unmounting, while the rows are still in the DOM.
        if (!entry.isIntersecting && el.clientHeight > 0) {
          rangeHeightCache.set(rangeKey, el.clientHeight);
        }
        setInView(entry.isIntersecting);
        onChange(rangeKey, entry.isIntersecting);
      },
      { rootMargin: '600px' }
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      onChange(rangeKey, false);
    };
  }, [rangeKey, onChange]);

  const spacerHeight =
    rangeHeightCache.get(rangeKey) ?? RANGE_CHROME_HEIGHT + rowCount * PHONE_ROW_HEIGHT;

  return (
    <div ref={ref} style={inView ? undefined : { height: spacerHeight }}>
      {inView ? children : null}
    </div>
  );
}

/** Merge the resolved lookups for one row. Called only for visible rows. */
function withResolvedLookups(row: PhoneNumberRow, lookups: PhoneLookups): PhoneNumberRow {
  const details = lookups.phoneDetails.get(row.id);
  const userId = details?.assigneduser?.id ?? row.assignedUser?.id;
  const profile = userId ? lookups.assignedProfiles.get(userId) : undefined;
  if (!details && !profile) return row;
  return {
    ...row,
    policiesResolved: !!details,
    policies: details?.policies ?? row.policies,
    assignedUser: userId
      ? {
          id: userId,
          // The phone's own lookup is the truth; the history row is only a stand-in until it arrives.
          displayname:
            details?.assigneduser?.displayname ?? profile?.displayname ?? row.assignedUser?.displayname ?? undefined,
          mail: row.assignedUser?.mail ?? profile?.mail ?? null,
          photourl: row.assignedUser?.photourl ?? profile?.photourl ?? null,
          profileresolved: profile !== undefined,
          microsoftentraidaccountenabled:
            row.assignedUser?.microsoftentraidaccountenabled ?? profile?.accountenabled ?? undefined,
          usertype: row.assignedUser?.usertype ?? null,
          userprincipalname: row.assignedUser?.userprincipalname ?? profile?.userprincipalname ?? null,
        }
      : null,
  };
}

const PHONE_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
type PhonePageSize = typeof PHONE_PAGE_SIZE_OPTIONS[number];

/**
 * Column tracks shared by the header and every row of an expanded range, so they cannot drift apart.
 * Phone number, status and actions are fixed widths sized for their content (the status badge and
 * the Assign + Remove buttons need more than 100px); the rest share what is left.
 */
const RANGE_ROW_GRID =
  'grid grid-cols-[150px_124px_minmax(140px,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_120px] 2xl:grid-cols-[170px_132px_minmax(180px,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_136px] gap-2 2xl:gap-4 px-4';

function parseCsvRow(line: string): string[] {
  const cells: string[] =[];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    const next = line[i + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
      continue;
    }

    current += char;
  }

  cells.push(current.trim());
  return cells;
}

function normalizeCsvHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function normalizeBulkAssignmentType(value: string): BulkAssignmentAction | null {
  const normalized = value.trim().toLowerCase();
  if (['assigned', 'assign', 'add'].includes(normalized)) return 'Assigned';
  if (['unassigned', 'unassign', 'remove'].includes(normalized)) return 'Unassigned';
  return null;
}

function isCsvRowEmpty(values: string[]): boolean {
  return values.every((value) => !value.trim());
}

/** Match a policy by its Teams identity, which is what the CSV carries. */
function findPolicyByIdentity<T extends { identity: string }>(
  list: readonly T[] | undefined,
  value: string
): T | null {
  const term = value.trim().toLowerCase();
  if (!term) return null;
  return list?.find((policy) => policy.identity.trim().toLowerCase() === term) ?? null;
}

/** Directory searches run for a bulk upload at any one time. */
const BULK_USER_LOOKUP_CONCURRENCY = 4;

/** Run `fn` over `items` with at most `limit` in flight at a time. */
async function mapWithConcurrency<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export default function UsersPage() {
  const navigate = useNavigate();
  const bulkUploadInputRef = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState('');
  // Debounce search using useDeferredValue for smoother typing
  const deferredSearchQuery = useDeferredValue(searchQuery);
  // Nothing matches until the term is long enough, so one keystroke never scans
  // the whole estate or hits the directory.
  const activeSearchQuery = isSearchable(deferredSearchQuery) ? deferredSearchQuery.trim() : '';
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [expandedCountries, setExpandedCountries] = useState<Set<string>>(new Set());
  const [expandedLocations, setExpandedLocations] = useState<Set<string>>(new Set());
  // Only one range may be open at a time, so the mounted row count never grows
  // with how much of the tree the user has explored.
  const [expandedRange, setExpandedRange] = useState<string | null>(null);
  // Current page per range, keyed by `${country}|${location}|${range}`. Held here
  // (not in LocationRow) so the lookup queries below can be bounded to the page
  // actually on screen.
  const [rangePages, setRangePages] = useState<Record<string, number>>({});
  const [expandedBase, setExpandedBase] = useState<string | null>(null);
  const [extensionPages, setExtensionPages] = useState<Record<string, number>>({});
  const [rangesInView, setRangesInView] = useState<Set<string>>(new Set());

  const handleRangeVisibility = useCallback((rangeKey: string, inView: boolean) => {
    setRangesInView((prev) => {
      if (prev.has(rangeKey) === inView) return prev;
      const next = new Set(prev);
      if (inView) next.add(rangeKey);
      else next.delete(rangeKey);
      return next;
    });
  }, []);

  // Key is versioned: bumping it retires the previously stored 25 so the new
  // default applies to existing users too.
  const [phonePageSize, setPhonePageSize] = usePersistentState<PhonePageSize>('tm.users.phonePageSize.v2', 10);

  const [assignDialogOpen, setAssignDialogOpen] = useState(false);
  const [assignConfirmOpen, setAssignConfirmOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editConfirmOpen, setEditConfirmOpen] = useState(false);
  const [unassignDialogOpen, setUnassignDialogOpen] = useState(false);
  const [removalDialogOpen, setRemovalDialogOpen] = useState(false);
  const [addRangeOpen, setAddRangeOpen] = useState(false);
  const [removalTarget, setRemovalTarget] = useState<RemovalTarget | null>(null);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkUploadFileName, setBulkUploadFileName] = useState('');
  const [bulkUploadRows, setBulkUploadRows] = useState<BulkUploadPreviewRow[]>([]);
  const [bulkUploadLoading, setBulkUploadLoading] = useState(false);
  const [bulkUploadProcessing, setBulkUploadProcessing] = useState(false);
  const [selectedRow, setSelectedRow] = useState<PhoneNumberRow | null>(null);

  const [formData, setFormData] = useState<AssignmentFormData>({
    userId: '',
    selectedUserOption: null,
    locationId: '',
    phoneNumberId: '',
    voiceRoutingPolicyId: '',
    dialPlanId: '',
    callingPolicyId: '',
  });

  const [userSearchTerm, setUserSearchTerm] = useState('');
  const { data: userSearchResults, isFetching: userSearchLoading } = useUserSearch(userSearchTerm);
  const { data: phoneNumbers, isLoading: phonesLoading, refetch: refetchPhones } = useTeamsPhoneNumberAssignmentsList();
  const { data: locations } = useTeamsApprovedLocationsList();
  const { data: callingPolicies } = useTeamsCallingPoliciesList();
  const { data: dialPlans } = useTeamsTenantDialPlansList();
  const { data: voiceRoutingPolicies } = useTeamsOnlineVoiceRoutingPoliciesList();
  const { data: assignments, isLoading: assignmentsLoading, refetch: refetchAssignments } = useTelephonyAssignmentExtensionList();
  const { data: currentUser } = useUser();

  const updatePhoneNumber = useUpdateTeamsPhoneNumberAssignments();
  const createAssignment = useCreateTelephonyAssignmentExtension();
  const deleteAssignment = useDeleteTelephonyAssignmentExtension();

  const isLoading = updatePhoneNumber.isPending || createAssignment.isPending || deleteAssignment.isPending;
  const dataLoading = phonesLoading || assignmentsLoading;

  const locationLookup = useMemo(() => {
    const lookup = new Map<string, { countryname: string; countryabbreviation: string }>();
    locations?.forEach((loc: TeamsApprovedLocations) => {
      lookup.set(loc.countryabbreviation, {
        countryname: loc.countryname,
        countryabbreviation: loc.countryabbreviation,
      });
    });
    return lookup;
  }, [locations]);

  /**
   * Everything derived from the audit table, built in a single pass so the
   * 50k-row join below is an O(1) map lookup per phone instead of a full scan.
   */
  const assignmentIndex = useMemo(() => {
    const latestByPhone = new Map<string, TelephonyAssignmentExtension>();

    (assignments ?? []).forEach((a: TelephonyAssignmentExtension) => {
      const key = normalizePhone(a.phonenumberassignment?.telephonenumber);
      if (!key) return;
      const prev = latestByPhone.get(key);
      // Dataverse returns ISO-8601 UTC, which orders correctly as plain strings.
      // Ties keep the first row seen, matching the previous stable sort.
      if (!prev || (a.assigneddatetime ?? '') > (prev.assigneddatetime ?? '')) {
        latestByPhone.set(key, a);
      }
    });

    // Only the newest row per number describes the present. A number can cycle
    // through several users, so a superseded row is history, not work in flight.
    const inProgressUserIds = new Set<string>();
    latestByPhone.forEach((a) => {
      const status = (a.assignmentstatus ?? '').trim().toLowerCase();
      if (!COMPLETED_HISTORY_STATUSES.has(status) && a.entraiduser?.id) {
        inProgressUserIds.add(a.entraiduser.id);
      }
    });

    return { latestByPhone, inProgressUserIds };
  }, [assignments]);

  const phoneNumberRowsBase: PhoneNumberRow[] = useMemo(() => {
    if (!phoneNumbers) return [];
    const { latestByPhone } = assignmentIndex;
    return phoneNumbers.map((phone: TeamsPhoneNumberAssignments) => {
      const assignment = latestByPhone.get(normalizePhone(phone.telephonenumber)) ?? null;

      const latestHistoryStatus = (assignment?.assignmentstatus ?? '').trim().toLowerCase();
      const isLocked = assignment !== null && !COMPLETED_HISTORY_STATUSES.has(latestHistoryStatus);

      const latestIsUnassignment = (assignment?.assignmenttype ?? '').trim().toLowerCase() === 'unassigned';

      const isAssigned = isPhoneAssigned(phone, assignment !== null && !latestIsUnassignment);

      // The phone's own assigned-user lookup is only fetched on demand for
      // visible rows (see usePhoneNumberDetails below); until then, fall back
      // to the latest assignment-history record, which covers any number
      // that was assigned through this app.
      // Only a finished assignment can name the holder: a failed attempt, or a later unassignment, does not.
      const historyNamesHolder = latestHistoryStatus === 'completed' && !latestIsUnassignment;
      const assignedUserRef = phone.assigneduser ?? (isAssigned && historyNamesHolder ? assignment?.entraiduser : undefined);
      const assignedUser: MicrosoftEntraID | null = assignedUserRef
        ? {
            id: assignedUserRef.id,
            displayname: assignedUserRef.displayname ?? undefined,
            mail: null,
            microsoftentraidaccountenabled: undefined,
            usertype: null,
            userprincipalname: null,
          }
        : null;

      return {
        id: phone.id,
        telephonenumber: phone.telephonenumber,
        isocountrycode: phone.isocountrycode || null,
        locationname: phone.locationname || null,
        numberRangeTag: phone.numberrangetag || null,
        assignmentstatus: phone.assignmentstatus || (isAssigned ? 'Assigned' : 'Available'),
        assignedUser,
        assignment,
        policies: null,
        isAssigned,
        isLocked,
        isExtension: isExtensionNumber(phone.telephonenumber),
        baseNumber: phone.baseNumber,
        hasExtensions: phone.hasExtensions,
      };
    });
  }, [phoneNumbers, assignmentIndex]);

  // Pre-compute searchable text for each row to avoid repeated string operations.
  // Only base fields are indexed here; the assigned user is matched separately
  // via a server-side lookup filter (see matchedByUserIds below), because the
  // assigned-user column is never loaded across the whole estate.
  const searchableRows = useMemo(() => {
    return phoneNumberRowsBase.map((row: PhoneNumberRow) => {
      const locInfo = locationLookup.get(row.isocountrycode || '');
      const searchText = [
        row.telephonenumber,
        row.isExtension ? 'extension' : '',
        row.isocountrycode,
        locInfo?.countryname,
        row.locationname,
        getRangeValue(row),
      ].filter(Boolean).join(' ').toLowerCase();
      return {
        row,
        searchText,
        digits: numberDigits(row.telephonenumber),
        statuses: statusWords(row.isAssigned, row.isLocked),
      };
    });
  }, [phoneNumberRowsBase, locationLookup]);

  // "Find by user": the typed term is resolved against the directory, then those
  // users' numbers are fetched by filtering on the lookup. Exact at any size.
  // The directory is asked only once typing pauses, and never for a phone number.
  const directoryTerm = useDebouncedValue(isPhoneSearch(activeSearchQuery) ? '' : activeSearchQuery, 350);
  const { data: searchMatchedUsers } = useUserSearch(directoryTerm);
  const matchedUserIds = useMemo(
    () => (searchMatchedUsers ?? []).map((u: MicrosoftEntraID) => u.id).filter(Boolean),
    [searchMatchedUsers]
  );
  const matchedByUserIds = usePhoneIdsByAssignedUsers(matchedUserIds);

  // Computed from the whole estate, so a filter never shrinks a range's label.
  const rangeExtents = useMemo(
    () =>
      buildRangeExtents(
        (function* () {
          for (const row of phoneNumberRowsBase) {
            const tag = getRangeValue(row);
            // Extensions, and the label tag of bases made only to hold them, are not a first-to-last span.
            if (tag === UNRANGED_LABEL || tag === EXTENSION_BASE_TAG || row.isExtension) continue;
            yield {
              key: rangeExtentKey(row.isocountrycode || 'Unknown', row.locationname || 'Unknown Location', tag),
              telephonenumber: row.telephonenumber,
            };
          }
        })()
      ),
    [phoneNumberRowsBase]
  );

  const hierarchy = useMemo(() => {
    let filteredRows: PhoneNumberRow[];

    if (activeSearchQuery) {
      const query = parseSearch(activeSearchQuery);
      filteredRows = searchableRows
        .filter(
          ({ row, searchText, digits, statuses }) =>
            matchesSearch(query, searchText, digits, statuses) || matchedByUserIds.has(row.id)
        )
        .map(({ row }) => row);
    } else {
      filteredRows = searchableRows.map(({ row }) => row);
    }

    if (locationFilter !== 'all') {
      filteredRows = filteredRows.filter((row: PhoneNumberRow) => matchesLocationFilter(row, locationFilter));
    }

    if (statusFilter === 'assigned') {
      filteredRows = filteredRows.filter((row: PhoneNumberRow) => row.isAssigned);
    } else if (statusFilter === 'unassigned') {
      filteredRows = filteredRows.filter((row: PhoneNumberRow) => !row.isAssigned);
    }

    // A base number with extensions is shown only because one of its extensions matches the filters.
    const baseRows = new Map<string, PhoneNumberRow>();
    for (const row of phoneNumberRowsBase) if (row.hasExtensions) baseRows.set(row.telephonenumber, row);
    const extensionsByBase = new Map<string, PhoneNumberRow[]>();
    const parents = new Map<string, PhoneNumberRow>();
    filteredRows = filteredRows.filter((row: PhoneNumberRow) => !row.hasExtensions);
    for (const row of filteredRows) {
      if (!row.isExtension || !row.baseNumber) continue;
      const list = extensionsByBase.get(row.baseNumber);
      if (list) list.push(row);
      else extensionsByBase.set(row.baseNumber, [row]);
      if (!parents.has(row.baseNumber)) {
        parents.set(
          row.baseNumber,
          baseRows.get(row.baseNumber) ?? {
            ...row,
            id: `virtual:${row.baseNumber}`,
            telephonenumber: row.baseNumber,
            assignmentstatus: null,
            assignedUser: null,
            assignment: null,
            isAssigned: false,
            isLocked: false,
            isExtension: false,
            hasExtensions: true,
            isVirtual: true,
          }
        );
      }
    }
    extensionsByBase.forEach((list) =>
      list.sort((a, b) => (a.telephonenumber < b.telephonenumber ? -1 : a.telephonenumber > b.telephonenumber ? 1 : 0))
    );
    const countedRows = filteredRows;
    filteredRows = [...filteredRows.filter((row) => !row.isExtension), ...parents.values()];

    const countryMap = new Map<string, Map<string, Map<string, PhoneNumberNode[]>>>();

    const place = (row: PhoneNumberRow) => {
      const countryCode = row.isocountrycode || 'Unknown';
      const locationName = row.locationname || 'Unknown Location';
      const rangeKey = getRangeValue(row);

      if (!countryMap.has(countryCode)) {
        countryMap.set(countryCode, new Map());
      }
      const locationMap = countryMap.get(countryCode)!;
      if (!locationMap.has(locationName)) {
        locationMap.set(locationName, new Map());
      }
      const rangeMap = locationMap.get(locationName)!;
      if (!rangeMap.has(rangeKey)) {
        rangeMap.set(rangeKey, []);
      }
      rangeMap.get(rangeKey)!.push(row);
    };
    filteredRows.forEach(place);

    // Counts are over numbers a person can hold: plain numbers and extensions, never a parent base.
    const countedIn = new Map<string, { total: number; assigned: number }>();
    for (const row of countedRows) {
      const key = rangeExtentKey(row.isocountrycode || 'Unknown', row.locationname || 'Unknown Location', getRangeValue(row));
      const entry = countedIn.get(key) ?? { total: 0, assigned: 0 };
      entry.total++;
      if (row.isAssigned) entry.assigned++;
      countedIn.set(key, entry);
    }

    const countries: CountryNode[] = [];
    countryMap.forEach((locationMap, countryCode) => {
      const locInfo = locationLookup.get(countryCode);
      const countryName = locInfo?.countryname || countryCode;

      const locationNodes: LocationNode[] = [];
      let countryTotal = 0;
      let countryAssigned = 0;

      locationMap.forEach((rangeMap, locationName) => {
        const ranges: RangeNode[] = [];
        let locTotal = 0;
        let locAssigned = 0;

        rangeMap.forEach((phones, rangeKey) => {
          const sorted = phones.sort((a: PhoneNumberNode, b: PhoneNumberNode) =>
            a.telephonenumber < b.telephonenumber ? -1 : a.telephonenumber > b.telephonenumber ? 1 : 0
          );
          const counts = countedIn.get(rangeExtentKey(countryCode, locationName, rangeKey)) ?? { total: 0, assigned: 0 };

          const extent = rangeExtents.get(rangeExtentKey(countryCode, locationName, rangeKey)) ?? null;

          ranges.push({
            rangeKey,
            rangeLabel: formatRangeLabel(extent ?? undefined, rangeKey),
            extent,
            phoneNumbers: sorted,
            totalCount: counts.total,
            assignedCount: counts.assigned,
            hasExtensionBases: sorted.some((p: PhoneNumberNode) => p.hasExtensions),
          });

          locTotal += counts.total;
          locAssigned += counts.assigned;
        });

        ranges.sort((a: RangeNode, b: RangeNode) => {
          if (a.rangeKey === UNRANGED_LABEL) return 1;
          if (b.rangeKey === UNRANGED_LABEL) return -1;
          return a.rangeKey.localeCompare(b.rangeKey);
        });

        locationNodes.push({
          countryabbreviation: locationName,
          countryname: locationName,
          ranges,
          totalCount: locTotal,
          assignedCount: locAssigned,
        });

        countryTotal += locTotal;
        countryAssigned += locAssigned;
      });

      locationNodes.sort((a: LocationNode, b: LocationNode) =>
        a.countryname.localeCompare(b.countryname)
      );

      countries.push({
        country: countryName,
        countryabbreviation: countryCode,
        locations: locationNodes,
        totalCount: countryTotal,
        assignedCount: countryAssigned,
      });
    });

    countries.sort((a: CountryNode, b: CountryNode) => a.country.localeCompare(b.country));
    return { countries, extensionsByBase };
  }, [phoneNumberRowsBase, searchableRows, locationLookup, matchedByUserIds, activeSearchQuery, locationFilter, statusFilter, rangeExtents]);
  const hierarchyData = hierarchy.countries;
  const extensionsByBase = hierarchy.extensionsByBase;

  // Exactly the rows on screen: expanded country -> expanded location ->
  // expanded range -> current page. Everything below is bounded by this, so a
  // wider expansion never queues more than `phonePageSize` lookups per range.
  const visiblePageRows = useMemo(() => {
    const rows: PhoneNumberRow[] = [];
    for (const countryNode of hierarchyData) {
      if (!expandedCountries.has(countryNode.country)) continue;
      for (const locNode of countryNode.locations) {
        const locKey = `${countryNode.country}|${locNode.countryabbreviation}`;
        if (!expandedLocations.has(locKey)) continue;
        for (const rangeNode of locNode.ranges) {
          const rangeKey = `${locKey}|${rangeNode.rangeKey}`;
          if (expandedRange !== rangeKey || !rangesInView.has(rangeKey)) continue;
          const totalPages = Math.max(1, Math.ceil(rangeNode.phoneNumbers.length / phonePageSize));
          const page = Math.min(rangePages[rangeKey] ?? 1, totalPages);
          const start = (page - 1) * phonePageSize;
          for (const phone of rangeNode.phoneNumbers.slice(start, start + phonePageSize)) {
            // A parent base has no assignee of its own; only its extensions need lookups.
            if (!phone.hasExtensions) rows.push(phone);
            else if (phone.telephonenumber === expandedBase) {
              const extensions = extensionsByBase.get(phone.telephonenumber) ?? [];
              const extTotalPages = Math.max(1, Math.ceil(extensions.length / phonePageSize));
              const extPage = Math.min(extensionPages[phone.telephonenumber] ?? 1, extTotalPages);
              rows.push(...extensions.slice((extPage - 1) * phonePageSize, extPage * phonePageSize));
            }
          }
        }
      }
    }
    return rows;
  }, [hierarchyData, expandedCountries, expandedLocations, expandedRange, rangesInView, rangePages, phonePageSize, expandedBase, extensionsByBase, extensionPages]);

  const visiblePhoneIds = useMemo(() => visiblePageRows.map((row) => row.id), [visiblePageRows]);

  // Lookups are requested only for on-screen rows, but the hooks retain what
  // they have already resolved, so scrolling does not blank visible names.
  const phoneDetails = usePhoneNumberDetails(visiblePhoneIds);

  const visibleUserIds = useMemo(
    () =>
      visiblePageRows.map((row) => phoneDetails.get(row.id)?.assigneduser?.id ?? row.assignedUser?.id),
    [visiblePageRows, phoneDetails]
  );

  const assignedProfiles = useUserProfiles(visibleUserIds);

  const lookups = useMemo<PhoneLookups>(
    () => ({ phoneDetails, assignedProfiles }),
    [phoneDetails, assignedProfiles]
  );

  const extensionState = useMemo<ExtensionState>(
    () => ({
      extensionsByBase,
      expandedBase,
      toggleBase: (base: string) => setExpandedBase((prev) => (prev === base ? null : base)),
      pageSize: phonePageSize,
      pages: extensionPages,
      setPage: (base: string, page: number) => setExtensionPages((prev) => ({ ...prev, [base]: page })),
    }),
    [extensionsByBase, expandedBase, phonePageSize, extensionPages, setExpandedBase, setExtensionPages]
  );

  // Every assigned user id currently known (audit-history fallback on the base
  // rows plus any resolved lookup) — used to exclude already-assigned users
  // from the assignment combobox.
  const assignedUserIdSet = useMemo(() => {
    const ids = new Set<string>();
    phoneNumberRowsBase.forEach((row: PhoneNumberRow) => {
      if (row.assignedUser?.id) ids.add(row.assignedUser.id);
    });
    phoneDetails.forEach((details) => {
      if (details.assigneduser?.id) ids.add(details.assigneduser.id);
    });
    return ids;
  }, [phoneNumberRowsBase, phoneDetails]);

  const setRangePage = useCallback((rangeKey: string, page: number) => {
    setRangePages((prev) => ({ ...prev, [rangeKey]: page }));
  }, [setRangePages]);

  // Changing the search or a filter changes which numbers sit on each range's page.
  const resetRangePages = useCallback(() => {
    setRangePages((prev) => (Object.keys(prev).length ? {} : prev));
    setExtensionPages((prev) => (Object.keys(prev).length ? {} : prev));
  }, [setRangePages, setExtensionPages]);

  // Index for the bulk-upload parser, so matching a CSV row to a number is a
  // map lookup instead of a scan of the whole inventory.
  const rowByNormalisedNumber = useMemo(
    () => new Map(phoneNumberRowsBase.map((row: PhoneNumberRow) => [normalizePhone(row.telephonenumber), row])),
    [phoneNumberRowsBase]
  );

  // Auto-expand matching nodes when there's a search query. Expanding every
  // matching range is safe because only ranges actually on screen resolve
  // their lookups (see RangeVisibilitySentinel).
  const hierarchyDataRef = useRef(hierarchyData);
  useEffect(() => {
    hierarchyDataRef.current = hierarchyData;
  }, [hierarchyData]);

  useEffect(() => {
    if (!activeSearchQuery) return;

    // Use setTimeout to ensure hierarchyData has been updated
    const timer = setTimeout(() => {
      const data = hierarchyDataRef.current;
      if (data.length === 0) return;

      const countryNames = new Set(data.map((c: CountryNode) => c.country));
      const locs = new Set<string>();
      let firstRange: string | null = null;
      let firstBase: string | null = null;
      data.forEach((c: CountryNode) => {
        c.locations.forEach((l: LocationNode) => {
          locs.add(`${c.country}|${l.countryabbreviation}`);
          if (!firstRange && l.ranges.length > 0) {
            firstRange = `${c.country}|${l.countryabbreviation}|${l.ranges[0].rangeKey}`;
            // A base number is in the results only because an extension matched, so open it too.
            firstBase = l.ranges[0].phoneNumbers.find((p: PhoneNumberNode) => p.hasExtensions)?.telephonenumber ?? null;
          }
        });
      });
      startTransition(() => {
        setExpandedCountries(countryNames);
        setExpandedLocations(locs);
        // Only the first match opens; one range at a time is the rule everywhere.
        setExpandedRange(firstRange);
        setExpandedBase(firstBase);
      });
    }, 0);

    return () => clearTimeout(timer);
  }, [activeSearchQuery]);

  // Numbers that can be offered for a new assignment: currently free and not
  // mid-request. Audit history is deliberately not consulted, because a number
  // that was assigned and later unassigned is available again.
  const assignablePhoneNumbers = useMemo(
    () => phoneNumberRowsBase.filter((row: PhoneNumberRow) => !row.isAssigned && !row.isLocked && !row.hasExtensions),
    [phoneNumberRowsBase]
  );

  const availablePhoneNumbers = useMemo(() => {
    if (!formData.locationId) return assignablePhoneNumbers;
    const locId = formData.locationId.toLowerCase();
    return assignablePhoneNumbers.filter((p: PhoneNumberRow) =>
      p.isocountrycode?.toLowerCase() === locId
    );
  }, [assignablePhoneNumbers, formData.locationId]);

  const assignPhoneOptions = useMemo(() => {
    const options = availablePhoneNumbers.map((phone: PhoneNumberRow) => ({
      value: phone.id,
      label: phone.telephonenumber,
    }));
    if (formData.phoneNumberId && !options.some((o) => o.value === formData.phoneNumberId)) {
      const selected = phoneNumberRowsBase.find((p: PhoneNumberRow) => p.id === formData.phoneNumberId);
      if (selected) {
        options.unshift({ value: selected.id, label: selected.telephonenumber });
      }
    }
    return options;
  }, [availablePhoneNumbers, formData.phoneNumberId, phoneNumberRowsBase]);

  const toggleCountry = (country: string) => {
    startTransition(() => {
      setExpandedCountries((prev) => {
        const next = new Set(prev);
        if (next.has(country)) {
          next.delete(country);
        } else {
          next.add(country);
        }
        return next;
      });
    });
  };

  const toggleLocation = (locationKey: string) => {
    setExpandedLocations((prev) => {
      const next = new Set(prev);
      if (next.has(locationKey)) {
        next.delete(locationKey);
      } else {
        next.add(locationKey);
      }
      return next;
    });
  };

  const toggleRange = (rangeKey: string) => {
    setExpandedRange((prev) => (prev === rangeKey ? null : rangeKey));
  };

  const collapseAll = () => {
    startTransition(() => {
      setExpandedCountries(new Set());
      setExpandedLocations(new Set());
      setExpandedRange(null);
      setExpandedBase(null);
    });
  };

  const clearFilters = () => {
    setSearchQuery('');
    resetRangePages();
    setLocationFilter('all');
    setStatusFilter('all');
  };

  const handleRefreshRecords = async () => {
    await Promise.all([refetchPhones(), refetchAssignments()]);
  };

  const resolveBulkUser = async (query: string): Promise<MicrosoftEntraID | null> => {
    const term = query.trim();
    if (!term) return null;

    const result = await Office365UsersService.SearchUserV2(term, 10, true);
    if (!result.success) {
      throw result.error ?? new Error('User lookup failed');
    }

    const users = (result.data?.value ?? [])
      .map((user) => ({
        id: user.Id ?? '',
        displayname: user.DisplayName ?? undefined,
        mail: user.Mail ?? null,
        microsoftentraidaccountenabled: user.AccountEnabled,
        usertype: null,
        userprincipalname: user.UserPrincipalName ?? null,
      }))
      .filter((user) => !!user.id);

    if (!users.length) return null;

    const lowerTerm = term.toLowerCase();
    // Exact match only. A bulk row has nobody to pick from a list, so falling
    // back to the first search hit would silently assign the wrong person.
    return (
      users.find((user) => {
        return (
          user.id.toLowerCase() === lowerTerm ||
          (user.mail ?? '').toLowerCase() === lowerTerm ||
          (user.userprincipalname ?? '').toLowerCase() === lowerTerm ||
          (user.displayname ?? '').toLowerCase() === lowerTerm
        );
      }) ?? null
    );
  };

  const buildBulkUploadPreviewRows = async (csvText: string): Promise<BulkUploadPreviewRow[]> => {
    const lines = csvText.replace(/^\uFEFF/, '').split(/\r?\n/);
    if (lines.length < 2) return [];

    const headers = parseCsvRow(lines[0]).map(normalizeCsvHeader);
    const phoneIndex = headers.indexOf('phonenumber');
    const assigneeIndex = headers.indexOf('assignee');
    const assignmentTypeIndex = headers.indexOf('assignmenttype');

    if (phoneIndex < 0 || assigneeIndex < 0 || assignmentTypeIndex < 0) {
      throw new Error('The CSV must include PhoneNumber, Assignee, and AssignmentType columns.');
    }

    // Policy columns are optional. A missing column or a blank cell leaves the
    // user's existing policy untouched, matching the runbook's own behaviour.
    const voicePolicyIndex = headers.indexOf('voiceroutingpolicy');
    const dialPlanIndex = headers.indexOf('dialplan');
    const callingPolicyIndex = headers.indexOf('callingpolicy');
    const cellAt = (values: string[], index: number) =>
      index >= 0 ? values[index]?.trim() ?? '' : '';

    const csvRows = lines
      .slice(1)
      .map((line, index) => ({ values: parseCsvRow(line), csvRowNumber: index + 2 }))
      .filter(({ values }) => !isCsvRowEmpty(values))
      .map(({ values, csvRowNumber }) => ({
        csvRowNumber,
        phoneNumber: values[phoneIndex]?.trim() ?? '',
        assigneeInput: values[assigneeIndex]?.trim() ?? '',
        assignmentTypeInput: values[assignmentTypeIndex]?.trim() ?? '',
        action: normalizeBulkAssignmentType(values[assignmentTypeIndex]?.trim() ?? ''),
        voicePolicyInput: cellAt(values, voicePolicyIndex),
        dialPlanInput: cellAt(values, dialPlanIndex),
        callingPolicyInput: cellAt(values, callingPolicyIndex),
      }));

    // Resolve each distinct assignee exactly once, a few at a time, instead of
    // firing one unbounded directory search per CSV row.
    const userCache = new Map<string, MicrosoftEntraID | null>();
    const lookupTerms: string[] = [];
    csvRows.forEach((row) => {
      if (!row.action || !row.assigneeInput) return;
      const cacheKey = row.assigneeInput.toLowerCase();
      if (userCache.has(cacheKey)) return;
      userCache.set(cacheKey, null);
      lookupTerms.push(row.assigneeInput);
    });
    await mapWithConcurrency(lookupTerms, BULK_USER_LOOKUP_CONCURRENCY, async (term) => {
      userCache.set(term.toLowerCase(), await resolveBulkUser(term));
    });

    // Two rows for one number would queue competing requests against it.
    const numberCounts = new Map<string, number>();
    csvRows.forEach(({ phoneNumber }) => {
      const key = normalizePhone(phoneNumber);
      if (key) numberCounts.set(key, (numberCounts.get(key) ?? 0) + 1);
    });

    // Read the current holder from the phone records themselves. The audit
    // table still carries rows from earlier versions, so it cannot be trusted
    // to say who holds a number today. Bounded by BULK_MAX_NUMBERS, so this is
    // a single filtered query.
    const matchedPhoneIds = csvRows
      .map(({ phoneNumber }) => rowByNormalisedNumber.get(normalizePhone(phoneNumber))?.id)
      .filter((id): id is string => !!id);
    const holderByPhoneId = await fetchAssignedUsers(matchedPhoneIds);

    return csvRows.map(({ csvRowNumber, phoneNumber, assigneeInput, assignmentTypeInput, action, voicePolicyInput, dialPlanInput, callingPolicyInput }) => {
      const normalisedNumber = normalizePhone(phoneNumber);
      const phone = normalisedNumber ? rowByNormalisedNumber.get(normalisedNumber) ?? null : null;
      const currentHolder = phone ? holderByPhoneId.get(phone.id) ?? null : null;

      const issues: string[] = [];
      const resolvedUser = assigneeInput ? userCache.get(assigneeInput.toLowerCase()) ?? null : null;
      const resolvedLocation = phone?.isocountrycode
        ? (locations ?? []).find(
            (location) => location.countryabbreviation.toLowerCase() === phone.isocountrycode?.toLowerCase()
          ) ?? null
        : null;

      if (!phoneNumber) issues.push('Phone number is required.');
      if (!action) issues.push('AssignmentType must be Assigned or Unassigned.');
      if (phoneNumber && !phone) issues.push('Phone number was not found in the current inventory.');
      if (normalisedNumber && (numberCounts.get(normalisedNumber) ?? 0) > 1) {
        issues.push('This phone number appears more than once in the file.');
      }
      if (phone?.hasExtensions) {
        issues.push(BASE_HAS_EXTENSIONS_MESSAGE);
      }
      if (phone?.isLocked) {
        issues.push('Phone number is locked while an earlier request finishes processing.');
      }

      const isAssign = action === 'Assigned';
      const voicePolicy = isAssign ? findPolicyByIdentity(voiceRoutingPolicies, voicePolicyInput) : null;
      const dialPlan = isAssign ? findPolicyByIdentity(dialPlans, dialPlanInput) : null;
      const callingPolicy = isAssign ? findPolicyByIdentity(callingPolicies, callingPolicyInput) : null;

      if (action === 'Assigned') {
        if (!assigneeInput) {
          issues.push('Assignee is required for Assigned rows.');
        } else if (!resolvedUser) {
          issues.push(`Assignee "${assigneeInput}" was not found. Use the exact email address or user principal name.`);
        } else if (resolvedUser.microsoftentraidaccountenabled === false) {
          issues.push(`Assignee "${assigneeInput}" is a disabled account.`);
        }
        if (phone?.isAssigned) {
          const holder = currentHolder?.displayname;
          issues.push(
            holder
              ? `Phone number is already assigned to ${holder}. Unassign it first.`
              : 'Phone number is already assigned. Unassign it first.'
          );
        }
        if (voicePolicyInput && !voicePolicy) {
          issues.push(`Voice routing policy "${voicePolicyInput}" was not found.`);
        }
        if (dialPlanInput && !dialPlan) {
          issues.push(`Dial plan "${dialPlanInput}" was not found.`);
        }
        if (callingPolicyInput && !callingPolicy) {
          issues.push(`Calling policy "${callingPolicyInput}" was not found.`);
        }
      } else if (action === 'Unassigned') {
        // isAssigned, not assignedUser: the directory profile is only resolved
        // for rows on screen, so a number assigned outside this app has none.
        if (phone && !phone.isAssigned) {
          issues.push('Phone number is not currently assigned.');
        }
        if (assigneeInput && !resolvedUser) {
          issues.push(`Assignee "${assigneeInput}" was not found. Use the exact email address or user principal name.`);
        }
        if (voicePolicyInput || dialPlanInput || callingPolicyInput) {
          issues.push('Policy columns must be empty on Unassigned rows.');
        }
        // Only comparable when the current holder is actually known.
        const known = [currentHolder?.id, currentHolder?.displayname]
          .filter((value): value is string => !!value)
          .map((value) => value.toLowerCase());
        if (resolvedUser && known.length) {
          const candidates = [
            resolvedUser.id,
            resolvedUser.mail,
            resolvedUser.userprincipalname,
            resolvedUser.displayname,
          ]
            .filter((value): value is string => !!value)
            .map((value) => value.toLowerCase());
          if (!candidates.some((candidate) => known.includes(candidate))) {
            issues.push('CSV assignee does not match the current assignee on the phone number.');
          }
        }
      }

      return {
        csvRowNumber,
        phoneNumber,
        assigneeInput,
        assignmentTypeInput,
        action,
        phone,
        resolvedUser: action ? resolvedUser : null,
        resolvedLocation,
        voicePolicy,
        dialPlan,
        callingPolicy,
        issues,
      } satisfies BulkUploadPreviewRow;
    });
  };

  const openBulkUploadPicker = () => {
    bulkUploadInputRef.current?.click();
  };

  const handleBulkUploadFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setBulkUploadLoading(true);
    e.target.value = '';
    try {
      // The workbook reader is loaded only when a workbook is actually picked.
      const csvText = /\.xlsx$/i.test(file.name)
        ? rowsToCsv(await readWorkbookRows(await file.arrayBuffer()))
        : await file.text();
      const rows = await buildBulkUploadPreviewRows(csvText);
      if (!rows.length) {
        toast.error('The selected file does not contain any rows to process.');
        return;
      }

      // Bounded by number count so one upload stays reviewable in the preview
      // and bounded in how much work it queues for the assignment flow.
      if (rows.length > BULK_MAX_NUMBERS) {
        throw new Error(
          `This file contains ${rows.length} numbers. Upload at most ${BULK_MAX_NUMBERS} numbers at a time.`
        );
      }

      setBulkUploadFileName(file.name);
      setBulkUploadRows(rows);
      setBulkConfirmOpen(true);
      toast.info(`Loaded ${rows.length} bulk upload row${rows.length === 1 ? '' : 's'} from ${file.name}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to read the bulk upload file.');
    } finally {
      setBulkUploadLoading(false);
    }
  };

  const hasActiveFilters = searchQuery || locationFilter !== 'all' || statusFilter !== 'all';
  const activeFilterCount =
    (searchQuery ? 1 : 0) +
    (locationFilter !== 'all' ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0);
  const hasBulkUploadIssues = bulkUploadRows.some((row) => row.issues.length > 0);

  const resetForm = () => {
    setUserSearchTerm('');
    setFormData({
      userId: '',
      selectedUserOption: null,
      locationId: '',
      phoneNumberId: '',
      voiceRoutingPolicyId: '',
      dialPlanId: '',
      callingPolicyId: '',
    });
  };

  // Reset for the New Assignment form. Keeps the locked Location and Phone
  // Number (set from the selected number) and only clears the editable fields.
  const resetAssignForm = () => {
    setUserSearchTerm('');
    setFormData((prev) => ({
      ...prev,
      userId: '',
      selectedUserOption: null,
      voiceRoutingPolicyId: '',
      dialPlanId: '',
      callingPolicyId: '',
    }));
  };

  // Reset for the Edit form. Restores the editable fields back to the values
  // originally loaded from the row; the locked Location and Phone Number are
  // already the row's values, so they remain unchanged.
  const resetEditForm = () => {
    if (!selectedRow) {
      resetAssignForm();
      return;
    }
    setUserSearchTerm('');
    setFormData((prev) => ({
      ...prev,
      userId: selectedRow.assignedUser?.id || '',
      selectedUserOption: selectedRow.assignedUser
        ? {
            id: selectedRow.assignedUser.id,
            displayname: selectedRow.assignedUser.displayname ?? '',
            mail: selectedRow.assignedUser.mail ?? undefined,
            isCurrent: true,
          }
        : null,
      voiceRoutingPolicyId: selectedRow.policies?.voiceroutingpolicy?.id || '',
      dialPlanId: selectedRow.policies?.tenantdialplan?.id || '',
      callingPolicyId: selectedRow.policies?.callingpolicy?.id || '',
    }));
  };

  const openEditAssignment = (row: PhoneNumberRow) => {
    if (row.isLocked) {
      toast.info('This number is locked while its assignment is being processed.');
      return;
    }
    if (!row.assignedUser) return;
    setSelectedRow(row);
    setUserSearchTerm('');
    setFormData({
      userId: row.assignedUser.id,
      selectedUserOption: {
        id: row.assignedUser.id,
        displayname: row.assignedUser.displayname ?? '',
        mail: row.assignedUser.mail ?? undefined,
        isCurrent: true,
      },
      locationId: row.isocountrycode || '',
      phoneNumberId: row.id,
      voiceRoutingPolicyId: row.policies?.voiceroutingpolicy?.id || '',
      dialPlanId: row.policies?.tenantdialplan?.id || '',
      callingPolicyId: row.policies?.callingpolicy?.id || '',
    });
    setEditDialogOpen(true);
  };

  const openUnassign = (row: PhoneNumberRow) => {
    if (row.isLocked) {
      toast.info('This number is locked while its assignment is being processed.');
      return;
    }
    setSelectedRow(row);
    setUnassignDialogOpen(true);
  };

  // Restrict the assignee pickers to users in the signed-in admin's own company
  // domain (derived from their UPN), so it adapts to whichever tenant deploys it.
  const adminDomain = useMemo(
    () => getEmailDomain(currentUser?.userPrincipalName),
    [currentUser]
  );

  // Active, internal member users from the type-ahead search results, restricted
  // to the admin's own company domain (see isRealUser). The search itself is the
  // bounded data source — no full directory is loaded.
  const searchUserOptions = useMemo((): UserOption[] => {
    return (userSearchResults ?? [])
      .filter((u: MicrosoftEntraID) => isRealUser(u, adminDomain))
      .map((user: MicrosoftEntraID) => ({
        id: user.id,
        displayname: user.displayname ?? '',
        mail: user.mail,
      }));
  }, [userSearchResults, adminDomain]);

  // Object ids tied up in an in-progress audit record (anything not yet
  // completed/failed). They stay hidden until that audit record resolves.
  const inProgressUserIdSet = assignmentIndex.inProgressUserIds;

  // Users for the new/edit assignment combobox: live search results minus anyone
  // who already holds a number or has an in-progress audit record, but always keep
  // the currently-selected user so the Edit form can retain its existing assignee.
  // The inventory does not load every holder, so the server is asked about the people
  // the search returned; the list is held back until it answers.
  const { ids: holdingNumberIds, isPending: holdersPending } = useUserIdsHoldingNumbers(
    useMemo(() => searchUserOptions.map((u) => u.id), [searchUserOptions])
  );
  const userOptionsForAssignment = useMemo(
    () =>
      holdersPending
        ? searchUserOptions.filter((u) => u.id === formData.userId)
        : searchUserOptions.filter(
            (u) =>
              u.id === formData.userId ||
              (!assignedUserIdSet.has(u.id) &&
                !holdingNumberIds.has(u.id.toLowerCase()) &&
                !inProgressUserIdSet.has(u.id))
          ),
    [searchUserOptions, assignedUserIdSet, holdingNumberIds, holdersPending, inProgressUserIdSet, formData.userId]
  );

  // Opens the confirmation dialog for new assignment
  const openAssignConfirmation = () => {
    if (!formData.userId || !formData.locationId || !formData.phoneNumberId) {
      toast.error('Please select a user, location, and phone number before continuing.');
      return;
    }
    setAssignConfirmOpen(true);
  };

  const handleAssign = async (options?: {
    selectedUser?: MicrosoftEntraID | null;
    selectedPhone?: TeamsPhoneNumberAssignments | null;
    selectedLocation?: TeamsApprovedLocations | null;
    voicePolicy?: TeamsOnlineVoiceRoutingPolicies | null;
    dialPlan?: TeamsTenantDialPlans | null;
    callingPolicy?: TeamsCallingPolicies | null;
    navigateAfterSuccess?: boolean;
    closeDialogs?: boolean;
    showToast?: boolean;
    refetchAfterSuccess?: boolean;
  }) => {
    const selectedUser = options?.selectedUser ?? formData.selectedUserOption;
    const selectedPhone = options?.selectedPhone ?? phoneNumbers?.find((p: TeamsPhoneNumberAssignments) => p.id === formData.phoneNumberId) ?? null;
    // Use case-insensitive match for location to handle potential data inconsistencies
    const selectedLocation =
      options?.selectedLocation ??
      locations?.find((l: TeamsApprovedLocations) => l.countryabbreviation.toLowerCase() === formData.locationId.toLowerCase()) ??
      null;
    // Policies resolve from the caller when the key is supplied at all, even as
    // null. Using `??` here would let a bulk row with no policy silently pick up
    // whatever was left in the assign/edit dialog's form state.
    const voicePolicy =
      options && 'voicePolicy' in options
        ? options.voicePolicy
        : formData.voiceRoutingPolicyId
          ? voiceRoutingPolicies?.find((p: TeamsOnlineVoiceRoutingPolicies) => p.id === formData.voiceRoutingPolicyId)
          : undefined;
    const dialPlan =
      options && 'dialPlan' in options
        ? options.dialPlan
        : formData.dialPlanId
          ? dialPlans?.find((p: TeamsTenantDialPlans) => p.id === formData.dialPlanId)
          : undefined;
    const callingPolicy =
      options && 'callingPolicy' in options
        ? options.callingPolicy
        : formData.callingPolicyId
          ? callingPolicies?.find((p: TeamsCallingPolicies) => p.id === formData.callingPolicyId)
          : undefined;
    const navigateAfterSuccess = options?.navigateAfterSuccess ?? true;
    const closeDialogs = options?.closeDialogs ?? true;
    const showToast = options?.showToast ?? true;
    const refetchAfterSuccess = options?.refetchAfterSuccess ?? true;

    if (!selectedUser) {
      if (showToast) toast.error('Selected user not found. Please select a valid user.');
      return false;
    }
    if (!selectedPhone) {
      if (showToast) toast.error('Selected phone number not found. Please try again.');
      return false;
    }
    if (!selectedLocation) {
      if (showToast) toast.error(`Location '${formData.locationId}' not found in approved locations.`);
      return false;
    }

    const lock = await acquireRecordLock({
      resourceId: selectedPhone.id,
      userId: currentUser?.objectId ?? '',
      userName: currentUser?.fullName,
      operation: 'Assign',
    });
    if (!lock.acquired) {
      if (showToast) {
        toast.error(
          lock.lockedByName
            ? `This number is currently being modified by ${lock.lockedByName}. Please try again in a moment.`
            : 'This number is currently being modified by another user. Please try again in a moment.'
        );
      }
      return false;
    }

    try {
      // Only patch the audit table. The backend flow reads this pending record
      // and applies the assignment to the phone/policy tables. The pending
      // ('Active') status locks the row in the UI until the flow completes.
      await createAssignment.mutateAsync({
        assignmentextensionname: `${selectedUser.displayname} - ${selectedPhone.telephonenumber}`,
        assignmenttype: 'Assigned',
        assignmentstatus: 'Initiated',
        assignedby: currentUser?.objectId ? { id: currentUser.objectId, displayname: currentUser.fullName || 'System' } : undefined,
        assigneddatetime: new Date().toISOString(),
        entraiduser: { id: selectedUser.id, displayname: selectedUser.displayname },
        phonenumberassignment: { id: selectedPhone.id, telephonenumber: selectedPhone.telephonenumber },
        approvedlocation: { id: selectedLocation.id, countryabbreviation: selectedLocation.countryabbreviation },
        voiceroutingpolicy: voicePolicy ? { id: voicePolicy.id, identity: voicePolicy.identity } : undefined,
        tenantdialplan: dialPlan ? { id: dialPlan.id, identity: dialPlan.identity } : undefined,
        callingpolicy: callingPolicy ? { id: callingPolicy.id, identity: callingPolicy.identity } : undefined,
      });

      if (showToast) {
        toast.success('Assignment request submitted successfully. The number will be updated once processing is complete.');
      }

      if (closeDialogs) {
        setAssignConfirmOpen(false);
        setAssignDialogOpen(false);
        resetForm();
      }
      if (refetchAfterSuccess) refetchAssignments();
      if (navigateAfterSuccess) navigate('/history');
      return true;
    } catch {
      if (showToast) toast.error('Unable to submit the assignment request. Please try again.');
      return false;
    } finally {
      if (lock.lockId) await releaseRecordLock(lock.lockId);
    }
  };

  // Opens the confirmation dialog for edit assignment
  const openEditConfirmation = () => {
    if (!selectedRow || !formData.userId) {
      toast.error('Please select a valid user before continuing.');
      return;
    }
    setEditConfirmOpen(true);
  };

  const handleEditAssignment = async () => {
    if (!selectedRow || !formData.userId) return;

    const newUser = formData.selectedUserOption;
    const voicePolicy = formData.voiceRoutingPolicyId
      ? voiceRoutingPolicies?.find((p: TeamsOnlineVoiceRoutingPolicies) => p.id === formData.voiceRoutingPolicyId)
      : undefined;
    const dialPlan = formData.dialPlanId
      ? dialPlans?.find((p: TeamsTenantDialPlans) => p.id === formData.dialPlanId)
      : undefined;
    const callingPolicy = formData.callingPolicyId
      ? callingPolicies?.find((p: TeamsCallingPolicies) => p.id === formData.callingPolicyId)
      : undefined;

    if (!newUser) {
      toast.error('Please select a valid user before continuing.');
      return;
    }

    const isUserChanged = selectedRow.assignedUser?.id !== newUser.id;

    const lock = await acquireRecordLock({
      resourceId: selectedRow.id,
      userId: currentUser?.objectId ?? '',
      userName: currentUser?.fullName,
      operation: 'Edit',
    });
    if (!lock.acquired) {
      toast.error(
        lock.lockedByName
          ? `This number is currently being modified by ${lock.lockedByName}. Please try again in a moment.`
          : 'This number is currently being modified by another user. Please try again in a moment.'
      );
      return;
    }

    try {
      // Audit rows are immutable history — an edit/reassignment is recorded as a
      // NEW 'Assigned' audit row, never an update to the existing one. The
      // backend flow reads this pending record and applies the user/policy
      // changes to the phone/policy tables. The pending ('Initiated') status
      // locks the row in the UI until the flow completes.
      await createAssignment.mutateAsync({
        assignmentextensionname: `${newUser.displayname} - ${selectedRow.telephonenumber}`,
        assignmenttype: 'Assigned',
        assignmentstatus: 'Initiated',
        assignedby: currentUser?.objectId ? { id: currentUser.objectId, displayname: currentUser.fullName || 'System' } : undefined,
        assigneddatetime: new Date().toISOString(),
        entraiduser: { id: newUser.id, displayname: newUser.displayname },
        phonenumberassignment: { id: selectedRow.id, telephonenumber: selectedRow.telephonenumber },
        voiceroutingpolicy: voicePolicy ? { id: voicePolicy.id, identity: voicePolicy.identity } : undefined,
        tenantdialplan: dialPlan ? { id: dialPlan.id, identity: dialPlan.identity } : undefined,
        callingpolicy: callingPolicy ? { id: callingPolicy.id, identity: callingPolicy.identity } : undefined,
      });

      toast.success(
        isUserChanged
          ? 'Reassignment request submitted successfully. The number will be updated once processing is complete.'
          : 'Changes submitted successfully. The number will be updated once processing is complete.'
      );

      setEditConfirmOpen(false);
      setEditDialogOpen(false);
      setSelectedRow(null);
      resetForm();
      refetchAssignments();
      navigate('/history');
    } catch {
      toast.error('Unable to submit the assignment changes. Please try again.');
    } finally {
      if (lock.lockId) await releaseRecordLock(lock.lockId);
    }
  };

  const handleUnassign = async (options?: {
    selectedRow?: PhoneNumberRow | null;
    navigateAfterSuccess?: boolean;
    closeDialogs?: boolean;
    showToast?: boolean;
    refetchAfterSuccess?: boolean;
  }) => {
    const targetRow = options?.selectedRow ?? selectedRow;
    if (!targetRow) return false;

    const previousUser = targetRow.assignedUser;
    const navigateAfterSuccess = options?.navigateAfterSuccess ?? true;
    const closeDialogs = options?.closeDialogs ?? true;
    const showToast = options?.showToast ?? true;
    const refetchAfterSuccess = options?.refetchAfterSuccess ?? true;

    const lock = await acquireRecordLock({
      resourceId: targetRow.id,
      userId: currentUser?.objectId ?? '',
      userName: currentUser?.fullName,
      operation: 'Unassign',
    });
    if (!lock.acquired) {
      if (showToast) {
        toast.error(
          lock.lockedByName
            ? `This number is currently being modified by ${lock.lockedByName}. Please try again in a moment.`
            : 'This number is currently being modified by another user. Please try again in a moment.'
        );
      }
      return false;
    }

    try {
      // Only patch the audit table. The backend flow picks up this pending
      // record and applies the change to the phone/policy tables. The pending
      // ('Active') status locks the row in the UI until the flow completes.
      if (previousUser) {
        await createAssignment.mutateAsync({
          assignmentextensionname: `${previousUser.displayname} - ${targetRow.telephonenumber} (Unassigned)`,
          assignmenttype: 'Unassigned',
          assignmentstatus: 'Initiated',
          assignedby: currentUser?.objectId ? { id: currentUser.objectId, displayname: currentUser.fullName || 'System' } : undefined,
          assigneddatetime: new Date().toISOString(),
          entraiduser: { id: previousUser.id, displayname: previousUser.displayname },
          phonenumberassignment: { id: targetRow.id, telephonenumber: targetRow.telephonenumber },
          voiceroutingpolicy: targetRow.policies?.voiceroutingpolicy,
          tenantdialplan: targetRow.policies?.tenantdialplan,
          callingpolicy: targetRow.policies?.callingpolicy,
        });
      }

      if (showToast) {
        toast.success('Unassignment request submitted successfully. The number will be updated once processing is complete.');
      }
      if (closeDialogs) {
        setUnassignDialogOpen(false);
        setSelectedRow(null);
      }
      if (refetchAfterSuccess) refetchAssignments();
      if (navigateAfterSuccess) navigate('/history');
      return true;
    } catch {
      if (showToast) toast.error('Unable to submit the unassignment request. Please try again.');
      return false;
    } finally {
      if (lock.lockId) await releaseRecordLock(lock.lockId);
    }
  };

  const handleBulkUploadConfirm = async () => {
    if (!bulkUploadRows.length) return;

    setBulkUploadProcessing(true);
    let successCount = 0;
    let skippedCount = 0;

    try {
      for (const row of bulkUploadRows) {
        if (row.issues.length || !row.phone || !row.action) {
          skippedCount += 1;
          continue;
        }

        if (row.action === 'Assigned') {
          const completed = await handleAssign({
            selectedUser: row.resolvedUser,
            selectedPhone: row.phone,
            selectedLocation: row.resolvedLocation,
            voicePolicy: row.voicePolicy,
            dialPlan: row.dialPlan,
            callingPolicy: row.callingPolicy,
            navigateAfterSuccess: false,
            closeDialogs: false,
            showToast: false,
            refetchAfterSuccess: false,
          });
          if (completed) successCount += 1;
          else skippedCount += 1;
          continue;
        }

        const completed = await handleUnassign({
          selectedRow: row.phone,
          navigateAfterSuccess: false,
          closeDialogs: false,
          showToast: false,
          refetchAfterSuccess: false,
        });
        if (completed) successCount += 1;
        else skippedCount += 1;
      }

      setBulkConfirmOpen(false);
      setBulkUploadRows([]);
      setBulkUploadFileName('');
      refetchAssignments();
      navigate('/history');
      toast.success(
        `Bulk upload processed: ${successCount} completed${skippedCount ? `, ${skippedCount} skipped` : ''}.`
      );
    } catch {
      toast.error('Unable to process the bulk upload. Please try again.');
    } finally {
      setBulkUploadProcessing(false);
    }
  };

  // Calculate totals
  const totalNumbers = useMemo(
    () => phoneNumberRowsBase.reduce((count: number, row: PhoneNumberRow) => count + (row.hasExtensions ? 0 : 1), 0),
    [phoneNumberRowsBase]
  );
  const totalAssigned = useMemo(
    () =>
      phoneNumberRowsBase.reduce(
        (count: number, row: PhoneNumberRow) => count + (row.isAssigned && !row.hasExtensions ? 1 : 0),
        0
      ),
    [phoneNumberRowsBase]
  );

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 brand-shell">
      {/* Header */}
      <PageHero
        icon={Phone}
        title="Phone Number Management"
        subtitle={`${formatCount(totalNumbers)} total • ${formatCount(totalAssigned)} assigned • ${formatCount(totalNumbers - totalAssigned)} available`}
        actions={
          <>
            <Button onClick={() => setAddRangeOpen(true)}>
              <Plus className="h-4 w-4" />
              Add Numbers
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setRemovalTarget(null);
                setRemovalDialogOpen(true);
              }}
            >
              <Trash2 className="h-4 w-4" />
              Remove Numbers
            </Button>
            <Button variant="outline" onClick={openBulkUploadPicker} disabled={bulkUploadLoading}>
              {bulkUploadLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {bulkUploadLoading ? 'Reading file...' : 'Bulk Assignments'}
            </Button>
            <Button variant="ghost" asChild>
              <a href={teamsNumberAssignmentTemplate} download="Teams Number Assignment.xlsx">
                <Download className="h-4 w-4" />
                Download Template
              </a>
            </Button>
          </>
        }
      />
      <input
        ref={bulkUploadInputRef}
        type="file"
        accept=".xlsx,.csv"
        className="sr-only"
        onChange={handleBulkUploadFileSelected}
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
                  placeholder="Search phone numbers, users, offices, ranges, countries, statuses..."
                  value={searchQuery}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    setSearchQuery(e.target.value);
                    resetRangePages();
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
                <LocationFilter
                  value={locationFilter}
                  onValueChange={(value: string) => {
                    setLocationFilter(value);
                    resetRangePages();
                  }}
                  phones={phoneNumbers}
                  countries={locations}
                  className="w-[170px]"
                />

                <Combobox
                  value={statusFilter}
                  onValueChange={(val: string) => {
                    setStatusFilter(val as StatusFilter);
                    resetRangePages();
                  }}
                  className="w-[140px]"
                  clearable={false}
                  icon={<Filter className="h-4 w-4 text-muted-foreground" />}
                  placeholder="Status"
                  searchPlaceholder="Search status..."
                  options={[
                    { value: 'all', label: 'All Status' },
                    { value: 'assigned', label: 'Assigned' },
                    { value: 'unassigned', label: 'Unassigned' },
                  ]}
                />

                <AnimatePresence>
                  {hasActiveFilters && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                    >
                      <Button variant="ghost" size="sm" onClick={clearFilters}>
                        <X className="h-4 w-4 mr-1" />
                        Clear all
                      </Button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
            {hasActiveFilters && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{activeFilterCount} {activeFilterCount === 1 ? 'filter' : 'filters'} applied</Badge>
                {searchQuery && <Badge variant="outline">Search: {searchQuery}</Badge>}
                {locationFilter !== 'all' && <Badge variant="outline">Location: {locationFilterLabel(locationFilter, locations)}</Badge>}
                {statusFilter !== 'all' && (
                  <Badge variant="outline">Status: {statusFilter === 'assigned' ? 'Assigned' : 'Unassigned'}</Badge>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </motion.div>

      {/* Hierarchy View */}
      <PhoneLookupsContext.Provider value={lookups}>
      <ExtensionContext.Provider value={extensionState}>
      <RangeVisibilityContext.Provider value={handleRangeVisibility}>
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, delay: 0.15, ease: [0.25, 0.46, 0.45, 0.94] as const }}
      >
        <Card className="brand-card shadow-sm overflow-hidden">
          {/* Expand/Collapse Controls */}
          <div className="flex items-center justify-between px-4 py-3 border-b bg-muted/30">
            <div className="text-sm text-muted-foreground">
              {hierarchyData.length} {hierarchyData.length === 1 ? 'country' : 'countries'}
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={handleRefreshRecords} disabled={dataLoading}>
                <RefreshCw className={`h-4 w-4 ${dataLoading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
              <Button variant="ghost" size="sm" onClick={collapseAll}>
                Collapse All
              </Button>
            </div>
          </div>

          {/* Hierarchy Content */}
          <div className="divide-y">
            {dataLoading ? (
              Array.from({ length: 3 }).map((_: unknown, i: number) => (
                <div key={i} className="p-4">
                  <Skeleton className="h-8 w-48 mb-2" />
                  <Skeleton className="h-4 w-32" />
                </div>
              ))
            ) : hierarchyData.length === 0 ? (
              <div className="text-center py-16">
                <Phone className="h-12 w-12 mx-auto text-muted-foreground/50 mb-3" />
                <p className="text-muted-foreground">No phone numbers found</p>
                {hasActiveFilters && (
                  <Button variant="link" onClick={clearFilters} className="mt-2">
                    Clear filters
                  </Button>
                )}
              </div>
            ) : (
              hierarchyData.map((countryNode: CountryNode) => (
                <CountryRow
                  key={countryNode.countryabbreviation}
                  countryNode={countryNode}
                  isExpanded={expandedCountries.has(countryNode.country)}
                  expandedLocations={expandedLocations}
                  expandedRange={expandedRange}
                  phonePageSize={phonePageSize}
                  onSetPhonePageSize={setPhonePageSize}
                  rangePages={rangePages}
                  onSetRangePage={setRangePage}
                  onToggleCountry={() => toggleCountry(countryNode.country)}
                  onToggleLocation={(locId: string) => toggleLocation(`${countryNode.country}|${locId}`)}
                  onToggleRange={(rangeKey: string) => toggleRange(rangeKey)}
                  onEditAssignment={openEditAssignment}
                  onUnassign={openUnassign}
                  onRequestRemoval={(target: RemovalTarget) => {
                    setRemovalTarget(target);
                    setRemovalDialogOpen(true);
                  }}
                  onAssignNew={(row: PhoneNumberRow) => {
                    // Reset form completely and pre-fill location and phone from the row
                    setUserSearchTerm('');
                    setFormData({
                      userId: '',
                      selectedUserOption: null,
                      locationId: row.isocountrycode || '',
                      phoneNumberId: row.id,
                      voiceRoutingPolicyId: '',
                      dialPlanId: '',
                      callingPolicyId: '',
                    });
                    setAssignDialogOpen(true);
                  }}
                />
              ))
            )}
          </div>
        </Card>
      </motion.div>
      </RangeVisibilityContext.Provider>
      </ExtensionContext.Provider>
      </PhoneLookupsContext.Provider>

      {/* New Assignment Dialog */}
      <Dialog
        open={assignDialogOpen}
        onOpenChange={(open: boolean) => {
          // The form is only dismissed via its explicit Cancel/Assign buttons.
          // Ignore Radix's auto-close while the confirmation popup is showing so
          // that dismissing the confirmation never collapses the form too.
          if (!open && assignConfirmOpen) return;
          setAssignDialogOpen(open);
        }}
      >
        <DialogContent
          className="sm:max-w-lg"
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>New Assignment</DialogTitle>
            <DialogDescription>
              Assign a phone number to a user. Select user first, then location to filter available numbers.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {/* User Selection - Searchable (Assign To User) */}
            <div className="space-y-2">
              <Label className="flex items-center gap-1">
                <UserIcon className="h-3.5 w-3.5 text-chart-1" />
                Assign To User <span className="text-destructive">*</span>
              </Label>
              <UserCombobox
                users={userOptionsForAssignment}
                value={formData.userId}
                onValueChange={(val: string, option?: UserOption) =>
                  setFormData({ ...formData, userId: val, selectedUserOption: option ?? null })
                }
                onSearch={setUserSearchTerm}
                loading={userSearchLoading || holdersPending}
                selectedOption={formData.selectedUserOption ?? undefined}
                placeholder="Search and select a user..."
              />
              <UserUsageLocation userId={formData.userId || undefined} />
            </div>

            {/* Location Selection (locked — determined by the selected number) */}
            <div className="space-y-2">
              <Label className="flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-chart-2" />
                Location <span className="text-destructive">*</span>
              </Label>
              <Combobox
                value={formData.locationId}
                onValueChange={(val: string) => setFormData({ ...formData, locationId: val, phoneNumberId: '' })}
                disabled
                placeholder="Select location"
                searchPlaceholder="Search locations..."
                emptyText="No locations found."
                options={(locations ?? []).map((loc: TeamsApprovedLocations) => ({
                  value: loc.countryabbreviation,
                  label: `${loc.countryname} (${loc.countryabbreviation})`,
                }))}
              />
            </div>

            {/* Phone Number Selection (locked — set from the selected number) */}
            <div className="space-y-2">
              <Label className="flex items-center gap-1">
                <Phone className="h-3.5 w-3.5 text-chart-3" />
                Phone Number <span className="text-destructive">*</span>
              </Label>
              <Combobox
                value={formData.phoneNumberId}
                onValueChange={(val: string) => setFormData({ ...formData, phoneNumberId: val })}
                disabled
                placeholder={formData.locationId ? 'Select phone number' : 'Select location first'}
                searchPlaceholder="Search phone numbers..."
                emptyText="No available numbers for this location"
                options={assignPhoneOptions}
              />
            </div>

            <div className="border-t pt-4 mt-4">
              <p className="text-sm font-medium text-muted-foreground mb-3">Optional Policies</p>
              
              {/* Voice Routing Policy */}
              <div className="space-y-2 mb-3">
                <Label className="flex items-center gap-1">
                  <Route className="h-3.5 w-3.5 text-chart-4" />
                  Online Voice Routing Policy
                </Label>
                <Combobox
                  value={formData.voiceRoutingPolicyId}
                  onValueChange={(val: string) => setFormData({ ...formData, voiceRoutingPolicyId: val })}
                  placeholder="Select policy (optional)"
                  searchPlaceholder="Search policies..."
                  emptyText="No policies found."
                  options={(voiceRoutingPolicies ?? []).map((policy: TeamsOnlineVoiceRoutingPolicies) => ({
                    value: policy.id,
                    label: policy.identity,
                  }))}
                />
              </div>

              {/* Tenant Dial Plan */}
              <div className="space-y-2 mb-3">
                <Label className="flex items-center gap-1">
                  <Hash className="h-3.5 w-3.5 text-chart-5" />
                  Tenant Dial Plan
                </Label>
                <Combobox
                  value={formData.dialPlanId}
                  onValueChange={(val: string) => setFormData({ ...formData, dialPlanId: val })}
                  placeholder="Select dial plan (optional)"
                  searchPlaceholder="Search dial plans..."
                  emptyText="No dial plans found."
                  options={(dialPlans ?? []).map((policy: TeamsTenantDialPlans) => ({
                    value: policy.id,
                    label: policy.identity,
                  }))}
                />
              </div>

              {/* Teams Calling Policy */}
              <div className="space-y-2">
                <Label className="flex items-center gap-1">
                  <PhoneCall className="h-3.5 w-3.5 text-primary" />
                  Teams Calling Policy
                </Label>
                <Combobox
                  value={formData.callingPolicyId}
                  onValueChange={(val: string) => setFormData({ ...formData, callingPolicyId: val })}
                  placeholder="Select calling policy (optional)"
                  searchPlaceholder="Search policies..."
                  emptyText="No policies found."
                  options={(callingPolicies ?? []).map((policy: TeamsCallingPolicies) => ({
                    value: policy.id,
                    label: policy.identity,
                  }))}
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={resetAssignForm} className="mr-auto">
              <RotateCcw className="h-4 w-4 mr-2" />Reset
            </Button>
            <Button variant="outline" onClick={() => setAssignDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={openAssignConfirmation}
              disabled={isLoading || !formData.userId || !formData.locationId || !formData.phoneNumberId}
            >
              <CheckCircle2 className="h-4 w-4 mr-2" />Assign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Assignment Dialog */}
      <Dialog
        open={editDialogOpen}
        onOpenChange={(open: boolean) => {
          // The form is only dismissed via its explicit Cancel/Save buttons.
          // Ignore Radix's auto-close while the confirmation popup is showing so
          // that dismissing the confirmation never collapses the form too.
          if (!open && editConfirmOpen) return;
          setEditDialogOpen(open);
        }}
      >
        <DialogContent
          className="sm:max-w-lg"
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Edit Assignment</DialogTitle>
            <DialogDescription>
              Update the telephony policies for this phone number. The assigned user cannot be changed.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {/* Frozen Phone Number and Location info */}
            {selectedRow && (
              <div className="p-4 rounded-lg bg-muted/30 border space-y-3">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-primary/10">
                    <Phone className="h-4 w-4 text-primary" />
                  </div>
                  <div className="flex-1">
                    <Label className="text-xs text-muted-foreground">Phone Number</Label>
                    <p className="font-mono font-semibold text-sm">{selectedRow.telephonenumber}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-accent/10">
                    <MapPin className="h-4 w-4 text-accent" />
                  </div>
                  <div className="flex-1">
                    <Label className="text-xs text-muted-foreground">Location</Label>
                    <p className="font-medium text-sm">{selectedRow.isocountrycode || 'No location'}</p>
                  </div>
                </div>
              </div>
            )}

            {/* Assigned user - locked (edit only allows changing policies) */}
            <div className="space-y-2">
              <Label className="flex items-center gap-1">
                <UserIcon className="h-3.5 w-3.5 text-chart-1" />
                Assigned User
              </Label>
              <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/30 border">
                <div className="p-2 rounded-lg bg-chart-1/10">
                  <UserIcon className="h-4 w-4 text-chart-1" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm truncate">
                    {selectedRow?.assignedUser?.displayname || 'Unassigned'}
                  </p>
                  {selectedRow?.assignedUser?.mail && (
                    <p className="text-xs text-muted-foreground truncate">{selectedRow.assignedUser.mail}</p>
                  )}
                  <UserUsageLocation userId={selectedRow?.assignedUser?.id} />
                </div>
                <Lock className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              </div>
            </div>

            <div className="border-t pt-4">
              <p className="text-sm font-medium text-muted-foreground mb-3">Policies</p>
              
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label className="flex items-center gap-1">
                    <Route className="h-3.5 w-3.5 text-chart-4" />
                    Online Voice Routing Policy
                  </Label>
                  <Combobox
                    value={formData.voiceRoutingPolicyId}
                    onValueChange={(val: string) => setFormData({ ...formData, voiceRoutingPolicyId: val })}
                    placeholder="Select policy"
                    searchPlaceholder="Search policies..."
                    emptyText="No policies found."
                    options={(voiceRoutingPolicies ?? []).map((policy: TeamsOnlineVoiceRoutingPolicies) => ({
                      value: policy.id,
                      label: policy.identity,
                    }))}
                  />
                </div>

                <div className="space-y-2">
                  <Label className="flex items-center gap-1">
                    <Hash className="h-3.5 w-3.5 text-chart-5" />
                    Tenant Dial Plan
                  </Label>
                  <Combobox
                    value={formData.dialPlanId}
                    onValueChange={(val: string) => setFormData({ ...formData, dialPlanId: val })}
                    placeholder="Select dial plan"
                    searchPlaceholder="Search dial plans..."
                    emptyText="No dial plans found."
                    options={(dialPlans ?? []).map((policy: TeamsTenantDialPlans) => ({
                      value: policy.id,
                      label: policy.identity,
                    }))}
                  />
                </div>

                <div className="space-y-2">
                  <Label className="flex items-center gap-1">
                    <PhoneCall className="h-3.5 w-3.5 text-primary" />
                    Teams Calling Policy
                  </Label>
                  <Combobox
                    value={formData.callingPolicyId}
                    onValueChange={(val: string) => setFormData({ ...formData, callingPolicyId: val })}
                    placeholder="Select calling policy"
                    searchPlaceholder="Search policies..."
                    emptyText="No policies found."
                    options={(callingPolicies ?? []).map((policy: TeamsCallingPolicies) => ({
                      value: policy.id,
                      label: policy.identity,
                    }))}
                  />
                </div>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={resetEditForm} className="mr-auto">
              <RotateCcw className="h-4 w-4 mr-2" />Reset
            </Button>
            <Button variant="outline" onClick={() => setEditDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={openEditConfirmation} disabled={isLoading || !formData.userId}>
              <CheckCircle2 className="h-4 w-4 mr-2" />Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unassign Dialog */}
      <AddRangeDialog open={addRangeOpen} onOpenChange={setAddRangeOpen} />
      <OffboardingRequestDialog
        key={removalTarget ? `${removalTarget.kind}|${removalTarget.start}|${removalTarget.end}` : 'open'}
        open={removalDialogOpen}
        onOpenChange={setRemovalDialogOpen}
        target={removalTarget}
      />
      <Dialog open={unassignDialogOpen} onOpenChange={setUnassignDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Unassign Phone Number</DialogTitle>
            <DialogDescription>
              This will remove the phone number and all policies from this user.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            {selectedRow && (
              <div className="p-4 rounded-lg bg-destructive/5 border border-destructive/20">
                <div className="flex items-center gap-3 mb-3">
                  <div className="h-10 w-10 rounded-full bg-destructive/10 flex items-center justify-center">
                    <PhoneOff className="h-5 w-5 text-destructive" />
                  </div>
                  <div>
                    <p className="font-semibold">{selectedRow.assignedUser?.displayname}</p>
                    <p className="text-sm text-muted-foreground font-mono">{selectedRow.telephonenumber}</p>
                    <UserUsageLocation userId={selectedRow.assignedUser?.id} />
                  </div>
                </div>
                <div className="text-sm text-muted-foreground">
                  <p className="mb-1">This action will:</p>
                  <ul className="list-disc list-inside space-y-1 text-xs">
                    <li>Remove the phone number assignment</li>
                    <li>Remove all associated policies</li>
                    <li>Remove the Teams Phone Standard license from the user</li>
                    <li>Make the number available for others</li>
                  </ul>
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUnassignDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => handleUnassign()} disabled={isLoading}>
              {isLoading ? (
                <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Removing...</>
              ) : (
                <><PhoneOff className="h-4 w-4 mr-2" />Unassign</>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Upload Confirmation Dialog */}
      <Dialog
        open={bulkConfirmOpen}
        onOpenChange={(open: boolean) => {
          if (!open && bulkUploadProcessing) return;
          setBulkConfirmOpen(open);
          if (!open) {
            setBulkUploadRows([]);
            setBulkUploadFileName('');
          }
        }}
      >
        <DialogContent className="sm:max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Confirm Bulk Upload</DialogTitle>
            <DialogDescription>
              Review the parsed rows before the app submits the matching assign and unassign requests.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="secondary">{bulkUploadRows.length} rows</Badge>
              <Badge variant="outline">{bulkUploadRows.filter((row) => row.action === 'Assigned').length} assign</Badge>
              <Badge variant="outline">{bulkUploadRows.filter((row) => row.action === 'Unassigned').length} unassign</Badge>
              <Badge variant="outline">{bulkUploadRows.filter((row) => row.issues.length > 0).length} needs attention</Badge>
              <span className="text-muted-foreground">{bulkUploadFileName}</span>
            </div>

            <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
              {bulkUploadRows.map((row) => {
                const currentAssignee = row.phone?.assignedUser?.displayname ?? row.phone?.assignedUser?.mail ?? 'Unassigned';
                return (
                  <div
                    key={row.csvRowNumber}
                    className={`rounded-lg border p-4 ${
                      row.issues.length ? 'border-destructive/20 bg-destructive/5' : 'border-border bg-muted/20'
                    }`}
                  >
                    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                      <div className="space-y-2 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={row.action === 'Unassigned' ? 'destructive' : 'secondary'}>
                            {row.action ?? 'Invalid'}
                          </Badge>
                          <span className="text-sm font-medium">Row {row.csvRowNumber - 1}</span>
                        </div>
                        <div className="space-y-1 text-sm">
                          <div className="flex flex-wrap items-center gap-2">
                            <Phone className="h-4 w-4 text-chart-3" />
                            <span className="text-muted-foreground">Phone:</span>
                            <span className="font-mono font-semibold">{row.phoneNumber}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <UserIcon className="h-4 w-4 text-chart-1" />
                            <span className="text-muted-foreground">Assignee:</span>
                            <span className="font-medium">{row.assigneeInput || 'Not provided'}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <MapPin className="h-4 w-4 text-chart-2" />
                            <span className="text-muted-foreground">Location:</span>
                            <span className="font-medium">
                              {row.resolvedLocation
                                ? `${row.resolvedLocation.countryname} (${row.resolvedLocation.countryabbreviation})`
                                : 'Not resolved'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Shield className="h-4 w-4 text-muted-foreground" />
                            <span className="text-muted-foreground">Current assignee:</span>
                            <span className="font-medium">{currentAssignee}</span>
                          </div>
                          {row.action === 'Assigned' && (
                            <div className="flex flex-wrap items-center gap-2">
                              <Shield className="h-4 w-4 text-chart-2" />
                              <span className="text-muted-foreground">Policies:</span>
                              {row.voicePolicy || row.dialPlan || row.callingPolicy ? (
                                <span className="flex flex-wrap gap-1">
                                  {row.voicePolicy && (
                                    <Badge variant="outline" className="text-xs">{row.voicePolicy.identity}</Badge>
                                  )}
                                  {row.dialPlan && (
                                    <Badge variant="outline" className="text-xs">{row.dialPlan.identity}</Badge>
                                  )}
                                  {row.callingPolicy && (
                                    <Badge variant="outline" className="text-xs">{row.callingPolicy.identity}</Badge>
                                  )}
                                </span>
                              ) : (
                                <span className="font-medium">Unchanged</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0 text-sm text-right space-y-2">
                        {row.action === 'Assigned' && row.resolvedUser && (
                          <div className="rounded-md border bg-background px-3 py-2 text-left">
                            <p className="font-medium">Will assign to</p>
                            <p className="text-muted-foreground">{row.resolvedUser.displayname || 'Unnamed user'}</p>
                            {row.resolvedUser.mail && <p className="text-muted-foreground">{row.resolvedUser.mail}</p>}
                          </div>
                        )}
                        {row.action === 'Unassigned' && (
                          <div className="rounded-md border bg-background px-3 py-2 text-left">
                            <p className="font-medium">Will unassign from</p>
                            <p className="text-muted-foreground">{currentAssignee}</p>
                          </div>
                        )}
                        {row.issues.length === 0 ? (
                          <Badge variant="secondary">Ready to process</Badge>
                        ) : (
                          <Badge variant="destructive">{row.issues.length} issue{row.issues.length === 1 ? '' : 's'}</Badge>
                        )}
                      </div>
                    </div>

                    {row.issues.length > 0 && (
                      <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-destructive">
                        {row.issues.map((issue) => (
                          <li key={issue}>{issue}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkConfirmOpen(false)} disabled={bulkUploadProcessing}>
              Cancel
            </Button>
            <Button
              onClick={handleBulkUploadConfirm}
              disabled={bulkUploadProcessing || bulkUploadRows.length === 0 || hasBulkUploadIssues}
            >
              {bulkUploadProcessing ? (
                <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Processing...</>
              ) : (
                <><CheckCircle2 className="h-4 w-4 mr-2" />Confirm Bulk Upload</>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assign Confirmation Dialog */}
      <Dialog open={assignConfirmOpen} onOpenChange={setAssignConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm Assignment</DialogTitle>
            <DialogDescription>
              Please review the assignment details before proceeding.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            {(() => {
              const selectedUser = formData.selectedUserOption;
              const selectedPhone = phoneNumbers?.find((p: TeamsPhoneNumberAssignments) => p.id === formData.phoneNumberId);
              const selectedLocation = locations?.find((l: TeamsApprovedLocations) => l.countryabbreviation.toLowerCase() === formData.locationId.toLowerCase());
              const voicePolicy = formData.voiceRoutingPolicyId
                ? voiceRoutingPolicies?.find((p: TeamsOnlineVoiceRoutingPolicies) => p.id === formData.voiceRoutingPolicyId)
                : undefined;
              const dialPlan = formData.dialPlanId
                ? dialPlans?.find((p: TeamsTenantDialPlans) => p.id === formData.dialPlanId)
                : undefined;
              const callingPolicy = formData.callingPolicyId
                ? callingPolicies?.find((p: TeamsCallingPolicies) => p.id === formData.callingPolicyId)
                : undefined;
              
              return (
                <div className="space-y-4">
                  <div className="p-4 rounded-lg bg-primary/5 border border-primary/20">
                    <div className="flex items-center gap-3 mb-3">
                      <div className="h-10 w-10 rounded-full bg-chart-1/10 flex items-center justify-center">
                        <UserIcon className="h-5 w-5 text-chart-1" />
                      </div>
                      <div>
                        <p className="font-semibold">{selectedUser?.displayname}</p>
                        <p className="text-sm text-muted-foreground">{selectedUser?.mail}</p>
                      </div>
                    </div>
                    <div className="space-y-2 text-sm">
                      <div className="flex items-center gap-2">
                        <Phone className="h-4 w-4 shrink-0 text-chart-3" />
                        <span className="text-muted-foreground">Phone Number:</span>
                        <span className="font-mono font-semibold">{selectedPhone?.telephonenumber}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 shrink-0 text-chart-2" />
                        <span className="text-muted-foreground">Location:</span>
                        <span className="font-medium">{selectedLocation?.countryname} ({selectedLocation?.countryabbreviation})</span>
                      </div>
                      {voicePolicy && (
                        <div className="flex items-center gap-2">
                          <Route className="h-4 w-4 shrink-0 text-chart-4" />
                          <span className="text-muted-foreground">Voice Routing:</span>
                          <span className="font-medium">{voicePolicy.identity}</span>
                        </div>
                      )}
                      {dialPlan && (
                        <div className="flex items-center gap-2">
                          <Hash className="h-4 w-4 shrink-0 text-chart-5" />
                          <span className="text-muted-foreground">Dial Plan:</span>
                          <span className="font-medium">{dialPlan.identity}</span>
                        </div>
                      )}
                      {callingPolicy && (
                        <div className="flex items-center gap-2">
                          <PhoneCall className="h-4 w-4 shrink-0 text-primary" />
                          <span className="text-muted-foreground">Calling Policy:</span>
                          <span className="font-medium">{callingPolicy.identity}</span>
                        </div>
                      )}
                    </div>
                  </div>

                </div>
              );
            })()}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignConfirmOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => handleAssign()} disabled={isLoading}>
              {isLoading ? (
                <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Assigning...</>
              ) : (
                <><CheckCircle2 className="h-4 w-4 mr-2" />Confirm Assignment</>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Confirmation Dialog */}
      <Dialog open={editConfirmOpen} onOpenChange={setEditConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm Changes</DialogTitle>
            <DialogDescription>
              Please review the changes before saving.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            {selectedRow && (() => {
              const newUser = formData.selectedUserOption;
              const voicePolicy = formData.voiceRoutingPolicyId
                ? voiceRoutingPolicies?.find((p: TeamsOnlineVoiceRoutingPolicies) => p.id === formData.voiceRoutingPolicyId)
                : undefined;
              const dialPlan = formData.dialPlanId
                ? dialPlans?.find((p: TeamsTenantDialPlans) => p.id === formData.dialPlanId)
                : undefined;
              const callingPolicy = formData.callingPolicyId
                ? callingPolicies?.find((p: TeamsCallingPolicies) => p.id === formData.callingPolicyId)
                : undefined;
              const isUserChanged = selectedRow.assignedUser?.id !== newUser?.id;
              
              return (
                <div className="space-y-4">
                  <div className="p-4 rounded-lg bg-accent/5 border border-accent/20">
                    <div className="space-y-3 text-sm">
                      <div className="flex items-center gap-2">
                        <Phone className="h-4 w-4 shrink-0 text-chart-3" />
                        <span className="text-muted-foreground">Phone Number:</span>
                        <span className="font-mono font-semibold">{selectedRow.telephonenumber}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <UserIcon className="h-4 w-4 shrink-0 text-chart-1" />
                        <span className="text-muted-foreground">Assigned To:</span>
                        {isUserChanged ? (
                          <div className="flex items-center gap-2">
                            <span className="line-through text-muted-foreground">{selectedRow.assignedUser?.displayname}</span>
                            <ChevronRight className="h-4 w-4 text-muted-foreground" />
                            <span className="font-medium text-primary">{newUser?.displayname}</span>
                          </div>
                        ) : (
                          <span className="font-medium">{newUser?.displayname}</span>
                        )}
                      </div>
                      {voicePolicy && (
                        <div className="flex items-center gap-2">
                          <Route className="h-4 w-4 shrink-0 text-chart-4" />
                          <span className="text-muted-foreground">Voice Routing:</span>
                          <span className="font-medium">{voicePolicy.identity}</span>
                        </div>
                      )}
                      {dialPlan && (
                        <div className="flex items-center gap-2">
                          <Hash className="h-4 w-4 shrink-0 text-chart-5" />
                          <span className="text-muted-foreground">Dial Plan:</span>
                          <span className="font-medium">{dialPlan.identity}</span>
                        </div>
                      )}
                      {callingPolicy && (
                        <div className="flex items-center gap-2">
                          <PhoneCall className="h-4 w-4 shrink-0 text-primary" />
                          <span className="text-muted-foreground">Calling Policy:</span>
                          <span className="font-medium">{callingPolicy.identity}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditConfirmOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleEditAssignment} disabled={isLoading}>
              {isLoading ? (
                <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving...</>
              ) : (
                <><CheckCircle2 className="h-4 w-4 mr-2" />Confirm Changes</>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// Country Row Component
interface CountryRowProps {
  countryNode: CountryNode;
  isExpanded: boolean;
  expandedLocations: Set<string>;
  expandedRange: string | null;
  phonePageSize: PhonePageSize;
  onSetPhonePageSize: (size: PhonePageSize) => void;
  rangePages: Record<string, number>;
  onSetRangePage: (rangeKey: string, page: number) => void;
  onToggleCountry: () => void;
  onToggleLocation: (locId: string) => void;
  onToggleRange: (rangeKey: string) => void;
  onEditAssignment: (row: PhoneNumberRow) => void;
  onUnassign: (row: PhoneNumberRow) => void;
  onAssignNew: (row: PhoneNumberRow) => void;
  onRequestRemoval: (target: RemovalTarget) => void;
}

function CountryRow({
  countryNode,
  isExpanded,
  expandedLocations,
  expandedRange,
  phonePageSize,
  onSetPhonePageSize,
  rangePages,
  onSetRangePage,
  onToggleCountry,
  onToggleLocation,
  onToggleRange,
  onEditAssignment,
  onUnassign,
  onAssignNew,
  onRequestRemoval,
}: CountryRowProps) {
  return (
    <div>
      {/* Country Header */}
      <button
        onClick={onToggleCountry}
        className="w-full flex items-center gap-3 px-4 py-3 hover:bg-muted/50 transition-colors text-left"
      >
        <motion.div
          animate={{ rotate: isExpanded ? 90 : 0 }}
          transition={{ duration: 0.2 }}
          className="flex h-5 w-5 shrink-0 items-center justify-center"
        >
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
        </motion.div>
        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
          <Globe className="h-5 w-5 text-chart-1" />
        </span>
        <span className="font-semibold text-lg">{countryNode.country}</span>
        <Badge variant="outline" className="text-xs">{countryNode.countryabbreviation}</Badge>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <CountSummary total={countryNode.totalCount} assigned={countryNode.assignedCount} />
        </div>
      </button>

      {/* Locations */}
      {isExpanded && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.15, ease: 'easeOut' as const }}
        >
          {countryNode.locations.map((locNode: LocationNode) => (
            <LocationRow
              key={locNode.countryabbreviation}
              locationNode={locNode}
              countryName={countryNode.country}
              isExpanded={expandedLocations.has(`${countryNode.country}|${locNode.countryabbreviation}`)}
              expandedRange={expandedRange}
              phonePageSize={phonePageSize}
              onSetPhonePageSize={onSetPhonePageSize}
              rangePages={rangePages}
              onSetRangePage={onSetRangePage}
              onToggle={() => onToggleLocation(locNode.countryabbreviation)}
              onToggleRange={(rangeKey: string) => onToggleRange(`${countryNode.country}|${locNode.countryabbreviation}|${rangeKey}`)}
              onEditAssignment={onEditAssignment}
              onUnassign={onUnassign}
              onAssignNew={onAssignNew}
              onRequestRemoval={onRequestRemoval}
            />
          ))}
        </motion.div>
      )}
    </div>
  );
}

/** The extension rows of every base number, and which base is open, shared by the nested rows. */
interface ExtensionState {
  extensionsByBase: Map<string, PhoneNumberRow[]>;
  expandedBase: string | null;
  toggleBase: (base: string) => void;
  pageSize: number;
  pages: Record<string, number>;
  setPage: (base: string, page: number) => void;
}

const ExtensionContext = createContext<ExtensionState>({
  extensionsByBase: new Map(),
  expandedBase: null,
  toggleBase: () => {},
  pageSize: 25,
  pages: {},
  setPage: () => {},
});

interface PhoneRowHandlers {
  place: string;
  onEditAssignment: (row: PhoneNumberRow) => void;
  onUnassign: (row: PhoneNumberRow) => void;
  onAssignNew: (row: PhoneNumberRow) => void;
  onRequestRemoval: (target: RemovalTarget) => void;
}

/** One phone number row of an expanded range. Extension rows are indented under their base number. */
function PhoneRowItem({
  phone,
  place,
  onEditAssignment,
  onUnassign,
  onAssignNew,
  onRequestRemoval,
}: PhoneRowHandlers & { phone: PhoneNumberNode }) {
  return (
    <div
      className={`${RANGE_ROW_GRID} py-2.5 hover:bg-muted/20 transition-colors rounded-md mx-2 my-1 items-center`}
    >
      {/* Phone Number */}
      <div className={`flex min-w-0 items-center gap-2 ${phone.isExtension ? 'pl-5' : ''}`}>
        {phone.isExtension ? (
          <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <Phone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        )}
        <div className="min-w-0">
          <p className="truncate font-mono text-sm font-medium" title={phone.telephonenumber}>
            {phone.isExtension ? `ext ${phone.telephonenumber.split(EXTENSION_MARKER)[1]}` : phone.telephonenumber}
          </p>
        </div>
      </div>

      {/* Status Badge */}
      <div>
        <StatusBadge status={phone.isLocked ? 'Processing' : phone.isAssigned ? 'Assigned' : 'Available'} />
      </div>

      {/* User Info (Assigned To) */}
      <div>
        {/* The name arrives with the phone lookup; mail and photo
            take a second round trip and fill reserved space. */}
        {phone.assignedUser?.displayname || phone.assignedUser?.profileresolved ? (
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 shrink-0 overflow-hidden rounded-full bg-primary/10 flex items-center justify-center">
              {phone.assignedUser.photourl ? (
                <img
                  src={phone.assignedUser.photourl}
                  alt={phone.assignedUser.displayname ?? ''}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="text-xs font-semibold text-primary">
                  {phone.assignedUser.displayname?.charAt(0).toUpperCase() || '?'}
                </span>
              )}
            </div>
            <div className="min-w-0">
              <p className="font-medium text-sm truncate">
                {phone.assignedUser.displayname || '—'}
              </p>
              <p className="h-4 text-xs text-muted-foreground truncate">
                {phone.assignedUser.profileresolved ? phone.assignedUser.mail || '—' : ''}
              </p>
            </div>
          </div>
        ) : phone.isAssigned ? (
          // Assigned, but the id and/or the directory profile
          // for this page has not resolved yet.
          <div className="flex items-center gap-2">
            <Skeleton className="h-7 w-7 rounded-full flex-shrink-0" />
            <div className="min-w-0 space-y-1">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-2.5 w-32" />
            </div>
          </div>
        ) : (
          <span className="text-muted-foreground text-xs">—</span>
        )}
      </div>

      {/* Voice Routing Policy */}
      <div className="min-w-0">
        {phone.policies?.voiceroutingpolicy ? (
          <Badge variant="outline" className="max-w-full truncate text-xs border-chart-2 text-chart-2" title={`Voice Routing: ${phone.policies.voiceroutingpolicy.identity}`}>
            <Shield className="h-3 w-3 mr-1 flex-shrink-0" />
            <span className="truncate">{phone.policies.voiceroutingpolicy.identity}</span>
          </Badge>
        ) : (
          <PolicyDefault show={phone.isAssigned && !!phone.policiesResolved} />
        )}
      </div>

      {/* Dial Plan */}
      <div className="min-w-0">
        {phone.policies?.tenantdialplan ? (
          <Badge variant="outline" className="max-w-full truncate text-xs" title={`Dial Plan: ${phone.policies.tenantdialplan.identity}`}>
            <span className="truncate">{phone.policies.tenantdialplan.identity}</span>
          </Badge>
        ) : (
          <PolicyDefault show={phone.isAssigned && !!phone.policiesResolved} />
        )}
      </div>

      {/* Calling Policy */}
      <div className="min-w-0">
        {phone.policies?.callingpolicy ? (
          <Badge variant="secondary" className="max-w-full truncate text-xs" title={`Calling Policy: ${phone.policies.callingpolicy.identity}`}>
            <span className="truncate">{phone.policies.callingpolicy.identity}</span>
          </Badge>
        ) : (
          <PolicyDefault show={phone.isAssigned && !!phone.policiesResolved} />
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center gap-1 justify-end">
        {phone.isLocked ? (
          <div
            className="flex items-center gap-1.5 text-muted-foreground"
            title="Locked — processing in progress. You can interact once the assignment completes."
          >
            <Lock className="h-3.5 w-3.5" />
            <span className="text-xs font-medium">Locked</span>
          </div>
        ) : phone.isAssigned ? (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => onEditAssignment(phone)}
              title="Edit assignment"
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => onUnassign(phone)}
              title="Unassign"
              className="text-destructive hover:text-destructive hover:bg-destructive/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onAssignNew(phone)}
            >
              <Plus className="h-3.5 w-3.5 mr-1" />
              Assign
            </Button>
            {(() => {
              const removal = phone.isExtension ? 'extension' : 'number';
              return (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() =>
                    onRequestRemoval({
                      kind: removal,
                      start: phone.telephonenumber,
                      end: phone.telephonenumber,
                      place,
                    })
                  }
                  title={phone.isExtension ? 'Remove this extension' : 'Remove this number'}
                  aria-label={`Remove ${phone.telephonenumber}`}
                  className="text-destructive hover:text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              );
            })()}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * A base number that has extensions. It is a parent only: it cannot be assigned or unassigned and is not
 * counted, so it shows its extensions instead, one row each, which are the numbers a person can hold.
 */
function BaseNumberRow({ base, ...handlers }: PhoneRowHandlers & { base: PhoneNumberNode }) {
  const state = useContext(ExtensionContext);
  const lookups = useContext(PhoneLookupsContext);
  const extensions = state.extensionsByBase.get(base.telephonenumber) ?? [];
  const isOpen = state.expandedBase === base.telephonenumber;
  const assigned = extensions.filter((row) => row.isAssigned).length;
  const totalPages = Math.max(1, Math.ceil(extensions.length / state.pageSize));
  const page = Math.min(state.pages[base.telephonenumber] ?? 1, totalPages);
  const pageRows = extensions
    .slice((page - 1) * state.pageSize, page * state.pageSize)
    .map((row) => withResolvedLookups(row, lookups));

  return (
    <>
      <div
        className={`${RANGE_ROW_GRID} w-[calc(100%-1rem)] py-2.5 hover:bg-muted/20 transition-colors rounded-md mx-2 my-1 items-center`}
      >
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => state.toggleBase(base.telephonenumber)}
          className="col-span-6 flex min-w-0 items-center gap-4 text-left"
          title={BASE_HAS_EXTENSIONS_MESSAGE}
        >
          <span className="flex w-[150px] shrink-0 items-center gap-2">
            <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${isOpen ? 'rotate-90' : ''}`} />
            <Phone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-mono text-sm font-medium">{base.telephonenumber}</span>
          </span>
          <span className="text-xs text-muted-foreground">
            {formatCount(extensions.length)} {extensions.length === 1 ? 'extension' : 'extensions'} ·{' '}
            {formatCount(assigned)} assigned · assign the extensions, not the base number
          </span>
        </button>
        <div className="flex items-center justify-end">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={assigned > 0 || base.isAssigned || base.isLocked}
            onClick={() =>
              handlers.onRequestRemoval({
                kind: 'base',
                start: base.telephonenumber,
                end: base.telephonenumber,
                place: handlers.place,
              })
            }
            title={
              assigned > 0
                ? `${formatCount(assigned)} extension(s) are assigned. Unassign them first.`
                : base.isAssigned
                  ? 'This base number is assigned in Microsoft Teams. Unassign it in Teams admin center first.'
                  : 'Remove this base number and all its extensions'
            }
            aria-label={`Remove ${base.telephonenumber} and all its extensions`}
            className="text-destructive hover:text-destructive hover:bg-destructive/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      {isOpen && (
        <>
          {pageRows.map((row) => (
            <PhoneRowItem key={row.id} phone={row} {...handlers} />
          ))}
          {extensions.length > state.pageSize && (
            <div className="flex items-center justify-end gap-2 px-4 py-1 mx-2 text-xs text-muted-foreground">
              <Button variant="outline" size="icon" className="h-7 w-7" disabled={page === 1} onClick={() => state.setPage(base.telephonenumber, page - 1)}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span>
                Extensions {(page - 1) * state.pageSize + 1}–{Math.min(page * state.pageSize, extensions.length)} of {formatCount(extensions.length)}
              </span>
              <Button variant="outline" size="icon" className="h-7 w-7" disabled={page === totalPages} onClick={() => state.setPage(base.telephonenumber, page + 1)}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}

// Location Row Component with Range grouping
interface LocationRowProps {
  locationNode: LocationNode;
  countryName: string;
  isExpanded: boolean;
  expandedRange: string | null;
  phonePageSize: PhonePageSize;
  onSetPhonePageSize: (size: PhonePageSize) => void;
  rangePages: Record<string, number>;
  onSetRangePage: (rangeKey: string, page: number) => void;
  onToggle: () => void;
  onToggleRange: (rangeKey: string) => void;
  onEditAssignment: (row: PhoneNumberRow) => void;
  onUnassign: (row: PhoneNumberRow) => void;
  onAssignNew: (row: PhoneNumberRow) => void;
  onRequestRemoval: (target: RemovalTarget) => void;
}

function LocationRow({
  locationNode,
  countryName,
  isExpanded,
  expandedRange,
  phonePageSize,
  onSetPhonePageSize,
  rangePages,
  onSetRangePage,
  onToggle,
  onToggleRange,
  onEditAssignment,
  onUnassign,
  onAssignNew,
  onRequestRemoval,
}: LocationRowProps) {
  const lookups = useContext(PhoneLookupsContext);
  return (
    <div>
      {/* Location Header */}
      <div className="flex items-center hover:bg-muted/30 transition-colors">
        <button
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5 text-left"
        >
          <motion.div
            animate={{ rotate: isExpanded ? 90 : 0 }}
            transition={{ duration: 0.2 }}
            className="flex h-5 w-5 shrink-0 items-center justify-center"
          >
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </motion.div>
          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
            <Building2 className="h-4 w-4 text-chart-2" />
          </span>
          <span className="font-medium text-chart-2">{locationNode.countryname}</span>
          <div className="ml-auto flex shrink-0 items-center gap-3">
            <CountSummary total={locationNode.totalCount} assigned={locationNode.assignedCount} />
          </div>
        </button>
      </div>

      {/* Ranges */}
      {isExpanded && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.15, ease: 'easeOut' as const }}
          className="mb-2"
        >
          {locationNode.ranges.map((rangeNode: RangeNode) => {
            const rangeFullKey = `${countryName}|${locationNode.countryabbreviation}|${rangeNode.rangeKey}`;
            const isRangeExpanded = expandedRange === rangeFullKey;
            const phoneTotalPages = Math.max(1, Math.ceil(rangeNode.phoneNumbers.length / phonePageSize));
            const phonePage = Math.min(rangePages[rangeFullKey] ?? 1, phoneTotalPages);
            const pagePhones = rangeNode.phoneNumbers
              .slice((phonePage - 1) * phonePageSize, phonePage * phonePageSize)
              .map((phone: PhoneNumberNode) => withResolvedLookups(phone, lookups));
            const setPhonePage = (p: number) => onSetRangePage(rangeFullKey, p);
            const rowHandlers = {
              place: `${locationNode.countryname} · ${countryName}`,
              onEditAssignment,
              onUnassign,
              onAssignNew,
              onRequestRemoval,
            };

            return (
              <div key={rangeNode.rangeKey}>
                {/* Range Header */}
                <div className="flex items-center hover:bg-muted/20 transition-colors">
                  <button
                    onClick={() => onToggleRange(rangeNode.rangeKey)}
                    className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2 text-left"
                  >
                    <motion.div
                      animate={{ rotate: isRangeExpanded ? 90 : 0 }}
                      transition={{ duration: 0.2 }}
                      className="flex h-5 w-5 shrink-0 items-center justify-center"
                    >
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    </motion.div>
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                      <Layers className="h-3.5 w-3.5 text-chart-4" />
                    </span>
                    <span className="font-mono text-sm text-chart-4" title={rangeNode.rangeKey}>
                      {rangeNode.rangeLabel}
                    </span>
                    <div className="ml-auto flex shrink-0 items-center gap-3">
                      <CountSummary total={rangeNode.totalCount} assigned={rangeNode.assignedCount} />
                    </div>
                  </button>
                  {rangeNode.extent && (
                    <div className="flex shrink-0 items-center gap-1 pr-3">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        aria-label={`Remove the whole range ${rangeNode.rangeLabel}`}
                        title={
                          rangeNode.hasExtensionBases
                            ? 'This range holds numbers with extensions, so it cannot be removed as a range. Remove each base number with its extensions instead.'
                            : rangeNode.assignedCount > 0
                              ? `${formatCount(rangeNode.assignedCount)} number(s) in this range are assigned. Unassign them first, or remove only part of the range.`
                              : 'Remove the whole range'
                        }
                        disabled={rangeNode.assignedCount > 0 || rangeNode.hasExtensionBases}
                        onClick={() =>
                          onRequestRemoval({
                            kind: 'range',
                            start: rangeNode.extent!.start,
                            end: rangeNode.extent!.end,
                            place: `${locationNode.countryname} · ${countryName}`,
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove part of the range ${rangeNode.rangeLabel}`}
                        title={
                          rangeNode.hasExtensionBases
                            ? 'This range holds numbers with extensions, so part of it cannot be removed.'
                            : 'Remove part of this range'
                        }
                        disabled={rangeNode.hasExtensionBases}
                        onClick={() =>
                          onRequestRemoval({
                            kind: 'subset',
                            start: rangeNode.extent!.start,
                            end: rangeNode.extent!.end,
                            place: `${locationNode.countryname} · ${countryName}`,
                          })
                        }
                      >
                        <Scissors className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>

                {/* Phone Numbers in Range */}
                {isRangeExpanded && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.12, ease: 'easeOut' as const }}
                    className="mb-2"
                  >
                    <VirtualRangeBody rangeKey={rangeFullKey} rowCount={pagePhones.length}>
                    {/* Column Headers */}
                    <div className={`${RANGE_ROW_GRID} py-2 mx-2 text-xs font-semibold text-muted-foreground uppercase tracking-wide border-b border-muted/50 mb-1`}>
                      <div>Phone Number</div>
                      <div>Status</div>
                      <div>Assigned To</div>
                      <div>Voice Routing</div>
                      <div>Dial Plan</div>
                      <div>Calling Policy</div>
                      <div className="text-right">Actions</div>
                    </div>
                    {pagePhones.map((phone: PhoneNumberNode) =>
                      phone.hasExtensions ? (
                        <BaseNumberRow key={phone.id} base={phone} {...rowHandlers} />
                      ) : (
                        <PhoneRowItem key={phone.id} phone={phone} {...rowHandlers} />
                      )
                    )}

                    {/* Leaf-level pagination (phone numbers) */}
                    {rangeNode.phoneNumbers.length > PHONE_PAGE_SIZE_OPTIONS[0] && (
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-2 px-4 py-2 mx-2 mt-1 border-t border-muted/50">
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground">Rows per page:</span>
                          <Combobox
                            value={phonePageSize.toString()}
                            onValueChange={(val: string) => onSetPhonePageSize(Number(val) as PhonePageSize)}
                            className="w-[84px]"
                            clearable={false}
                            options={PHONE_PAGE_SIZE_OPTIONS.map((n) => ({ value: n.toString(), label: n.toString() }))}
                          />
                          <span className="text-xs text-muted-foreground">
                            {(phonePage - 1) * phonePageSize + 1}–
                            {Math.min(phonePage * phonePageSize, rangeNode.phoneNumbers.length)} of{' '}
                            {formatCount(rangeNode.phoneNumbers.length)}
                          </span>
                        </div>
                        {phoneTotalPages > 1 && (
                          <div className="flex items-center gap-1">
                            <Button
                              variant="outline"
                              size="icon"
                              className="h-7 w-7"
                              onClick={() => setPhonePage(Math.max(1, phonePage - 1))}
                              disabled={phonePage === 1}
                            >
                              <ChevronLeft className="h-4 w-4" />
                            </Button>
                            <span className="px-1 text-xs text-muted-foreground">
                              Page {phonePage} of {phoneTotalPages}
                            </span>
                            <Button
                              variant="outline"
                              size="icon"
                              className="h-7 w-7"
                              onClick={() => setPhonePage(Math.min(phoneTotalPages, phonePage + 1))}
                              disabled={phonePage === phoneTotalPages}
                            >
                              <ChevronRight className="h-4 w-4" />
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                    </VirtualRangeBody>
                  </motion.div>
                )}
              </div>
            );
          })}
        </motion.div>
      )}
    </div>
  );
}
