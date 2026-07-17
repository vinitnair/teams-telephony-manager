# Data mapping: UI models ↔ Dataverse (vn_) tables

The UI is written against friendly domain models (`src/data/models.ts`). Those are
mapped to the raw, generated Dataverse tables (`src/generated/*`) in
`src/data/mappers.ts`, and the React Query hooks live in `src/data/hooks.ts`.

`src/generated/*` is produced by `pac code add-data-source` and must never be hand
edited. The hand-written adapter deliberately lives under `src/data/` instead.

## Entity mapping

| Friendly model (UI) | Dataverse table | Key field reads |
| --- | --- | --- |
| `MicrosoftEntraID` | `aadusers` | `id`, `displayname`, `mail`, `accountenabled` → `microsoftentraidaccountenabled` |
| `TeamsApprovedLocations` (country grouping) | `vn_telephonycountrycodes` | `vn_isocountrycode` → `countryabbreviation`, `vn_countryname` → `countryname` |
| `TeamsPhoneNumberAssignments` | `vn_phonenumbers` | `vn_telephonenumber` → `telephonenumber`, `vn_assignmentstatus` → `assignmentstatus`, `isocountrycode` derived (see below) |
| `TeamsCallingPolicies` | `vn_teamscallingpolicies` | `vn_identity` → `identity` |
| `TeamsTenantDialPlans` | `vn_tenantdialplans` | `vn_identity` → `identity` |
| `TeamsOnlineVoiceRoutingPolicies` | `vn_voiceroutingpolicies` | `vn_identity` → `identity` |
| `TelephonyAssignmentExtension` (live assignment + history) | `vn_telephonyauditassignments` | see below |

### `isocountrycode` on a phone number is derived

`vn_phonenumbers` has no direct country code. It carries a lookup to a location
(`vn_LocationID`). The phone hook also loads `vn_telephonylocations`, builds a
`locationId → vn_isocountrycodename` map, and stamps `isocountrycode` onto each
phone. This makes country grouping/filtering work without an `$expand`.

### `TelephonyAssignmentExtension` → `vn_telephonyauditassignments`

This is the only table that carries the assigned user **and** the phone number
**and** the three policies **and** a status, so it backs both the live assignment
state (Phone Number Management) and the Assignment History screen.

| UI field | Source column |
| --- | --- |
| `id` | `vn_telephonyauditassignmentsid` |
| `entraiduser` | `_vn_assignedto_value` (id) + `vn_assignedtoname` (display) |
| `phonenumberassignment.telephonenumber` | `vn_telephonenumber` (text) |
| `voiceroutingpolicy.identity` | `vn_voiceroutingpolicy` (text) |
| `tenantdialplan.identity` | `vn_tenantdialplan` (text) |
| `callingpolicy.identity` | `vn_teamscallingpolicy` (text) |
| `assignmentstatus` | `vn_assignmentstatus` |
| `assignmenttype` | `vn_assignmenttype` |
| `assigneddatetime` | `createdon` |
| `assignedby.displayname` | `createdbyname` |
| `assignmentextensionname` | `vn_auditid` |

## Fields the current schema cannot supply (left empty by design)

- `TeamsPhoneNumberAssignments.agency` and `.hcode`, no source column; returned
  as `null`. The History screen shows "office location" as empty for now.
- `TelephonyAssignmentExtension.approvedlocation`, the audit table has no location
  lookup; left `undefined`.
- `assignmentstatusKey` / `actiontypeKey`, choice-style keys the dashboard badge
  can read; the audit table stores plain text status/type instead, so these stay
  `undefined` (the dashboard falls back to "Active").

## Write-path assumptions to confirm in your environment ⚠️

Reads are mapped from documented columns and are reliable. The **create / update**
paths make assumptions that you should validate against the live table before
relying on assign/unassign in production (`src/data/hooks.ts`):

1. **Assigned-user lookup binding.** Create/update bind the user with
   `"vn_AssignedTo@odata.bind": "/aadusers(<id>)"`. Confirm the `vn_AssignedTo`
   lookup target entity set is `aadusers` (adjust the path if it points elsewhere,
   e.g. `systemusers` / `contacts`).
2. **Policies stored as text.** Policy values are written as their `identity`
   strings into `vn_voiceroutingpolicy` / `vn_tenantdialplan` / `vn_teamscallingpolicy`,
   matching the audit table's text columns (not lookups).
3. **Status/type defaults.** New records are created with
   `vn_assignmentstatus = 'Active'` and `vn_assignmenttype = 'Assign'`. Adjust if
   your table uses option sets or different string values.
