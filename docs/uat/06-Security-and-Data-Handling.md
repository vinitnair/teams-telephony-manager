# 06 · Security & Data-Handling Summary

**Product:** Teams Telephony Management v2.0.1
**Audience:** Customer security, compliance, and change-advisory teams

This summary describes the solution's identity, data-flow, storage, and
access-control posture to support the customer's security review ahead of UAT and
production. It is a functional security overview, not a penetration-test report.

---

## 1. Identity & authentication

- Users authenticate with their **Microsoft Entra ID (Azure AD)** work account
  through the Power Platform host. The app does not manage credentials or
  implement its own login.
- The signed-in user's profile and directory searches are retrieved via the
  **Office 365 Users** connector under the user's own context.
- Cloud flows and the runbook run under **explicit connections / a service
  identity** configured by the customer at import time.

## 2. Authorization & access control

- Access to the app is granted via **Power Platform app sharing**.
- Data-level permissions are enforced by **Dataverse security roles** on the
  `vn_` tables. A least-privilege **Telephony Team User** role is provided for
  telephony-team members (assign/unassign numbers and policies); it is
  provisioned by `scripts/dv-security-role.ps1` and documented in
  [SECURITY-ROLE.md](../SECURITY-ROLE.md). The solution owner (admin) owns the
  components and supplies the flow connection references, so needs no separate
  role.
- Recommended practice: apply **least privilege**, viewers get read access;
  telephony admins get the read/write needed to assign and unassign.

## 3. Data classification & contents

The solution stores and displays the following categories of data:

| Data | Examples | Sensitivity |
| --- | --- | --- |
| Telephony inventory | Phone numbers, locations, countries, ranges | Business / potentially sensitive |
| Assignment state | Which user holds which number, plus applied policies | **Personal data** (links a person to a number) |
| Policy master data | Voice routing policies, dial plans, calling policies | Configuration |
| Audit history | Assign/unassign events with user, number, policies, timestamp | **Personal data**, retained for audit |
| User profile | Name, photo, directory attributes (read at runtime) | **Personal data** (sourced live from Office 365 Users) |
| Admin contact | `vn_AdminEmail` recipient | Configuration / contact data |

> Because assignment and audit records associate **individuals with phone
> numbers**, treat the data set as containing personal data and apply the
> customer's standard data-protection controls (access, retention, DSR handling).

## 4. Data storage & residency

- The authoritative store is **Microsoft Dataverse** in the customer's chosen
  Power Platform environment; **data residency follows that environment's
  region**.
- **Inventory files** are read from the customer's **SharePoint** site/library.
- **Teams provisioning** is executed by the customer's **Azure Automation**
  account against **Microsoft Teams**.
- The app keeps only transient, in-memory client-side caches during a session
  (for responsiveness); it does not persist data outside the platform services
  above. Some non-sensitive **UI preferences** may be persisted client-side for
  convenience.

## 5. Data in transit

- All communication with Dataverse, Microsoft 365 connectors, SharePoint, and
  Azure is over **HTTPS/TLS** via Microsoft service endpoints.

## 6. Data flows (trust boundaries)

```mermaid
flowchart LR
  User([User / browser]) -->|HTTPS, Entra auth| App[Code app]
  App -->|Web API| DV[(Dataverse)]
  App -->|profile + directory| O365[Office 365 Users]
  Flows[Power Automate flows] --> DV
  Flows --> SP[SharePoint inventory]
  Flows --> AA[Azure Automation]
  Flows --> Mail[Office 365 Outlook]
  AA --> Teams[Microsoft Teams]
```

- The browser only ever talks to the **code app** and Microsoft service
  endpoints; it does not talk to SharePoint/Azure directly.
- **Asynchronous** work (import, Teams provisioning, failure email) is performed
  by **flows/runbook**, isolating long-running and privileged operations from the
  user session.

## 7. Auditability

- Every assignment change is written to the **audit history table**
  (`vn_telephonyauditassignments`) with the user, number, policies, and
  timestamp, providing a tamper-evident, append-style record for review.
- Dataverse platform auditing can be enabled by the customer for additional
  table-level change tracking.

## 8. Secrets & configuration

- No secrets are hard-coded in the application. Environment-specific values are
  held in **environment variables** and **connection references**, managed in the
  Power Platform.
- Connections (Dataverse, Office 365 Users, SharePoint, Outlook, Azure
  Automation) are bound to **customer-owned identities** during import.

## 9. Dependencies & supply chain

- Built on supported Microsoft platform components and maintained open-source
  libraries (React, TanStack Query, Recharts, etc.).
- The charting library is intentionally pinned to a stable major version; the
  team avoids forced, unvetted dependency upgrades.

## 10. Customer responsibilities (shared-responsibility notes)

The customer is responsible for, and should validate during the security review:

1. **Security-role design** and assignment on the `vn_` tables.
2. **App sharing** scope (who can open the app).
3. **Connection ownership** and the privileges of the service identity used by
   flows/runbook.
4. **Data retention / deletion** policy for inventory and audit data, and DSR
   handling for the personal data described in §3.
5. **Monitoring** of the admin-notification mailbox and the flow/runbook run
   histories.
6. **Network controls** allowing the runbook to reach Teams/Graph endpoints.

## 11. Out of scope for this document

- Penetration testing and vulnerability scanning (recommended as a separate
  activity owned by the customer).
- Microsoft platform-level security assurances (covered by Microsoft's own
  compliance attestations for Power Platform, Dataverse, and Microsoft 365).
