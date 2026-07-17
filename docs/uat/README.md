# Teams Telephony Management: UAT & Client Handover Pack

**Product:** Teams Telephony Management (Power Apps code app)
**Version:** 2.0.0
**Document status:** Client-ready · UAT preparation
**Last updated:** 2026-06-30

This folder contains the business-facing documentation set used to prepare for
and run **User Acceptance Testing (UAT)** in the customer's own Power Platform
environment, and to hand the solution over to their operations team.

For developer- and operator-facing material (architecture, deployment mechanics,
field-level data mapping) see the parent [`docs/`](../) folder.

---

## How to use this pack

1. **Before UAT**: work through the
   [Environment Readiness Checklist](01-Environment-Readiness-Checklist.md). The
   solution will not function until every **Required** item is in place in the
   customer environment.
2. **During UAT**: testers execute the
   [UAT Test Plan & Test Scripts](02-UAT-Test-Plan.md), record results inline,
   and log defects per the [Support Model](07-Support-Model-and-Rollback-Plan.md).
3. **For end users**: distribute the
   [End-User Guide](03-End-User-Guide.md).
4. **For the customer's security / change board**: share the
   [Security & Data-Handling Summary](06-Security-and-Data-Handling.md),
   [Known Limitations & Assumptions](05-Known-Limitations-and-Assumptions.md),
   and [Release Notes](04-Release-Notes-v2.0.md).

---

## Documents in this pack

| # | Document | Audience | Purpose |
| --- | --- | --- | --- |
| 01 | [Environment Readiness Checklist](01-Environment-Readiness-Checklist.md) | Customer IT / platform admins | Everything that must exist in the customer tenant **before** UAT can start. |
| 02 | [UAT Test Plan & Test Scripts](02-UAT-Test-Plan.md) | Test lead, testers, sponsor | Scope, entry/exit criteria, numbered test scripts, and the sign-off sheet. |
| 03 | [End-User Guide](03-End-User-Guide.md) | Telephony admins, viewers | How to use each screen day to day. |
| 04 | [Release Notes, v2.0](04-Release-Notes-v2.0.md) | All stakeholders | What is included in this build. |
| 05 | [Known Limitations & Assumptions](05-Known-Limitations-and-Assumptions.md) | Sponsor, test lead, security | Boundaries of the solution and the assumptions it relies on. |
| 06 | [Security & Data-Handling Summary](06-Security-and-Data-Handling.md) | Customer security / compliance | Identity, data flows, storage, and access control posture. |
| 07 | [Support Model & Rollback Plan](07-Support-Model-and-Rollback-Plan.md) | Test lead, ops | Defect logging, severities, support hours, and how to roll back. |

---

## Reference architecture (one-paragraph summary)

Teams Telephony Management is a **Power Apps code app** (React/TypeScript) that
manages Microsoft Teams phone-number inventory and assignments on top of
**Microsoft Dataverse**. The app is the only user-facing surface; it reads and
writes Dataverse directly and reads the signed-in user / directory through the
**Office 365 Users** connector. Bulk inventory import and the Teams-side
provisioning are handled asynchronously by **Power Automate cloud flows** and an
**Azure Automation** runbook. See [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md)
for the full picture.
