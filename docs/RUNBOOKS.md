# Runbooks

The telephony **runbooks** run inside the customer's **Azure Automation account**
and perform the actual Microsoft Teams + SharePoint work behind the app:
assigning/unassigning numbers, uploading new number ranges, and exporting
inventory + reference data for import into Dataverse. The current, detailed reference for all eleven runbooks is
[runbooks/README.md](../runbooks/README.md); where it differs from this page, it is authoritative.

> **Source of truth.** All runbooks below use the **PowerShell 7.2** runtime and
> the account's **system-assigned managed identity**. The version-controlled
> source is committed in this repo under [`runbooks/`](../runbooks/README.md) and
> was exported from the live account, keep the two in sync.

- **Automation account:** `AA-Teams-Telephony-Manager`
- **Resource group:** `RG-Teams_Telephony-Manager`

For account/identity/module setup see [AZURE-AUTOMATION.md](AZURE-AUTOMATION.md).

---

## 1. Runbook inventory

| Runbook | Source | Purpose | Started by (typical) |
| --- | --- | --- | --- |
| `TTM-PSTNAssignment` | [`runbooks/TTM-PSTNAssignment.ps1`](../runbooks/TTM-PSTNAssignment.ps1) | Assign a Teams Phone licence + Direct Routing number to a user and grant the supplied policies. | Assignment flow |
| `TTM-PSTNUnassignment` | [`runbooks/TTM-PSTNUnassignment.ps1`](../runbooks/TTM-PSTNUnassignment.ps1) | Remove the user's number, clear the three policies, remove the Teams Phone licence. | Unassignment flow |
| `TTM-UploadPhoneNumbers` | [`runbooks/TTM-UploadPhoneNumbers.ps1`](../runbooks/TTM-UploadPhoneNumbers.ps1) | Upload added ranges to Teams as Direct Routing numbers with their range tag; numbers Teams already has are never changed. | `ProcessRangeImport` flow |
| `TTM-UploadExtensionNumbers` | [`runbooks/TTM-UploadExtensionNumbers.ps1`](../runbooks/TTM-UploadExtensionNumbers.ps1) | Upload Direct Routing extension numbers (`+base;ext=NNN`). | `ProcessExtensionImport` flow |
| `TTM-ReleasePhoneNumbers` | [`runbooks/TTM-ReleasePhoneNumbers.ps1`](../runbooks/TTM-ReleasePhoneNumbers.ps1) | Release approved, unassigned numbers (and extensions) from Teams and verify each is gone. | `ProcessInventoryOffboarding` flow |
| `TTM-CheckAccess` | [`runbooks/TTM-CheckAccess.ps1`](../runbooks/TTM-CheckAccess.ps1) | Read-only test of what the managed identity can do. | Started by hand |
| `Export-PhoneNumberAssignments` | [`runbooks/Export-PhoneNumberAssignments.ps1`](../runbooks/Export-PhoneNumberAssignments.ps1) | Export the number inventory + assignment state to SharePoint. | Inventory import flow |
| `Export-AppliedPolicies` | [`runbooks/Export-AppliedPolicies.ps1`](../runbooks/Export-AppliedPolicies.ps1) | Export voice-enabled users and their applied policies to SharePoint. | Inventory import flow |
| `Export-VoiceRoutingPolicies` | [`runbooks/Export-VoiceRoutingPolicies.ps1`](../runbooks/Export-VoiceRoutingPolicies.ps1) | Export online voice routing policies to SharePoint. | Reference-data import flow |
| `Export-TenantDialPlans` | [`runbooks/Export-TenantDialPlans.ps1`](../runbooks/Export-TenantDialPlans.ps1) | Export tenant dial plans to SharePoint. | Reference-data import flow |
| `Export-TeamsCallingPolicies` | [`runbooks/Export-TeamsCallingPolicies.ps1`](../runbooks/Export-TeamsCallingPolicies.ps1) | Export Teams calling policies to SharePoint. | Reference-data import flow |

> The solution is scoped to **Direct Routing** numbers. The account also retains
> older PowerShell 5.1 runbooks (`PSTNAssignment`, `PSTNUnassignment`, `Get*`)
> that predate this 7.2 set; they are **not** part of the current solution.

---

## 2. Provisioning runbooks

### `TTM-PSTNAssignment`

**Inputs**

| Parameter | Type | Meaning |
| --- | --- | --- |
| `UserId` | string (required) | Entra object id / UPN of the assignee. |
| `PhoneNumber` | string (required) | E.164 number. |
| `PhoneNumberType` | string (default `DirectRouting`) | `ValidateSet` allows `DirectRouting` only. |
| `OnlineVoiceRoutingPolicy` | string | Granted only if supplied. |
| `TenantDialPlan` | string | Granted only if supplied. |
| `TeamsCallingPolicy` | string | Granted only if supplied. |

**Logic**

1. `Connect-MicrosoftTeams -Identity`; obtain a Microsoft Graph token from the
   `IDENTITY_ENDPOINT` REST endpoint (Az.Accounts is intentionally not imported).
2. Resolve the user in Graph (`id`, `mail`, `usageLocation`, `assignedLicenses`).
3. Assign the **Teams Phone licences** if missing (two SKU ids), waiting ~30s
   after each assignment.
4. Grant each **provided** policy (voice routing, dial plan, calling policy).
5. `Set-CsPhoneNumberAssignment` with up to **3 attempts** (60s backoff); a probe
   with `Get-CsOnlineUser` runs between attempts.
6. Emit a JSON results array (see §4).

### `TTM-PSTNUnassignment`

**Input:** `UserId` (required).

**Logic**

1. `Connect-MicrosoftTeams -Identity`; Graph token via `IDENTITY_ENDPOINT`.
2. `Remove-CsPhoneNumberAssignment -Identity <UserId> -RemoveAll`.
3. Clear the three policies by granting `$null`
   (`Grant-CsOnlineVoiceRoutingPolicy` / `Grant-CsTenantDialPlan` /
   `Grant-CsTeamsCallingPolicy`).
4. Remove the Teams Phone licence (`MCOEV` SKU part number).
5. Emit a JSON results array (see §4).

```mermaid
flowchart TD
  Start([Runbook start]) --> Conn[Connect-MicrosoftTeams -Identity]
  Conn --> Graph[Graph token via IDENTITY_ENDPOINT]
  Graph --> Branch{Runbook}
  Branch -->|Assignment| A1[Assign Teams Phone licence if missing]
  A1 --> A2[Grant supplied policies]
  A2 --> A3[Set-CsPhoneNumberAssignment with retries]
  Branch -->|Unassignment| U1[Remove-CsPhoneNumberAssignment -RemoveAll]
  U1 --> U2[Clear policies grant null]
  U2 --> U3[Remove Teams Phone licence MCOEV]
  A3 --> JSON[(Emit JSON results array)]
  U3 --> JSON
  JSON --> End([Complete])
```

---

## 3. Inventory / export runbooks

All take `SharePointSiteURL` and `DocLib` and write a CSV (replace mode) under the
`TeamsTelephonyManagerFiles` folder of the document library. They connect with
both `Connect-AzAccount -Identity` and `Connect-MicrosoftTeams -Identity`.

| Runbook | Extra params | Output CSV |
| --- | --- | --- |
| `Export-PhoneNumberAssignments` | – | `AvailablePhoneNumbers.csv` |
| `Export-AppliedPolicies` | – | `AppliedPolicies.csv` |
| `Export-VoiceRoutingPolicies` | – | `VoiceRoutingPolicies.csv` |
| `Export-TenantDialPlans` | – | `TenantDialPlans.csv` |
| `Export-TeamsCallingPolicies` | – | `TeamsCallingPolicies.csv` |


The export CSVs are subsequently imported into Dataverse by the solution's
SharePoint/Dataverse import flows, which populate `vn_phonenumbers`,
`vn_voiceroutingpolicies`, `vn_tenantdialplans` and `vn_teamscallingpolicies`.

---

## 4. Provisioning output contract (write-back)

`TTM-PSTNAssignment` / `TTM-PSTNUnassignment` do **not** write to Dataverse
directly. They emit a JSON array to the job output; the calling flow parses it and
updates the audit record. Each element:

```json
{
  "assignmenttype": "Phone Number",
  "assignmentidentity": "+14255550123",
  "assignmentstatus": true,
  "assignmenterrormsg": ""
}
```

The app treats a phone row as **locked / processing** until its latest matching
history record's `vn_assignmentstatus` becomes a terminal value, one of
`Completed` / `Complete` / `Failed` / `Fail` (see the app's
`COMPLETED_HISTORY_STATUSES` rule). The flow maps the JSON `assignmentstatus`
booleans to that terminal status.

| Outcome | Terminal `vn_assignmentstatus` |
| --- | --- |
| All actions succeeded | `Completed` |
| Any action failed | `Failed` |

> Until a terminal status is written, the Phone Number Management screen shows the
> row as **Processing** with a lock indicator and hides the action buttons.

---

## 5. Teams / Graph cmdlets used

| Step | Cmdlet / call |
| --- | --- |
| Connect Teams | `Connect-MicrosoftTeams -Identity` |
| Graph token (provisioning) | `Invoke-RestMethod` against `IDENTITY_ENDPOINT` |
| Connect Azure (export) | `Connect-AzAccount -Identity` |
| Assign number | `Set-CsPhoneNumberAssignment -Identity <UserId> -PhoneNumber <e164> -PhoneNumberType DirectRouting` |
| Remove number | `Remove-CsPhoneNumberAssignment -Identity <UserId> -RemoveAll` |
| Voice routing policy | `Grant-CsOnlineVoiceRoutingPolicy -Identity <UserId> -PolicyName <name|$null>` |
| Tenant dial plan | `Grant-CsTenantDialPlan -Identity <UserId> -PolicyName <name|$null>` |
| Teams calling policy | `Grant-CsTeamsCallingPolicy -Identity <UserId> -PolicyName <name|$null>` |
| Licence assign/remove | Graph `assignLicense` (assign) / `licenseDetails` + `assignLicense` (remove `MCOEV`) |
| Export reads | `Get-CsOnlineUser`, `Get-CsPhoneNumberAssignment`, `Get-CsTeamsCallingPolicy`, `Get-CsTenantDialPlan`, `Get-CsOnlineVoiceRoutingPolicy` |

---

## 6. Version control & change management

- Edit the source under [`runbooks/`](../runbooks/README.md), review the change,
  then publish to the Automation account (keep the two in sync). The
  [runbooks/README.md](../runbooks/README.md) has deploy/redeploy and re-export
  commands.
- Record, alongside each runbook: the **module version**, the **runtime (7.2)**,
  the **managed identity** it uses, and the **parameter contract** above.
- Treat runbook edits as releases: test in the Test pane, publish, and note the
  change against the affected behaviour.

---

## 7. Testing a runbook change

1. Use the Automation **Test pane** with representative parameters.
2. For provisioning runbooks, verify in the Teams admin center /
   `Get-CsPhoneNumberAssignment` that the number, policies, and licence are
   applied/cleared, and that the JSON output reflects the outcome.
3. For export runbooks, confirm the CSV is written to the SharePoint
   `TeamsTelephonyManagerFiles` folder and the import flow picks it up.
4. Check the **Jobs** log for warnings/errors; resolve before publishing.

---

## 8. Known considerations

| Topic | Note |
| --- | --- |
| Number type | Scoped to **Direct Routing**; the assignment runbook's `ValidateSet` rejects other types. |
| Licensing | Assignment assigns Teams Phone SKUs if missing and waits for propagation; `usageLocation` must be set or licence assignment can fail. |
| Retries | Number assignment retries 3× with 60s backoff to absorb provisioning lag. |
| Assembly conflict | Provisioning runbooks avoid `Az.Accounts` (conflicts with MicrosoftTeams in reused sandboxes) and use the `IDENTITY_ENDPOINT` REST flow for Graph. |
| Eventual consistency | Teams changes can lag; the app's Processing state covers this window until the flow writes a terminal status. |
| Throttling | Export of applied policies is capped (`ResultSize` 100000); increase only if the tenant exceeds it. |
