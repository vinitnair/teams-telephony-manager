# Deployment & setup guide

This guide walks a new operator through deploying the **Teams Telephony
Management** solution into a Microsoft Power Platform environment from a clean
start, and through redeploying it to a *different* environment for reuse.

It is written for the handover: every environment-specific value is called out
so you can swap it without reading the code.

---

## 1. What gets deployed

The asset has two halves that are deployed together:

| Half | What it is | Tooling |
| --- | --- | --- |
| **Power Apps code app** | The React/TypeScript front end in this repo (`src/`). Runs as a Power Apps *code app* hosted by the Power Platform. | `pac code push` |
| **Dataverse solution** | Tables, relationships, environment variables, connection references, and the four Power Automate cloud flows. | `pac solution import` |

The code app and the solution share the same Power Platform environment and the
same Dataverse database.

---

## 2. Prerequisites

### Tooling (on the operator's machine)

| Tool | Purpose | Notes |
| --- | --- | --- |
| **Node.js 20+** and npm | Build the code app | `node --version` |
| **Power Platform CLI (`pac`)** | Push the code app, import the solution | `pac install latest` or the VS Code extension |
| **Azure CLI (`az`)** | Acquire Dataverse tokens for `scripts/dv-lock-setup.ps1` | Optional; only needed if you run the lock-setup script manually |
| **PowerShell 5.1+ / `pwsh`** | Run the helper scripts | Windows ships 5.1; `pwsh` (7+) recommended |

### Target environment

- A **Power Platform environment** with a **Dataverse** database.
- Maker/admin rights to import unmanaged solutions and publish customizations.
- The following **connectors** available to the importing user (connections are
  (re)created during import):
  - **Microsoft Dataverse**: all flows and the code app.
  - **Office 365 Users**: the code app reads the signed-in user's profile and
    searches the Entra directory.
  - **SharePoint**: inventory file ingestion (`ImportInventoryFile`).
  - **Office 365 Outlook**: admin error-notification emails (`ImportInventoryFile`).
  - **Azure Automation**: runbook invocation for the Teams PowerShell side of
    assignment processing (`ProcessInitiatedAssignment`, import flows).
- An **Azure Automation account** with the Teams telephony runbook(s) and a
  **SharePoint site + document library** for inventory files (see environment
  variables below).

---

## 3. First-time deployment

### 3.1 Authenticate `pac`

```powershell
pac auth create --environment "https://<your-org>.crm<region>.dynamics.com"
pac auth list        # confirm the active profile points at the target env
```

### 3.2 Configure the code app for the target environment

`power.config.json` (repo root) binds the code app to a specific environment and
app registration. Update these values for the target environment:

| Field | Meaning |
| --- | --- |
| `environmentId` | Target Power Platform environment id |
| `appId` | The code app's logical id in that environment |
| `dataSources[].connectionId` (Office 365 Users) | The connection id created for the connector in the target env |

> Tip: the simplest way to regenerate these is to run `pac code init` /
> `pac code add-data-source` against the new environment, which rewrites
> `power.config.json` and the `.power/schemas/**` cache for you.

### 3.3 Import the Dataverse solution

Import the solution package (tables, flows, environment variables, connection
references) **before** pushing the code app, so the data sources exist. The repo
bundles the latest unmanaged package under [`solution/`](../solution/README.md):

```powershell
pac solution import `
  --path ".\solution\TeamsTelephonyManagerSolution_unmanaged.zip" `
  --publish-changes `
  --activate-plugins
```

During (or right after) import you will be prompted to bind **connection
references** to real connections, and to supply **environment variable** values
(section 4).

### 3.4 Create the record-lock table

The cross-user concurrency lock table (`vn_recordlock`) and its alternate key are
provisioned by a helper script (it is not part of the importable schema because
it needs an asynchronously-activated alternate key):

```powershell
# Targets the build-time env by default; override for a new environment:
pwsh ./scripts/dv-lock-setup.ps1 -Step create -Org "https://<your-org>.crm<region>.dynamics.com"
pwsh ./scripts/dv-lock-setup.ps1 -Step status   # wait until the key shows "Active"
pwsh ./scripts/dv-lock-setup.ps1 -Step publish
```

You can also set `DATAVERSE_ORG_URL` / `DATAVERSE_SOLUTION_NAME` instead of
passing `-Org` / `-SolutionUniqueName` each time.

### 3.5 Build and push the code app

```powershell
npm install
npm run build
pac code push --solutionName "Teams Telephony Manager Solution"
```

`pac code push` publishes the front end and (re)registers its Dataverse data
sources against the published canvas app.

### 3.6 Create and assign the Telephony Team security role

Telephony-team users (who assign/unassign numbers and policies in the app) need
the least-privilege **Telephony Team User** role. The solution owner (admin)
needs no separate role, the admin owns the components and supplies the flow
connection references.

```powershell
pwsh ./scripts/dv-security-role.ps1 -Step create -Org "https://<your-org>.crm<region>.dynamics.com"
pwsh ./scripts/dv-security-role.ps1 -Step prune    # remove any privilege not in the matrix
pwsh ./scripts/dv-security-role.ps1 -Step publish
```

Then assign the role to each telephony-team member (Users + permissions → Manage
roles). Re-run `-Step create` after importing into a new environment (privilege
ids differ per environment). Full details: [SECURITY-ROLE.md](SECURITY-ROLE.md).

For a quick test account you can provision a single user with only this role
(stripping any others) and share the app with them:

```powershell
pwsh ./scripts/assign-test-user-role.ps1 -Org "https://<your-org>.crm<region>.dynamics.com" -UserMatch "<upn-or-name>" -Apply
# Shares the code app (CanView) with the test user (ids from power.config.json):
pwsh ./scripts/share-app.ps1 -AppId "<app-id>" -EnvId "<environment-id>" -PrincipalObjectId "<user-aad-object-id>"
```

### 3.7 Deploy the Azure Automation runbooks

Import the eleven **PowerShell 7.2** runbooks under [`runbooks/`](../runbooks/README.md)
(`TTM-PSTNAssignment`, `TTM-PSTNUnassignment`, `TTM-ReleasePhoneNumbers`,
`TTM-UploadPhoneNumbers`, `TTM-UploadExtensionNumbers`, `TTM-CheckAccess` and the five
`Export-*` runbooks) into the Azure Automation account and publish them, then
confirm the assignment, offboarding, add-numbers and import flows target them.
See [AZURE-AUTOMATION.md](AZURE-AUTOMATION.md) and
[`runbooks/README.md`](../runbooks/README.md).

### 3.8 Verify

- Open the app from the Power Apps maker portal (or `pac code run`).
- The dashboard loads KPIs, Phone Number Management lists numbers, and History
  loads past assignments.
- Trigger an inventory import and confirm the admin email arrives on failure.

---

## 4. Environment variables

Set these on the solution after import (Maker portal → Solutions → *this
solution* → environment variables, or `pac` / Web API). All are **String** type.

| Schema name | Required | Purpose |
| --- | --- | --- |
| `vn_DataverseWebApiUrl` | **Yes** | Base Dataverse Web API URL of the target environment, e.g. `https://<org>.crm<region>.dynamics.com/api/data/v9.2/`. Used by the flows to call Dataverse. |
| `vn_AdminEmail` | **Yes** | Recipient for `ImportInventoryFile` failure notifications. Receives a detailed email with full error context whenever any import phase fails. |
| `vn_SharePointSiteURL` | No | SharePoint site that hosts the inventory document library. |
| `vn_SharePointDocumentLibraryName` | No | Document library name within the site that holds inventory files. |
| `vn_AutomationAccountName` | No | Azure Automation account that hosts the Teams telephony runbook(s). |
| `vn_AzureResourceGroupName` | No | Resource group containing the Automation account. |
| `vn_AzureSubscriptionID` | No | Subscription containing the Automation account. |

> The "No" rows are only optional in the schema; they are **functionally
> required** for the inventory-import and Azure Automation runbook paths to work.
> Populate them for a fully working deployment.

---

## 5. The cloud flows

Imported with the solution (Solutions → flows). Re-bind connections after import.

| Flow | Trigger | Responsibility |
| --- | --- | --- |
| `StartImport` | Manual / scheduled | Entry point that kicks off the inventory import pipeline. |
| `ImportInventoryFile` | Called by `StartImport` | Reads the inventory file from SharePoint, splits records by which policies are present, and bulk-upserts phone numbers into Dataverse (`UpsertMultiple`, chunked at 500). Emails `vn_AdminEmail` on any failure. |
| `ProcessInitiatedAssignment` | Dataverse row change | On assign, writes the user + the three policy lookups onto the phone record; on unassign, clears them. Invokes the Azure Automation runbook for the Teams side. |
| `ProcessRangeImport` | Dataverse row (add-ranges request) | Re-validates a request from **Add Numbers**, creates missing country/site rows, adds numbers in batches, uploads them to Teams (`TTM-UploadPhoneNumbers`), records the result and emails the requester (admin in Cc). |
| `ProcessExtensionImport` | Dataverse row (add-extensions request) | Adds extension numbers under their base number (`TTM-UploadExtensionNumbers`); an extension takes its base number's site. |
| `ProcessInventoryOffboarding` | Dataverse row (removal request) | Works out the exact numbers server-side, refuses assigned numbers and bases that still have extensions, asks the approver, then releases the numbers in Teams (`TTM-ReleasePhoneNumbers`) and deletes the rows. |

See [ARCHITECTURE.md](ARCHITECTURE.md) for how these fit together.

---

## 6. Redeploying to a new environment (reuse checklist)

Everything that is environment-specific lives in a small number of places. To
stand the asset up in a different tenant/environment, swap:

| Where | What to change |
| --- | --- |
| `power.config.json` | `environmentId`, `appId`, and the Office 365 Users `connectionId`. |
| `scripts/dv-lock-setup.ps1` | Pass `-Org` (or set `DATAVERSE_ORG_URL`); pass `-SolutionUniqueName` if the solution name differs. |
| Environment variables (section 4) | All values point at the new SharePoint site, Automation account, subscription, admin mailbox, and Dataverse URL. |
| Connection references | Re-bind every flow connection and the code app's Office 365 Users connection to connections in the new environment. |
| Solution publisher/prefix | If you re-create the solution from scratch in a new tenant, the `vn_` prefix may differ; the code/script read the prefix dynamically where possible. |

No source code changes are required to redeploy, only configuration.

---

## 7. Repeatable packaging & deploy

To produce a fresh importable package from a working environment and re-import
it (the loop used during development), see `scripts/deploy-solution.ps1`:

```powershell
# Export the unmanaged solution, repackage as a zip, and import it elsewhere.
pwsh ./scripts/deploy-solution.ps1 -Org "https://<your-org>.crm<region>.dynamics.com" -SolutionName "TeamsTelephonyManagerSolution"
```

Bump the solution version (`solution.xml` `<Version>`) before each re-import so
the platform treats it as an upgrade rather than a no-op.

---

## 8. Local development

```powershell
npm install     # install dependencies
npm run dev     # local dev server (http://localhost:3000)
npm run build   # type-check (tsc) + production build (vite)
npm run lint    # ESLint
```

The dev server still talks to the **live** Dataverse environment that
`power.config.json` points at, there is no mock data layer.
