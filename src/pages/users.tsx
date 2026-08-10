import { useState, useMemo } from 'react';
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
  Globe,
  Building2,
  Hash,
  Layers,
  Lock,
  RotateCcw,
  Route,
  PhoneCall,
  Upload,
  Download,
  AlertCircle,
  FileSpreadsheet,
  RefreshCw,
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
import { PageHero } from '@/components/page-hero';
import { LocationFilter } from '@/components/location-filter';
import { usePersistentState } from '@/hooks/use-persistent-state';
import {
  useUserSearch,
  useUserProfiles,
  useTeamsPhoneNumberAssignmentsList,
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
} from '@/data/hooks';
import { useUser } from '@/hooks/use-user';
import { maskPhone, maskEmail } from '@/lib/mask';
import {
  matchesLocationFilter,
  locationFilterLabel,
} from '@/lib/location-filter';
import teamsNumberAssignmentTemplate from '@/assets/Teams Number Assignment.csv?url';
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

/** Reduce a phone number to digits only so values from different tables match. */
function normalizePhone(num?: string | null): string {
  return num?.replace(/\D/g, '') ?? '';
}

/** Status strings on a phone record that mean "not assigned to anyone". */
const UNASSIGNED_STATUSES = new Set(['', 'available', 'unassigned', 'free', 'none']);

/** Status strings on a phone record that mean "currently assigned". */
const ASSIGNED_STATUSES = new Set(['assigned', 'userassigned', 'active']);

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
  /**
   * True when a history (audit) record exists for this number whose status is not
   * "Completed" — i.e. an assign/unassign is still being processed. Locked rows
   * cannot be edited/assigned/unassigned until processing finishes.
   */
  isLocked: boolean;
}

/** Parsed entry from bulk upload CSV. */
interface BulkUploadEntry {
  phoneNumber: string;
  assignee: string;
  assignmentType: 'Assigned' | 'Unassigned';
  /** Resolved phone row from the database (null if not found). */
  phoneRow: PhoneNumberRow | null;
  /** Resolved user from directory search (null if not found). */
  resolvedUser: MicrosoftEntraID | null;
  /** Validation error if any. */
  error: string | null;
}

type PhoneNumberNode = PhoneNumberRow;

interface RangeNode {
  rangeKey: string;
  rangeLabel: string;
  phoneNumbers: PhoneNumberNode[];
  totalCount: number;
  assignedCount: number;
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

const PHONE_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
type PhonePageSize = typeof PHONE_PAGE_SIZE_OPTIONS[number];

export default function UsersPage() {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [expandedCountries, setExpandedCountries] = useState<Set<string>>(new Set());
  const [expandedLocations, setExpandedLocations] = useState<Set<string>>(new Set());
  const [expandedRanges, setExpandedRanges] = useState<Set<string>>(new Set());

  const [phonePageSize, setPhonePageSize] = usePersistentState<PhonePageSize>('tm.users.phonePageSize', 25);

  const [assignDialogOpen, setAssignDialogOpen] = useState(false);
  const [assignConfirmOpen, setAssignConfirmOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editConfirmOpen, setEditConfirmOpen] = useState(false);
  const [unassignDialogOpen, setUnassignDialogOpen] = useState(false);
  const [selectedRow, setSelectedRow] = useState<PhoneNumberRow | null>(null);

  // Bulk Upload state
  const [bulkUploadDialogOpen, setBulkUploadDialogOpen] = useState(false);
  const [bulkUploadEntries, setBulkUploadEntries] = useState<BulkUploadEntry[]>([]);
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [bulkFileInputKey, setBulkFileInputKey] = useState(0); // Reset file input after processing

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
  const { data: phoneNumbers, isLoading: phonesLoading, refetch: refetchPhones, isFetching: phonesFetching } = useTeamsPhoneNumberAssignmentsList();
  const { data: locations } = useTeamsApprovedLocationsList();
  const { data: callingPolicies } = useTeamsCallingPoliciesList();
  const { data: dialPlans } = useTeamsTenantDialPlansList();
  const { data: voiceRoutingPolicies } = useTeamsOnlineVoiceRoutingPoliciesList();
  const { data: assignments, isLoading: assignmentsLoading, refetch: refetchAssignments, isFetching: assignmentsFetching } = useTelephonyAssignmentExtensionList();
  const { data: currentUser } = useUser();

  const updatePhoneNumber = useUpdateTeamsPhoneNumberAssignments();
  const createAssignment = useCreateTelephonyAssignmentExtension();
  const deleteAssignment = useDeleteTelephonyAssignmentExtension();

  const isLoading = updatePhoneNumber.isPending || createAssignment.isPending || deleteAssignment.isPending;
  const dataLoading = phonesLoading || assignmentsLoading;

  const policiesByPhoneId = useMemo(() => {
    const voiceById = new Map((voiceRoutingPolicies ?? []).map((p: TeamsOnlineVoiceRoutingPolicies) => [p.id, p.identity]));
    const dialById = new Map((dialPlans ?? []).map((p: TeamsTenantDialPlans) => [p.id, p.identity]));
    const callingById = new Map((callingPolicies ?? []).map((p: TeamsCallingPolicies) => [p.id, p.identity]));

    const resolve = (ref: PhonePolicies['voiceroutingpolicy'], byId: Map<string, string>) =>
      ref ? { id: ref.id, identity: (ref.id ? byId.get(ref.id) : undefined) ?? ref.identity } : undefined;

    const map = new Map<string, PhonePolicies>();
    (phoneNumbers ?? []).forEach((phone: TeamsPhoneNumberAssignments) => {
      if (!phone.policies) return;
      map.set(phone.id, {
        voiceroutingpolicy: resolve(phone.policies.voiceroutingpolicy, voiceById),
        tenantdialplan: resolve(phone.policies.tenantdialplan, dialById),
        callingpolicy: resolve(phone.policies.callingpolicy, callingById),
      });
    });
    return map;
  }, [phoneNumbers, voiceRoutingPolicies, dialPlans, callingPolicies]);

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

  const phoneNumberRowsBase: PhoneNumberRow[] = useMemo(() => {
    if (!phoneNumbers) return [];
    return phoneNumbers.map((phone: TeamsPhoneNumberAssignments) => {
      const phoneKey = normalizePhone(phone.telephonenumber);
      const matchingAssignments = (assignments ?? []).filter((a: TelephonyAssignmentExtension) =>
        normalizePhone(a.phonenumberassignment?.telephonenumber) === phoneKey
      );
      matchingAssignments.sort((a: TelephonyAssignmentExtension, b: TelephonyAssignmentExtension) =>
        (b.assigneddatetime ?? '').localeCompare(a.assigneddatetime ?? '')
      );
      const assignment = matchingAssignments[0] ?? null;

      const latestHistoryStatus = (assignment?.assignmentstatus ?? '').trim().toLowerCase();
      const isLocked = assignment !== null && !COMPLETED_HISTORY_STATUSES.has(latestHistoryStatus);

      const latestIsUnassignment = (assignment?.assignmenttype ?? '').trim().toLowerCase() === 'unassigned';

      const statusValue = (phone.assignmentstatus ?? '').trim().toLowerCase();
      let isAssigned: boolean;
      if (UNASSIGNED_STATUSES.has(statusValue)) {
        isAssigned = false;
      } else if (ASSIGNED_STATUSES.has(statusValue)) {
        isAssigned = true;
      } else {
        isAssigned = phone.assigneduser != null || (assignment !== null && !latestIsUnassignment);
      }

      const assignedUserRef = phone.assigneduser ?? (isAssigned ? assignment?.entraiduser : undefined);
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
        policies: policiesByPhoneId.get(phone.id) ?? null,
        isAssigned,
        isLocked,
      };
    });
  }, [phoneNumbers, assignments, policiesByPhoneId]);

  const assignedUserIds = useMemo(
    () =>
      phoneNumberRowsBase
        .map((row) => row.assignedUser?.id)
        .filter((id): id is string => !!id),
    [phoneNumberRowsBase]
  );
  const assignedProfiles = useUserProfiles(assignedUserIds);

  const phoneNumberRows: PhoneNumberRow[] = useMemo(() => {
    if (assignedProfiles.size === 0) return phoneNumberRowsBase;
    return phoneNumberRowsBase.map((row) => {
      if (!row.assignedUser) return row;
      const profile = assignedProfiles.get(row.assignedUser.id);
      if (!profile) return row;
      return {
        ...row,
        assignedUser: {
          ...row.assignedUser,
          displayname: row.assignedUser.displayname ?? profile.displayname ?? undefined,
          mail: row.assignedUser.mail ?? profile.mail,
          microsoftentraidaccountenabled:
            row.assignedUser.microsoftentraidaccountenabled ?? profile.accountenabled ?? undefined,
          userprincipalname: row.assignedUser.userprincipalname ?? profile.userprincipalname,
        },
      };
    });
  }, [phoneNumberRowsBase, assignedProfiles]);

  const hierarchyData = useMemo(() => {
    let filteredRows = [...phoneNumberRows];

    if (searchQuery) {
      const query = searchQuery.toLowerCase().trim();
      filteredRows = filteredRows.filter((row: PhoneNumberRow) => {
        if (row.telephonenumber.toLowerCase().includes(query)) return true;

        if (row.assignedUser?.displayname?.toLowerCase().includes(query)) return true;
        if (row.assignedUser?.mail?.toLowerCase().includes(query)) return true;

        if (row.isocountrycode?.toLowerCase().includes(query)) return true;

        const locInfo = locationLookup.get(row.isocountrycode || '');
        if (locInfo?.countryname?.toLowerCase().includes(query)) return true;

        const rangeValue = getRangeValue(row);
        if (rangeValue.toLowerCase().includes(query)) return true;

        if (row.assignmentstatus?.toLowerCase().includes(query)) return true;

        if (row.policies?.voiceroutingpolicy?.identity?.toLowerCase().includes(query)) return true;
        if (row.policies?.tenantdialplan?.identity?.toLowerCase().includes(query)) return true;
        if (row.policies?.callingpolicy?.identity?.toLowerCase().includes(query)) return true;
        
        return false;
      });
    }

    if (locationFilter !== 'all') {
      filteredRows = filteredRows.filter((row: PhoneNumberRow) => matchesLocationFilter(row, locationFilter));
    }

    if (statusFilter === 'assigned') {
      filteredRows = filteredRows.filter((row: PhoneNumberRow) => row.isAssigned);
    } else if (statusFilter === 'unassigned') {
      filteredRows = filteredRows.filter((row: PhoneNumberRow) => !row.isAssigned);
    }

    const countryMap = new Map<string, Map<string, Map<string, PhoneNumberNode[]>>>();

    filteredRows.forEach((row: PhoneNumberRow) => {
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
    });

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
            a.telephonenumber.localeCompare(b.telephonenumber)
          );
          const rangeAssigned = sorted.filter((p: PhoneNumberNode) => !p.isLocked && p.isAssigned).length;

          ranges.push({
            rangeKey,
            rangeLabel: rangeKey,
            phoneNumbers: sorted,
            totalCount: sorted.length,
            assignedCount: rangeAssigned,
          });

          locTotal += sorted.length;
          locAssigned += rangeAssigned;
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
    return countries;
  }, [phoneNumberRows, locationLookup, searchQuery, locationFilter, statusFilter]);

  const availablePhoneNumbers = useMemo(() => {
    if (!phoneNumbers || !assignments) return [];
    const assignedNumbers = new Set(assignments.map((a: TelephonyAssignmentExtension) => a.phonenumberassignment?.telephonenumber).filter(Boolean));
    let filtered = phoneNumbers.filter((p: TeamsPhoneNumberAssignments) => !assignedNumbers.has(p.telephonenumber));
    if (formData.locationId) {
      const locId = formData.locationId.toLowerCase();
      filtered = filtered.filter((p: TeamsPhoneNumberAssignments) => 
        p.isocountrycode?.toLowerCase() === locId
      );
    }
    return filtered;
  }, [phoneNumbers, assignments, formData.locationId]);

  const assignPhoneOptions = useMemo(() => {
    const options = availablePhoneNumbers.map((phone: TeamsPhoneNumberAssignments) => ({
      value: phone.id,
      label: phone.telephonenumber,
    }));
    if (formData.phoneNumberId && !options.some((o) => o.value === formData.phoneNumberId)) {
      const selected = phoneNumbers?.find((p: TeamsPhoneNumberAssignments) => p.id === formData.phoneNumberId);
      if (selected) {
        options.unshift({ value: selected.id, label: selected.telephonenumber });
      }
    }
    return options;
  }, [availablePhoneNumbers, formData.phoneNumberId, phoneNumbers]);

  const toggleCountry = (country: string) => {
    setExpandedCountries((prev) => {
      const next = new Set(prev);
      if (next.has(country)) {
        next.delete(country);
      } else {
        next.add(country);
      }
      return next;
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
    setExpandedRanges((prev) => {
      const next = new Set(prev);
      if (next.has(rangeKey)) {
        next.delete(rangeKey);
      } else {
        next.add(rangeKey);
      }
      return next;
    });
  };

  const expandAll = () => {
    const countryNames = new Set(hierarchyData.map((c: CountryNode) => c.country));
    const locs = new Set<string>();
    const ranges = new Set<string>();
    hierarchyData.forEach((c: CountryNode) => {
      c.locations.forEach((l: LocationNode) => {
        locs.add(`${c.country}|${l.countryabbreviation}`);
        l.ranges.forEach((r: RangeNode) => {
          ranges.add(`${c.country}|${l.countryabbreviation}|${r.rangeKey}`);
        });
      });
    });
    setExpandedCountries(countryNames);
    setExpandedLocations(locs);
    setExpandedRanges(ranges);
  };

  const collapseAll = () => {
    setExpandedCountries(new Set());
    setExpandedLocations(new Set());
    setExpandedRanges(new Set());
  };

  const clearFilters = () => {
    setSearchQuery('');
    setLocationFilter('all');
    setStatusFilter('all');
  };

  const hasActiveFilters = searchQuery || locationFilter !== 'all' || statusFilter !== 'all';
  const activeFilterCount =
    (searchQuery ? 1 : 0) +
    (locationFilter !== 'all' ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0);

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

  // Object ids that already have a number assigned in the phone number table.
  const assignedUserIdSet = useMemo(() => new Set(assignedUserIds), [assignedUserIds]);

  // Object ids tied up in an in-progress audit record (anything not yet
  // completed/failed). They stay hidden until that audit record resolves.
  const inProgressUserIdSet = useMemo(() => {
    const ids = new Set<string>();
    (assignments ?? []).forEach((a: TelephonyAssignmentExtension) => {
      const status = (a.assignmentstatus ?? '').trim().toLowerCase();
      if (!COMPLETED_HISTORY_STATUSES.has(status) && a.entraiduser?.id) {
        ids.add(a.entraiduser.id);
      }
    });
    return ids;
  }, [assignments]);

  // Users for the new/edit assignment combobox: live search results minus anyone
  // who already holds a number or has an in-progress audit record, but always keep
  // the currently-selected user so the Edit form can retain its existing assignee.
  const userOptionsForAssignment = useMemo(
    () =>
      searchUserOptions.filter(
        (u) =>
          u.id === formData.userId ||
          (!assignedUserIdSet.has(u.id) && !inProgressUserIdSet.has(u.id))
      ),
    [searchUserOptions, assignedUserIdSet, inProgressUserIdSet, formData.userId]
  );

  // Opens the confirmation dialog for new assignment
  const openAssignConfirmation = () => {
    if (!formData.userId || !formData.locationId || !formData.phoneNumberId) {
      toast.error('Please select a user, location, and phone number before continuing.');
      return;
    }
    setAssignConfirmOpen(true);
  };

  const handleAssign = async () => {
    const selectedUser = formData.selectedUserOption;
    const selectedPhone = phoneNumbers?.find((p: TeamsPhoneNumberAssignments) => p.id === formData.phoneNumberId);
    // Use case-insensitive match for location to handle potential data inconsistencies
    const selectedLocation = locations?.find((l: TeamsApprovedLocations) => 
      l.countryabbreviation.toLowerCase() === formData.locationId.toLowerCase()
    );
    const voicePolicy = formData.voiceRoutingPolicyId
      ? voiceRoutingPolicies?.find((p: TeamsOnlineVoiceRoutingPolicies) => p.id === formData.voiceRoutingPolicyId)
      : undefined;
    const dialPlan = formData.dialPlanId
      ? dialPlans?.find((p: TeamsTenantDialPlans) => p.id === formData.dialPlanId)
      : undefined;
    const callingPolicy = formData.callingPolicyId
      ? callingPolicies?.find((p: TeamsCallingPolicies) => p.id === formData.callingPolicyId)
      : undefined;

    if (!selectedUser) {
      toast.error('Selected user not found. Please select a valid user.');
      return;
    }
    if (!selectedPhone) {
      toast.error('Selected phone number not found. Please try again.');
      return;
    }
    if (!selectedLocation) {
      toast.error(`Location '${formData.locationId}' not found in approved locations.`);
      return;
    }

    const lock = await acquireRecordLock({
      resourceId: selectedPhone.id,
      userId: currentUser?.objectId ?? '',
      userName: currentUser?.fullName,
      operation: 'Assign',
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

      toast.success('Assignment request submitted successfully. The number will be updated once processing is complete.');

      setAssignConfirmOpen(false);
      setAssignDialogOpen(false);
      resetForm();
      refetchPhones();
      refetchAssignments();
      navigate('/history');
    } catch {
      toast.error('Unable to submit the assignment request. Please try again.');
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
      refetchPhones();
      refetchAssignments();
      navigate('/history');
    } catch {
      toast.error('Unable to submit the assignment changes. Please try again.');
    } finally {
      if (lock.lockId) await releaseRecordLock(lock.lockId);
    }
  };

  const handleUnassign = async () => {
    if (!selectedRow) return;

    const previousUser = selectedRow.assignedUser;

    const lock = await acquireRecordLock({
      resourceId: selectedRow.id,
      userId: currentUser?.objectId ?? '',
      userName: currentUser?.fullName,
      operation: 'Unassign',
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
      // Only patch the audit table. The backend flow picks up this pending
      // record and applies the change to the phone/policy tables. The pending
      // ('Active') status locks the row in the UI until the flow completes.
      if (previousUser) {
        await createAssignment.mutateAsync({
          assignmentextensionname: `${previousUser.displayname} - ${selectedRow.telephonenumber} (Unassigned)`,
          assignmenttype: 'Unassigned',
          assignmentstatus: 'Initiated',
          assignedby: currentUser?.objectId ? { id: currentUser.objectId, displayname: currentUser.fullName || 'System' } : undefined,
          assigneddatetime: new Date().toISOString(),
          entraiduser: { id: previousUser.id, displayname: previousUser.displayname },
          phonenumberassignment: { id: selectedRow.id, telephonenumber: selectedRow.telephonenumber },
          voiceroutingpolicy: selectedRow.policies?.voiceroutingpolicy,
          tenantdialplan: selectedRow.policies?.tenantdialplan,
          callingpolicy: selectedRow.policies?.callingpolicy,
        });
      }

      toast.success('Unassignment request submitted successfully. The number will be updated once processing is complete.');
      setUnassignDialogOpen(false);
      setSelectedRow(null);
      refetchPhones();
      refetchAssignments();
      navigate('/history');
    } catch {
      toast.error('Unable to submit the unassignment request. Please try again.');
    } finally {
      if (lock.lockId) await releaseRecordLock(lock.lockId);
    }
  };

  // Parse bulk upload CSV file
  const handleBulkUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((line) => line.trim());
      
      if (lines.length < 2) {
        toast.error('CSV file is empty or has no data rows.');
        return;
      }

      // Parse header
      const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
      const phoneIdx = header.indexOf('phonenumber');
      const assigneeIdx = header.indexOf('assignee');
      const typeIdx = header.indexOf('assignmenttype');

      if (phoneIdx === -1 || assigneeIdx === -1 || typeIdx === -1) {
        toast.error('Invalid CSV format. Required columns: PhoneNumber, Assignee, AssignmentType');
        return;
      }

      // Parse data rows
      const entries: BulkUploadEntry[] = [];
      
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map((c) => c.trim());
        const phoneNumber = cols[phoneIdx] || '';
        const assignee = cols[assigneeIdx] || '';
        const rawType = (cols[typeIdx] || '').toLowerCase();
        
        if (!phoneNumber) continue; // Skip empty rows

        const assignmentType: 'Assigned' | 'Unassigned' | null = 
          rawType === 'assigned' ? 'Assigned' : 
          rawType === 'unassigned' ? 'Unassigned' : null;

        if (!assignmentType) {
          entries.push({
            phoneNumber,
            assignee,
            assignmentType: 'Assigned', // Default for error display
            phoneRow: null,
            resolvedUser: null,
            error: `Invalid AssignmentType "${cols[typeIdx]}". Must be "Assigned" or "Unassigned".`,
          });
          continue;
        }

        // Find matching phone number in the system
        const normalizedInput = normalizePhone(phoneNumber);
        const phoneRow = phoneNumberRows.find(
          (row) => normalizePhone(row.telephonenumber) === normalizedInput
        ) ?? null;

        let error: string | null = null;
        let resolvedUser: MicrosoftEntraID | null = null;

        if (!phoneRow) {
          error = `Phone number "${phoneNumber}" not found in the system.`;
        } else if (phoneRow.isLocked) {
          error = `Phone number "${phoneNumber}" is currently being processed.`;
        } else if (assignmentType === 'Assigned') {
          if (phoneRow.isAssigned) {
            error = `Phone number "${phoneNumber}" is already assigned to ${phoneRow.assignedUser?.displayname || 'another user'}.`;
          } else if (!assignee) {
            error = 'Assignee is required for assignment.';
          }
        } else if (assignmentType === 'Unassigned') {
          if (!phoneRow.isAssigned) {
            error = `Phone number "${phoneNumber}" is not currently assigned.`;
          } else if (assignee) {
            // For unassign, verify the assignee matches if provided
            const currentUserEmail = phoneRow.assignedUser?.mail?.toLowerCase() || 
                                     phoneRow.assignedUser?.userprincipalname?.toLowerCase();
            if (currentUserEmail && assignee.toLowerCase() !== currentUserEmail) {
              error = `Phone number "${phoneNumber}" is assigned to ${phoneRow.assignedUser?.displayname || 'a different user'}, not "${assignee}".`;
            }
          }
        }

        // For assignments, we need to resolve the user from the assignee email/UPN
        if (assignmentType === 'Assigned' && !error && assignee) {
          // Search for the user in the user profiles or create a placeholder
          // In a real scenario, you'd want to search the directory
          // For now, we'll create a minimal user object that the backend can resolve
          resolvedUser = {
            id: '', // Will be resolved during processing
            displayname: assignee.split('@')[0], // Use local part as display name
            mail: assignee,
            userprincipalname: assignee,
            microsoftentraidaccountenabled: undefined,
            usertype: null,
          };
        }

        entries.push({
          phoneNumber,
          assignee,
          assignmentType,
          phoneRow,
          resolvedUser,
          error,
        });
      }

      if (entries.length === 0) {
        toast.error('No valid entries found in the CSV file.');
        return;
      }

      setBulkUploadEntries(entries);
      setBulkUploadDialogOpen(true);
    } catch {
      toast.error('Failed to parse CSV file. Please check the file format.');
    }
  };

  // Check if bulk upload can proceed (no errors in entries)
  const bulkUploadHasErrors = useMemo(() => {
    return bulkUploadEntries.some((entry) => entry.error !== null);
  }, [bulkUploadEntries]);

  const bulkAssignments = useMemo(() => {
    return bulkUploadEntries.filter((entry) => entry.assignmentType === 'Assigned' && !entry.error);
  }, [bulkUploadEntries]);

  const bulkUnassignments = useMemo(() => {
    return bulkUploadEntries.filter((entry) => entry.assignmentType === 'Unassigned' && !entry.error);
  }, [bulkUploadEntries]);

  const bulkErrors = useMemo(() => {
    return bulkUploadEntries.filter((entry) => entry.error !== null);
  }, [bulkUploadEntries]);

  // Execute bulk upload
  const handleBulkUploadConfirm = async () => {
    if (bulkUploadHasErrors || bulkProcessing) return;

    setBulkProcessing(true);
    let successCount = 0;
    let failCount = 0;

    try {
      // Process unassignments first (to free up numbers that might be reassigned)
      for (const entry of bulkUnassignments) {
        if (!entry.phoneRow) continue;

        try {
          const lock = await acquireRecordLock({
            resourceId: entry.phoneRow.id,
            userId: currentUser?.objectId ?? '',
            userName: currentUser?.fullName,
            operation: 'Unassign',
          });

          if (!lock.acquired) {
            failCount++;
            continue;
          }

          try {
            if (entry.phoneRow.assignedUser) {
              await createAssignment.mutateAsync({
                assignmentextensionname: `${entry.phoneRow.assignedUser.displayname} - ${entry.phoneRow.telephonenumber} (Unassigned)`,
                assignmenttype: 'Unassigned',
                assignmentstatus: 'Initiated',
                assignedby: currentUser?.objectId ? { id: currentUser.objectId, displayname: currentUser.fullName || 'System' } : undefined,
                assigneddatetime: new Date().toISOString(),
                entraiduser: { id: entry.phoneRow.assignedUser.id, displayname: entry.phoneRow.assignedUser.displayname },
                phonenumberassignment: { id: entry.phoneRow.id, telephonenumber: entry.phoneRow.telephonenumber },
                voiceroutingpolicy: entry.phoneRow.policies?.voiceroutingpolicy,
                tenantdialplan: entry.phoneRow.policies?.tenantdialplan,
                callingpolicy: entry.phoneRow.policies?.callingpolicy,
              });
              successCount++;
            }
          } finally {
            if (lock.lockId) await releaseRecordLock(lock.lockId);
          }
        } catch {
          failCount++;
        }
      }

      // Process assignments
      for (const entry of bulkAssignments) {
        if (!entry.phoneRow || !entry.resolvedUser) continue;

        // Find the location for this phone number
        const selectedLocation = locations?.find((l: TeamsApprovedLocations) => 
          l.countryabbreviation.toLowerCase() === (entry.phoneRow?.isocountrycode || '').toLowerCase()
        );

        if (!selectedLocation) {
          failCount++;
          continue;
        }

        try {
          const lock = await acquireRecordLock({
            resourceId: entry.phoneRow.id,
            userId: currentUser?.objectId ?? '',
            userName: currentUser?.fullName,
            operation: 'Assign',
          });

          if (!lock.acquired) {
            failCount++;
            continue;
          }

          try {
            await createAssignment.mutateAsync({
              assignmentextensionname: `${entry.resolvedUser.displayname} - ${entry.phoneRow.telephonenumber}`,
              assignmenttype: 'Assigned',
              assignmentstatus: 'Initiated',
              assignedby: currentUser?.objectId ? { id: currentUser.objectId, displayname: currentUser.fullName || 'System' } : undefined,
              assigneddatetime: new Date().toISOString(),
              entraiduser: { id: entry.resolvedUser.id || entry.assignee, displayname: entry.resolvedUser.displayname || entry.assignee },
              phonenumberassignment: { id: entry.phoneRow.id, telephonenumber: entry.phoneRow.telephonenumber },
              approvedlocation: { id: selectedLocation.id, countryabbreviation: selectedLocation.countryabbreviation },
            });
            successCount++;
          } finally {
            if (lock.lockId) await releaseRecordLock(lock.lockId);
          }
        } catch {
          failCount++;
        }
      }

      if (successCount > 0) {
        toast.success(`Bulk upload completed: ${successCount} successful${failCount > 0 ? `, ${failCount} failed` : ''}.`);
        refetchPhones();
        refetchAssignments();
        navigate('/history');
      } else if (failCount > 0) {
        toast.error(`Bulk upload failed: All ${failCount} operations failed.`);
      }

      setBulkUploadDialogOpen(false);
      setBulkUploadEntries([]);
      setBulkFileInputKey((k) => k + 1); // Reset file input
    } catch {
      toast.error('An unexpected error occurred during bulk upload.');
    } finally {
      setBulkProcessing(false);
    }
  };

  // Calculate totals
  const totalNumbers = phoneNumberRows.length;
  const totalAssigned = phoneNumberRows.filter((r: PhoneNumberRow) => r.isAssigned).length;

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 brand-shell">
      {/* Header */}
      <PageHero
        icon={Phone}
        title="Phone Number Management"
        subtitle={`${totalNumbers} phone numbers • ${totalAssigned} assigned • ${totalNumbers - totalAssigned} available`}
        actions={
          <Button
            variant="outline"
            size="icon"
            onClick={() => { refetchPhones(); refetchAssignments(); }}
            disabled={phonesFetching || assignmentsFetching}
            title="Refresh records"
          >
            <RefreshCw className={`h-4 w-4 ${phonesFetching || assignmentsFetching ? 'animate-spin' : ''}`} />
          </Button>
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
                  placeholder="Search phone numbers, users, ranges, locations, countries, policies..."
                  value={searchQuery}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
                  className="pl-9"
                />
              </div>

              {/* Filters */}
              <div className="flex flex-wrap gap-2">
                <LocationFilter
                  value={locationFilter}
                  onValueChange={setLocationFilter}
                  phones={phoneNumbers}
                  countries={locations}
                  className="w-[170px]"
                />

                <Combobox
                  value={statusFilter}
                  onValueChange={(val: string) => setStatusFilter(val as StatusFilter)}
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

                {/* Bulk Upload Actions */}
                <div className="flex gap-2 ml-auto">
                  <Button asChild variant="outline" size="sm" className="text-muted-foreground hover:text-foreground">
                    <a href={teamsNumberAssignmentTemplate} download="Teams Number Assignment.csv" className="flex items-center gap-1">
                      <Download className="h-4 w-4" />
                      Download Template
                    </a>
                  </Button>
                  <label>
                    <input
                      key={bulkFileInputKey}
                      type="file"
                      accept=".csv"
                      className="hidden"
                      onChange={handleBulkUploadFile}
                    />
                    <Button asChild variant="default" size="sm">
                      <span>
                        <Upload className="h-4 w-4 mr-1" />
                        Bulk Upload
                      </span>
                    </Button>
                  </label>
                </div>
              </div>
            </div>
            {hasActiveFilters && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{activeFilterCount} filters applied</Badge>
                {searchQuery && <Badge variant="outline">Search: {searchQuery}</Badge>}
                {locationFilter !== 'all' && <Badge variant="outline">Location: {locationFilterLabel(locationFilter, locations)}</Badge>}
                {statusFilter !== 'all' && <Badge variant="outline">Status: {statusFilter}</Badge>}
              </div>
            )}
          </CardContent>
        </Card>
      </motion.div>

      {/* Hierarchy View */}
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
              <Button variant="ghost" size="sm" onClick={expandAll}>
                Expand All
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
                  expandedRanges={expandedRanges}
                  phonePageSize={phonePageSize}
                  onSetPhonePageSize={setPhonePageSize}
                  onToggleCountry={() => toggleCountry(countryNode.country)}
                  onToggleLocation={(locId: string) => toggleLocation(`${countryNode.country}|${locId}`)}
                  onToggleRange={(rangeKey: string) => toggleRange(rangeKey)}
                  onEditAssignment={openEditAssignment}
                  onUnassign={openUnassign}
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
                loading={userSearchLoading}
                selectedOption={formData.selectedUserOption ?? undefined}
                placeholder="Search and select a user..."
              />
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
                    <p className="font-mono font-semibold text-sm">{maskPhone(selectedRow.telephonenumber)}</p>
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
                    <p className="text-xs text-muted-foreground truncate">{maskEmail(selectedRow.assignedUser.mail)}</p>
                  )}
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
                    <p className="text-sm text-muted-foreground font-mono">{maskPhone(selectedRow.telephonenumber)}</p>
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
            <Button variant="destructive" onClick={handleUnassign} disabled={isLoading}>
              {isLoading ? (
                <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Removing...</>
              ) : (
                <><PhoneOff className="h-4 w-4 mr-2" />Unassign</>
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
                        <p className="text-sm text-muted-foreground">{maskEmail(selectedUser?.mail)}</p>
                      </div>
                    </div>
                    <div className="space-y-2 text-sm">
                      <div className="flex items-center gap-2">
                        <Phone className="h-4 w-4 shrink-0 text-chart-3" />
                        <span className="text-muted-foreground">Phone Number:</span>
                        <span className="font-mono font-semibold">{maskPhone(selectedPhone?.telephonenumber)}</span>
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
            <Button onClick={handleAssign} disabled={isLoading}>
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
                        <span className="font-mono font-semibold">{maskPhone(selectedRow.telephonenumber)}</span>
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

      {/* Bulk Upload Confirmation Dialog */}
      <Dialog open={bulkUploadDialogOpen} onOpenChange={(open) => {
        if (!open && !bulkProcessing) {
          setBulkUploadDialogOpen(false);
          setBulkUploadEntries([]);
          setBulkFileInputKey((k) => k + 1);
        }
      }}>
        <DialogContent className="sm:max-w-2xl max-h-[80vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5" />
              Confirm Bulk Upload
            </DialogTitle>
            <DialogDescription>
              Review the operations below before proceeding. {bulkUploadHasErrors && 
                <span className="text-destructive font-medium">Some entries have errors and must be fixed.</span>
              }
            </DialogDescription>
          </DialogHeader>
          <div className="py-4 overflow-y-auto flex-1">
            <div className="space-y-4">
              {/* Summary */}
              <div className="flex gap-4 text-sm">
                <div className="flex items-center gap-2">
                  <Badge variant="default" className="bg-chart-1">{bulkAssignments.length}</Badge>
                  <span>Assignments</span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="destructive">{bulkUnassignments.length}</Badge>
                  <span>Unassignments</span>
                </div>
                {bulkErrors.length > 0 && (
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-destructive border-destructive">{bulkErrors.length}</Badge>
                    <span className="text-destructive">Errors</span>
                  </div>
                )}
              </div>

              {/* Errors Section */}
              {bulkErrors.length > 0 && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <AlertCircle className="h-4 w-4 text-destructive" />
                    <span className="font-medium text-destructive">Errors ({bulkErrors.length})</span>
                  </div>
                  <div className="space-y-1">
                    {bulkErrors.map((entry, idx) => (
                      <div key={idx} className="text-sm flex items-start gap-2">
                        <span className="font-mono text-muted-foreground shrink-0">{maskPhone(entry.phoneNumber)}</span>
                        <span className="text-destructive">{entry.error}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Assignments Section */}
              {bulkAssignments.length > 0 && (
                <div className="rounded-lg border border-chart-1/30 bg-chart-1/5 p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <UserIcon className="h-4 w-4 text-chart-1" />
                    <span className="font-medium text-chart-1">Assignments ({bulkAssignments.length})</span>
                  </div>
                  <div className="space-y-1">
                    {bulkAssignments.map((entry, idx) => (
                      <div key={idx} className="text-sm flex items-center gap-2">
                        <span className="font-mono">{maskPhone(entry.phoneNumber)}</span>
                        <span className="text-muted-foreground">→</span>
                        <span>{entry.assignee}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Unassignments Section */}
              {bulkUnassignments.length > 0 && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <PhoneOff className="h-4 w-4 text-destructive" />
                    <span className="font-medium text-destructive">Unassignments ({bulkUnassignments.length})</span>
                  </div>
                  <div className="space-y-1">
                    {bulkUnassignments.map((entry, idx) => (
                      <div key={idx} className="text-sm flex items-center gap-2">
                        <span className="font-mono">{maskPhone(entry.phoneNumber)}</span>
                        <span className="text-muted-foreground">← {entry.phoneRow?.assignedUser?.displayname || 'User'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button 
              variant="outline" 
              onClick={() => {
                setBulkUploadDialogOpen(false);
                setBulkUploadEntries([]);
                setBulkFileInputKey((k) => k + 1);
              }}
              disabled={bulkProcessing}
            >
              Cancel
            </Button>
            <Button 
              onClick={handleBulkUploadConfirm} 
              disabled={bulkUploadHasErrors || bulkProcessing || (bulkAssignments.length === 0 && bulkUnassignments.length === 0)}
            >
              {bulkProcessing ? (
                <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Processing...</>
              ) : (
                <><Upload className="h-4 w-4 mr-2" />Confirm Bulk Upload</>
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
  expandedRanges: Set<string>;
  phonePageSize: PhonePageSize;
  onSetPhonePageSize: (size: PhonePageSize) => void;
  onToggleCountry: () => void;
  onToggleLocation: (locId: string) => void;
  onToggleRange: (rangeKey: string) => void;
  onEditAssignment: (row: PhoneNumberRow) => void;
  onUnassign: (row: PhoneNumberRow) => void;
  onAssignNew: (row: PhoneNumberRow) => void;
}

function CountryRow({
  countryNode,
  isExpanded,
  expandedLocations,
  expandedRanges,
  phonePageSize,
  onSetPhonePageSize,
  onToggleCountry,
  onToggleLocation,
  onToggleRange,
  onEditAssignment,
  onUnassign,
  onAssignNew,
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
          <Badge variant="outline" className="w-16 justify-center gap-1 font-mono text-xs">
            <Hash className="h-3 w-3" />
            {countryNode.totalCount}
          </Badge>
          <span className="w-24 text-right text-xs text-muted-foreground">
            {countryNode.assignedCount} assigned
          </span>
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
              expandedRanges={expandedRanges}
              phonePageSize={phonePageSize}
              onSetPhonePageSize={onSetPhonePageSize}
              onToggle={() => onToggleLocation(locNode.countryabbreviation)}
              onToggleRange={(rangeKey: string) => onToggleRange(`${countryNode.country}|${locNode.countryabbreviation}|${rangeKey}`)}
              onEditAssignment={onEditAssignment}
              onUnassign={onUnassign}
              onAssignNew={onAssignNew}
            />
          ))}
        </motion.div>
      )}
    </div>
  );
}

// Location Row Component with Range grouping
interface LocationRowProps {
  locationNode: LocationNode;
  countryName: string;
  isExpanded: boolean;
  expandedRanges: Set<string>;
  phonePageSize: PhonePageSize;
  onSetPhonePageSize: (size: PhonePageSize) => void;
  onToggle: () => void;
  onToggleRange: (rangeKey: string) => void;
  onEditAssignment: (row: PhoneNumberRow) => void;
  onUnassign: (row: PhoneNumberRow) => void;
  onAssignNew: (row: PhoneNumberRow) => void;
}

function LocationRow({
  locationNode,
  countryName,
  isExpanded,
  expandedRanges,
  phonePageSize,
  onSetPhonePageSize,
  onToggle,
  onToggleRange,
  onEditAssignment,
  onUnassign,
  onAssignNew,
}: LocationRowProps) {
  // Current page per range key (the phone-number list is the large, paginated level).
  const [rangePages, setRangePages] = useState<Record<string, number>>({});
  return (
    <div>
      {/* Location Header */}
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-muted/30 transition-colors text-left"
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
        <span className="font-medium">{locationNode.countryname}</span>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <Badge variant="outline" className="w-16 justify-center gap-1 font-mono text-xs">
            <Hash className="h-3 w-3" />
            {locationNode.totalCount}
          </Badge>
          <span className="w-24 text-right text-xs text-muted-foreground">
            {locationNode.assignedCount} assigned
          </span>
        </div>
      </button>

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
            const isRangeExpanded = expandedRanges.has(rangeFullKey);
            const phoneTotalPages = Math.max(1, Math.ceil(rangeNode.phoneNumbers.length / phonePageSize));
            const phonePage = Math.min(rangePages[rangeNode.rangeKey] ?? 1, phoneTotalPages);
            const pagePhones = rangeNode.phoneNumbers.slice(
              (phonePage - 1) * phonePageSize,
              phonePage * phonePageSize
            );
            const setPhonePage = (p: number) =>
              setRangePages((prev) => ({ ...prev, [rangeNode.rangeKey]: p }));

            return (
              <div key={rangeNode.rangeKey}>
                {/* Range Header */}
                <button
                  onClick={() => onToggleRange(rangeNode.rangeKey)}
                  className="w-full flex items-center gap-3 px-4 py-2 hover:bg-muted/20 transition-colors text-left"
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
                  <span className="font-mono text-sm">{rangeNode.rangeLabel}</span>
                  <div className="ml-auto flex shrink-0 items-center gap-3">
                    <Badge variant="outline" className="w-16 justify-center gap-1 font-mono text-xs">
                      <Hash className="h-3 w-3" />
                      {rangeNode.totalCount}
                    </Badge>
                    <span className="w-24 text-right text-xs text-muted-foreground">
                      {rangeNode.assignedCount} assigned
                    </span>
                  </div>
                </button>

                {/* Phone Numbers in Range */}
                {isRangeExpanded && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.12, ease: 'easeOut' as const }}
                    className="mb-2"
                  >
                    {/* Column Headers */}
                    <div className="grid grid-cols-[140px_120px_150px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_72px] gap-4 px-4 py-2 mx-2 text-xs font-semibold text-muted-foreground uppercase tracking-wide border-b border-muted/50 mb-1">
                      <div>Phone Number</div>
                      <div>Status</div>
                      <div>Assigned To</div>
                      <div>Voice Routing</div>
                      <div>Dial Plan</div>
                      <div>Calling Policy</div>
                      <div className="text-right">Actions</div>
                    </div>
                    {pagePhones.map((phone: PhoneNumberNode) => (
                      <div
                        key={phone.id}
                        className="grid grid-cols-[140px_120px_150px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_72px] gap-4 px-4 py-2.5 hover:bg-muted/20 transition-colors rounded-md mx-2 my-1 items-center"
                      >
                        {/* Phone Number */}
                        <div className="flex items-center gap-2">
                          <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                          <span className="font-mono text-sm font-medium">{maskPhone(phone.telephonenumber)}</span>
                        </div>

                        {/* Status Badge */}
                        <div>
                          <StatusBadge status={phone.isLocked ? 'Processing' : phone.isAssigned ? 'Assigned' : 'Available'} />
                        </div>

                        {/* User Info (Assigned To) */}
                        <div>
                          {phone.assignedUser && (
                            <div className="flex items-center gap-2">
                              <div className="h-7 w-7 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                                <span className="text-xs font-semibold text-primary">
                                  {phone.assignedUser.displayname?.charAt(0).toUpperCase() || '?'}
                                </span>
                              </div>
                              <div className="min-w-0">
                                <p className="font-medium text-sm truncate">{phone.assignedUser.displayname}</p>
                                {phone.assignedUser.mail && (
                                  <p className="text-xs text-muted-foreground truncate">{maskEmail(phone.assignedUser.mail)}</p>
                                )}
                              </div>
                            </div>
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
                            <span className="text-muted-foreground text-xs">—</span>
                          )}
                        </div>

                        {/* Dial Plan */}
                        <div className="min-w-0">
                          {phone.policies?.tenantdialplan ? (
                            <Badge variant="outline" className="max-w-full truncate text-xs" title={`Dial Plan: ${phone.policies.tenantdialplan.identity}`}>
                              <span className="truncate">{phone.policies.tenantdialplan.identity}</span>
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground text-xs">—</span>
                          )}
                        </div>

                        {/* Calling Policy */}
                        <div className="min-w-0">
                          {phone.policies?.callingpolicy ? (
                            <Badge variant="secondary" className="max-w-full truncate text-xs" title={`Calling Policy: ${phone.policies.callingpolicy.identity}`}>
                              <span className="truncate">{phone.policies.callingpolicy.identity}</span>
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground text-xs">—</span>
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
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => onAssignNew(phone)}
                            >
                              <Plus className="h-3.5 w-3.5 mr-1" />
                              Assign
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}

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
                            {rangeNode.phoneNumbers.length}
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
