import { useMemo, useSyncExternalStore } from 'react';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { IOperationResult } from '@microsoft/power-apps/data';
import type { IGetAllOptions } from '../generated/models/CommonModels';
import { SEARCH_MIN_CHARS } from '../lib/utils';

// ─────────────────────────────────────────────────────────────────────────────
// Loading Progress Tracking (no caching, just real-time feedback)
// ─────────────────────────────────────────────────────────────────────────────
interface LoadingProgress {
  stage: 'idle' | 'reference' | 'phones' | 'mapping' | 'done';
  recordsLoaded: number;
  message: string;
}

let loadingProgress: LoadingProgress = { stage: 'idle', recordsLoaded: 0, message: '' };
const progressListeners = new Set<() => void>();

function setProgress(progress: Partial<LoadingProgress>) {
  loadingProgress = { ...loadingProgress, ...progress };
  progressListeners.forEach((l) => l());
}

function getProgressSnapshot() {
  return loadingProgress;
}

function subscribeProgress(callback: () => void) {
  progressListeners.add(callback);
  return () => progressListeners.delete(callback);
}

/** Hook to subscribe to loading progress updates */
export function useLoadingProgress() {
  return useSyncExternalStore(subscribeProgress, getProgressSnapshot, getProgressSnapshot);
}

import {
  AadusersService,
  Office365UsersService,
  Vn_phonenumbersesService,
  Vn_telephonylocationsesService,
  Vn_telephonycountrycodesesService,
  Vn_teamscallingpoliciesesService,
  Vn_tenantdialplansesService,
  Vn_voiceroutingpoliciesesService,
  Vn_telephonyauditassignmentsesService,
  Vn_recordlocksService,
  Vn_inventoryoperationsesService,
  Vn_inventoryoperationitemsesService,
} from '../generated';

import type { Vn_telephonyauditassignmentsesBase } from '../generated/models/Vn_telephonyauditassignmentsesModel';
import type { Vn_phonenumbersesBase } from '../generated/models/Vn_phonenumbersesModel';
import type { Vn_recordlocksBase, Vn_recordlocks } from '../generated/models/Vn_recordlocksModel';

import {
  mapSearchUser,
  mapCountryAsLocation,
  buildLocationInfoMap,
  mapPhone,
  mapPhoneLookupDetails,
  mapCallingPolicy,
  mapDialPlan,
  mapVoiceRoutingPolicy,
  mapAssignment,
} from './mappers';
import type { LocationInfo, PhonePolicyMaps } from './mappers';
import { LruCache } from '../lib/lru-cache';
import { isPhoneAssigned, linkExtensions } from './models';
import type {
  PhoneNumberUpdate,
  TelephonyAssignmentExtension,
  TelephonyAssignmentExtensionCreate,
  TeamsCallingPolicies,
  TeamsTenantDialPlans,
  TeamsOnlineVoiceRoutingPolicies,
  TeamsPhoneNumberAssignments,
  UserRef,
} from './models';

const QUERY_KEYS = {
  phones: ['phonenumbers'] as const,
  locations: ['locations'] as const,
  telephonyLocations: ['telephony-locations'] as const,
  callingPolicies: ['callingpolicies'] as const,
  dialPlans: ['dialplans'] as const,
  voicePolicies: ['voiceroutingpolicies'] as const,
  assignments: ['assignments'] as const,
  inventoryOperations: ['inventory-operations'] as const,
};

const VOLATILE_STALE_TIME = 30 * 1000; // 30 seconds
const REFERENCE_STALE_TIME = 30 * 60 * 1000; // 30 minutes
/**
 * The 50k+ phone inventory only changes when the backend flow completes an
 * assignment, so it is not re-downloaded on navigation. Explicit Refresh and
 * the targeted `phone-lookup-details` invalidation below keep it current.
 */
const PHONE_STALE_TIME = 10 * 60 * 1000; // 10 minutes

/**
 * Column projections (`$select`) for each list query. Restricting the columns
 * keeps the query lean — only the fields the mappers actually read are pulled
 * from Dataverse. The virtual `*name` columns are deliberately omitted (they
 * are not `$select`-able).
 *
 * `PHONE_SELECT` (the 50k+ row query) intentionally selects **no lookup
 * columns at all**. The location is instead resolved by fetching phones
 * bucketed per location via `$filter` (the location is then already known,
 * per bucket, without selecting `_vn_locationid_value`); the assigned user and
 * the three policy lookups are fetched on demand, only for currently visible
 * rows, via `PHONE_DETAIL_SELECT` / `usePhoneNumberDetails`. This avoids ever
 * loading a lookup column across the full dataset.
 */
const PHONE_SELECT = ['vn_telephonenumber', 'vn_numberrangetag', 'vn_assignmentstatus'];
/** On-demand columns for a single visible phone row — see `usePhoneNumberDetails`. */
const PHONE_DETAIL_SELECT = [
  '_vn_assigneduser_value',
  '_vn_voiceroutingpolicy_value',
  '_vn_tenantdialplan_value',
  '_vn_teamscallingpolicy_value',
];
const LOCATION_SELECT = [
  'vn_telephonylocationsid',
  '_vn_isocountrycode_value',
  'vn_city',
  'vn_isosubdivision',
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

/**
 * Optimized pagination settings for large datasets.
 * - PAGE_SIZE: Max records per request (Dataverse max is 5000)
 * - CONCURRENT_REQUESTS: Number of parallel page fetches
 */
const PAGE_SIZE = 5000;
const CONCURRENT_REQUESTS = 8;

interface GetAllPagedOptions {
  onProgress?: (count: number) => void;
  /** React Query's abort signal — stops paging when a refetch is cancelled. */
  signal?: AbortSignal;
}

/**
 * Retrieve every record using optimized parallel pagination.
 * For large datasets (50k+ records), this is ~4x faster than sequential fetching.
 */
async function getAllPaged<T>(
  getAll: GetAll<T>,
  options?: IGetAllOptions,
  pagedOptions?: GetAllPagedOptions
): Promise<T[]> {
  const signal = pagedOptions?.signal;
  signal?.throwIfAborted();

  // First request to get initial data and check if we need pagination
  const firstRes = await getAll({ ...options, maxPageSize: PAGE_SIZE });
  if (!firstRes.success) {
    throw firstRes.error ?? new Error('Dataverse request failed');
  }

  const out: T[] = firstRes.data?.length ? [...firstRes.data] : [];
  pagedOptions?.onProgress?.(out.length);
  
  // If no skip token, we got all data in one request
  if (!firstRes.skipToken) {
    return out;
  }

  // Parallel fetch remaining pages using a sliding window
  const pendingTokens: string[] = [firstRes.skipToken];
  
  while (pendingTokens.length > 0) {
    signal?.throwIfAborted();

    // Take up to CONCURRENT_REQUESTS tokens to process in parallel
    const batch = pendingTokens.splice(0, CONCURRENT_REQUESTS);
    
    const results = await Promise.all(
      batch.map((token) => getAll({ ...options, maxPageSize: PAGE_SIZE, skipToken: token }))
    );
    
    for (const res of results) {
      if (!res.success) {
        throw res.error ?? new Error('Dataverse request failed');
      }
      if (res.data?.length) {
        out.push(...res.data);
        pagedOptions?.onProgress?.(out.length);
      }
      // Queue up any continuation tokens for the next batch
      if (res.skipToken) {
        pendingTokens.push(res.skipToken);
      }
    }
  }
  
  return out;
}

function unwrap<T>(res: IOperationResult<T>): T {
  if (!res.success) {
    throw res.error ?? new Error('Dataverse request failed');
  }
  return res.data;
}

// Shared queryFns for the small policy reference lists, so the phone-number
// query can reuse (or warm) the same React Query cache the dropdown hooks use
// instead of issuing a second network call.
async function fetchCallingPolicies(): Promise<TeamsCallingPolicies[]> {
  return (await getAllPaged(Vn_teamscallingpoliciesesService.getAll, { select: CALLING_POLICY_SELECT })).map(mapCallingPolicy);
}
async function fetchDialPlans(): Promise<TeamsTenantDialPlans[]> {
  return (await getAllPaged(Vn_tenantdialplansesService.getAll, { select: DIAL_PLAN_SELECT })).map(mapDialPlan);
}
async function fetchVoiceRoutingPolicies(): Promise<TeamsOnlineVoiceRoutingPolicies[]> {
  return (await getAllPaged(Vn_voiceroutingpoliciesesService.getAll, { select: VOICE_POLICY_SELECT })).map(mapVoiceRoutingPolicy);
}

const USER_SEARCH_MIN_CHARS = SEARCH_MIN_CHARS;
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

/** A user profile resolved on demand from the `aadusers` table. */
export interface ResolvedUserProfile {
  displayname: string | null;
  mail: string | null;
  userprincipalname: string | null;
  accountenabled: boolean | null;
  /** `<img>`-ready data URI, or null when the user has no photo. */
  photourl: string | null;
}

const USER_PROFILE_SELECT = ['aaduserid', 'displayname', 'mail', 'userprincipalname', 'accountenabled'];

/** Ids per request. 25 measured fine; 50 is rejected with a 400. */
const PROFILE_CHUNK_SIZE = 25;
/** Photos are one connector call each, so a page's worth is fetched in parallel. */
const PHOTO_CONCURRENCY = 12;
/** A slow photo must not hold up the row; initials are shown instead. */
const PHOTO_TIMEOUT_MS = 2500;

/**
 * Fetch one user's photo as a data URI. Resolves to null (initials) rather
 * than rejecting, including when the connector is slow to answer.
 */
async function fetchUserPhoto(id: string): Promise<string | null> {
  try {
    const result = await Promise.race([
      Office365UsersService.UserPhoto_V2(id),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), PHOTO_TIMEOUT_MS)),
    ]);
    if (!result || !result.success || !result.data) return null;
    const photo = result.data;
    return photo.startsWith('data:') ? photo : `data:image/jpeg;base64,${photo}`;
  } catch {
    return null;
  }
}

/**
 * Directory details, kept in memory and mirrored to localStorage so they
 * survive a reload. The win comes from repetition: an estate with far more
 * numbers than people resolves almost everything from cache after normal use.
 *
 * Deliberately bounded rather than unbounded, because a large tenant can have
 * more directory users than a browser can reasonably hold. Least-recently-used
 * entries are evicted past `MAX_CACHED_PROFILES`, so both the heap and the
 * stored blob have a hard ceiling regardless of tenant size.
 *
 * Photos are never persisted: ~8 KB each, and they never block a row.
 */
const PROFILE_CACHE_KEY = 'tm.userProfiles.v1';
const PROFILE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** A cached profile is ~250 bytes, so this caps the store at roughly 250 KB. */
const MAX_CACHED_PROFILES = 1000;
/** Coalesces the write so opening several ranges does not re-serialise repeatedly. */
const PERSIST_DEBOUNCE_MS = 1000;
type PersistedProfile = Omit<ResolvedUserProfile, 'photourl'> & { t: number };

/** Map iteration order is the LRU order: oldest first, most recent last. */
/** Ids whose photo has been attempted this session; photos are never persisted. */
const photoAttempted = new Set<string>();
const profileCache = new LruCache<ResolvedUserProfile>(MAX_CACHED_PROFILES, (id) =>
  photoAttempted.delete(id)
);

(function hydrateProfileCache() {
  try {
    const raw = window.localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, PersistedProfile>;
    const now = Date.now();
    const fresh = Object.entries(parsed)
      .filter(([, p]) => p && typeof p.t === 'number' && now - p.t <= PROFILE_CACHE_TTL_MS)
      .sort((a, b) => a[1].t - b[1].t)
      .slice(-MAX_CACHED_PROFILES);
    for (const [id, p] of fresh) {
      profileCache.set(
        id,
        {
          displayname: p.displayname,
          mail: p.mail,
          userprincipalname: p.userprincipalname,
          accountenabled: p.accountenabled,
          photourl: null,
        },
        p.t
      );
    }
  } catch {
    // Unavailable or corrupt storage just means a cold cache.
  }
})();

let persistTimer: ReturnType<typeof setTimeout> | null = null;
/** Lowered if the browser rejects the write, so we stop fighting the quota. */
let persistLimit = MAX_CACHED_PROFILES;

function writeProfileCache(): void {
  const out: Record<string, PersistedProfile> = {};
  for (const [id, entry] of profileCache.entries(persistLimit)) {
    out[id] = {
      displayname: entry.value.displayname,
      mail: entry.value.mail,
      userprincipalname: entry.value.userprincipalname,
      accountenabled: entry.value.accountenabled,
      // Keep the original stamp so the TTL actually expires entries.
      t: entry.storedAt,
    };
  }
  try {
    window.localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(out));
  } catch {
    // Quota or private mode. Halve what we try to keep and make one more
    // attempt; the in-memory cache still works either way.
    persistLimit = Math.floor(persistLimit / 2);
    if (persistLimit < 50) {
      persistLimit = 0;
      try {
        window.localStorage.removeItem(PROFILE_CACHE_KEY);
      } catch {
        // Nothing further to do.
      }
      return;
    }
    writeProfileCache();
  }
}

function persistProfileCache() {
  if (persistLimit === 0 || persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    writeProfileCache();
  }, PERSIST_DEBOUNCE_MS);
}

/** Bumped on every successful fetch so the returned Map is re-materialised. */
let resolvedProfileVersion = 0;

/**
 * Resolve profiles for a bounded set of Entra object ids on demand (e.g. the
 * users currently assigned to visible phone numbers, or the visible page of
 * history rows). Each id is cached, so paging/re-rendering reuses prior
 * lookups instead of re-pulling the entire directory.
 *
 * Read from the `aadusers` table in one OR'd query per chunk, not one Office
 * 365 connector call per user: 6 users measured 7,207 ms one-by-one against
 * this org versus 569 ms batched. Resource accounts (meeting rooms, workspaces)
 * were the worst offenders and could leave a row unresolved for 30 s or more.
 *
 * The returned Map identity only changes when a query result changes, so
 * callers can safely use it as a `useMemo` dependency.
 */
export function useUserProfiles(ids: (string | undefined)[]): Map<string, ResolvedUserProfile> {
  const idsKey = ids.filter(Boolean).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const uniqueIds = useMemo(() => Array.from(new Set(ids.filter((id): id is string => !!id))), [idsKey]);

  const { data: cacheVersion } = useQuery({
    queryKey: ['user-profiles-batch', idsKey],
    enabled: uniqueIds.length > 0,
    staleTime: REFERENCE_STALE_TIME,
    queryFn: async ({ signal }) => {
      // Tracked separately: a profile can be a persisted-cache hit while its
      // photo still needs fetching, since photos are never persisted.
      const pendingProfiles = uniqueIds.filter((id) => !profileCache.has(id));
      const pendingPhotos = uniqueIds.filter((id) => !photoAttempted.has(id));
      // Cache hits are in active use, so keep them off the eviction end.
      uniqueIds.forEach((id) => profileCache.touch(id));
      if (pendingProfiles.length > 0 || pendingPhotos.length > 0) {
        const chunks: string[][] = [];
        for (let i = 0; i < pendingProfiles.length; i += PROFILE_CHUNK_SIZE) {
          chunks.push(pendingProfiles.slice(i, i + PROFILE_CHUNK_SIZE));
        }
        const [pages, photos] = await Promise.all([
          Promise.all(
            chunks.map((chunk) =>
              getAllPaged(
                AadusersService.getAll,
                {
                  select: USER_PROFILE_SELECT,
                  filter: chunk.map((id) => `aaduserid eq ${id}`).join(' or '),
                },
                { signal }
              )
            )
          ),
          (async () => {
            const byId = new Map<string, string | null>();
            for (let i = 0; i < pendingPhotos.length; i += PHOTO_CONCURRENCY) {
              const slice = pendingPhotos.slice(i, i + PHOTO_CONCURRENCY);
              const resolved = await Promise.all(slice.map((id) => fetchUserPhoto(id)));
              slice.forEach((id, n) => byId.set(id, resolved[n]));
            }
            pendingPhotos.forEach((id) => photoAttempted.add(id));
            return byId;
          })(),
        ]);
        pages.flat().forEach((u) => {
          if (!u.aaduserid) return;
          profileCache.set(u.aaduserid, {
            displayname: u.displayname ?? null,
            mail: u.mail ?? null,
            userprincipalname: u.userprincipalname ?? null,
            accountenabled: u.accountenabled ?? null,
            photourl: photos.get(u.aaduserid) ?? null,
          });
        });
        // Ids the directory did not return still count as settled, so a row
        // never sits on a loading state waiting for a user that cannot resolve.
        pendingProfiles.forEach((id) => {
          if (profileCache.has(id)) return;
          profileCache.set(id, {
            displayname: null,
            mail: null,
            userprincipalname: null,
            accountenabled: null,
            photourl: photos.get(id) ?? null,
          });
        });
        // A photo may arrive for a profile that was a persisted-cache hit.
        photos.forEach((url, id) => {
          const existing = profileCache.get(id);
          if (existing && url && existing.photourl !== url) {
            profileCache.set(id, { ...existing, photourl: url }, profileCache.storedAt(id));
          }
        });
        if (pendingProfiles.length > 0) persistProfileCache();
      }
      resolvedProfileVersion += 1;
      return resolvedProfileVersion;
    },
  });

  // `cacheVersion` is never read — it re-materialises the map after a fetch.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => profileCache.toMap(), [cacheVersion]);
}

/**
 * Convenience wrapper around {@link useUserProfiles} that returns just the
 * resolved display names, for callers that only need to fill in blank names.
 */
export function useUserNames(ids: (string | undefined)[]): Map<string, string> {
  const profiles = useUserProfiles(ids);
  return useMemo(() => {
    const map = new Map<string, string>();
    profiles.forEach((profile, id) => {
      if (profile.displayname) map.set(id, profile.displayname);
    });
    return map;
  }, [profiles]);
}

const USAGE_LOCATION_STALE_TIME = 10 * 60 * 1000;

/**
 * The Entra "Usage location" (a two-letter country code, as set under Licenses and apps in the
 * Microsoft 365 admin center) of one user. Fetched only for the user a dialog is showing, because
 * the `aadusers` table does not carry it. `null` means it is not set; an error leaves the dialog usable.
 */
export function useUserUsageLocation(userId: string | undefined) {
  return useQuery({
    queryKey: ['user-usage-location', userId],
    enabled: !!userId,
    staleTime: USAGE_LOCATION_STALE_TIME,
    retry: false,
    queryFn: async (): Promise<string | null> => {
      const res = await Office365UsersService.UserProfile_V2(userId as string, 'usageLocation');
      if (!res.success) throw new Error('Usage location could not be read.');
      const code = (res.data as { usageLocation?: string | null } | undefined)?.usageLocation;
      return code?.trim().toUpperCase() || null;
    },
  });
}

/**
 * Phone ids currently assigned to any of the given Entra users.
 *
 * The assigned-user lookup is never `$select`ed across the whole table (it caps
 * Dataverse pages at 250 rows and costs ~10x per page), but *filtering* on it is
 * indexed and cheap. One OR'd query keeps "find by user" exact at any estate
 * size instead of only matching names that happen to be cached.
 */
export function usePhoneIdsByAssignedUsers(userIds: string[]): Set<string> {
  const idsKey = userIds.join('|');
  const { data } = useQuery({
    queryKey: ['phones-by-assigned-user', idsKey],
    enabled: userIds.length > 0,
    staleTime: VOLATILE_STALE_TIME,
    queryFn: async ({ signal }) => {
      const filter = userIds.map((id) => `_vn_assigneduser_value eq ${id}`).join(' or ');
      const rows = await getAllPaged(
        Vn_phonenumbersesService.getAll,
        { select: ['vn_telephonenumber'], filter },
        { signal }
      );
      return rows.map((r) => r.vn_phonenumbersid);
    },
  });

  return useMemo(() => new Set(data ?? []), [data]);
}

/**
 * Which of the given Entra users already hold a number. The inventory never loads every holder, so this asks
 * the server about just the people a search returned (one OR'd, indexed filter). `isPending` is true until
 * the answer is in, so a caller can hold the list back rather than briefly show someone who holds a number.
 */
export function useUserIdsHoldingNumbers(userIds: string[]): { ids: Set<string>; isPending: boolean } {
  const idsKey = [...userIds].sort().join('|');
  const { data, isPending, isError } = useQuery({
    queryKey: ['users-holding-numbers', idsKey],
    enabled: userIds.length > 0,
    staleTime: VOLATILE_STALE_TIME,
    queryFn: async ({ signal }) => {
      const filter = userIds.map((id) => `_vn_assigneduser_value eq ${id}`).join(' or ');
      const rows = await getAllPaged(
        Vn_phonenumbersesService.getAll,
        { select: ['vn_telephonenumber', '_vn_assigneduser_value'], filter },
        { signal }
      );
      return rows.map((r) => r._vn_assigneduser_value).filter((id): id is string => !!id);
    },
  });

  const ids = useMemo(() => new Set((data ?? []).map((id) => id.toLowerCase())), [data]);
  return { ids, isPending: userIds.length > 0 && isPending && !isError };
}

export function useTeamsApprovedLocationsList() {
  return useQuery({
    queryKey: QUERY_KEYS.locations,
    queryFn: async () =>
      (await getAllPaged(Vn_telephonycountrycodesesService.getAll, { select: COUNTRY_SELECT })).map(mapCountryAsLocation),
    staleTime: REFERENCE_STALE_TIME,
  });
}

/**
 * The office locations themselves (tens to hundreds of rows), resolved to
 * `{ isocountrycode, locationname }`. Lets the location filter be built without
 * downloading the phone inventory.
 */
export function useTelephonyLocationsList() {
  return useQuery({
    queryKey: QUERY_KEYS.telephonyLocations,
    queryFn: async (): Promise<LocationInfo[]> => {
      const [locations, countryCodes] = await Promise.all([
        getAllPaged(Vn_telephonylocationsesService.getAll, { select: LOCATION_SELECT }),
        getAllPaged(Vn_telephonycountrycodesesService.getAll, { select: COUNTRY_SELECT }),
      ]);
      return Array.from(buildLocationInfoMap(locations, countryCodes).values());
    },
    staleTime: REFERENCE_STALE_TIME,
  });
}

async function fetchPhoneInventory(signal: AbortSignal): Promise<TeamsPhoneNumberAssignments[]> {
  setProgress({ stage: 'reference', recordsLoaded: 0, message: 'Loading reference data...' });

  // Fetch locations/countries first (small datasets) so each phone bucket
  // below already knows its location/country without ever selecting the
  // phone's own location lookup.
  const [locations, countryCodes] = await Promise.all([
    getAllPaged(Vn_telephonylocationsesService.getAll, { select: LOCATION_SELECT }, { signal }),
    getAllPaged(Vn_telephonycountrycodesesService.getAll, { select: COUNTRY_SELECT }, { signal }),
  ]);
  const locationInfoById = buildLocationInfoMap(locations, countryCodes);

  setProgress({ stage: 'phones', recordsLoaded: 0, message: 'Loading phone records...' });

  // Fetch phones bucketed per location via $filter (never $select) on the
  // location lookup, plus one bucket for phones with no location set, so
  // the 50k+ row query never selects a lookup column at all.
  const buckets: { filter: string; info: LocationInfo | null }[] = [
    ...locations
      .filter((loc) => !!loc.vn_telephonylocationsid)
      .map((loc) => ({
        filter: `_vn_locationid_value eq ${loc.vn_telephonylocationsid}`,
        info: locationInfoById.get(loc.vn_telephonylocationsid!) ?? null,
      })),
    { filter: '_vn_locationid_value eq null', info: null },
  ];

  const mapped: TeamsPhoneNumberAssignments[] = [];
  let totalLoaded = 0;
  const pending = [...buckets];

  while (pending.length > 0) {
    signal.throwIfAborted();

    const batch = pending.splice(0, CONCURRENT_REQUESTS);
    const results = await Promise.all(
      batch.map((bucket) =>
        getAllPaged(
          Vn_phonenumbersesService.getAll,
          { select: PHONE_SELECT, filter: bucket.filter },
          { signal }
        )
      )
    );

    results.forEach((phones, i) => {
      const bucketInfo = batch[i].info;
      mapped.push(...phones.map((p) => mapPhone(p, bucketInfo)));
    });

    totalLoaded += results.reduce((sum, phones) => sum + phones.length, 0);
    setProgress({
      recordsLoaded: totalLoaded,
      message: `Loading phone records... ${totalLoaded.toLocaleString()} loaded`,
    });
  }

  setProgress({ stage: 'done', message: '' });

  linkExtensions(mapped);
  return mapped;
}

export function useTeamsPhoneNumberAssignmentsList() {
  return useQuery({
    queryKey: QUERY_KEYS.phones,
    queryFn: ({ signal }) => fetchPhoneInventory(signal),
    staleTime: PHONE_STALE_TIME,
    // Navigating back to a page must not re-download the whole inventory; the
    // Refresh buttons and targeted invalidations are the refresh path.
    refetchOnMount: false,
    placeholderData: keepPreviousData,
  });
}

/**
 * The phone inventory as already cached by another page. This never starts the
 * 50k download on its own — call `refetch()` to load it on demand.
 */
export function useCachedPhoneNumberList() {
  return useQuery({
    queryKey: QUERY_KEYS.phones,
    queryFn: ({ signal }) => fetchPhoneInventory(signal),
    staleTime: PHONE_STALE_TIME,
    enabled: false,
  });
}

/** The on-demand lookup columns resolved for a single visible phone row. */
export type PhoneLookupDetails = Pick<TeamsPhoneNumberAssignments, 'assigneduser' | 'policies'>;

/** Ids per filtered request; keeps the OR'd filter URL a sane length. */
const DETAIL_CHUNK_SIZE = 50;

/**
 * Lookups resolved so far this session. Only on-screen rows are ever fetched,
 * but a row scrolling out of view must not blank the name it was showing, so
 * resolved values are retained here rather than dropped with the subscription.
 */
const resolvedDetailCache = new Map<string, PhoneLookupDetails>();
/** Bumped on every successful fetch so the returned Map is re-materialised. */
let resolvedDetailVersion = 0;

/**
 * Resolve the assigned-user id and the three policy lookups for the rows
 * currently on screen.
 *
 * These columns are fetched in one OR'd query per chunk rather than a point
 * read per id: 25 sequential point reads measured 27.1 s against this org,
 * the equivalent single filtered query 1.9 s.
 */
export function usePhoneNumberDetails(ids: string[]): Map<string, PhoneLookupDetails> {
  const idsKey = ids.join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const uniqueIds = useMemo(() => Array.from(new Set(ids)), [idsKey]);
  const { data: callingPolicies } = useTeamsCallingPoliciesList();
  const { data: dialPlans } = useTeamsTenantDialPlansList();
  const { data: voicePolicies } = useTeamsOnlineVoiceRoutingPoliciesList();

  const policyMaps: PhonePolicyMaps = useMemo(
    () => ({
      voiceRoutingById: new Map((voicePolicies ?? []).map((v) => [v.id, v.identity])),
      tenantDialPlanById: new Map((dialPlans ?? []).map((d) => [d.id, d.identity])),
      callingPolicyById: new Map((callingPolicies ?? []).map((c) => [c.id, c.identity])),
    }),
    [callingPolicies, dialPlans, voicePolicies]
  );

  const { data: cacheVersion } = useQuery({
    queryKey: ['phone-lookup-details', idsKey],
    enabled: uniqueIds.length > 0,
    staleTime: VOLATILE_STALE_TIME,
    queryFn: async ({ signal }) => {
      const chunks: string[][] = [];
      for (let i = 0; i < uniqueIds.length; i += DETAIL_CHUNK_SIZE) {
        chunks.push(uniqueIds.slice(i, i + DETAIL_CHUNK_SIZE));
      }
      const pages = await Promise.all(
        chunks.map((chunk) =>
          getAllPaged(
            Vn_phonenumbersesService.getAll,
            {
              select: PHONE_DETAIL_SELECT,
              filter: chunk.map((id) => `vn_phonenumbersid eq ${id}`).join(' or '),
            },
            { signal }
          )
        )
      );
      const rows = pages.flat();
      rows.forEach((row) => {
        if (row.vn_phonenumbersid) {
          resolvedDetailCache.set(row.vn_phonenumbersid, mapPhoneLookupDetails(row, policyMaps));
        }
      });
      resolvedDetailVersion += 1;
      return resolvedDetailVersion;
    },
  });

  // `cacheVersion` is never read — it is the trigger that re-materialises the
  // map after a fetch has added entries to the module-level cache.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => new Map(resolvedDetailCache), [cacheVersion]);
}

/** Policies are irrelevant when only the assigned-user lookup is wanted. */
const NO_POLICY_MAPS: PhonePolicyMaps = {
  voiceRoutingById: new Map(),
  tenantDialPlanById: new Map(),
  callingPolicyById: new Map(),
};

/**
 * The current holder of each given phone id, read from the phone record itself.
 * Bulk upload validates against this rather than the audit table, which can
 * still hold rows written by earlier versions of the app.
 */
export async function fetchAssignedUsers(ids: string[]): Promise<Map<string, UserRef | null>> {
  const uniqueIds = Array.from(new Set(ids)).filter(Boolean);
  const result = new Map<string, UserRef | null>();
  if (!uniqueIds.length) return result;

  const chunks: string[][] = [];
  for (let i = 0; i < uniqueIds.length; i += DETAIL_CHUNK_SIZE) {
    chunks.push(uniqueIds.slice(i, i + DETAIL_CHUNK_SIZE));
  }
  const pages = await Promise.all(
    chunks.map((chunk) =>
      getAllPaged(Vn_phonenumbersesService.getAll, {
        select: PHONE_DETAIL_SELECT,
        filter: chunk.map((id) => `vn_phonenumbersid eq ${id}`).join(' or '),
      })
    )
  );
  pages.flat().forEach((row) => {
    if (!row.vn_phonenumbersid) return;
    result.set(row.vn_phonenumbersid, mapPhoneLookupDetails(row, NO_POLICY_MAPS).assigneduser ?? null);
  });
  return result;
}

/**
 * Pre-computed phone statistics that don't change with location filter.
 * These stats are computed once during data loading and cached by React Query.
 */export interface PhoneStatsBase {
  totalCount: number;
  assignedCount: number;
  unassignedCount: number;
  countriesCount: number;
  locationsCount: number;
  /** Map of country code -> { assigned, unassigned, total } for fast chart rendering */
  byCountry: Map<string, { assigned: number; unassigned: number; total: number }>;
  /** Map of location name -> { assigned, unassigned, total } for fast chart rendering */
  byLocation: Map<string, { assigned: number; unassigned: number; total: number }>;
  /** Map of country code -> Set of phone IDs for fast filtering */
  phoneIdsByCountry: Map<string, Set<string>>;
}

/**
 * Single-pass aggregation over the whole inventory, used by the dashboard.
 */
function computePhoneStats(phones: TeamsPhoneNumberAssignments[]): PhoneStatsBase {
  const byCountry = new Map<string, { assigned: number; unassigned: number; total: number }>();
  const byLocation = new Map<string, { assigned: number; unassigned: number; total: number }>();
  const phoneIdsByCountry = new Map<string, Set<string>>();
  const countries = new Set<string>();
  const locations = new Set<string>();
  let assignedCount = 0;
  let unassignedCount = 0;
  let counted = 0;

  for (const phone of phones) {
    // A base number that has extensions is only a parent; its extensions are the numbers.
    if (phone.hasExtensions) continue;
    counted++;
    const code = phone.isocountrycode?.toUpperCase()?.trim() || 'UNKNOWN';
    const locationName = phone.locationname || code;
    const isAssigned = isPhoneAssigned(phone);

    countries.add(code);
    locations.add(locationName);

    if (isAssigned) {
      assignedCount++;
    } else {
      unassignedCount++;
    }

    // Aggregate by country
    const countryStats = byCountry.get(code) ?? { assigned: 0, unassigned: 0, total: 0 };
    countryStats.total++;
    if (isAssigned) countryStats.assigned++;
    else countryStats.unassigned++;
    byCountry.set(code, countryStats);

    // Aggregate by location
    const locationStats = byLocation.get(locationName) ?? { assigned: 0, unassigned: 0, total: 0 };
    locationStats.total++;
    if (isAssigned) locationStats.assigned++;
    else locationStats.unassigned++;
    byLocation.set(locationName, locationStats);

    // Index phone IDs by country for fast filtering
    const countryPhones = phoneIdsByCountry.get(code) ?? new Set<string>();
    countryPhones.add(phone.id);
    phoneIdsByCountry.set(code, countryPhones);
  }

  return {
    totalCount: counted,
    assignedCount,
    unassignedCount,
    countriesCount: countries.size,
    locationsCount: locations.size,
    byCountry,
    byLocation,
    phoneIdsByCountry,
  };
}

/**
 * Pre-computed phone number statistics.
 *
 * This is derived state, not a separate resource: it is memoised off the phone
 * list so it can never lag behind the data it summarises.
 */
export function usePhoneNumberStats() {
  const { data: phones, isLoading } = useTeamsPhoneNumberAssignmentsList();

  const data = useMemo(() => (phones?.length ? computePhoneStats(phones) : undefined), [phones]);

  return { data, isLoading };
}

export function useTeamsCallingPoliciesList() {
  return useQuery({
    queryKey: QUERY_KEYS.callingPolicies,
    queryFn: fetchCallingPolicies,
    staleTime: REFERENCE_STALE_TIME,
  });
}

export function useTeamsTenantDialPlansList() {
  return useQuery({
    queryKey: QUERY_KEYS.dialPlans,
    queryFn: fetchDialPlans,
    staleTime: REFERENCE_STALE_TIME,
  });
}

export function useTeamsOnlineVoiceRoutingPoliciesList() {
  return useQuery({
    queryKey: QUERY_KEYS.voicePolicies,
    queryFn: fetchVoiceRoutingPolicies,
    staleTime: REFERENCE_STALE_TIME,
  });
}

/** An assignment request is still being worked on until its flow marks it completed or failed. */
const SETTLED_ASSIGNMENT_STATUSES = new Set(['completed', 'failed']);
/** Requests older than this are treated as abandoned, so a stuck row does not keep the page polling. */
const ASSIGNMENT_IN_FLIGHT_WINDOW_MS = 2 * 60 * 60 * 1000;
const ASSIGNMENT_POLL_MS = 15_000;

function inFlightAssignmentPhones(rows: TelephonyAssignmentExtension[] | undefined): Set<string> {
  const numbers = new Set<string>();
  const cutoff = Date.now() - ASSIGNMENT_IN_FLIGHT_WINDOW_MS;
  for (const row of rows ?? []) {
    const status = (row.assignmentstatus ?? '').trim().toLowerCase();
    const number = row.phonenumberassignment?.telephonenumber;
    if (!number || SETTLED_ASSIGNMENT_STATUSES.has(status)) continue;
    if (row.assigneddatetime && new Date(row.assigneddatetime).getTime() < cutoff) continue;
    numbers.add(number);
  }
  return numbers;
}

/**
 * Brings the cached phone inventory up to date for numbers whose request just finished.
 * The inventory is far too large to re-download, so only those rows are read again.
 */
async function refreshSettledPhones(queryClient: ReturnType<typeof useQueryClient>, numbers: string[]) {
  const phones = queryClient.getQueryData<TeamsPhoneNumberAssignments[]>(QUERY_KEYS.phones);
  if (!phones || numbers.length === 0) return;
  const wanted = new Set(numbers);
  const ids = phones.filter((p) => wanted.has(p.telephonenumber)).map((p) => p.id);
  if (ids.length === 0) return;

  const fresh = new Map<string, string | null>();
  const policyMaps: PhonePolicyMaps = {
    voiceRoutingById: new Map((queryClient.getQueryData<TeamsOnlineVoiceRoutingPolicies[]>(QUERY_KEYS.voicePolicies) ?? []).map((v) => [v.id, v.identity])),
    tenantDialPlanById: new Map((queryClient.getQueryData<TeamsTenantDialPlans[]>(QUERY_KEYS.dialPlans) ?? []).map((d) => [d.id, d.identity])),
    callingPolicyById: new Map((queryClient.getQueryData<TeamsCallingPolicies[]>(QUERY_KEYS.callingPolicies) ?? []).map((c) => [c.id, c.identity])),
  };
  for (let i = 0; i < ids.length; i += DETAIL_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + DETAIL_CHUNK_SIZE);
    const rows = await getAllPaged(Vn_phonenumbersesService.getAll, {
      select: ['vn_phonenumbersid', 'vn_assignmentstatus', ...PHONE_DETAIL_SELECT],
      filter: chunk.map((id) => `vn_phonenumbersid eq ${id}`).join(' or '),
    });
    rows.forEach((row) => {
      if (!row.vn_phonenumbersid) return;
      fresh.set(row.vn_phonenumbersid, row.vn_assignmentstatus ?? null);
      // Rows scrolled out of view keep their last lookups for the session, so correct them here.
      resolvedDetailCache.set(row.vn_phonenumbersid, mapPhoneLookupDetails(row, policyMaps));
    });
  }
  resolvedDetailVersion += 1;
  queryClient.setQueryData<TeamsPhoneNumberAssignments[]>(QUERY_KEYS.phones, (current) =>
    current?.map((p) => (fresh.has(p.id) ? { ...p, assignmentstatus: fresh.get(p.id) } : p))
  );
  void queryClient.invalidateQueries({ queryKey: ['phone-lookup-details'] });
}

export function useTelephonyAssignmentExtensionList() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: QUERY_KEYS.assignments,
    queryFn: async () => {
      const before = inFlightAssignmentPhones(queryClient.getQueryData<TelephonyAssignmentExtension[]>(QUERY_KEYS.assignments));
      const rows = (await getAllPaged(Vn_telephonyauditassignmentsesService.getAll, { select: ASSIGNMENT_SELECT })).map(mapAssignment);
      const still = inFlightAssignmentPhones(rows);
      const settled = [...before].filter((number) => !still.has(number));
      if (settled.length > 0) void refreshSettledPhones(queryClient, settled).catch(() => undefined);
      return rows;
    },
    staleTime: VOLATILE_STALE_TIME,
    // The flows finish minutes after the request is raised; keep the screen honest while one is running.
    refetchInterval: (query) => (inFlightAssignmentPhones(query.state.data).size > 0 ? ASSIGNMENT_POLL_MS : false),
  });
}

const INVENTORY_OPERATION_SELECT = [
  'vn_inventoryoperationsid',
  'vn_operationname',
  'vn_operationtype',
  'vn_status',
  'vn_sourcefilename',
  'vn_sourcehash',
  'vn_requestedbyemail',
  'vn_approveremail',
  'vn_approvedbyemail',
  'vn_requestedon',
  'vn_approvedon',
  'vn_expireson',
  'vn_startedon',
  'vn_completedon',
  'vn_totalcount',
  'vn_successcount',
  'vn_failurecount',
  'vn_requestsummary',
  'vn_errordetail',
  'createdon',
  '_createdby_value',
];

const INVENTORY_OPERATION_ITEM_SELECT = [
  'vn_inventoryoperationitemsid',
  'vn_itemname',
  'vn_telephonenumber',
  'vn_rangestart',
  'vn_rangeend',
  'vn_action',
  'vn_result',
  'vn_countryname',
  'vn_countrycode',
  'vn_location',
  'vn_numberrangetag',
  'vn_errordetail',
  'createdon',
];

export function useInventoryOperationsPage(page: number, pageSize: number) {
  // Dataverse does not accept a $skip clause, so the (small) operations list is read in full and paged here.
  return useQuery({
    queryKey: [...QUERY_KEYS.inventoryOperations, 'all'],
    queryFn: async ({ signal }) => {
      const rows = await getAllPaged(
        Vn_inventoryoperationsesService.getAll,
        { select: INVENTORY_OPERATION_SELECT },
        { signal }
      );
      return rows.sort((a, b) => (b.createdon ?? '').localeCompare(a.createdon ?? ''));
    },
    select: (rows) => ({
      records: rows.slice((page - 1) * pageSize, page * pageSize),
      totalCount: rows.length,
    }),
    staleTime: VOLATILE_STALE_TIME,
    // A request waiting on a decision or running in the background changes without the user doing anything.
    refetchInterval: (query) =>
      query.state.data?.some((record) =>
        ['requested', 'validating', 'pendingapproval', 'approved', 'running'].includes(record.vn_status?.toLowerCase() ?? '')
      )
        ? 15_000
        : false,
  });
}

export function useInventoryOperationItemsPage(operationId: string | null, page: number, pageSize: number) {
  return useQuery({
    queryKey: [...QUERY_KEYS.inventoryOperations, operationId, 'items'],
    enabled: Boolean(operationId),
    queryFn: async ({ signal }) => {
      if (!operationId) return [];
      const rows = await getAllPaged(
        Vn_inventoryoperationitemsesService.getAll,
        { select: INVENTORY_OPERATION_ITEM_SELECT, filter: `_vn_inventoryoperation_value eq ${operationId}` },
        { signal }
      );
      return rows.sort(
        (a, b) =>
          (a.vn_telephonenumber ?? '').localeCompare(b.vn_telephonenumber ?? '') ||
          (a.vn_rangestart ?? '').localeCompare(b.vn_rangestart ?? '')
      );
    },
    select: (rows) => ({
      records: rows.slice((page - 1) * pageSize, page * pageSize),
      totalCount: rows.length,
    }),
    staleTime: VOLATILE_STALE_TIME,
  });
}

export interface ImportedRange {
  start: string;
  end: string;
  location: string;
  country: string;
  countryCode: string;
  numberCount: string;
}

const RANGE_SEARCH_LIMIT = 25;

/**
 * The ranges recorded when the directory report was imported, found by site, country or number.
 * Each range carries its own start and end, so choosing one needs no scan of the number inventory.
 */
export function useImportedRangeSearch(term: string) {
  const trimmed = term.trim();
  return useQuery({
    queryKey: [...QUERY_KEYS.inventoryOperations, 'range-search', trimmed],
    enabled: trimmed.length >= SEARCH_MIN_CHARS,
    staleTime: REFERENCE_STALE_TIME,
    queryFn: async ({ signal }): Promise<ImportedRange[]> => {
      const text = trimmed.replace(/'/g, "''");
      const result = await Vn_inventoryoperationitemsesService.getAll({
        select: ['vn_rangestart', 'vn_rangeend', 'vn_location', 'vn_countryname', 'vn_countrycode', 'vn_itemname'],
        filter:
          `vn_action eq 'Import' and (contains(vn_location,'${text}') or contains(vn_countryname,'${text}')` +
          ` or contains(vn_countrycode,'${text}') or contains(vn_rangestart,'${text}') or contains(vn_rangeend,'${text}'))`,
        orderBy: ['vn_countryname asc', 'vn_location asc', 'vn_rangestart asc'],
        top: RANGE_SEARCH_LIMIT * 4,
      });
      if (signal.aborted) return [];
      const seen = new Set<string>();
      const ranges: ImportedRange[] = [];
      for (const row of unwrap(result)) {
        if (!row.vn_rangestart || !row.vn_rangeend) continue;
        const key = `${row.vn_rangestart}|${row.vn_rangeend}`;
        if (seen.has(key)) continue;
        seen.add(key);
        ranges.push({
          start: row.vn_rangestart,
          end: row.vn_rangeend,
          location: row.vn_location ?? '',
          country: row.vn_countryname ?? '',
          countryCode: row.vn_countrycode ?? '',
          numberCount: /\((\d[\d,]*) numbers\)/.exec(row.vn_itemname ?? '')?.[1] ?? '',
        });
        if (ranges.length >= RANGE_SEARCH_LIMIT) break;
      }
      return ranges;
    },
  });
}

/**
 * Asks for numbers to be removed. This only records the request: the approver is chosen by the
 * backend flow from its own configuration, and nothing is released or deleted until that
 * person approves.
 */
export function useCreateOffboardingRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { spec: string; summary: string; requestedBy?: string }) => {
      const now = new Date().toISOString();
      const created = unwrap(
        await Vn_inventoryoperationsesService.create({
          statecode: 0,
          vn_operationname: input.summary.slice(0, 200),
          vn_operationtype: 'Offboarding',
          vn_status: 'Requested',
          vn_requestedbyemail: input.requestedBy ?? '',
          vn_requestedon: now,
          vn_requestsummary: input.spec,
        })
      );
      return created;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QUERY_KEYS.inventoryOperations }),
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
    // Only this row's on-demand lookups changed; the inventory list holds no
    // lookup columns, so there is nothing to re-download.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['phone-lookup-details'] }),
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
    // Creating an audit row does not change the phone row — the backend flow
    // does that later — so the 50k inventory is deliberately left alone. The
    // audit list is only marked stale; callers decide when to reload it, so a
    // bulk upload reloads once instead of once per row.
    onSuccess: (_created, input) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.assignments, refetchType: 'none' });
      if (input.phonenumberassignment.id) {
        queryClient.invalidateQueries({ queryKey: ['phone-lookup-details'] });
      }
    },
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
