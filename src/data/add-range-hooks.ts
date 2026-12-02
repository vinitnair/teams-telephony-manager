import { useMemo } from 'react';
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Vn_inventoryoperationsesService,
  Vn_phonenumbersesService,
  Vn_telephonycountrycodesesService,
  Vn_telephonylocationsesService,
} from '../generated';
import { resolveRanges, type CountryOption, type RangeInput, type SiteOption } from '../lib/add-range';
import { resolveExtensions, type ExtensionRequest, type KnownBase } from '../lib/add-extension';

const OPTIONS_STALE_TIME = 5 * 60 * 1000;
const COUNT_STALE_TIME = 30 * 1000;
/** Dataverse returns at most this many rows per request. */
const COUNT_PAGE = 5000;

export interface AddRangeOptions {
  countries: CountryOption[];
  sites: SiteOption[];
}

/** The countries and sites already in the inventory, for the pickers and for matching typed sites. */
export function useAddRangeOptions() {
  return useQuery({
    queryKey: ['add-range-options'],
    staleTime: OPTIONS_STALE_TIME,
    queryFn: async ({ signal }): Promise<AddRangeOptions> => {
      const [countryRes, locationRes] = await Promise.all([
        Vn_telephonycountrycodesesService.getAll({
          select: ['vn_telephonycountrycodesid', 'vn_isocountrycode', 'vn_countryname'],
          maxPageSize: COUNT_PAGE,
        }),
        Vn_telephonylocationsesService.getAll({
          select: ['vn_telephonylocationsid', 'vn_locationid', 'vn_city', '_vn_isocountrycode_value'],
          maxPageSize: COUNT_PAGE,
        }),
      ]);
      signal.throwIfAborted();
      if (!countryRes.success || !locationRes.success) throw new Error('The countries and sites could not be loaded.');

      const codeById = new Map<string, string>();
      const countries: CountryOption[] = [];
      for (const row of countryRes.data ?? []) {
        if (!row.vn_isocountrycode) continue;
        const code = row.vn_isocountrycode.toUpperCase();
        codeById.set(row.vn_telephonycountrycodesid, code);
        countries.push({ code, name: row.vn_countryname || code });
      }
      countries.sort((a, b) => a.name.localeCompare(b.name));

      const sites: SiteOption[] = [];
      for (const row of locationRes.data ?? []) {
        const code = row._vn_isocountrycode_value ? codeById.get(row._vn_isocountrycode_value) : undefined;
        if (!code || !row.vn_locationid) continue;
        sites.push({ key: row.vn_locationid, name: row.vn_city ?? '', countryCode: code, id: row.vn_telephonylocationsid });
      }
      sites.sort((a, b) => a.name.localeCompare(b.name));
      return { countries, sites };
    },
  });
}

/**
 * Checks typed or uploaded ranges against the countries and sites already in the inventory. Held in
 * the query cache so the previous result stays on screen while the next one is computed.
 */
export function useResolvedRanges(inputs: RangeInput[], options: AddRangeOptions | undefined) {
  return useQuery({
    queryKey: ['add-range-resolve', inputs],
    enabled: !!options,
    staleTime: Infinity,
    gcTime: 60 * 1000,
    placeholderData: keepPreviousData,
    queryFn: () => resolveRanges(inputs, options!.countries, options!.sites),
  });
}

export interface RangeToCount {
  start: string;
  end: string;
}

/**
 * How many numbers of each range are already in the inventory. Those are left exactly as they are
 * when the range is added, so the preview says so before anything is requested.
 */
export function useExistingNumberCounts(ranges: RangeToCount[]): Map<string, number | null> {
  const counts = useQueries({
    queries: ranges.map((range) => ({
      queryKey: ['add-range-existing', range.start, range.end],
      staleTime: COUNT_STALE_TIME,
      retry: false,
      queryFn: async (): Promise<number> => {
        const res = await Vn_phonenumbersesService.getAll({
          select: ['vn_telephonenumber'],
          filter: `vn_telephonenumber ge '${range.start}' and vn_telephonenumber le '${range.end}'`,
          top: COUNT_PAGE,
        });
        if (!res.success) throw new Error('Existing numbers could not be checked.');
        // String comparison also matches longer numbers that merely start the same way.
        return (res.data ?? []).filter((row) => row.vn_telephonenumber.length === range.start.length).length;
      },
    })),
    combine: (results) => results.map((result) => result.data ?? null),
  });

  return useMemo(
    () => new Map(ranges.map((range, index) => [`${range.start}|${range.end}`, counts[index] ?? null])),
    [ranges, counts]
  );
}

/**
 * Records a request to add ranges. The backend flow does the work, so this only writes the request
 * row: nothing needs approval, and the result is kept in the inventory history.
 */
export function useCreateAddRangeRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { spec: string; summary: string; requestedBy?: string }) => {
      const res = await Vn_inventoryoperationsesService.create({
        statecode: 0,
        vn_operationname: input.summary.slice(0, 200),
        vn_operationtype: 'AddRange',
        vn_status: 'Requested',
        vn_requestedbyemail: input.requestedBy ?? '',
        vn_requestedon: new Date().toISOString(),
        vn_requestsummary: input.spec,
      });
      if (!res.success) throw res.error ?? new Error('The request could not be saved.');
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['inventory-operations'] }),
  });
}

/** Base numbers asked per request when looking for the ones already in the inventory. */
const BASE_LOOKUP_CHUNK = 40;
const BASE_LOOKUP_CONCURRENCY = 4;

/** Which of these base numbers are already in the inventory, and where each one sits. */
async function fetchKnownBases(bases: string[], sites: SiteOption[], signal: AbortSignal): Promise<Map<string, KnownBase>> {
  const siteById = new Map(sites.filter((s) => s.id).map((s) => [s.id!, s]));
  const found = new Map<string, KnownBase>();
  const chunks: string[][] = [];
  for (let i = 0; i < bases.length; i += BASE_LOOKUP_CHUNK) chunks.push(bases.slice(i, i + BASE_LOOKUP_CHUNK));
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      signal.throwIfAborted();
      const chunk = chunks[next++];
      const res = await Vn_phonenumbersesService.getAll({
        select: ['vn_telephonenumber', '_vn_locationid_value'],
        filter: chunk.map((base) => `vn_telephonenumber eq '${base}'`).join(' or '),
        top: BASE_LOOKUP_CHUNK + 1,
      });
      if (!res.success) throw new Error('The base numbers could not be checked.');
      for (const row of res.data ?? []) {
        found.set(row.vn_telephonenumber, { site: row._vn_locationid_value ? (siteById.get(row._vn_locationid_value) ?? null) : null });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(BASE_LOOKUP_CONCURRENCY, chunks.length) }, worker));
  return found;
}

/**
 * Checks rows of extension numbers. Their base numbers are looked up first, because an extension takes the
 * site of a base number that is already in the inventory.
 */
export function useResolvedExtensions(inputs: RangeInput[], options: AddRangeOptions | undefined) {
  return useQuery({
    queryKey: ['add-extension-resolve', inputs],
    enabled: !!options && inputs.length > 0,
    staleTime: Infinity,
    gcTime: 60 * 1000,
    placeholderData: keepPreviousData,
    retry: false,
    queryFn: async ({ signal }) => {
      const bases = Array.from(
        new Set(inputs.map((input) => input.start.split(/\s*;/)[0].trim()).filter((base) => /^\+[1-9]\d{6,14}$/.test(base)))
      );
      const known = await fetchKnownBases(bases, options!.sites, signal);
      return resolveExtensions(inputs, options!.countries, options!.sites, known);
    },
  });
}

/** Records one request per batch of extension numbers, in order; the flow handles them one after another. */
export function useCreateExtensionRequests() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { requests: ExtensionRequest[]; requestedBy?: string; onProgress?: (done: number) => void }) => {
      let done = 0;
      for (const request of input.requests) {
        const res = await Vn_inventoryoperationsesService.create({
          statecode: 0,
          vn_operationname: request.summary.slice(0, 200),
          vn_operationtype: 'AddExtension',
          vn_status: 'Requested',
          vn_requestedbyemail: input.requestedBy ?? '',
          vn_requestedon: new Date().toISOString(),
          vn_requestsummary: request.spec,
        });
        if (!res.success) {
          throw new Error(
            `${done} of ${input.requests.length} requests were submitted before this one failed. ${res.error?.message ?? ''} Upload the file again: extension numbers that were already added are left as they are.`
          );
        }
        done += 1;
        input.onProgress?.(done);
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['inventory-operations'] }),
  });
}
/** After a request finishes, the inventory, sites and pickers have changed. */
export function useRefreshInventoryAfterRangeChange() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['phonenumbers'] }),
      queryClient.invalidateQueries({ queryKey: ['locations'] }),
      queryClient.invalidateQueries({ queryKey: ['telephony-locations'] }),
      queryClient.invalidateQueries({ queryKey: ['add-range-options'] }),
      queryClient.invalidateQueries({ queryKey: ['inventory-operations'] }),
    ]);
}
