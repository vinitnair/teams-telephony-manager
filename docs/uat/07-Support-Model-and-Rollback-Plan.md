# 07 · Support Model & Rollback Plan

**Product:** Teams Telephony Management v2.0.1
**Audience:** Test lead, customer operations, delivery team

This document defines how issues are logged and handled **during UAT**, and how
to roll back safely if a deployment needs to be reversed.

---

## 1. Support during UAT

### 1.1 Channels & hours

| Item | Detail (to confirm with the customer) |
| --- | --- |
| Primary defect channel | _e.g._ Azure DevOps Boards / Jira / shared tracker, **agree before UAT** |
| Secondary / urgent channel | _e.g._ Teams channel or email for Sev 1 |
| Support hours | _e.g._ business hours, customer time zone |
| Delivery-team contact | _Name / role / contact_ |
| Customer test lead | _Name / role / contact_ |

### 1.2 What to include in a defect report

1. **Test ID** (from the UAT Test Plan) or the screen/area.
2. **Summary**: one line.
3. **Steps to reproduce**: numbered.
4. **Expected vs actual** result.
5. **Severity** (see §2) and **environment** (UAT).
6. **Evidence**: screenshot, the number/user involved, and the **time** (for log
   correlation).
7. **Account/persona** used.

---

## 2. Severity definitions

| Severity | Definition | Example | Target response | Target resolution* |
| --- | --- | --- | --- | --- |
| **Sev 1, Critical** | App unusable, data loss/corruption, or a security issue. No workaround. | App won't load for all users; assignments write wrong data. | Same business day | Hotfix prioritised immediately |
| **Sev 2, High** | Major function broken; significant impact; workaround painful/none. | Assign/unassign fails; locking lets two users double-write. | 1 business day | Next build |
| **Sev 3, Medium** | Function impaired but workable; moderate impact. | A filter mis-counts in an edge case; a chart label wrong. | 2 business days | Scheduled within UAT |
| **Sev 4, Low** | Cosmetic or minor; little impact. | Spacing/wording; rare non-blocking glitch. | Best effort | Backlog / next release |

\* Targets are indicative; confirm SLAs with the customer.

---

## 3. Defect lifecycle

```mermaid
flowchart LR
  New[New] --> Triage[Triaged & severity set]
  Triage --> InProgress[In progress]
  InProgress --> Fixed[Fixed - in build]
  Fixed --> Retest[Customer retest]
  Retest -->|pass| Closed[Closed]
  Retest -->|fail| InProgress
  Triage -->|not a defect| Rejected[Rejected / clarified]
  Triage -->|agreed defer| Deferred[Deferred with sponsor sign-off]
```

- **Triage** is a joint call between the test lead and delivery team; severity is
  agreed, not assumed.
- **Deferrals** of Sev 3/4 require sponsor acknowledgement and are recorded
  against the UAT exit criteria.

---

## 4. Change management during UAT

- Fixes are delivered as a **new build** of the code app (`pac code push`) and, if
  schema/flows change, a **new solution version** (`pac solution import` with a
  bumped version).
- Each delivery is accompanied by a short note of **what changed** and **which
  defects/test IDs it affects**, so testers know what to retest.
- Avoid changing test data mid-cycle without telling testers; if data changes,
  record it.

---

## 5. Backup before any change

Before importing a new solution version or running an import that mutates data:

1. **Note the current solution version** in the environment.
2. For data-affecting operations, ensure a **Dataverse backup/restore point**
   exists (the platform takes system backups; trigger a manual backup before
   large imports where available).
3. Record the **`power.config.json` values** and environment-variable values in
   force (so the exact configuration can be reproduced).

---

## 6. Rollback plan

Roll back when a new build/solution version introduces a Sev 1/Sev 2 regression
that cannot be hotfixed quickly.

### 6.1 Front end (code app)

- **Re-push the previous known-good build** of the code app with `pac code push`.
  Keep the prior build/source tag available so it can be rebuilt and pushed.
- Because the front end is stateless, re-pushing the previous build restores the
  prior behaviour without touching data.

### 6.2 Solution (schema / flows / env vars)

- **Re-import the previous solution version** (`pac solution import`) to restore
  tables, flows, environment variables, and connection references.
- Re-bind connections if prompted.
- If a specific flow is the problem, **turn that flow Off** as an immediate
  mitigation while the fix is prepared, rather than rolling back the whole
  solution.

### 6.3 Data

- The app/flows do not destructively rewrite history (the audit table is
  append-style). If a bad **import** introduced incorrect rows, correct via a
  targeted data fix or restore from the **pre-import backup** (§5).
- The record-lock table is operational state only; clearing stale locks is safe
  and they also auto-expire.

### 6.4 Post-rollback verification

After any rollback, re-run the **P1 smoke tests** from the UAT Test Plan
(ACC-01, DASH-01, PNM-05/PNM-08, LOCK-01, HIST-01) to confirm the environment is
healthy, and notify testers of the restored state.

---

## 7. Escalation

| Trigger | Action |
| --- | --- |
| Sev 1 raised | Immediately notify the delivery lead and customer test lead via the urgent channel; convene triage. |
| Repeated/blocking environment issue (licensing, connection, runbook) | Escalate to the **customer platform owner**, these are environment prerequisites, not app defects. |
| UAT exit criteria at risk | Test lead raises to the **sponsor** for a go/no-go decision. |

---

## 8. Handover to production (post-UAT)

Once UAT is signed off:

1. Confirm all Sev 1/Sev 2 defects are closed and residual items have agreed
   dispositions.
2. Re-run the [Environment Readiness Checklist](01-Environment-Readiness-Checklist.md)
   against the **production** environment.
3. Deploy using the same import/push process, with production environment
   variables and connections.
4. Agree the ongoing **support model, SLAs, and ownership** for business as usual.
