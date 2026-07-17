# Runbooks

Version-controlled **source of truth** for the **Azure Automation** runbooks that
perform the Microsoft Teams + SharePoint side of telephony management. These were
exported from the live Automation account and committed here for change review
and redeploy. Keep this folder in sync with the published copies.

- **Automation account:** `AA-Teams-Telephony-Manager`
- **Resource group:** `RG-Teams_Telephony-Manager`
- **Runtime:** PowerShell **7.2** (all runbooks below)
- **Identity:** the account's **system-assigned managed identity**

See also: [docs/RUNBOOKS.md](../docs/RUNBOOKS.md) (contract & logic) and
[docs/AZURE-AUTOMATION.md](../docs/AZURE-AUTOMATION.md) (account/identity/module
setup).

---

## Contents

| File | Purpose | Started by (typical) |
| --- | --- | --- |
| `TTM-PSTNAssignment.ps1` | Assign a Teams Phone licence + Direct Routing number to a user and (optionally) grant the three policies. Retries the number assignment. | Assignment flow |
| `TTM-PSTNUnassignment.ps1` | Remove the user's phone number, clear the three policies, and remove the Teams Phone licence. | Unassignment flow |
| `Add-NewPhoneNumbers.ps1` | Upload a contiguous range of Direct Routing numbers to the Teams inventory, tag them, and export the range to `NewlyAddedPhoneNumbers.csv` in SharePoint. | Bulk number upload flow |
| `Export-PhoneNumberAssignments.ps1` | Export the Teams phone-number inventory + assignment state to `AvailablePhoneNumbers.csv` in SharePoint. | Inventory import flow |
| `Export-AppliedPolicies.ps1` | Export voice-enabled users and their applied policies to `AppliedPolicies.csv` in SharePoint. | Inventory import flow |
| `Export-VoiceRoutingPolicies.ps1` | Export online voice routing policies to `VoiceRoutingPolicies.csv` in SharePoint. | Reference-data import flow |
| `Export-TenantDialPlans.ps1` | Export tenant dial plans to `TenantDialPlans.csv` in SharePoint. | Reference-data import flow |
| `Export-TeamsCallingPolicies.ps1` | Export Teams calling policies to `TeamsCallingPolicies.csv` in SharePoint. | Reference-data import flow |

> This solution is scoped to **Direct Routing** numbers.

---

## Parameters

### Provisioning runbooks

`TTM-PSTNAssignment.ps1`

| Parameter | Required | Notes |
| --- | --- | --- |
| `UserId` | yes | Entra object id or UPN of the assignee. |
| `PhoneNumber` | yes | E.164. |
| `PhoneNumberType` | no (default `DirectRouting`) | `ValidateSet` is `DirectRouting` only. |
| `OnlineVoiceRoutingPolicy` | no | Granted only if supplied. |
| `TenantDialPlan` | no | Granted only if supplied. |
| `TeamsCallingPolicy` | no | Granted only if supplied. |

`TTM-PSTNUnassignment.ps1`

| Parameter | Required | Notes |
| --- | --- | --- |
| `UserId` | yes | Entra object id or UPN. Removes the number (`-RemoveAll`), clears the three policies, and removes the Teams Phone licence. |

Both emit a **JSON array** to the job output, one object per action with
`assignmenttype`, `assignmentidentity`, `assignmentstatus` (bool) and
`assignmenterrormsg`. The calling flow parses this to write status back to
Dataverse.

### Inventory / export runbooks

| Parameter | Required | Notes |
| --- | --- | --- |
| `SharePointSiteURL` | yes | Full site URL hosting the document library. |
| `DocLib` | yes | Display name of the document library. CSVs are written under the `TeamsTelephonyManagerFiles` folder in **replace** mode. |

`Add-NewPhoneNumbers.ps1` additionally takes `StartNumber` and `EndNumber`
(E.164, `EndNumber >= StartNumber`, max 10,000 per order).

---

## Prerequisites (in the Automation account)

1. **System-assigned managed identity** enabled and granted the required Teams
   telephony + Microsoft Graph rights (the provisioning runbooks assign/remove
   Teams Phone licences and read users via Graph).
2. **MicrosoftTeams** PowerShell module imported (pin a known-good version).
3. **Az.Accounts** module imported, used by the **export** runbooks
   (`Connect-AzAccount -Identity`). The **provisioning** runbooks deliberately do
   **not** import Az.Accounts (it conflicts with MicrosoftTeams assemblies in
   reused sandboxes); they get a Graph token from the `IDENTITY_ENDPOINT` REST
   endpoint instead.
4. Runtime: **PowerShell 7.2**.

---

## How identity / auth works

| Runbook group | Teams | Graph / Azure |
| --- | --- | --- |
| Provisioning (`TTM-*`) | `Connect-MicrosoftTeams -Identity` | Graph token via `IDENTITY_ENDPOINT` REST (no Az.Accounts) |
| Export / inventory | `Connect-MicrosoftTeams -Identity` | `Connect-AzAccount -Identity` |

---

## Deploy / update

Portal: Automation account → **Runbooks** → open the runbook (or create a
**PowerShell 7.2** runbook with the matching name) → paste the file contents →
**Test pane** → **Publish**.

CLI (illustrative, replace `<Name>` with the runbook name, e.g.
`TTM-PSTNAssignment`):

```powershell
az automation runbook replace-content `
  --automation-account-name "AA-Teams-Telephony-Manager" `
  --resource-group "RG-Teams_Telephony-Manager" `
  --name "<Name>" `
  --content "@.\<Name>.ps1"

az automation runbook publish `
  --automation-account-name "AA-Teams-Telephony-Manager" `
  --resource-group "RG-Teams_Telephony-Manager" `
  --name "<Name>"
```

After publishing, confirm the corresponding cloud flow's Azure Automation action
points at the runbook and passes the parameters above.

---

## Re-exporting the committed source

To refresh this folder from the live account (e.g. after an out-of-band edit):

```powershell
$sub='<subscriptionId>'; $rg='RG-Teams_Telephony-Manager'; $aa='AA-Teams-Telephony-Manager'
$t = az account get-access-token --resource https://management.azure.com --query accessToken -o tsv
$h = @{ Authorization = "Bearer $t" }
$names = 'TTM-PSTNAssignment','TTM-PSTNUnassignment','Add-NewPhoneNumbers',
         'Export-PhoneNumberAssignments','Export-AppliedPolicies',
         'Export-VoiceRoutingPolicies','Export-TenantDialPlans','Export-TeamsCallingPolicies'
foreach ($n in $names) {
  $u = "https://management.azure.com/subscriptions/$sub/resourceGroups/$rg/providers/Microsoft.Automation/automationAccounts/$aa/runbooks/$n/content?api-version=2023-11-01"
  Invoke-RestMethod -Uri $u -Headers $h | Set-Content ".\$n.ps1" -NoNewline -Encoding utf8
}
```

> Only the **PowerShell 7.2** runbooks are committed here. The account also
> contains older PowerShell 5.1 runbooks (`PSTNAssignment`, `PSTNUnassignment`,
> `GetAvailableTeamsPhoneNumbers`, `Get*`) that predate the 7.2 set; they are not
> part of the current solution source.
