# 02 · UAT Test Plan & Test Scripts

**Product:** Teams Telephony Management v2.0.1
**Environment:** Customer UAT (Power Platform)
**Document status:** Client-ready

---

## 1. Purpose & scope

This plan defines how User Acceptance Testing is conducted for the Teams
Telephony Management app in the customer environment. It confirms the solution
meets business needs and is fit to progress toward production.

### In scope

- Dashboard KPIs, charts, and the location filter.
- Phone Number Management: browsing the country → location → range hierarchy,
  searching/filtering, assigning and unassigning numbers with policies.
- Cross-user concurrency (record locking).
- Assignment History: search, sort, pagination.
- Inventory import pipeline (where the SharePoint + Azure Automation
  prerequisites are in place).
- Identity, profile, and directory search via Office 365 Users.

### Out of scope

- Load / performance / stress testing.
- Penetration / security testing (covered separately by the customer's security
  review, see the Security & Data-Handling Summary).
- Teams admin-center configuration itself (only the app's effect on it).
- Customisations not part of this release.

---

## 2. Entry criteria

UAT may begin only when:

1. The [Environment Readiness Checklist](01-Environment-Readiness-Checklist.md)
   Go/No-Go gate is signed **Go**.
2. The app opens for all test accounts and the dashboard loads data.
3. Reference and sample data are loaded (countries, locations, policies, a mix of
   assigned/unassigned numbers).
4. A defect-logging channel is agreed and open.

## 3. Exit criteria

UAT is complete when:

1. 100% of **Priority 1 (critical)** test cases have **Passed**.
2. ≥ 95% of all in-scope test cases have **Passed**.
3. No open **Severity 1 (Critical)** or **Severity 2 (High)** defects remain.
4. Any open Severity 3/4 defects have an agreed disposition (fix-now, defer, or
   accept) recorded by the sponsor.
5. The [sign-off sheet](#10-sign-off) is signed by the customer test lead and
   sponsor.

## 4. Roles

| Role | Responsibility |
| --- | --- |
| Test Lead (customer) | Owns execution, triage, and the go/no-go recommendation. |
| Testers (customer) | Execute scripts, record results, raise defects. |
| Product/Delivery team | Fixes defects, supports triage, clarifies expected behaviour. |
| Sponsor (customer) | Accepts residual risk and signs off. |

## 5. Test data

| Need | Detail |
| --- | --- |
| Numbers | A representative set across **≥ 2 countries** and **≥ 2 locations**, including ranges that share a last-4-digit grouping. |
| Assignment state | A mix of **assigned** and **unassigned** numbers. |
| Users | Searchable Entra users for assignment; **two concurrent admin accounts** for the locking test. |
| Policies | Populated voice routing policies, tenant dial plans, and Teams calling policies. |
| Import | One sample inventory file staged in the SharePoint library (for the import cases). |

## 6. How to record results

For every test case set **Status** to *Pass*, *Fail*, *Blocked*, or *Not Run*,
and fill **Tester** and **Date**. On *Fail*, raise a defect and put its ID in the
**Defect ref** column. Severity definitions are in the
[Support Model](07-Support-Model-and-Rollback-Plan.md).

---

## 7. Test scripts

> Columns for execution: **Status** · **Tester** · **Date** · **Defect ref**.
> Add them per run (e.g. in a copy of this file or a tracking sheet).

### 7.1 Access & identity

| ID | Priority | Scenario | Preconditions | Steps | Expected result |
| --- | --- | --- | --- | --- | --- |
| ACC-01 | P1 | App launches & loads | Test account has the app shared | 1. Open the Play URL. 2. Wait for load. | Landing/Dashboard renders; no error boundary; KPIs populate. |
| ACC-02 | P1 | Signed-in profile shown | User signed in | 1. Observe the user identity in the UI. | The signed-in user's name/photo (from Office 365 Users) is shown correctly. |
| ACC-03 | P2 | Viewer persona is read-appropriate | Viewer account | 1. Open the app as a viewer. 2. Browse screens. | Data is visible; actions behave per the customer's role configuration. |
| ACC-04 | P3 | Unknown route handled | App open | 1. Navigate to an invalid hash route. | The Not-Found screen appears; no crash. |

### 7.2 Dashboard

| ID | Priority | Scenario | Preconditions | Steps | Expected result |
| --- | --- | --- | --- | --- | --- |
| DASH-01 | P1 | KPIs reflect inventory | Sample data loaded | 1. Open Dashboard. 2. Note KPI tiles. | Counts for total/assigned/unassigned numbers, active users, and country/location coverage match the underlying data. |
| DASH-02 | P2 | Inventory-by-location chart | Data spans ≥2 locations | 1. View the inventory chart. | Bars/segments reflect per-location counts accurately. |
| DASH-03 | P2 | 7-day activity trend | Recent assignments exist | 1. View the activity trend. | Trend reflects assignment activity over the last 7 days. |
| DASH-04 | P2 | Recent assignments feed | Recent assignments exist | 1. View the recent-assignments list. | Most recent assignment changes are listed, newest first. |
| DASH-05 | P1 | Location filter, All | Data across multiple countries | 1. Open the location filter. 2. Choose **All Locations**. | All KPIs/charts include every location; filter badge clears. |
| DASH-06 | P1 | Location filter, country | ≥2 countries in data | 1. Open the filter. 2. Select a **country** header. | All dashboard views recompute to that country; a "Location: <country>" badge shows. |
| DASH-07 | P1 | Location filter, office | A country with offices | 1. Open the filter. 2. Expand a country. 3. Select an **office**. | Views recompute to that office; badge shows the office name. |
| DASH-08 | P2 | Location filter, search | Many locations | 1. Open the filter. 2. Type part of a country/office name. | List narrows to matches across both country and office names; empty groups hide. |

### 7.3 Phone Number Management

| ID | Priority | Scenario | Preconditions | Steps | Expected result |
| --- | --- | --- | --- | --- | --- |
| PNM-01 | P1 | Browse hierarchy | Numbers across locations | 1. Open Phone Number Management. 2. Expand country → location → range. | Numbers are grouped by country, then location, then last-4-digit range correctly. |
| PNM-02 | P1 | Search a number | Known number present | 1. Type a number/fragment in search. | Only matching numbers remain. |
| PNM-03 | P1 | Status filter | Mixed states | 1. Filter by **Assigned**, then **Unassigned**. | List reflects the chosen status; counts/badges update. |
| PNM-04 | P1 | Location filter | Multi-country data | 1. Apply a country, then an office filter. | List narrows accordingly; clearing restores all. |
| PNM-05 | P1 | Assign a number | An unassigned number; searchable user; policies loaded | 1. Open assign for the number. 2. Search & pick a user. 3. Select voice routing, dial plan, calling policy. 4. Confirm. | The number shows as assigned to the user with the chosen policies; a success toast appears; the row reflects the new state. |
| PNM-06 | P1 | Assignment recorded in Dataverse | After PNM-05 | 1. Re-open the number. | Assigned user + the three policy lookups persist on the phone record. |
| PNM-07 | P1 | Teams provisioning triggered | Azure Automation in place | 1. Complete an assignment. 2. Check the runbook/Teams. | `ProcessInitiatedAssignment` fires; the runbook applies the Teams-side settings. |
| PNM-08 | P1 | Unassign a number | An assigned number | 1. Open unassign. 2. Confirm. | User + policy lookups are cleared on the phone record; row shows unassigned; success toast. |
| PNM-09 | P2 | Cancel without saving | Assign dialog open | 1. Start an assignment. 2. Cancel. | No change is written; the dialog closes. |
| PNM-10 | P2 | Assign requiring fewer policies | Number where not all policies apply | 1. Assign with only the applicable policies set. | Only the supplied lookups are written; omitted lookups are not forced to null. |

### 7.4 Concurrency (record locking)

| ID | Priority | Scenario | Preconditions | Steps | Expected result |
| --- | --- | --- | --- | --- | --- |
| LOCK-01 | P1 | Two users, same number | Two admin sessions (User A & User B) | 1. User A opens a number to assign (acquires the lock). 2. User B tries the same number. | Exactly one user proceeds; the other is prevented/informed the number is in use. No double-write. |
| LOCK-02 | P2 | Lock releases on completion | After LOCK-01 | 1. User A completes or cancels. 2. User B retries. | User B can now act on the number. |
| LOCK-03 | P2 | Stale lock auto-expires | A held lock left idle | 1. Acquire a lock. 2. Wait beyond the 2-minute expiry. 3. Another user retries. | The expired lock no longer blocks; the number becomes actionable. |

### 7.5 Assignment History

| ID | Priority | Scenario | Preconditions | Steps | Expected result |
| --- | --- | --- | --- | --- | --- |
| HIST-01 | P1 | History lists changes | Prior assignments exist | 1. Open Assignment History. | Past assign/unassign events are listed with user, number, policies, and timestamp. |
| HIST-02 | P1 | New change appears | Just assigned/unassigned in PNM | 1. Perform an assignment. 2. Open History. | The new event appears (allowing for the volatile-data refresh window). |
| HIST-03 | P2 | Search history | Known value present | 1. Search by user/number. | Only matching history rows remain. |
| HIST-04 | P2 | Sort history | Multiple rows | 1. Toggle sort (e.g. by date). | Order changes correctly and consistently. |
| HIST-05 | P2 | Paginate | More rows than one page | 1. Page forward/back. 2. Change filters. | Pages navigate correctly; filters reset to page 1 and apply across the whole dataset (not just the visible page). |
| HIST-06 | P3 | Location filter on history | Multi-location data | 1. Apply a country/office filter. | History narrows to that location. |

### 7.6 Inventory import pipeline *(only if SharePoint + Automation are in scope)*

| ID | Priority | Scenario | Preconditions | Steps | Expected result |
| --- | --- | --- | --- | --- | --- |
| IMP-01 | P1 | Successful import | Valid inventory file staged | 1. Run `StartImport`. | Numbers are upserted into `vn_phonenumbers`; new/updated numbers appear in the app. |
| IMP-02 | P1 | Large file chunking | File with > 500 rows | 1. Run the import. | All rows are processed (upserts are chunked at 500); totals match the file. |
| IMP-03 | P2 | Partial policy data | Rows where not all policies are present | 1. Import. | Only present policy binds are written; rows with missing policies still import. |
| IMP-04 | P1 | Failure notification | Force an error (e.g. malformed file) | 1. Run the import. | The import fails gracefully and `vn_AdminEmail` receives an email with error context. |

---

## 8. Defect summary (to be completed during UAT)

| Defect ID | Test ID | Summary | Severity | Status | Raised | Resolved |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

## 9. Execution summary

| Metric | Count |
| --- | --- |
| Total test cases | |
| Passed | |
| Failed | |
| Blocked | |
| Not run | |
| Pass rate (%) | |
| Open Sev 1 / Sev 2 defects | |

## 10. Sign-off

UAT outcome (tick one): ☐ **Accepted** ☐ **Accepted with conditions** ☐ **Rejected**

Conditions / notes:

_____________________________________________________________________________

| Role | Name | Signature | Date |
| --- | --- | --- | --- |
| Customer Test Lead | | | |
| Customer Sponsor | | | |
| Delivery Lead | | | |
