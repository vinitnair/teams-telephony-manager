import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IOperationResult } from '@microsoft/power-apps/data';
import type { IGetAllOptions } from '../generated/models/CommonModels';

import {
  Office365UsersService,
  Vn_phonenumbersesService,
  Vn_telephonylocationsesService,
  Vn_telephonycountrycodesesService,
  Vn_teamscallingpoliciesesService,
  Vn_tenantdialplansesService,
  Vn_voiceroutingpoliciesesService,
  Vn_telephonyauditassignmentsesService,
  Vn_recordlocksService,
} from '../generated';

import type { Vn_telephonyauditassignmentsesBase } from '../generated/models/Vn_telephonyauditassignmentsesModel';
import type { Vn_phonenumbersesBase } from '../generated/models/Vn_phonenumbersesModel';
import type { Vn_recordlocksBase, Vn_recordlocks } from '../generated/models/Vn_recordlocksModel';

import {
  mapSearchUser,
  mapCountryAsLocation,
  buildLocationInfoMap,
  mapPhone,
  mapCallingPolicy,
  mapDialPlan,
  mapVoiceRoutingPolicy,
  mapAssignment,
} from './mappers';
import type {
  PhoneNumberUpdate,
  TelephonyAssignmentExtensionCreate,
} from './models';

const QUERY_KEYS = {
  phones: ['phonenumbers'] as const,
  locations: ['locations'] as const,
  callingPolicies: ['callingpolicies'] as const,
  dialPlans: ['dialplans'] as const,
  voicePolicies: ['voiceroutingpolicies'] as const,
  assignments: ['assignments'] as const,
};

const VOLATILE_STALE_TIME = 30 * 1000; // 30 seconds
const REFERENCE_STALE_TIME = 30 * 60 * 1000; // 30 minutes

/**
 * Column projections (`$select`) for each list query. Restricting the columns
 * keeps the query lean — only the fields the mappers actually read are pulled
 * from Dataverse. Lookup display names come from FormattedValue annotations on
 * the selected `_value` columns (and the Office 365 connector for users), so
 * the virtual `*name` columns are deliberately omitted (they are not
 * selectable). Every set has been validated against the live environment.
 */
const PHONE_SELECT = [
  'vn_telephonenumber',
  'vn_numberrangetag',
  'vn_assignmentstatus',
  '_vn_assigneduser_value',
  '_vn_locationid_value',
  '_vn_voiceroutingpolicy_value',
  '_vn_tenantdialplan_value',
  '_vn_teamscallingpolicy_value',
];
const LOCATION_SELECT = [
  'vn_telephonylocationsid',
  '_vn_isocountrycode_value',
  'vn_city',
  'vn_isosubdivision',
  'vn_locationid',
];
const COUNTRY_SELECT = ['vn_telephonycountrycodesid', 'vn_isocountrycode', 'vn_countryname'];
const CALLING_POLICY_SELECT = ['vn_teamscallingpoliciesid', 'vn_identity'];
const DIAL_PLAN_SELECT = ['vn_tenantdialplansid', 'vn_identity'];
const VOICE_POLICY_SELECT = ['vn_voiceroutingpoliciesid', 'vn_identity'];
const ASSIGNMENT_SELECT = [
  'vn_telephonenumber',
  'vn_assignmentstatus',
  'vn_assignmenttype',
  'vn_auditid',
  'vn_voiceroutingpolicy',
  'vn_tenantdialplan',
  'vn_teamscallingpolicy',
  '_vn_assignedto_value',
  '_createdby_value',
  'createdon',
];

type GetAll<T> = (options?: IGetAllOptions) => Promise<IOperationResult<T[]>>;

/** Retrieve every record, following the Dataverse skip-token pagination. */
async function getAllPaged<T>(getAll: GetAll<T>, options?: IGetAllOptions): Promise<T[]> {
  const out: T[] = [];
  let skipToken = options?.skipToken;
  for (;;) {
    const res = await getAll({ ...options, skipToken });
    if (!res.success) {
      throw res.error ?? new Error('Dataverse request failed');
    }
    if (res.data?.length) {
      out.push(...res.data);
    }
    if (!res.skipToken) {
      break;
    }
    skipToken = res.skipToken;
  }
  return out;
}

function unwrap<T>(res: IOperationResult<T>): T {
  if (!res.success) {
    throw res.error ?? new Error('Dataverse request failed');
  }
  return res.data;
}

const USER_SEARCH_MIN_CHARS = 2;
const USER_SEARCH_TOP = 25;
const USER_SEARCH_STALE_TIME = 5 * 60 * 1000; // 5 minutes

export const userSearchMinChars = USER_SEARCH_MIN_CHARS;

/** Search the Entra directory by name/email. Disabled until `term` is long enough. */
export function useUserSearch(searchTerm: string) {
  const term = searchTerm.trim();
  return useQuery({
    queryKey: ['user-search', term],
    enabled: term.length >= USER_SEARCH_MIN_CHARS,
    staleTime: USER_SEARCH_STALE_TIME,
    queryFn: async () => {
      const res = await Office365UsersService.SearchUserV2(term, USER_SEARCH_TOP, true);
      if (!res.success) {
        throw res.error ?? new Error('User search failed');
      }
      return (res.data?.value ?? []).map(mapSearchUser);
    },
  });
}

/** A user profile resolved on demand from the Office 365 Users connector. */
export interface ResolvedUserProfile {
  displayname: string | null;
  mail: string | null;
  userprincipalname: string | null;
  accountenabled: boolean | null;
}

const USER_PROFILE_SELECT = 'displayName,mail,userPrincipalName,accountEnabled';

/**
 * Resolve profiles for a bounded set of Entra object ids on demand (e.g. the
 * users currently assigned to visible phone numbers, or the visible page of
 * history rows). Each id is cached individually, so paging/re-rendering reuses
 * prior lookups instead of re-pulling the entire directory.
 */
export function useUserProfiles(ids: (string | undefined)[]): Map<string, ResolvedUserProfile> {
  const uniqueIds = Array.from(new Set(ids.filter((id): id is string => !!id)));
  const results = useQueries({
    queries: uniqueIds.map((id) => ({
      queryKey: ['user-profile', id],
      staleTime: REFERENCE_STALE_TIME,
      queryFn: async (): Promise<ResolvedUserProfile | null> => {
        const res = await Office365UsersService.UserProfile_V2(id, USER_PROFILE_SELECT);
        if (!res.success) return null;
        const u = res.data;
        return {
          displayname: u?.displayName ?? null,
          mail: u?.mail ?? null,
          userprincipalname: u?.userPrincipalName ?? null,
          accountenabled: u?.accountEnabled ?? null,
        };
      },
    })),
  });
  const map = new Map<string, ResolvedUserProfile>();
  uniqueIds.forEach((id, i) => {
    const profile = results[i]?.data;
    if (profile) map.set(id, profile);
  });
  return map;
}

/**
 * Convenience wrapper around {@link useUserProfiles} that returns just the
 * resolved display names, for callers that only need to fill in blank names.
 */
export function useUserNames(ids: (string | undefined)[]): Map<string, string> {
  const profiles = useUserProfiles(ids);
  const map = new Map<string, string>();
  profiles.forEach((profile, id) => {
    if (profile.displayname) map.set(id, profile.displayname);
  });
  return map;
}

export function useTeamsApprovedLocationsList() {
  return useQuery({
    queryKey: QUERY_KEYS.locations,
    queryFn: async () =>
      (await getAllPaged(Vn_telephonycountrycodesesService.getAll, { select: COUNTRY_SELECT })).map(mapCountryAsLocation),
    staleTime: REFERENCE_STALE_TIME,
  });
}

export function useTeamsPhoneNumberAssignmentsList() {
  return useQuery({
    queryKey: QUERY_KEYS.phones,
    queryFn: async () => {
      const [phones, locations, countryCodes] = await Promise.all([
        getAllPaged(Vn_phonenumbersesService.getAll, { select: PHONE_SELECT }),
        getAllPaged(Vn_telephonylocationsesService.getAll, { select: LOCATION_SELECT }),
        getAllPaged(Vn_telephonycountrycodesesService.getAll, { select: COUNTRY_SELECT }),
      ]);
      const locationInfoById = buildLocationInfoMap(locations, countryCodes);
      return phones.map((p) => mapPhone(p, locationInfoById));
    },
    staleTime: VOLATILE_STALE_TIME,
  });
}

export function useTeamsCallingPoliciesList() {
  return useQuery({
    queryKey: QUERY_KEYS.callingPolicies,
    queryFn: async () =>
      (await getAllPaged(Vn_teamscallingpoliciesesService.getAll, { select: CALLING_POLICY_SELECT })).map(mapCallingPolicy),
    staleTime: REFERENCE_STALE_TIME,
  });
}

export function useTeamsTenantDialPlansList() {
  return useQuery({
    queryKey: QUERY_KEYS.dialPlans,
    queryFn: async () =>
      (await getAllPaged(Vn_tenantdialplansesService.getAll, { select: DIAL_PLAN_SELECT })).map(mapDialPlan),
    staleTime: REFERENCE_STALE_TIME,
  });
}

export function useTeamsOnlineVoiceRoutingPoliciesList() {
  return useQuery({
    queryKey: QUERY_KEYS.voicePolicies,
    queryFn: async () =>
      (await getAllPaged(Vn_voiceroutingpoliciesesService.getAll, { select: VOICE_POLICY_SELECT })).map(mapVoiceRoutingPolicy),
    staleTime: REFERENCE_STALE_TIME,
  });
}

export function useTelephonyAssignmentExtensionList() {
  return useQuery({
    queryKey: QUERY_KEYS.assignments,
    queryFn: async () =>
      (await getAllPaged(Vn_telephonyauditassignmentsesService.getAll, { select: ASSIGNMENT_SELECT })).map(mapAssignment),
    staleTime: VOLATILE_STALE_TIME,
  });
}

type AuditCreate = Omit<Vn_telephonyauditassignmentsesBase, 'vn_telephonyauditassignmentsid'>;
type PhoneUpdate = Partial<Omit<Vn_phonenumbersesBase, 'vn_phonenumbersid'>>;

export function useUpdateTeamsPhoneNumberAssignments() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { id: string; changedFields: PhoneNumberUpdate }) => {
      const changes: Record<string, unknown> = {};
      if (vars.changedFields.assignmentstatus !== undefined) {
        changes.vn_assignmentstatus = vars.changedFields.assignmentstatus;
      }
      if (vars.changedFields.assigneduser !== undefined) {
        changes['vn_AssignedUser@odata.bind'] = vars.changedFields.assigneduser
          ? `/aadusers(${vars.changedFields.assigneduser.id})`
          : null;
      }
      return unwrap(await Vn_phonenumbersesService.update(vars.id, changes as PhoneUpdate));
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QUERY_KEYS.phones }),
  });
}

export function useCreateTelephonyAssignmentExtension() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: TelephonyAssignmentExtensionCreate) => {
      const record: Record<string, unknown> = {
        vn_assignmentstatus: input.assignmentstatus ?? 'Initiated',
        vn_assignmenttype: input.assignmenttype ?? 'Assigned',
        vn_telephonenumber: input.phonenumberassignment.telephonenumber,
      };
      if (input.entraiduser?.id) {
        record['vn_AssignedTo@odata.bind'] = `/aadusers(${input.entraiduser.id})`;
      }
      if (input.voiceroutingpolicy?.identity) {
        record.vn_voiceroutingpolicy = input.voiceroutingpolicy.identity;
      }
      if (input.tenantdialplan?.identity) {
        record.vn_tenantdialplan = input.tenantdialplan.identity;
      }
      if (input.callingpolicy?.identity) {
        record.vn_teamscallingpolicy = input.callingpolicy.identity;
      }
      return unwrap(
        await Vn_telephonyauditassignmentsesService.create(record as unknown as AuditCreate)
      );
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QUERY_KEYS.assignments }),
  });
}

export function useDeleteTelephonyAssignmentExtension() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await Vn_telephonyauditassignmentsesService.delete(id);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QUERY_KEYS.assignments }),
  });
}

/** A held lock auto-expires after this long (matches the agreed 2-minute window). */
export const LOCK_EXPIRY_MS = 2 * 60 * 1000;

export interface AcquireLockInput {
  /** The phone record id being protected. */
  resourceId: string;
  /** Entra object id of the signed-in user taking the lock. */
  userId: string;
  /** Display name, shown to other users who are blocked. */
  userName?: string;
  /** Free-text action label, e.g. 'Assign' | 'Edit' | 'Unassign'. */
  operation?: string;
}

export interface AcquireLockResult {
  acquired: boolean;
  /** Set when acquired — pass to `releaseRecordLock` when done. */
  lockId?: string;
  /** Set when blocked — the display name currently holding the lock. */
  lockedByName?: string;
}

type LockCreate = Omit<Vn_recordlocksBase, 'vn_recordlockid'>;

async function findLockByResource(resourceId: string): Promise<Vn_recordlocks | null> {
  const res = await Vn_recordlocksService.getAll({
    filter: `vn_resourceid eq '${resourceId.replace(/'/g, "''")}'`,
    top: 1,
  });
  if (!res.success) return null;
  return res.data?.[0] ?? null;
}

async function tryCreateLock(input: AcquireLockInput): Promise<string | null> {
  const record = {
    vn_resourceid: input.resourceId,
    vn_lockedby: input.userId,
    vn_lockedbyname: input.userName ?? '',
    vn_lockedon: new Date().toISOString(),
    vn_operation: input.operation ?? '',
    statecode: 0,
  };
  const res = await Vn_recordlocksService.create(record as unknown as LockCreate);
  return res.success ? res.data.vn_recordlockid : null;
}

/**
 * Atomically acquire the lock for a phone record. Returns `{ acquired: true,
 * lockId }` on success, or `{ acquired: false, lockedByName }` when another user
 * holds an active (non-expired) lock.
 */
export async function acquireRecordLock(input: AcquireLockInput): Promise<AcquireLockResult> {
  const lockId = await tryCreateLock(input);
  if (lockId) return { acquired: true, lockId };

  const existing = await findLockByResource(input.resourceId);
  if (!existing) {
    const retryId = await tryCreateLock(input);
    return retryId ? { acquired: true, lockId: retryId } : { acquired: false };
  }

  const lockedOnMs = existing.vn_lockedon ? Date.parse(existing.vn_lockedon) : 0;
  const isStale = !lockedOnMs || Date.now() - lockedOnMs > LOCK_EXPIRY_MS;
  const isOwn = existing.vn_lockedby === input.userId;

  if (isStale || isOwn) {
    try {
      await Vn_recordlocksService.delete(existing.vn_recordlockid);
    } catch {
      /* already gone — fall through to the retry */
    }
    const retryId = await tryCreateLock(input);
    if (retryId) return { acquired: true, lockId: retryId };
    const after = await findLockByResource(input.resourceId);
    return { acquired: false, lockedByName: after?.vn_lockedbyname || undefined };
  }

  return { acquired: false, lockedByName: existing.vn_lockedbyname || undefined };
}

/** Best-effort release. Stale locks expire after LOCK_EXPIRY_MS regardless. */
export async function releaseRecordLock(lockId: string): Promise<void> {
  try {
    await Vn_recordlocksService.delete(lockId);
  } catch {
    /* best-effort; expiry is the safety net */
  }
}
