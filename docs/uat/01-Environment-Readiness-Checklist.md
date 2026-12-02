# 01 · UAT Environment Readiness Checklist

**Purpose:** confirm the customer's Power Platform environment is fully
provisioned **before** UAT begins. UAT must not start until every **Required**
item is verified. Use the *Status* and *Verified by* columns as a live tracker.

> Legend, **R** = Required (solution will not function without it) ·
> **F** = Functionally required (a specific feature won't work without it) ·
> **O** = Optional / recommended.

---

## 1. Licensing & subscriptions

| # | Item | Pri. | Notes | Status | Verified by / date |
| --- | --- | --- | --- | --- | --- |
| 1.1 | Power Apps premium entitlement for every UAT user | R | Required for Dataverse + premium connectors. | ☐ | |
| 1.2 | Microsoft Dataverse database in the target environment | R | The system of record. | ☐ | |
| 1.3 | Microsoft Teams Phone licensing (or trial) for test numbers/users | F | Needed for the Teams-side provisioning to take effect. | ☐ | |
| 1.4 | Azure subscription for Azure Automation | F | Hosts the Teams provisioning runbook. | ☐ | |
| 1.5 | Exchange Online mailbox for admin notifications | F | Receives import-failure emails (`vn_AdminEmail`). | ☐ | |

## 2. Power Platform environment

| # | Item | Pri. | Notes | Status | Verified by / date |
| --- | --- | --- | --- | --- | --- |
| 2.1 | Dedicated UAT environment (separate from production) | R | Isolates test data and config. | ☐ | |
| 2.2 | Maker/admin able to import unmanaged solutions & publish | R | For solution import and `pac code push`. | ☐ | |
| 2.3 | Environment region recorded | R | Determines the Dataverse Web API base URL. | ☐ | |
| 2.4 | App sharing configured for all UAT testers | R | Testers need the app shared to their accounts. | ☐ | |

## 3. Connectors & connections

All five connectors must be available to the importing user; connections are
(re)created and **re-bound** during/after solution import.

| # | Connector | Pri. | Used by | Status | Verified by / date |
| --- | --- | --- | --- | --- | --- |
| 3.1 | Microsoft Dataverse | R | App + all flows | ☐ | |
| 3.2 | Office 365 Users | R | App (signed-in profile + directory search) | ☐ | |
| 3.3 | SharePoint | F | `ImportInventoryFile` | ☐ | |
| 3.4 | Office 365 Outlook | F | `ImportInventoryFile` failure emails | ☐ | |
| 3.5 | Azure Automation | F | `ProcessInitiatedAssignment`, import flows | ☐ | |

## 4. Dataverse schema & solution

| # | Item | Pri. | Notes | Status | Verified by / date |
| --- | --- | --- | --- | --- | --- |
| 4.1 | Solution imported (tables, flows, env vars, connection refs) | R | Import **before** pushing the code app. | ☐ | |
| 4.2 | Tables present: `vn_phonenumbers`, `vn_telephonylocations`, `vn_telephonycountrycodes`, `vn_voiceroutingpolicies`, `vn_tenantdialplans`, `vn_teamscallingpolicies`, `vn_telephonyauditassignments` | R | Core data model. | ☐ | |
| 4.3 | Record-lock table `vn_recordlock` + alternate key **Active** | R | Created via `scripts/dv-lock-setup.ps1`; key must show *Active* before publish. | ☐ | |
| 4.4 | Code app pushed (`pac code push`) and opens from the maker portal | R | Front end published & data sources registered. | ☐ | |
| 4.5 | All six cloud flows turned **On** and connections re-bound | F | `StartImport`, `ImportInventoryFile`, `ProcessInitiatedAssignment`, `ProcessRangeImport`, `ProcessExtensionImport`, `ProcessInventoryOffboarding`. | ☐ | |

## 5. Environment variables

Set on the imported solution (Maker portal → Solutions → environment variables).
All are **String** type.

| # | Schema name | Pri. | Value to supply | Status | Verified by / date |
| --- | --- | --- | --- | --- | --- |
| 5.1 | `vn_DataverseWebApiUrl` | R | `https://<org>.crm<region>.dynamics.com/api/data/v9.2/` | ☐ | |
| 5.2 | `vn_AdminEmail` | R | Mailbox for import-failure notifications | ☐ | |
| 5.3 | `vn_SharePointSiteURL` | F | SharePoint site hosting inventory files | ☐ | |
| 5.4 | `vn_SharePointDocumentLibraryName` | F | Document library holding inventory files | ☐ | |
| 5.5 | `vn_AutomationAccountName` | F | Azure Automation account name | ☐ | |
| 5.6 | `vn_AzureResourceGroupName` | F | Resource group of the Automation account | ☐ | |
| 5.7 | `vn_AzureSubscriptionID` | F | Subscription of the Automation account | ☐ | |

## 6. External systems

| # | Item | Pri. | Notes | Status | Verified by / date |
| --- | --- | --- | --- | --- | --- |
| 6.1 | SharePoint site + document library for inventory files | F | Path matches env vars 5.3/5.4. | ☐ | |
| 6.2 | Azure Automation account + Teams telephony runbook(s) | F | Invoked by `ProcessInitiatedAssignment`. | ☐ | |
| 6.3 | Service principal / managed identity for the runbook to reach Teams | F | Teams PowerShell auth. | ☐ | |
| 6.4 | Network/firewall allows the runbook to reach Teams & Graph endpoints | O | Confirm with customer network team. | ☐ | |

## 7. Reference & sample data (for meaningful UAT)

| # | Item | Pri. | Notes | Status | Verified by / date |
| --- | --- | --- | --- | --- | --- |
| 7.1 | Country codes loaded (`vn_telephonycountrycodes`) | R | Drives country grouping & filters. | ☐ | |
| 7.2 | Locations loaded (`vn_telephonylocations`), each linked to a country | R | Drives the country → location → range hierarchy. | ☐ | |
| 7.3 | Policy master lists loaded (voice routing, dial plans, calling policies) | R | Selectable during assignment. | ☐ | |
| 7.4 | Representative sample of phone numbers across ≥2 countries / ≥2 locations | R | Enough to exercise filters, ranges, pagination. | ☐ | |
| 7.5 | A mix of assigned **and** unassigned numbers | R | To test both assign and unassign paths. | ☐ | |
| 7.6 | A sample inventory file staged in SharePoint | F | To test the import pipeline end to end. | ☐ | |

## 8. Identity, roles & test accounts

| # | Item | Pri. | Notes | Status | Verified by / date |
| --- | --- | --- | --- | --- | --- |
| 8.1 | UAT test accounts provisioned (admin + viewer personas) | R | Cover both privileged and read scenarios. | ☐ | |
| 8.2 | **Telephony Team User** role created and assigned to testers | R | Provisioned by `scripts/dv-security-role.ps1`; grants least-privilege access to the `vn_` tables. See [SECURITY-ROLE.md](../SECURITY-ROLE.md). | ☐ | |
| 8.3 | At least two concurrent admin accounts | R | Required to test the record-lock concurrency scenario. | ☐ | |
| 8.4 | Entra directory populated with searchable users | R | The user picker searches the directory. | ☐ | |

## 9. Access & logistics

| # | Item | Pri. | Notes | Status | Verified by / date |
| --- | --- | --- | --- | --- | --- |
| 9.1 | App **Play** URL distributed to testers | R | From the maker portal / `pac code run`. | ☐ | |
| 9.2 | Supported browser confirmed (current Edge/Chrome) | R | Code apps target evergreen browsers. | ☐ | |
| 9.3 | Defect-logging channel/tool agreed | R | See Support Model document. | ☐ | |
| 9.4 | Test lead & sponsor identified and available | R | For triage and sign-off. | ☐ | |

---

## Go / No-Go gate

UAT is cleared to begin **only when all Required (R) items above are ☑** and the
Functionally-required (F) items for the features in UAT scope are in place.

| Decision | Name | Role | Signature | Date |
| --- | --- | --- | --- | --- |
| ☐ Go ☐ No-Go | | Test Lead | | |
| ☐ Go ☐ No-Go | | Customer Platform Owner | | |
