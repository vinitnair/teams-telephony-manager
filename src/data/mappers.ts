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
    const locationname = loc.vn_city || loc.vn_isosubdivision || loc.vn_locationid || null;
    map.set(loc.vn_telephonylocationsid, { isocountrycode, locationname });
  }
  return map;
}

export function mapPhone(
  p: Vn_phonenumberses,
  locationInfoById: Map<string, LocationInfo>
): TeamsPhoneNumberAssignments {
  const locationId = p._vn_locationid_value;
  const info = locationId ? locationInfoById.get(locationId) : undefined;

  const ann = p as unknown as Record<string, string | undefined>;
  const formatted = (field: string) => ann[`${field}@OData.Community.Display.V1.FormattedValue`];
  const voiceroutingpolicy = p._vn_voiceroutingpolicy_value
    ? { id: p._vn_voiceroutingpolicy_value, identity: p.vn_voiceroutingpolicyname ?? formatted('_vn_voiceroutingpolicy_value') ?? '' }
    : undefined;
  const tenantdialplan = p._vn_tenantdialplan_value
    ? { id: p._vn_tenantdialplan_value, identity: p.vn_tenantdialplanname ?? formatted('_vn_tenantdialplan_value') ?? '' }
    : undefined;
  const callingpolicy = p._vn_teamscallingpolicy_value
    ? { id: p._vn_teamscallingpolicy_value, identity: p.vn_teamscallingpolicyname ?? formatted('_vn_teamscallingpolicy_value') ?? '' }
    : undefined;
  const policies: PhonePolicies | null =
    voiceroutingpolicy || tenantdialplan || callingpolicy
      ? { voiceroutingpolicy, tenantdialplan, callingpolicy }
      : null;

  return {
    id: p.vn_phonenumbersid,
    telephonenumber: p.vn_telephonenumber,
    isocountrycode: info?.isocountrycode ?? null,
    locationname: info?.locationname ?? null,
    numberrangetag: p.vn_numberrangetag ?? null,
    assignmentstatus: p.vn_assignmentstatus ?? null,
    assigneduser: p._vn_assigneduser_value
      ? { id: p._vn_assigneduser_value, displayname: p.vn_assignedusername }
      : null,
    policies,
    agency: null,
    hcode: null,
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
  const createdByName =
    a.createdbyname ||
    ((a as unknown as Record<string, unknown>)['_createdby_value@OData.Community.Display.V1.FormattedValue'] as
      | string
      | undefined);

  return {
    id: a.vn_telephonyauditassignmentsid,
    entraiduser: a._vn_assignedto_value
      ? { id: a._vn_assignedto_value, displayname: a.vn_assignedtoname }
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
