export interface MicrosoftEntraID {
  id: string;
  displayname?: string;
  mail?: string | null;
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
}

/** The three telephony-policy lookups carried on a phone-number record. */
export interface PhonePolicies {
  voiceroutingpolicy?: PolicyRef;
  tenantdialplan?: PolicyRef;
  callingpolicy?: PolicyRef;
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
