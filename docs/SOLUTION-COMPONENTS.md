# Solution components inventory

The single source of truth for **every component** that makes up the Teams
Telephony Management solution, across all layers, and how they fit together. Use
it as the master index when reviewing, deploying, or handing over the asset.

- For how data flows between components → [ARCHITECTURE.md](ARCHITECTURE.md)
- For the code app source → [SOURCE-CODE-GUIDE.md](SOURCE-CODE-GUIDE.md)
- For deployment/setup → [DEPLOYMENT.md](DEPLOYMENT.md)
- For Azure Automation → [AZURE-AUTOMATION.md](AZURE-AUTOMATION.md)
- For runbooks → [RUNBOOKS.md](RUNBOOKS.md)
- For field-level mapping → [DATA-MAPPING.md](DATA-MAPPING.md)

---

## 1. Identity card

| Property | Value |
| --- | --- |
| Product | Teams Telephony Management |
| App display name | **Telephony Manager** |
| App version | 2.0.1 |
| Delivery type | Power Apps **code app** (React/TypeScript) |
| Dataverse solution (unique name) | `TeamsTelephonyManagerSolution` |
| Publisher prefix | `vn` |
| Code app id (`power.config.json`) | `00000000-0000-0000-0000-000000000000` |
| Build env id (`power.config.json`) | `11111111-1111-1111-1111-111111111111` |

> The ids above are environment-specific and are swapped per target environment
> (see [DEPLOYMENT.md](DEPLOYMENT.md) §6).

---

## 2. Component layers (the whole picture)

```mermaid
flowchart TB
  subgraph App["Power Apps code app (this repo)"]
    UI["Pages + components"]
    DL["Data layer (src/data)"]
    GEN["Generated services (src/generated)"]
  end
  subgraph DV["Microsoft Dataverse"]
    T["8 vn_ tables"]
    EV["Environment variables"]
    CR["Connection references"]
  end
  subgraph PA["Power Automate"]
    F["Cloud flows"]
  end
  subgraph EXT["External services"]
    O365["Office 365 Users / Outlook"]
    SP["SharePoint (inventory files)"]
    AA["Azure Automation + runbooks"]
    TEAMS["Microsoft Teams telephony"]
  end
  UI-->DL-->GEN-->T
  DL-->O365
  F-->T
  F-->SP
  F-->O365
  F-->AA-->TEAMS
```

| Layer | Owned where | Components |
| --- | --- | --- |
| Front end | This repo (`src/`) | Code app: pages, components, data layer, generated services |
| Data | Dataverse | 8 tables, environment variables, connection references |
| Automation (Power Platform) | Dataverse solution | Power Automate cloud flows |
| Automation (Azure) | Azure subscription | Azure Automation account + Teams runbook(s); runbook **source** in [`runbooks/`](../runbooks/README.md) |
| Security | Dataverse | **Telephony Team User** role (telephony team); admin owns the solution/components |
| External | Microsoft 365 / Azure | Office 365 Users, Office 365 Outlook, SharePoint, Microsoft Teams |
| Tooling | This repo (`scripts/`, `runbooks/`) | PowerShell setup/deploy/security-role helpers + runbook source |

---

## 3. Dataverse tables

Logical / entity-set names as bound in `power.config.json` (`databaseReferences`).

| Logical name | Entity set | Role |
| --- | --- | --- |
| `vn_phonenumbers` | `vn_phonenumberses` | Phone-number inventory and **authoritative current state** (assigned user + 3 policy lookups + status). |
| `vn_telephonylocations` | `vn_telephonylocationses` | Locations; each links to a country code. Phones derive their ISO country via this. |
| `vn_telephonycountrycodes` | `vn_telephonycountrycodeses` | Country-level grouping used across filters/KPIs. |
| `vn_voiceroutingpolicies` | `vn_voiceroutingpolicieses` | Master list of voice routing policies. |
| `vn_tenantdialplans` | `vn_tenantdialplanses` | Master list of tenant dial plans. |
| `vn_teamscallingpolicies` | `vn_teamscallingpolicieses` | Master list of Teams calling policies. |
| `vn_telephonyauditassignments` | `vn_telephonyauditassignmentses` | Append-style audit/history of assignment changes; backs the History screen. |
| `vn_recordlock` | `vn_recordlocks` | Cross-user concurrency lock (alternate key on the phone id). Provisioned by script, not the importable schema. |
| `aaduser` (virtual) | `aadusers` | Virtual table over Entra users; read for assignment/identity. |

Field-by-field mapping: [DATA-MAPPING.md](DATA-MAPPING.md).
Record-lock columns: `vn_resourceid` (primary, **alternate key** `vn_recordlock_resourceid_key`), `vn_lockedby`, `vn_lockedbyname`, `vn_operation`, `vn_lockedon`.

---

## 4. Connectors & connection references

| Connector | Connection reference / data source | Used by |
| --- | --- | --- |
| **Microsoft Dataverse** | `default.cds` database references | Code app + all flows |
| **Office 365 Users** | Connection ref `22222222-2222-2222-2222-222222222222` → `shared_office365users` (data source `office365users`) | Code app (signed-in profile + directory search) |
| **SharePoint** | Bound at import | `ImportInventoryFile` |
| **Office 365 Outlook** | Bound at import | `ImportInventoryFile` failure emails |
| **Azure Automation** | Bound at import | `ProcessInitiatedAssignment`, import flows → runbook |

> All five connections are (re)created and re-bound during/after solution import
> in each environment.

---

## 5. Environment variables

| Schema name | Required | Purpose |
| --- | --- | --- |
| `vn_DataverseWebApiUrl` | **Yes** | Base Dataverse Web API URL used by flows. |
| `vn_AdminEmail` | **Yes** | Recipient for import-failure notifications. |
| `vn_SharePointSiteURL` | Functional | SharePoint site hosting inventory files. |
| `vn_SharePointDocumentLibraryName` | Functional | Document library holding inventory files. |
| `vn_AutomationAccountName` | Functional | Azure Automation account hosting the runbook(s). |
| `vn_AzureResourceGroupName` | Functional | Resource group of the Automation account. |
| `vn_AzureSubscriptionID` | Functional | Subscription of the Automation account. |

> A `vn_TelephonyAdminEmail` variable definition also exists in some
> environments; confirm which mailbox variable your flows reference.

---

## 6. Power Automate cloud flows

| Flow | Trigger | Responsibility |
| --- | --- | --- |
| `StartImport` | Manual / scheduled | Entry point that kicks off the inventory import pipeline. |
| `ImportInventoryFile` | Called by `StartImport` | Reads the SharePoint inventory file, buckets rows by which policies are present, bulk-upserts into `vn_phonenumbers` (`UpsertMultiple`, chunked at 500). Emails `vn_AdminEmail` on failure. |
| `ProcessInitiatedAssignment` | Dataverse row change | On assign, stamps the user + 3 policy lookups onto the phone record; on unassign, clears them. **Invokes the Azure Automation runbook** for the Teams side. |
| `ProcessRangeImport` | Dataverse row (add-ranges request) | Re-validates a request from **Add Numbers**, creates missing country/site rows, adds numbers in batches, uploads them to Teams (`TTM-UploadPhoneNumbers`), records the result and emails the requester (admin in Cc). |
| `ProcessExtensionImport` | Dataverse row (add-extensions request) | Adds extension numbers under their base number (`TTM-UploadExtensionNumbers`); an extension takes its base number's site. |
| `ProcessInventoryOffboarding` | Dataverse row (removal request) | Works out the exact numbers server-side, refuses assigned numbers and bases that still have extensions, asks the approver, then releases the numbers in Teams (`TTM-ReleasePhoneNumbers`) and deletes the rows. |

> Additional helper flows may exist in a given environment (e.g. `queryAudit`,
> policy-list flows, a "Main Workflow"). The four above are the functional core
> of the solution. Verify the active set in the target environment after import.

---

## 7. Azure Automation & runbooks

| Component | Detail |
| --- | --- |
| Automation account | `AA-Teams-Telephony-Manager` in `RG-Teams_Telephony-Manager` (also recorded in `vn_AutomationAccountName` / `vn_AzureResourceGroupName` / `vn_AzureSubscriptionID`). |
| Runbooks (11, PowerShell 7.2) | `TTM-PSTNAssignment`, `TTM-PSTNUnassignment` (assign/unassign number + policies + licence); `TTM-UploadPhoneNumbers`, `TTM-UploadExtensionNumbers` (range and extension upload); `TTM-ReleasePhoneNumbers` (offboarding); `TTM-CheckAccess` (read-only access test); `Export-PhoneNumberAssignments`, `Export-AppliedPolicies`, `Export-VoiceRoutingPolicies`, `Export-TenantDialPlans`, `Export-TeamsCallingPolicies` (inventory/reference export to SharePoint). |
| Identity | Account **system-assigned managed identity** (`Connect-MicrosoftTeams -Identity`; Graph via `IDENTITY_ENDPOINT` / `Connect-AzAccount -Identity`). |
| Invoked by | Assignment/unassignment, bulk-upload, and import cloud flows. |
| Source | Runs in the Azure Automation account; **version-controlled source** in [`runbooks/`](../runbooks/README.md). |

Full setup: [AZURE-AUTOMATION.md](AZURE-AUTOMATION.md) · contract & logic: [RUNBOOKS.md](RUNBOOKS.md).

---

## 8. SharePoint

| Component | Detail |
| --- | --- |
| Site | `vn_SharePointSiteURL` |
| Document library | `vn_SharePointDocumentLibraryName` |
| Used by | `ImportInventoryFile` to read inventory files. |

---

## 9. Tooling / scripts (this repo)

| Script | Purpose |
| --- | --- |
| `scripts/dv-lock-setup.ps1` | Creates the `vn_recordlock` table + alternate key (`info` / `create` / `status` / `publish` steps) via the Dataverse Web API. |
| `scripts/dv-security-role.ps1` | Creates/updates the **Telephony Team User** security role and grants its least-privilege table permissions (`info` / `create` / `prune` / `status` / `publish` steps). See [SECURITY-ROLE.md](SECURITY-ROLE.md). |
| `scripts/deploy-solution.ps1` | Repeatable export/import of the Dataverse solution (`export` / `import` / `deploy` steps) via `pac`. |
| `scripts/assign-test-user-role.ps1` | Assigns the **Telephony Team User** role to a user and strips all other roles (dry-run by default; `-Apply` to commit). Used to set up a clean test account. |
| `scripts/share-app.ps1` | Shares the code app with a user (`CanView` / `CanEdit`) via the Power Apps API and prints current permissions. |
| `scripts/inspect-flow-emails.ps1` | Read-only audit that downloads every cloud flow and reports which `SendEmailV2` actions have the `From` (Send as) parameter configured. |
| `runbooks/*.ps1` | Version-controlled source for the 8 PowerShell 7.2 Azure Automation runbooks (exported from the live account). See [RUNBOOKS.md](RUNBOOKS.md). |
| `solution/TeamsTelephonyManagerSolution_unmanaged.zip` | Latest exported **unmanaged** solution package for easy import into a new environment. See [solution/README.md](../solution/README.md). |

---

## 10. Configuration files (this repo)

| File | Purpose |
| --- | --- |
| `power.config.json` | Binds the code app to an environment, app id, Dataverse data sources, and the Office 365 Users connection reference. |
| `project.json` | Project metadata. |
| `package.json` | Dependencies and npm scripts (`dev`, `build`, `lint`, `preview`, `pa:run`, `start`). |
| `vite.config.ts`, `tsconfig*.json`, `eslint.config.js`, `postcss.config.js`, `components.json` | Build, type-check, lint, CSS, and UI-component configuration. |

See [SOURCE-CODE-GUIDE.md](SOURCE-CODE-GUIDE.md) §9 for details.

---

## 11. End-to-end traceability

| Capability | Front end | Flow(s) | Azure | Dataverse |
| --- | --- | --- | --- | --- |
| View inventory / KPIs | Dashboard, Phone Mgmt | n/a | n/a | `vn_phonenumbers`, locations, countries |
| Assign / unassign a number | Phone Mgmt + record lock | `ProcessInitiatedAssignment` | Runbook → Teams | `vn_phonenumbers`, `vn_telephonyauditassignments`, `vn_recordlock` |
| Import inventory | n/a | `StartImport` → `ImportInventoryFile` | n/a | `vn_phonenumbers` |
| Audit / history | History | n/a | n/a | `vn_telephonyauditassignments` |
| Identity / user search | All pages | n/a | n/a | `aadusers` via Office 365 Users |
