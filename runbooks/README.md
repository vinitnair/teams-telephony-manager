# Runbooks

The cloud flows call ten Azure Automation runbooks (an eleventh, `TTM-CheckAccess`, is a read-only access test). Import all eleven into **one** Automation account (the account named
in `vn_AutomationAccountName`) using the same names as the file names without `.ps1`.

Install the runbooks **before** importing the solution: the flows are saved against the runbooks' parameters. Wait about
3 minutes after publishing. See [../docs/AZURE-AUTOMATION.md](../docs/AZURE-AUTOMATION.md) for the account, identity and
module set-up.

## Set up the Automation account

- **Runtime:** PowerShell 7.2 for every runbook.
- **Modules** (Automation account, Modules, runtime 7.2): `MicrosoftTeams` (version 7.8 or later, installed for the **PowerShell 7.2** runtime) and `Az.Accounts` (included with the runtime).
- **Identity:** turn on the account's system-assigned managed identity. Every runbook signs in with it, so there are no
  stored credentials.
- **Rights for that identity (least privilege):**
  - Microsoft Entra role **Teams Telephony Administrator**. This is enough for the number, policy and release commands;
    do not use Global Administrator or Teams Administrator unless your tenant needs it.
  - Microsoft Graph application permissions: **User.Read.All** (reads the user and the licence details) and
    **LicenseAssignment.ReadWrite.All** (adds or removes the Teams Phone licence). Do **not** grant *User.ReadWrite.All*:
    it also allows editing and deleting users, which these runbooks never do.
  - SharePoint: grant **Sites.Selected** on the Graph API, then give the identity the *write* role on the one export site
    only. Do **not** grant *Sites.ReadWrite.All*, which covers every site in the tenant.
- **Keep the account private.** Do not give people the Automation Contributor role or let them start jobs by hand; only
  the flows (through the Azure Automation connection) should start these runbooks, because the runbooks act with the
  identity's rights.
- **Publish** each runbook after importing it. A runbook left in draft is not started by the flows.
- **Licence setting.** The Automation variable `TTM-TeamsPhoneLicenseSkus` (default `MCOEV`, Teams Phone Standard) lists the
  licence SKU part numbers added when a number is assigned and removed when it is unassigned. A user who already has Phone
  System through any licence (for example Microsoft 365 E5) is not given another. Set it to an empty value if licences are
  handled another way (for example group-based licensing): the solution then never changes licences. Also add
  `Organization.Read.All` (read-only) to the identity's Graph permissions: it is needed to look up the SKU.
- **Do not run a runbook before the permissions are granted.** A managed identity caches its tokens.

## The runbooks

| Runbook | Used by | What it does | Inputs (set by the flow) |
| --- | --- | --- | --- |
| `TTM-PSTNAssignment` | `ProcessInitiatedAssignment` | Assigns a Direct Routing number to a user, adds the Teams Phone licence and applies the chosen policies. If the licence step fails, nothing else is assigned and each skipped step is reported as failed. Refuses (changing nothing) when the number is held by someone else or the user already holds another number, and puts the previous policies back if the assignment fails. | `UserId`, `PhoneNumber`, optional `OnlineVoiceRoutingPolicy`, `TenantDialPlan`, `TeamsCallingPolicy` |
| `TTM-PSTNUnassignment` | `ProcessInitiatedAssignment` | Removes the number and the three policies from the user and removes the Teams Phone licence. It refuses to do anything unless the user really holds that number in Teams. Messages name the person, not the object id. | `UserId`, `PhoneNumber` |
| `TTM-ReleasePhoneNumbers` | `ProcessInventoryOffboarding` | Releases approved, unassigned numbers (including `+base;ext=NNN` extension numbers) from Teams and verifies each one is gone. | `TelephoneNumbers` |
| `TTM-UploadPhoneNumbers` | `ProcessRangeImport` | Uploads added ranges to Teams as Direct Routing numbers with their range tag. Numbers Teams already lists are never uploaded again or changed; each range is checked again afterwards and reported as `Uploaded`, `AlreadyInTeams`, `PartiallyUploaded` or `Failed`. At most 10,000 numbers per range and 30,000 per job. | `Ranges` (plain text: `first~last~tag`, ranges separated by `;`) |
| `TTM-UploadExtensionNumbers` | `ProcessExtensionImport` | Uploads Direct Routing extension numbers (`+base;ext=NNN`) to Teams. Numbers Teams already lists are never uploaded again or changed; the missing ones go in one upload order, then every base number is checked again and reported as `Uploaded`, `AlreadyInTeams`, `PartiallyUploaded` or `Failed`. The base number itself is never uploaded. At most 1,000 extensions per base number and 3,000 per job. | `Extensions` (plain text: `base~ext,ext,...`, base numbers separated by `;`) |
| `TTM-CheckAccess` | Started by hand | Proves what the managed identity can really do: signs in to Teams and Graph, reads users and licence SKUs, sends an **empty** licence change (nothing is changed) and writes then deletes one small file in the export library. Run it by hand or through the script; the flows never call it. | `TestUserId`, `SharePointSiteUrl`, `SharePointLibrary` |
| `Export-PhoneNumberAssignments` | `StartImport` | Exports every phone number with its status, user and range tag as CSV pages to SharePoint. It asks Teams for "the numbers after the last one" (Teams returns them in order) instead of skipping ahead, so it takes minutes for 200,000 numbers. | `SharePointSiteURL`, `DocLib` |
| `Export-AppliedPolicies` | `StartImport` | Exports the policies applied to each assigned user, including meeting-room and resource accounts and disabled accounts that still hold a number. An extension number keeps its `;ext=` part, so each extension gets its own policies. Prints how many numbers have a holder it could not read. | `SharePointSiteURL`, `DocLib` |
| `Export-TeamsCallingPolicies` | `StartImport` | Exports the Teams calling policies. | `SharePointSiteURL`, `DocLib` |
| `Export-TenantDialPlans` | `StartImport` | Exports the tenant dial plans. | `SharePointSiteURL`, `DocLib` |
| `Export-VoiceRoutingPolicies` | `StartImport` | Exports the online voice routing policies. | `SharePointSiteURL`, `DocLib` |

## Check the setup

Start `TTM-ReleasePhoneNumbers` from the Azure portal with a number that does not exist, for example `+10000000000`. It
should finish with the result `AlreadyAbsent` and change nothing.
