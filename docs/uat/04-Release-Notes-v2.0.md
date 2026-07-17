# 04 · Release Notes: v2.0.0

**Product:** Teams Telephony Management (Power Apps code app)
**Release:** 2.0.0
**Audience:** All stakeholders

---

## Highlights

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
| **Version** | Application version updated to **2.0.0**. |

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
