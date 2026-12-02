import { baseNumberOf, baseNumbersWithExtensions, isExtensionNumber } from '@/lib/extension';

export interface MicrosoftEntraID {
  id: string;
  displayname?: string;
  mail?: string | null;
  /** `<img>`-ready data URI, or null when the user has no photo. */
  photourl?: string | null;
  /** True once the directory lookup has settled, so the UI can show name, mail and photo together. */
  profileresolved?: boolean;
  /** Maps to aadusers.accountenabled. */
  microsoftentraidaccountenabled?: boolean;
  /** Entra user type: 'Member' for internal users, 'Guest' for external/B2B. */
  usertype?: string | null;
  /** User principal name; guests contain '#EXT#'. */
  userprincipalname?: string | null;
}

/** Country-level grouping used across the app (sourced from vn_telephonycountrycodes). */
export interface TeamsApprovedLocations {
  id: string;
  countryabbreviation: string;
  countryname: string;
}

export interface TeamsPhoneNumberAssignments {
  id: string;
  telephonenumber: string;
  /** Derived from the linked location's country code (see mappers.ts). */
  isocountrycode?: string | null;
  /** Display name of the linked location (city / subdivision / location id). */
  locationname?: string | null;
  /** The saved number-range tag value (vn_numberrangetag), shown as-is in the UI. */
  numberrangetag?: string | null;
  assignmentstatus?: string | null;
  /**
   * The user this number is currently assigned to, read directly from the phone
   * record's own `vn_AssignedUser` lookup. This is the authoritative current
   * assignment, independent of the audit-history table.
   */
  assigneduser?: UserRef | null;
  /**
   * The three telephony policies currently applied to this number, read
   * directly from the phone record's own lookups (`vn_VoiceRoutingPolicy`,
   * `vn_TenantDialPlan`, `vn_TeamsCallingPolicy`). Null when none are set.
   */
  policies?: PhonePolicies | null;
  /** Not present in the current Dataverse schema — kept optional for the UI. */
  agency?: string | null;
  /** Not present in the current Dataverse schema — kept optional for the UI. */
  hcode?: string | null;
  /** For an extension number: the base number it belongs to. */
  baseNumber?: string;
  /** True for a base number that has extensions. It is a parent only: never assigned, never counted. */
  hasExtensions?: boolean;
}

/** The three telephony-policy lookups carried on a phone-number record. */
export interface PhonePolicies {
  voiceroutingpolicy?: PolicyRef;
  tenantdialplan?: PolicyRef;
  callingpolicy?: PolicyRef;
}

/**
 * A number is free and can be handed out. This is the only status that
 * releases a number; see `isPhoneAssigned`.
 */
export const UNASSIGNED_STATUSES = new Set(['unassigned']);

/**
 * A number belongs to a user. This app manages user assignments only, so
 * `unassigned` and `userassigned` are the only two states in scope.
 */
export const ASSIGNED_STATUSES = new Set(['userassigned']);

/**
 * The single definition of "this number is assigned", shared by the dashboard
 * KPIs, the phone grid and the stats behind them so they can never disagree.
 *
 * `phone.assigneduser` is only populated for rows whose lookups have been
 * fetched on demand — the bulk inventory query never selects it — so callers
 * that hold other evidence (e.g. the latest audit row) pass it in rather than
 * relying on the lookup being present.
 */
export function isPhoneAssigned(
  phone: TeamsPhoneNumberAssignments,
  assignedByHistory = false
): boolean {
  const status = (phone.assignmentstatus ?? '').trim().toLowerCase();
  // A blank status carries no information, so the caller's evidence decides.
  if (!status) return phone.assigneduser != null || assignedByHistory;
  if (UNASSIGNED_STATUSES.has(status)) return false;
  // Only an explicit unassigned status frees a number. Any other spelling is
  // treated as in use, so a number is never handed out on an unknown status.
  return true;
}

/**
 * Ties extension numbers to their base number, once, where the inventory is loaded. An extension takes the
 * base number's country, location and range, so it always sits under its base; a base number that has
 * extensions is marked as a parent. An extension whose base is not in the inventory keeps its own values.
 */
export function linkExtensions(phones: TeamsPhoneNumberAssignments[]): void {
  const parents = baseNumbersWithExtensions(phones.map((phone) => phone.telephonenumber));
  if (!parents.size) return;
  const baseRows = new Map<string, TeamsPhoneNumberAssignments>();
  for (const phone of phones) {
    if (parents.has(phone.telephonenumber)) {
      phone.hasExtensions = true;
      baseRows.set(phone.telephonenumber, phone);
    }
  }
  for (const phone of phones) {
    if (!isExtensionNumber(phone.telephonenumber)) continue;
    const base = baseNumberOf(phone.telephonenumber);
    phone.baseNumber = base;
    const parent = baseRows.get(base);
    if (!parent) continue;
    phone.isocountrycode = parent.isocountrycode;
    phone.locationname = parent.locationname;
    phone.numberrangetag = parent.numberrangetag;
  }
}
export interface TeamsCallingPolicies {
  id: string;
  identity: string;
}

export interface TeamsTenantDialPlans {
  id: string;
  identity: string;
}

export interface TeamsOnlineVoiceRoutingPolicies {
  id: string;
  identity: string;
}

export interface UserRef {
  id: string;
  displayname?: string;
}

export interface PhoneRef {
  id?: string;
  telephonenumber: string;
}

export interface LocationRef {
  id?: string;
  countryabbreviation?: string;
}

export interface PolicyRef {
  id?: string;
  identity: string;
}

/**
 * The live assignment / assignment-history record.
 *
 * Backed by the `vn_telephonyauditassignmentses` table — the only entity that
 * carries the assigned user + phone number + the three policies + status.
 */
export interface TelephonyAssignmentExtension {
  id: string;
  entraiduser?: UserRef;
  phonenumberassignment?: PhoneRef;
  approvedlocation?: LocationRef;
  voiceroutingpolicy?: PolicyRef;
  tenantdialplan?: PolicyRef;
  callingpolicy?: PolicyRef;
  assignedby?: { id?: string; displayname?: string };
  assigneddatetime?: string;
  assignmentstatus?: string;
  assignmenttype?: string;
  assignmentextensionname?: string;
  /** Optional choice-style key retained for dashboard display compatibility. */
  assignmentstatusKey?: string;
  actiontypeKey?: string;
}

/** Payload accepted by `useCreateTelephonyAssignmentExtension`. */
export interface TelephonyAssignmentExtensionCreate {
  assignmentextensionname: string;
  actiontypeKey?: string;
  assignmentstatusKey?: string;
  /** Free-text audit action, e.g. 'Assign' or 'Unassigned'. Defaults to 'Assign'. */
  assignmenttype?: string;
  /** Free-text audit status. Defaults to 'Initiated'. */
  assignmentstatus?: string;
  assignedby?: { id: string; displayname?: string };
  assigneddatetime?: string;
  entraiduser: UserRef;
  phonenumberassignment: PhoneRef;
  approvedlocation?: LocationRef;
  voiceroutingpolicy?: PolicyRef;
  tenantdialplan?: PolicyRef;
  callingpolicy?: PolicyRef;
}

/** Payload accepted by `useUpdateTeamsPhoneNumberAssignments`. */
export interface PhoneNumberUpdate {
  assignmentstatus?: string;
  /**
   * Set/replace the phone's own `vn_AssignedUser` lookup. Pass a user to assign,
   * or `null` to clear it (on unassign). Omit to leave unchanged.
   */
  assigneduser?: UserRef | null;
}
