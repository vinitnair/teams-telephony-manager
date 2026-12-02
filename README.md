# Teams Telephony Management

A Microsoft Power Apps **code app** for managing Microsoft Teams telephony. It
provides a dashboard, phone-number management, and assignment history over data
stored in Microsoft Dataverse, with the signed-in user's profile sourced from the
Office 365 Users connector.

> **Open-source community sample.** This project is shared as a reference
> implementation of a real-world Power Apps code app. All tenant-, environment-,
> and customer-specific values have been replaced with placeholders (see
> [Configure your environment](#configure-your-environment)). Maintained by
> [vinitnair](https://github.com/vinitnair). Licensed under [MIT](LICENSE).

## Features

- **Dashboard**: KPIs for phone-number inventory, assignments, active users,
  country and location coverage, an inventory-by-location chart, a 7-day activity
  trend, and a recent-assignments feed. All views respect the location filter.
- **Phone Number Management**: browse and manage phone numbers with a
  country to location to range hierarchy, searchable filters, and assignment actions.
- **Assignment History**: searchable, sortable, paginated history of telephony
  assignments, labelled Assignment or Unassignment.
- **Direct Routing extension numbers**: extensions appear under their base number
  and can be added, assigned, unassigned and removed ([docs/EXTENSION-NUMBERS.md](docs/EXTENSION-NUMBERS.md)).
- **Add Numbers**: add ranges or extensions from the app, with a preview and a
  server-side re-check ([docs/INVENTORY-AND-OFFBOARDING.md](docs/INVENTORY-AND-OFFBOARDING.md)).
- **Approval-controlled offboarding**: removals are released from Teams only after
  the configured approver approves.
- **Notifications**: assignment emails go to the user (requester in Cc), inventory
  emails to the requester (admin in Cc), failures to the admin.

**Current version: 2.0.1.** See the [release notes](docs/uat/04-Release-Notes-v2.0.md). Upgrading needs the solution
and the [runbooks](runbooks/README.md) updated together.

## Screenshots

All screenshots are of the real UI running against fictional Contoso sample data (no tenant data). See
[docs/screenshots/](docs/screenshots/README.md).

**Landing page**

![Landing](docs/screenshots/landing.png)

**Dashboard**: inventory KPIs, phone numbers by location, 7-day activity, and recent assignments.

![Dashboard](docs/screenshots/dashboard.png)

**Phone Number Management**: country to location to range hierarchy with assignment actions.

![Phone Number Management](docs/screenshots/phone-numbers.png)

**Extension numbers**: a base number with its extensions, each with its own Remove action.

![Extension numbers](docs/screenshots/phone-numbers-extensions.png)

**Request offboarding**: remove one or many numbers or extensions, with a reason and confirmation.

![Request offboarding](docs/screenshots/offboarding-request.png)

**Add numbers**: add a range or upload a file of numbers to the inventory.

![Add numbers](docs/screenshots/add-numbers.png)

**Assignment History**: searchable, filterable audit trail labelled Assignment or Unassignment.

![Assignment History](docs/screenshots/history.png)

## Architecture at a glance

```mermaid
flowchart LR
  admin([Telephony admin]) --> app["Teams Telephony Manager<br/>(React code app)"]
  app -->|read / write| dv[("Dataverse<br/>vn_ tables")]
  app -->|profile + directory search| o365["Office 365 Users"]
  app -->|start ingestion| start["StartImport flow"]
  start --> imp["ImportInventoryFile flow"]
  imp -->|read inventory files| sp[("SharePoint<br/>document library")]
  imp -->|error alerts| mail["Office 365 Outlook"]
  imp -->|upsert records| dv
  dv -. record change .-> proc["ProcessInitiatedAssignment flow"]
  proc -->|invoke runbook| aa["Azure Automation<br/>Teams runbooks"]
  aa -->|Teams PowerShell cmdlets| teams["Microsoft Teams<br/>Direct Routing / PSTN"]
  proc -->|write back status| dv
  app -->|requests| reqs["ProcessRangeImport /<br/>ProcessExtensionImport /<br/>ProcessInventoryOffboarding"]
  reqs -->|upload or release| aa
  reqs -->|approval + email| mail
  reqs -->|update| dv
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full component and data-flow detail.

## Tech stack

- React 19 + TypeScript + Vite
- TanStack Query (data fetching/caching) and Jotai (state)
- Tailwind CSS with a violet/fuchsia theme (colours are CSS variables in `src/index.css`)
- Microsoft Power Apps SDK (`@microsoft/power-apps`) for the Dataverse host
- Recharts for visualizations

## Project structure

```
src/
  app.tsx              App routes and providers
  main.tsx             Entry point, wraps app in PowerProvider
  PowerProvider.tsx    Power Platform host handshake
  data/                Hand-written data layer (models, mappers, hooks)
  generated/           Auto-generated Dataverse services/models (pac code)
  hooks/               App hooks (current user, persisted UI state)
  lib/                 Query client, avatar, and utility helpers
  pages/               Route screens (dashboard, users, history, landing, layout)
  components/          UI primitives and shared components
docs/                  Data mapping and overview documentation
```

> The `src/generated/` folder is produced by `pac code` and is regenerated from
> the Dataverse schema. The friendly data layer the UI consumes lives in
> `src/data/`.

## Getting started

```bash
npm install        # install dependencies
npm run dev        # start the local dev server
npm run build      # type-check and produce a production build
npm run lint       # run ESLint
```

## Configure your environment

This repository ships with **placeholder** values in place of the original
tenant/environment details. Replace them with your own before deploying:

| Placeholder | Where | Replace with |
| --- | --- | --- |
| `00000000-…`, `11111111-…`, `22222222-…` | [power.config.json](power.config.json) | Your code-app id, environment id, and Office 365 Users connection reference (set by `pac code init` / `pac code add-data-source`). |
| `yourorg.crm.dynamics.com` | docs, [solution/README.md](solution/README.md) | Your Dataverse environment URL. |
| `yourtenant.sharepoint.com`, `admin@yourtenant.onmicrosoft.com` | solution flows / environment variables | Your SharePoint site and admin mailbox (set as Dataverse environment variables at import, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)). |

> **Publisher prefix.** The Dataverse tables and generated code use the `vn_`
> customization prefix from this project's original publisher. It is just a
> prefix, it carries no customer meaning and can be left as-is. Renaming it
> requires re-creating the solution under a new publisher and regenerating the
> typed models with `pac code add-data-source`.

## Set up in your own environment

A condensed, end-to-end path. Each step links to the authoritative detail in
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md); the environment variables are listed in
[docs/SOLUTION-COMPONENTS.md](docs/SOLUTION-COMPONENTS.md).

1. **Prerequisites**: Node.js 20+, the [Power Platform CLI](https://learn.microsoft.com/power-platform/developer/cli/introduction) (`pac`), PowerShell 7+, and a Power Platform environment with Dataverse where you can import unmanaged solutions. ([DEPLOYMENT §2](docs/DEPLOYMENT.md))
2. **Clone & install**: `git clone` this repo, then `npm install`.
3. **Authenticate**: `pac auth create --environment "https://YOURORG.crm.dynamics.com"`.
4. **Import the Dataverse solution**: `pac solution import --path ".\solution\TeamsTelephonyManagerSolution_unmanaged.zip" --publish-changes --activate-plugins`. Bind connection references when prompted. ([DEPLOYMENT §3.3](docs/DEPLOYMENT.md))
5. **Create the record-lock table**: run `scripts/dv-lock-setup.ps1` (create → wait for the key to go *Active* → publish). ([DEPLOYMENT §3.4](docs/DEPLOYMENT.md))
6. **Set environment variables**: your SharePoint site + document library, admin mailbox, Dataverse Web API URL, and Azure Automation account / resource group / subscription. ([DEPLOYMENT §4](docs/DEPLOYMENT.md))
7. **Configure Azure Automation**: create the Automation account and import the runbooks from [`runbooks/`](runbooks/README.md), then bind the connector. ([docs/AZURE-AUTOMATION.md](docs/AZURE-AUTOMATION.md))
8. **Assign the security role**: provision and assign **Telephony Team User** with `scripts/dv-security-role.ps1`. ([docs/SECURITY-ROLE.md](docs/SECURITY-ROLE.md))
9. **Point the code app at your environment & push**: `pac code init` / `pac code add-data-source` refresh [power.config.json](power.config.json), then `npm run build` and `pac code push --solutionName "Teams Telephony Manager Solution"`. ([DEPLOYMENT §3.2, §3.5](docs/DEPLOYMENT.md))
10. **Run & verify**: `pac code run`, open the app in the Power Apps player, and confirm the dashboard, phone-number, and history screens load. ([docs/uat/](docs/uat/README.md))

> **Prefer a guided path?** Open the repo in VS Code, sign in to your environment,
> and run the bundled **`/deploy-telephony-manager`** prompt in GitHub Copilot Chat
> (Agent mode). It walks the whole deployment interactively, see below.

## Deploy to Power Platform

```bash
pac code push --solutionName "Teams Telephony Manager Solution"
pac code run       # run against the target environment
```

The app requires the supporting Dataverse tables and the **Office 365 Users**
connector to be present in the target environment. See `docs/DATA-MAPPING.md` for
the full field mapping.

### One-prompt deployment (GitHub Copilot Chat)

To deploy the whole solution into your own tenant end to end, open this repo in
VS Code, sign in to your environment, and in **GitHub Copilot Chat (Agent mode)**
run the bundled prompt:

```
/deploy-telephony-manager
```

The prompt ([.github/prompts/deploy-telephony-manager.prompt.md](.github/prompts/deploy-telephony-manager.prompt.md))
drives Copilot through the entire deployment, prerequisites, solution import,
record-lock table, environment variables, security role, code-app build/push,
Azure Automation runbooks, and verification, asking you only for the values
specific to your environment. It is a guided wrapper around
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), which remains the authoritative guide.

## Documentation

- [docs/SOLUTION-COMPONENTS.md](docs/SOLUTION-COMPONENTS.md), master inventory of
  **every** component (code app, Dataverse tables, connectors, environment
  variables, flows, Azure Automation, SharePoint, scripts) and how they trace
  end to end.
- [docs/SOURCE-CODE-GUIDE.md](docs/SOURCE-CODE-GUIDE.md), code-app source
  walkthrough: bootstrap, routing, the data layer, components, config, and
  conventions.
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), end-to-end deployment, environment
  variables, the cloud flows, and a redeploy/reuse checklist for a new
  environment.
- [docs/AZURE-AUTOMATION.md](docs/AZURE-AUTOMATION.md), Azure Automation account,
  identity, modules, runbook wiring, logging, and security.
- [docs/EXTENSION-NUMBERS.md](docs/EXTENSION-NUMBERS.md), Direct Routing extension
  numbers: rules, adding, assigning, removing.
- [docs/INVENTORY-AND-OFFBOARDING.md](docs/INVENTORY-AND-OFFBOARDING.md), adding
  ranges, removing numbers with approval, and who receives which email.
- [docs/RUNBOOKS.md](docs/RUNBOOKS.md), the eleven PowerShell 7.2 Azure
  Automation runbooks (assign/unassign, add numbers, release, inventory/reference export):
  inventory, parameters, processing logic, and the write-back contract. The
  source is version-controlled under [runbooks/](runbooks/README.md).
- [docs/SECURITY-ROLE.md](docs/SECURITY-ROLE.md), the **Telephony Team User**
  Dataverse security role for users who assign/unassign numbers and policies,
  provisioned by `scripts/dv-security-role.ps1`.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), component and data-flow
  overview, the data model, the data-layer design, and the ingest pipeline.
- [docs/DATA-MAPPING.md](docs/DATA-MAPPING.md), field-by-field mapping between
  the friendly UI models and the Dataverse `vn_` tables.
- [docs/overview.md](docs/overview.md), personas and core capabilities.
- [solution/README.md](solution/README.md), the bundled **unmanaged solution
  package** (`TeamsTelephonyManagerSolution_unmanaged.zip`) and import steps.
- [docs/uat/](docs/uat/README.md), **UAT & handover pack**:
  environment-readiness checklist, UAT test plan & scripts, end-user guide,
  release notes, known limitations, security summary, and the support/rollback
  plan.

## License

Released under the [MIT License](LICENSE).

## Credits

Created and maintained by [vinitnair](https://github.com/vinitnair). Shared as a
community sample; contributions and issues are welcome.
