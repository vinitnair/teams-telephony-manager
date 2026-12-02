# 04 · Release Notes: v2.0.1

**Product:** Teams Telephony Management (Power Apps code app)
**Release:** 2.0.1
**Audience:** All stakeholders

---

## Highlights (2.0.1 and the 2.0 line)

This release adds **Direct Routing extension numbers**, **number ranges added from the app**, **approval-controlled number
removal**, and tidier notifications. Upgrading needs both the **solution import** and the **Azure Automation runbooks**
([runbooks/](../../runbooks/README.md)) to be updated: the flows call the runbooks.

| Area | Change |
| --- | --- |
| **Extension numbers** | Extensions (`+base;ext=NNN`) are rows under their base number, can be added from the app, assigned, unassigned and removed. A base number that has extensions is only a parent. See [EXTENSION-NUMBERS.md](../EXTENSION-NUMBERS.md). |
| **Add Numbers** | Add one or many ranges from the app with a preview, new-site confirmation and server-side re-check. New flow `ProcessRangeImport`, runbook `TTM-UploadPhoneNumbers`. |
| **Offboarding with approval** | Remove numbers, ranges or extensions; an approver confirms in Power Automate Approvals and Teams confirms each release. New flow `ProcessInventoryOffboarding`, runbook `TTM-ReleasePhoneNumbers`. |
| **Licence failure stops the assignment** | If the Teams Phone licence cannot be assigned, the number and policies are not assigned and the failure email lists each step. |
| **User search** | Users who already hold a number are not offered in New/Edit Assignment. |
| **Search and filters** | Phone numbers match in any format, several words match in any order, `assigned` no longer matches `Unassigned`. |
| **Emails** | Name and email instead of object ids; offboarding emails list the numbers; user emails are informational with the requester in Cc; every email ends with the same footer and sign-off. See [INVENTORY-AND-OFFBOARDING.md](../INVENTORY-AND-OFFBOARDING.md). |
| **History** | Records are labelled **Assignment** or **Unassignment**. |

## Earlier in 2.0

Version 2.0 focuses on a smoother location-filtering experience, broader
filtering coverage, performance/efficiency improvements in how data is read from
Dataverse, and visual consistency across the app.

## New features & enhancements

| Area | Change |
| --- | --- |
| **Location filter (all screens)** | Redesigned as a single, searchable, hierarchical picker. Choose **All Locations**, a whole **country**, or a specific **office** within a country. Each country shows an office-count pill, and search matches across both country and office names. Replaces the previous flat dropdown on the Dashboard, Phone Number Management, and Assignment History screens. |
| **Office-level filtering** | Location filters now offer **office locations** to select alongside the existing country options, on every screen that filters by location. |
| **Data efficiency / delegability** | Data reads across filters, sorting, and pagination now request only the columns the app needs (validated column projections) when paging through Dataverse, reducing payload size while preserving all displayed values. |
| **Visual consistency** | Screen-title icons now match the left-navigation icons for each area (Dashboard, Phone Number Management, Assignment History). |
| **Version** | Application version **2.0.1**. |

## Functional summary (carried forward)

The following capabilities are part of the product and remain available in this
release:

- **Dashboard**: inventory/assignment KPIs, inventory-by-location chart, 7-day
  activity trend, recent-assignments feed; all views respect the location filter.
- **Phone Number Management**: country → location → range hierarchy, search and
  status/location filters, assign/unassign with the three telephony policies, and
  cross-user record locking.
- **Assignment History**: searchable, sortable, paginated audit of assignment
  changes.
- **Identity & directory**: signed-in profile and user search via the Office 365
  Users connector.
- **Inventory import**: Power Automate flows ingest inventory files from
  SharePoint and bulk-upsert numbers; failures notify the admin mailbox.

## Compatibility & dependencies

- **Platform:** Microsoft Power Platform (code app) + Microsoft Dataverse.
- **Connectors:** Microsoft Dataverse, Office 365 Users, SharePoint, Office 365
  Outlook, Azure Automation.
- **Browsers:** current Microsoft Edge / Google Chrome.
- **Charting:** Recharts is intentionally pinned to the 2.x line for stability.

## Upgrade notes

- No source-code changes are required to move between environments, only
  configuration (see [Environment Readiness Checklist](01-Environment-Readiness-Checklist.md)
  and `docs/DEPLOYMENT.md`).
- When re-importing the Dataverse solution, bump the solution version so the
  platform treats it as an upgrade.
- The location-filter values are backward compatible: existing "all" and
  country selections continue to work; office selections are a superset.

## Known limitations

See [Known Limitations & Assumptions](05-Known-Limitations-and-Assumptions.md).

## Build verification

This release builds cleanly (`npm run build`) and passes linting (`npm run lint`).
The production build emits a benign "chunk larger than 500 kB" advisory, which is
expected for a single-bundle code app and does not indicate an error.
