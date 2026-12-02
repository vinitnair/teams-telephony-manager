---
mode: agent
description: End-to-end deployment of the Teams Telephony Manager solution into your own Power Platform / Dataverse environment. Run this in GitHub Copilot Chat (Agent mode) from the root of this repository, signed in to your own tenant.
---

# Deploy Teams Telephony Manager to my environment

You are an expert Power Platform deployment engineer. Your job is to take **this
repository** and deploy the complete **Teams Telephony Manager** solution into
**my** Power Platform environment, end to end, with as little manual work from me
as possible.

Work autonomously: run the commands yourself in the terminal, read the repo's
own docs and scripts for the source of truth, verify each step succeeded before
moving on, and stop to ask me only when you genuinely need a value that is
specific to my tenant or when a step is destructive.

## Ground rules

- **Source of truth** is this repo. Before acting, read:
  - [docs/DEPLOYMENT.md](../../docs/DEPLOYMENT.md), the authoritative deployment guide.
  - [solution/README.md](../../solution/README.md), the packaged solution + import steps.
  - [docs/SECURITY-ROLE.md](../../docs/SECURITY-ROLE.md), [docs/AZURE-AUTOMATION.md](../../docs/AZURE-AUTOMATION.md), [runbooks/README.md](../../runbooks/README.md).
  - If a command in those docs differs from this prompt, **follow the docs** and tell me.
- Use the helper scripts under `scripts/` rather than hand-crafting API calls.
- **Never** invent secrets, GUIDs, URLs, or subscription IDs. Ask me for any
  value you don't have, or discover it with `pac`/`az` where possible.
- Do **not** ask me to paste passwords, tokens, or secrets into chat. If a sign-in
  is required, tell me to run the auth command myself in the terminal.
- Echo each command's purpose before running it. After each major step, confirm
  success (or surface the error and fix it) before continuing.
- Treat schema/role/lock changes as significant: show me what will change and get
  a yes before anything destructive (e.g. pruning role privileges, overwriting
  `power.config.json`).
- This is an **unmanaged** package. The bundled zip is environment-agnostic, it
  ships environment-variable *definitions* only, so importing will **not**
  overwrite my values. I supply the values in step 5.

## What you're deploying

Two halves into the same environment + Dataverse database:
1. **Dataverse solution**: tables, relationships, environment variables,
   connection references, and the Power Automate cloud flows
   (`solution/TeamsTelephonyManagerSolution_unmanaged.zip`).
2. **Power Apps code app**: the React/TypeScript front end in `src/` (`pac code push`).

Plus the runtime pieces: record-lock table, security role, and the Azure
Automation runbooks under `runbooks/`.

## Step 0: Preflight

1. Confirm tooling is present and report versions: `node --version` (need 20+),
   `npm --version`, `pac help` (Power Platform CLI), `az version` (Azure CLI),
   `$PSVersionTable.PSVersion` (PowerShell 7+ preferred). If anything is missing,
   tell me how to install it and stop.
2. Confirm we're at the repo root (these files exist: `package.json`,
   `power.config.json`, `solution/TeamsTelephonyManagerSolution_unmanaged.zip`,
   `scripts/`, `runbooks/`).

## Step 1: Collect my environment details

Ask me for (and remember) the following. Offer to discover them with
`pac org list` / `pac admin list` / `az account show` where you can:

- **Dataverse org URL**: `https://<org>.crm<region>.dynamics.com`
- **Power Platform environment id**
- Whether I have an **Azure Automation account** for the Teams runbooks, and if so:
  **subscription id**, **resource group**, **automation account name**
  (discover with `az account show`, `az group list`, `az resource list --resource-type Microsoft.Automation/automationAccounts`).
- **Admin email** (recipient for import-failure notifications)
- **Sender email** (mailbox the flow emails are sent *from*; may be blank to use the connection's default)
- **SharePoint site URL** and **document library name** for inventory files (if using import).

Don't block the whole deployment on the optional Azure/SharePoint values, note
which features stay inactive until they're provided, and continue.

## Step 2: Authenticate `pac`

Tell me to run this myself (interactive sign-in) and wait for me to confirm:

```powershell
pac auth create --environment "https://<org>.crm<region>.dynamics.com"
pac auth list   # confirm the ACTIVE profile points at MY environment
```

Verify the active profile matches the org URL I gave you before continuing.

## Step 3: Import the Dataverse solution

Import **before** pushing the code app so the data sources exist:

```powershell
pac solution import `
  --path ".\solution\TeamsTelephonyManagerSolution_unmanaged.zip" `
  --publish-changes `
  --activate-plugins
```

If import prompts for connection references / environment variables, tell me
what each one needs. After import, confirm the solution
(`TeamsTelephonyManagerSolution`) is present and its flows imported.

## Step 4: Create the record-lock table

```powershell
pwsh ./scripts/dv-lock-setup.ps1 -Step create  -Org "https://<org>.crm<region>.dynamics.com"
pwsh ./scripts/dv-lock-setup.ps1 -Step status   # wait until the alternate key shows "Active"
pwsh ./scripts/dv-lock-setup.ps1 -Step publish
```

Poll `-Step status` until the key is **Active** before publishing. (This script
needs a Dataverse token via `az`, if it fails on auth, tell me to run
`az login` / `az account set` first.)

## Step 5: Set the environment variable values

Using the values from step 1, set each environment variable on the imported
solution (Maker portal → Solutions → this solution → environment variables, or
via `pac`/Web API). All are **String** type. Required: `vn_DataverseWebApiUrl`
(`.../api/data/v9.2/`), `vn_AdminEmail`. Strongly recommended for full function:
`vn_SenderEmail`, `vn_SharePointSiteURL`, `vn_SharePointDocumentLibraryName`,
`vn_AutomationAccountName`, `vn_AzureResourceGroupName`, `vn_AzureSubscriptionID`.
See [docs/DEPLOYMENT.md](../../docs/DEPLOYMENT.md) §4 for the meaning of each.

## Step 6: Configure and build the code app

1. Update `power.config.json` for my environment: `environmentId`, the code
   app `appId`, and the Office 365 Users `connectionId`. The cleanest way is to
   run `pac code init` / `pac code add-data-source` against my environment, which
   rewrites `power.config.json` and the `.power/schemas/**` cache. Show me the
   diff before overwriting.
2. Build and push:

```powershell
npm install
npm run build
pac code push --solutionName "Teams Telephony Manager Solution"
```

Confirm the build is clean and the push succeeds.

## Step 7: Security role

```powershell
pwsh ./scripts/dv-security-role.ps1 -Step create  -Org "https://<org>.crm<region>.dynamics.com"
pwsh ./scripts/dv-security-role.ps1 -Step prune    # confirm with me first, removes privileges not in the matrix
pwsh ./scripts/dv-security-role.ps1 -Step publish
```

Then tell me to assign the **Telephony Team User** role to my telephony-team
members. For a quick test account you can run:

```powershell
pwsh ./scripts/assign-test-user-role.ps1 -Org "https://<org>.crm<region>.dynamics.com" -UserMatch "<upn-or-name>" -Apply
# Share the code app (CanView) with that user (ids come from power.config.json):
pwsh ./scripts/share-app.ps1 -AppId "<app-id>" -EnvId "<environment-id>" -PrincipalObjectId "<user-aad-object-id>"
```

## Step 8: Azure Automation runbooks

If I provided an Automation account, deploy the eleven **PowerShell 7.2** runbooks
under [runbooks/](../../runbooks/README.md) (`TTM-PSTNAssignment`,
`TTM-PSTNUnassignment`, `TTM-ReleasePhoneNumbers`, `TTM-UploadPhoneNumbers`, `TTM-UploadExtensionNumbers`, `TTM-CheckAccess` and the five `Export-*` runbooks)
into my Automation account, publish them, and confirm the assignment /
unassignment / import flows target them. Follow
[docs/AZURE-AUTOMATION.md](../../docs/AZURE-AUTOMATION.md). If I have no Automation
account, note that the Teams-side automation stays inactive and continue.

## Step 9: Verify

- Open the app (Maker portal or `pac code run`) and confirm: the dashboard loads
  KPIs, Phone Number Management lists numbers, and History loads.
- Re-bind any flow connections that show as broken, and turn the flows on.
- If SharePoint + Automation are configured, trigger a small inventory import and
  confirm the admin email arrives on a forced failure.

## Step 10: Report

Summarize what was deployed, every environment-specific value you set, anything
left for me to do manually (connection bindings, role assignments, optional
features skipped), and any errors you hit and how you resolved them.
