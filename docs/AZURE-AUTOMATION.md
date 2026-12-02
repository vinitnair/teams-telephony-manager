# Azure Automation setup

How to set up the **Azure Automation** account and runbook(s) that perform the
**Microsoft Teams** side of telephony provisioning for this solution. Dataverse
is the system of record; Azure Automation applies the changes in Teams.

> ⚠️ **Scope note.** The runbook *source* lives in the Azure Automation account,
> **not** in this repository. This document covers the account/identity/module
> setup and the invocation wiring. The runbook logic and its input/output
> contract are documented in [RUNBOOKS.md](RUNBOOKS.md). Values marked *(confirm)*
> must be verified against the customer's actual account.

---

## 1. Where it fits

```mermaid
sequenceDiagram
  participant App as Code app
  participant DV as Dataverse
  participant Flow as ProcessInitiatedAssignment
  participant AA as Azure Automation runbook
  participant Teams as Microsoft Teams

  App->>DV: assign/unassign (write phone + audit)
  DV-->>Flow: row-change trigger
  Flow->>AA: start runbook (number, user, policies, action)
  AA->>Teams: apply via Teams PowerShell
  AA-->>DV: (optional) write back status
```

The flow [`ProcessInitiatedAssignment`](SOLUTION-COMPONENTS.md#6-power-automate-cloud-flows)
invokes the runbook; the runbook signs in to Teams and applies the number
assignment and the three policies (voice routing, dial plan, calling policy), or
clears them on unassign.

---

## 2. Prerequisites

| Item | Notes |
| --- | --- |
| Azure subscription | Recorded in env var `vn_AzureSubscriptionID`. |
| Resource group | Recorded in env var `vn_AzureResourceGroupName`. |
| Microsoft Teams admin rights for the runbook identity | To run Teams telephony cmdlets. |
| Teams Phone licensing | For the numbers/users being provisioned. |
| Power Automate **Azure Automation** connector | Used by the flow to start the runbook. |

---

## 3. Create the Automation account

Portal: **Create resource → Automation** → choose the subscription and resource
group that match the env vars → name it to match `vn_AutomationAccountName`.

CLI equivalent:

```bash
az automation account create \
  --name "<vn_AutomationAccountName>" \
  --resource-group "<vn_AzureResourceGroupName>" \
  --location "<region>"   # (confirm)
```

Record the three identifiers into the solution environment variables
(`vn_AutomationAccountName`, `vn_AzureResourceGroupName`, `vn_AzureSubscriptionID`)
so the flow can resolve the runbook target. See [DEPLOYMENT.md](DEPLOYMENT.md) §4.

---

## 4. Identity for the runbook (sign-in to Teams)

Choose **one** authentication model and keep it consistent in the runbook:

### Option A: System-assigned managed identity (recommended)

1. On the Automation account → **Identity** → turn **System assigned** *On*.
2. Grant that identity the Teams permissions it needs to run telephony cmdlets
   *(confirm with the customer's identity team, typically a Teams Administrator
   directory role or the equivalent application permissions for Teams PowerShell)*.
3. In the runbook, connect with the managed identity:

   ```powershell
   Connect-MicrosoftTeams -Identity
   ```

### Option B: Service principal (app registration) with a secret/certificate

1. Register an app, grant it the required Teams permissions, and store its
   credentials in an **Automation Credential** or **Azure Key Vault**.
2. Connect in the runbook using the app id + tenant + secret/certificate.

> Prefer **managed identity** to avoid secret rotation. Whichever you choose,
> apply **least privilege**.

---

## 5. Import the Teams PowerShell module

The runbook depends on the **MicrosoftTeams** PowerShell module.

1. Automation account → **Modules** → **Add a module** → Browse gallery →
   **MicrosoftTeams** → import.
2. Pin a known-good module version *(confirm)* and re-import after major upgrades
   so runbook behaviour stays stable.
3. Ensure the runtime version (PowerShell 7.x recommended) matches the module.

> If your tenant requires a specific Teams module version for the telephony
> cmdlets you use, record it alongside `vn_AutomationAccountName` in the
> environment runbook notes.

---

## 6. Create & publish the runbooks

The solution uses eleven **PowerShell 7.2** runbooks (see
[RUNBOOKS.md](RUNBOOKS.md) for the full inventory). For each:

1. Automation account → **Runbooks** → **Create a runbook** → type **PowerShell**
   → runtime **7.2**.
2. Paste the contents of the matching file under
   [`runbooks/`](../runbooks/README.md) (e.g.
   [`runbooks/TTM-PSTNAssignment.ps1`](../runbooks/TTM-PSTNAssignment.ps1),
   [`runbooks/TTM-PSTNUnassignment.ps1`](../runbooks/TTM-PSTNUnassignment.ps1),
   the `TTM-Upload*`, `TTM-ReleasePhoneNumbers` and `Export-*` runbooks).
3. **Test pane** → run with sample parameters → confirm it connects to Teams and
   performs the action.
4. **Publish** the runbook.

For parameters, prerequisites (managed identity, MicrosoftTeams + Az.Accounts
modules), CLI deploy, and re-export commands, see
[`runbooks/README.md`](../runbooks/README.md).

---

## 7. Wire the flows to the runbooks

The assignment / unassignment flows start `TTM-PSTNAssignment` /
`TTM-PSTNUnassignment` on each change; the add-numbers, offboarding and import flows start
`TTM-UploadPhoneNumbers`, `TTM-UploadExtensionNumbers`, `TTM-ReleasePhoneNumbers` and the `Export-*` runbooks. Two common patterns:

| Pattern | How | When to use |
| --- | --- | --- |
| **Azure Automation connector action** ("Create job") | The flow action targets the subscription/RG/account/runbook and passes parameters. | Standard; uses the connector bound at import. |
| **Webhook** | The runbook exposes a webhook URL; the flow POSTs the payload. | When the connector is unavailable or a decoupled trigger is preferred. |

After import, **re-bind the Azure Automation connection** and confirm the
action's subscription / resource group / account / runbook fields resolve to the
target environment's values. The parameter contracts are in
[RUNBOOKS.md](RUNBOOKS.md) §2–§3.

> If using a webhook, treat the URL as a **secret** and store it in a connection
> reference or Key Vault, never hard-code it.

---

## 8. Scheduling

The provisioning runbooks are **event-driven** (started per assignment) and do
**not** need a schedule. The `Export-*` / inventory runbooks run on demand from
the import flows; if your environment schedules the import pipeline, schedule the
**flow** (e.g. `StartImport`), not the runbooks.

---

## 9. Logging, monitoring & alerting

- **Job history** (Automation account → Jobs) shows every run with Output, All
  Logs, Errors, and Warnings. Enable **Verbose**/**Progress** logging on the
  runbook while validating.
- Send Automation logs/metrics to a **Log Analytics workspace** (Diagnostic
  settings) for retention and querying *(recommended)*.
- Configure an **alert** on failed jobs so Teams-side failures are noticed even
  when the Dataverse write succeeded.
- The import path separately emails `vn_AdminEmail` on failure (flow side).

---

## 10. Networking

Default Azure-hosted runbook workers reach the Teams/Graph endpoints over the
public Microsoft network. If the customer mandates private networking or fixed
egress, deploy a **Hybrid Runbook Worker** in their network and target the
runbook to that worker group *(confirm requirement with the network team)*.

---

## 11. Security checklist

- [ ] Managed identity (preferred) or service principal with **least-privilege**
      Teams permissions.
- [ ] Module version pinned and recorded.
- [ ] Webhook URLs / credentials stored as secrets (Key Vault / connection
      references), never in source.
- [ ] Diagnostic logging to Log Analytics enabled.
- [ ] Failed-job alerting configured.
- [ ] Runbook source kept in version control (see [RUNBOOKS.md](RUNBOOKS.md) §6).

---

## 12. Troubleshooting

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Dataverse updates but Teams does not change | Runbook not invoked, or failed | Check the flow run history, then the Automation **Jobs** for an error. |
| Runbook fails at `Connect-MicrosoftTeams` | Identity lacks Teams permission, or module missing | Verify the identity's Teams role and that **MicrosoftTeams** is imported. |
| "Module not found / cmdlet not recognised" | Module not imported or wrong runtime | Import the module for the runbook's PowerShell runtime version. |
| Flow can't find the runbook | Env vars point at the wrong account/RG/sub, or connection not re-bound | Reconcile `vn_AutomationAccountName` / `vn_AzureResourceGroupName` / `vn_AzureSubscriptionID` and re-bind the connection. |
| Intermittent throttling | Teams service throttling under load | Add retry/backoff in the runbook; avoid tight bulk loops. |
