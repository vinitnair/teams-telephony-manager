# 05 · Known Limitations & Assumptions

**Product:** Teams Telephony Management v2.0.1

This document records the deliberate boundaries of the solution and the
assumptions it relies on, so the customer can plan UAT and operations
accordingly. None of the items below are defects; they are design decisions or
environmental dependencies.

---

## 1. Platform & runtime

| # | Limitation / behaviour | Impact / guidance |
| --- | --- | --- |
| 1.1 | Delivered as a Power Apps **code app**; the app is the only user-facing surface. | Requires a Power Platform environment with Dataverse; not a standalone web app. |
| 1.2 | Targets **current evergreen browsers** (Edge/Chrome). | Older/unsupported browsers are out of scope. |
| 1.3 | Single-bundle front end; build emits a "chunk > 500 kB" advisory. | Expected; not an error. First load fetches the full bundle. |
| 1.4 | No offline mode. | A live connection to the environment is required at all times. |

## 2. Data & freshness

| # | Limitation / behaviour | Impact / guidance |
| --- | --- | --- |
| 2.1 | The app reads **live Dataverse**; there is no mock/offline data layer. | All environments (including dev) act on real data in the bound environment. |
| 2.2 | **Volatile data** (phone numbers, history) refreshes on a short interval; **reference data** (directory, locations, countries, policies) caches for longer. | A change may take a brief moment to appear; refresh the page to force an update. |
| 2.3 | Dataverse is the **system of record** for current state; the audit table stores assignment history (including policy identities as text for the record). | Reporting should read from Dataverse, not from the UI. |
| 2.4 | Reference data (countries, locations, policies) must be **pre-loaded**. | Empty reference data means empty filters and no selectable policies. |

## 3. Concurrency (record locking)

| # | Limitation / behaviour | Impact / guidance |
| --- | --- | --- |
| 3.1 | Concurrent edits to the same number are prevented by an **atomic record lock** keyed on the phone id. | Exactly one of two racing edits wins; the other is informed the number is in use. |
| 3.2 | Locks **auto-expire after ~2 minutes**. | A crashed/abandoned session cannot block a number indefinitely; a retry after expiry succeeds. |
| 3.3 | The lock table (`vn_recordlock`) and its alternate key are provisioned by a **helper script**, not the importable schema. | Must be created and the key must be **Active** before publish (see Readiness Checklist 4.3). |

## 4. Import pipeline & external systems

| # | Limitation / behaviour | Impact / guidance |
| --- | --- | --- |
| 4.1 | Bulk import depends on **SharePoint** (file source) and **Azure Automation** (Teams runbook). | These must be provisioned and the related environment variables set, or import/provisioning won't run. |
| 4.2 | Import upserts are **chunked at 500 records**. | Very large files are processed in batches; total time scales with file size. |
| 4.3 | A Dataverse `UpsertMultiple` rejects a payload containing an `@odata.bind` set to `null`. The import **buckets rows by which policies are present** and only binds those. | To clear a lookup, the property is omitted (never sent as null). This is by design. |
| 4.4 | Import **failures notify `vn_AdminEmail`** with error context. | The admin mailbox must be valid and monitored. |
| 4.5 | Teams-side provisioning is performed by the **Azure Automation runbook**, asynchronously. | The Teams effect of an assignment may lag the Dataverse update by the runbook's run time. |

## 5. Identity & access

| # | Limitation / behaviour | Impact / guidance |
| --- | --- | --- |
| 5.1 | Signed-in profile and **user search** use the **Office 365 Users** connector. | The connector connection must be present and the directory populated/searchable. |
| 5.2 | Access is governed by **Power Platform sharing** and **Dataverse security roles**, configured by the customer. | The app does not implement its own bespoke authorization layer beyond what the platform provides. |

## 6. Environment portability

| # | Limitation / behaviour | Impact / guidance |
| --- | --- | --- |
| 6.1 | All environment-specific settings live in **configuration** (`power.config.json`, environment variables, connection references), not code. | Moving environments requires configuration changes only, no rebuild of logic. |
| 6.2 | The `vn_` publisher prefix may differ if the solution is recreated in a new tenant. | The app/scripts read the prefix dynamically where possible; verify after a fresh create. |

---

## Assumptions for UAT

1. The customer provides a **dedicated UAT environment**, separate from production.
2. **Licensing** (Power Apps premium, Teams Phone, Azure for Automation) is in
   place for all test users and components in scope.
3. **Reference and sample data** are loaded before UAT, including a mix of
   assigned and unassigned numbers across multiple countries/locations.
4. **Two concurrent admin accounts** are available to test the locking scenario.
5. The customer owns **security-role configuration** and confirms each persona's
   access is correct for their policies.
6. Where SharePoint/Azure Automation are not yet available, the **import and
   Teams-provisioning test cases are deferred** and noted as out of scope for
   that UAT cycle.
