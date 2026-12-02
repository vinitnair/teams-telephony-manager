import type { Aadusers } from '../generated/models/AadusersModel';
import type { User } from '../generated/models/Office365UsersModel';
import type { Vn_phonenumberses } from '../generated/models/Vn_phonenumbersesModel';
import type { Vn_telephonylocationses } from '../generated/models/Vn_telephonylocationsesModel';
import type { Vn_telephonycountrycodeses } from '../generated/models/Vn_telephonycountrycodesesModel';
import type { Vn_teamscallingpolicieses } from '../generated/models/Vn_teamscallingpoliciesesModel';
import type { Vn_tenantdialplanses } from '../generated/models/Vn_tenantdialplansesModel';
import type { Vn_voiceroutingpolicieses } from '../generated/models/Vn_voiceroutingpoliciesesModel';
import type { Vn_telephonyauditassignmentses } from '../generated/models/Vn_telephonyauditassignmentsesModel';
import type {
  MicrosoftEntraID,
  TeamsApprovedLocations,
  TeamsPhoneNumberAssignments,
  TeamsCallingPolicies,
  TeamsTenantDialPlans,
  TeamsOnlineVoiceRoutingPolicies,
  TelephonyAssignmentExtension,
  PhonePolicies,
} from './models';

export function mapUser(u: Aadusers): MicrosoftEntraID {
  return {
    id: u.id,
    displayname: u.displayname,
    mail: u.mail ?? null,
    microsoftentraidaccountenabled: u.accountenabled,
    usertype: u.usertype ?? null,
    userprincipalname: u.userprincipalname ?? null,
  };
}

/**
 * Map an Office 365 Users connector search result (`SearchUserV2`) to the same
 * friendly user model. The connector returns the Entra object id as `User.Id`,
 * which is exactly the value the Dataverse `vn_AssignedUser` / `vn_AssignedTo`
 * lookups bind with (`/aadusers(<id>)`) — verified equal to the aaduser primary
 * key and the Graph object id. `usertype` is not provided by search.
 */
export function mapSearchUser(u: User): MicrosoftEntraID {
  return {
    id: u.Id,
    displayname: u.DisplayName,
    mail: u.Mail ?? null,
    microsoftentraidaccountenabled: u.AccountEnabled,
    usertype: null,
    userprincipalname: u.UserPrincipalName ?? null,
  };
}

/** Country codes back the app's country-level "locations" grouping. */
export function mapCountryAsLocation(c: Vn_telephonycountrycodeses): TeamsApprovedLocations {
  return {
    id: c.vn_telephonycountrycodesid,
    countryabbreviation: c.vn_isocountrycode,
    countryname: c.vn_countryname ?? c.vn_isocountrycode,
  };
}

/**
 * Resolved info for a phone number's linked location: the office/location
 * display name and the ISO country code, both derived via GUID joins (lookup
 * `_value` fields), which Dataverse always returns. We deliberately avoid the
 * formatted lookup-name fields (e.g. `vn_isocountrycodename`) because those are
 * annotation values that are not returned without an extra request header, and
 * were the cause of phones showing as "Unknown".
 */
export interface LocationInfo {
  isocountrycode: string | null;
  locationname: string | null;
}

/**
 * Build a map of location record id -> { ISO country code, location name }.
 *
 * Phone numbers only carry a lookup to their location, and the location carries
 * a lookup to its country code, so we walk:
 *   phone._vn_locationid_value -> location -> location._vn_isocountrycode_value
 *   -> country code (vn_isocountrycode).
 */
export function buildLocationInfoMap(
  locations: Vn_telephonylocationses[],
  countryCodes: Vn_telephonycountrycodeses[]
): Map<string, LocationInfo> {
  const isoByCountryId = new Map<string, string>();
  for (const c of countryCodes) {
    if (c.vn_telephonycountrycodesid && c.vn_isocountrycode) {
      isoByCountryId.set(c.vn_telephonycountrycodesid, c.vn_isocountrycode);
    }
  }

  const map = new Map<string, LocationInfo>();
  for (const loc of locations) {
    if (!loc.vn_telephonylocationsid) continue;
    const countryId = loc._vn_isocountrycode_value;
    const isocountrycode = countryId ? isoByCountryId.get(countryId) ?? null : null;
    // The import creates country-level locations for numbers Teams gives no city or region.
    const locationname = loc.vn_city || loc.vn_isosubdivision || 'Countrywide';
    map.set(loc.vn_telephonylocationsid, { isocountrycode, locationname });
  }
  return map;
}

/**
 * Id -> identity lookups for the three telephony policies, built from the
 * small policy reference tables (already loaded for the policy dropdowns).
 * Used only to resolve the identities of the on-demand-fetched policy ids
 * (see `mapPhoneLookupDetails`) — never from a bulk annotation on every row.
 */
export interface PhonePolicyMaps {
  voiceRoutingById: Map<string, string>;
  tenantDialPlanById: Map<string, string>;
  callingPolicyById: Map<string, string>;
}

/**
 * Map the base (lookup-free) columns of a phone row. `locationInfo` is passed
 * in directly rather than resolved from the row's own location lookup: the
 * caller fetches phones bucketed per location (via `$filter`, never
 * `$select`), so which location a batch belongs to is already known. The
 * assigned user and the three policies are intentionally left unset here —
 * those lookups are only fetched on demand for visible rows, see
 * `mapPhoneLookupDetails` and `usePhoneNumberDetails`.
 */
export function mapPhone(
  p: Vn_phonenumberses,
  locationInfo: LocationInfo | null
): TeamsPhoneNumberAssignments {
  return {
    id: p.vn_phonenumbersid,
    telephonenumber: p.vn_telephonenumber,
    isocountrycode: locationInfo?.isocountrycode ?? null,
    locationname: locationInfo?.locationname ?? null,
    numberrangetag: p.vn_numberrangetag ?? null,
    assignmentstatus: p.vn_assignmentstatus ?? null,
    assigneduser: null,
    policies: null,
    agency: null,
    hcode: null,
  };
}

/**
 * Dataverse returns a lookup's primary name alongside its id, and the Power
 * Apps client already requests annotations, so the assigned user's name costs
 * nothing extra here. Only the mail address still needs the connector.
 */
const ASSIGNED_USER_NAME_ANNOTATION = '_vn_assigneduser_value@OData.Community.Display.V1.FormattedValue';

/**
 * Resolve the on-demand-fetched assigned-user id and policy ids for a single
 * phone row (raw `_value` lookups selected only for the ids the UI actually
 * needs at a given moment) into the friendly refs the UI displays. Policy
 * display names come from the small reference-table maps; the assigned user's
 * display name comes free with the lookup, and their mail address is filled in
 * separately via the Office 365 connector (`useUserProfiles`/`useUserNames`).
 */
export function mapPhoneLookupDetails(
  p: Vn_phonenumberses,
  policyMaps: PhonePolicyMaps
): Pick<TeamsPhoneNumberAssignments, 'assigneduser' | 'policies'> {
  const voiceroutingpolicy = p._vn_voiceroutingpolicy_value
    ? { id: p._vn_voiceroutingpolicy_value, identity: policyMaps.voiceRoutingById.get(p._vn_voiceroutingpolicy_value) ?? '' }
    : undefined;
  const tenantdialplan = p._vn_tenantdialplan_value
    ? { id: p._vn_tenantdialplan_value, identity: policyMaps.tenantDialPlanById.get(p._vn_tenantdialplan_value) ?? '' }
    : undefined;
  const callingpolicy = p._vn_teamscallingpolicy_value
    ? { id: p._vn_teamscallingpolicy_value, identity: policyMaps.callingPolicyById.get(p._vn_teamscallingpolicy_value) ?? '' }
    : undefined;
  const policies: PhonePolicies | null =
    voiceroutingpolicy || tenantdialplan || callingpolicy
      ? { voiceroutingpolicy, tenantdialplan, callingpolicy }
      : null;

  return {
    assigneduser: p._vn_assigneduser_value
      ? {
          id: p._vn_assigneduser_value,
          displayname:
            ((p as unknown as Record<string, unknown>)[ASSIGNED_USER_NAME_ANNOTATION] as string | undefined) ||
            undefined,
        }
      : null,
    policies,
  };
}

export function mapCallingPolicy(x: Vn_teamscallingpolicieses): TeamsCallingPolicies {
  return { id: x.vn_teamscallingpoliciesid, identity: x.vn_identity };
}

export function mapDialPlan(x: Vn_tenantdialplanses): TeamsTenantDialPlans {
  return { id: x.vn_tenantdialplansid, identity: x.vn_identity };
}

export function mapVoiceRoutingPolicy(x: Vn_voiceroutingpolicieses): TeamsOnlineVoiceRoutingPolicies {
  return { id: x.vn_voiceroutingpoliciesid, identity: x.vn_identity };
}

export function mapAssignment(a: Vn_telephonyauditassignmentses): TelephonyAssignmentExtension {
  const createdById = a._createdby_value;
  const annotations = a as unknown as Record<string, unknown>;
  const createdByName =
    a.createdbyname ||
    (annotations['_createdby_value@OData.Community.Display.V1.FormattedValue'] as string | undefined);
  // Arrives free with the row, so the history shows a name before the profile lookup finishes.
  const assignedToName =
    a.vn_assignedtoname ||
    (annotations['_vn_assignedto_value@OData.Community.Display.V1.FormattedValue'] as string | undefined);

  return {
    id: a.vn_telephonyauditassignmentsid,
    entraiduser: a._vn_assignedto_value
      ? { id: a._vn_assignedto_value, displayname: assignedToName }
      : undefined,
    phonenumberassignment: a.vn_telephonenumber
      ? { telephonenumber: a.vn_telephonenumber }
      : undefined,
    voiceroutingpolicy: a.vn_voiceroutingpolicy ? { identity: a.vn_voiceroutingpolicy } : undefined,
    tenantdialplan: a.vn_tenantdialplan ? { identity: a.vn_tenantdialplan } : undefined,
    callingpolicy: a.vn_teamscallingpolicy ? { identity: a.vn_teamscallingpolicy } : undefined,
    assignedby: createdById || createdByName ? { id: createdById, displayname: createdByName } : undefined,
    assigneddatetime: a.createdon,
    assignmentstatus: a.vn_assignmentstatus,
    assignmenttype: a.vn_assignmenttype,
    assignmentextensionname: a.vn_auditid,
  };
}
