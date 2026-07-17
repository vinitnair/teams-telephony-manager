# Security role: Telephony Team User

The Dataverse security role for **telephony-team members** who assign and
unassign phone numbers and policies through the code app. It is least-privilege:
it grants exactly the table access the app's assign/unassign workflow needs and
nothing more.

> **Admin / solution owner:** no separate role is defined here. The admin owns
> the solution and its components, and the admin's **connection references** are
> used by the flows (so flow actions run in the admin's context). Telephony-team
> users only need the role below.

Provisioned by [`scripts/dv-security-role.ps1`](../scripts/dv-security-role.ps1).

---

## 1. What the role grants

All privileges are granted at **Organization** access level (depth `Global`),
because telephony numbers are managed org-wide rather than owned per user. The
matrix below was **verified against the code app + flow orchestration**: the app
only writes the audit and record-lock tables; the backend cloud flow performs all
phone-number / policy writes.

| Table (logical) | Create | Read | Write | Delete | Append | AppendTo | Why |
| --- | :--: | :--: | :--: | :--: | :--: | :--: | --- |
| `vn_telephonyauditassignments` | ✓ | ✓ | | | ✓ | | App **creates** the pending request/history row and binds the assigned user. Rows are immutable history (no update/delete). |
| `vn_recordlock` | ✓ | ✓ | | ✓ | | | App acquires/inspects/releases the concurrency lock (app-managed, **not** flow-managed). |
| `vn_phonenumbers` | | ✓ | | | | | **Read only**, list/display. The flow updates assignment + status. |
| `vn_telephonylocations` | | ✓ | | | | | Reference data (location hierarchy). |
| `vn_telephonycountrycodes` | | ✓ | | | | | Reference data (country grouping). |
| `vn_voiceroutingpolicies` | | ✓ | | | | | Reference data (selectable policy). |
| `vn_tenantdialplans` | | ✓ | | | | | Reference data (selectable policy). |
| `vn_teamscallingpolicies` | | ✓ | | | | | Reference data (selectable policy). |
| `aaduser` | | ✓ | | | | ✓ | Resolve the user and bind it as the assignee on the audit row. |

### Framework privileges (code-app runtime + SharePoint connector)

Required for the code app to run and for the SharePoint inventory document
library. These are not solution tables, but the script grants them so the role is
reproducible.

| Privilege entity | Rights |
| --- | --- |
| `SharePointData` | Create, Read, Write |
| `SharePointDocument` | Read |
| `PluginAssembly`, `PluginType` | Read |
| `SdkMessage`, `SdkMessageProcessingStep`, `SdkMessageProcessingStepImage` | Read |

The published role has **23 privileges** total (9 reference/custom + 5 audit/lock
+ 9 framework).

### Why these specific rights

- **The app only writes the audit + lock tables.** Each Assign / Edit / Unassign
  handler: acquires a `vn_recordlock`, **creates** a `vn_telephonyauditassignments`
  row (binding `vn_AssignedTo` to a user), then releases the lock. The backend
  flow reads that pending row and writes `vn_phonenumbers` + applies policies.
- **`Append` on the audit table + `AppendTo` on `aaduser`** is the pair that
  allows setting the `vn_AssignedTo` lookup to a user when the row is created.
- **No Write/Delete on `vn_telephonyauditassignments`.** Audit rows are immutable
  history (a reassignment is a *new* row); the app never updates or deletes them.
- **`vn_recordlock` Create/Read/Delete is mandatory.** The app acquires a lock
  with an atomic create, reads existing locks, and deletes stale/own locks. If a
  user lacks these, lock acquisition **fails closed** and every number appears
  locked. (See [ARCHITECTURE.md](ARCHITECTURE.md) §3 and the data-layer notes.)
- **`vn_phonenumbers` is Read only.** The app never writes it, the flow does , 
  so there is no Create/Write/Delete/Append here.

---

## 2. What the role does NOT cover (handled separately)

This role grants **table access only**. To use the app, a telephony-team user
also needs:

1. **Environment access / sign-in**: a baseline role that lets them sign in to
   the environment (e.g. the out-of-the-box *Basic User*), layered with this
   role. Security roles are additive.
2. **App sharing**: the code app shared to the user (or their group).
3. **Connections**: the connectors the app/flows use are available to them as
   required. Flow actions run under the **admin's** connection references, so
   telephony users do not own those.

---

## 3. Provisioning

```powershell
# Inspect the target environment / existing role
pwsh ./scripts/dv-security-role.ps1 -Step info

# Create the role (if missing) and grant the privileges (idempotent)
pwsh ./scripts/dv-security-role.ps1 -Step create

# Remove any privileges NOT in the matrix (least-privilege reconcile)
pwsh ./scripts/dv-security-role.ps1 -Step prune

# Publish customizations
pwsh ./scripts/dv-security-role.ps1 -Step publish

# Verify the privileges on the role
pwsh ./scripts/dv-security-role.ps1 -Step status
```

For a different environment, override `-Org` / `-SolutionUniqueName` (or set
`DATAVERSE_ORG_URL` / `DATAVERSE_SOLUTION_NAME`). Re-running `-Step create` is
safe; privileges are upserted and the depth refreshed.

> Prerequisite: Azure CLI (`az`) signed in to the tenant; the script acquires a
> Dataverse token via `az account get-access-token`. The caller must have rights
> to create/modify security roles (system administrator / customizer).

---

## 4. Assigning the role to users

After publishing, assign **Telephony Team User** to each telephony-team member:

- **Maker/admin portal:** Environment → Settings → Users + permissions → Users →
  select the user → **Manage roles** → tick *Telephony Team User*. Or via Teams
  groups if you assign roles by group.
- **CLI/automation:** associate the user with the role via the
  `systemuserroles_association`, or run
  [`scripts/assign-test-user-role.ps1`](../scripts/assign-test-user-role.ps1)
  (`-Apply`) to assign this role and strip all others, handy for a clean test
  account.

> The role is added to the `TeamsTelephonyManagerSolution` so it travels with the
> solution; re-grant privileges with the script after importing into a new
> environment (privilege GUIDs differ per environment).

---

## 5. Verification (smoke test)

As a user holding **only** this role (plus the baseline sign-in role):

1. Open the app, Dashboard, Phone Number Management, and History load.
2. Assign an unassigned number to a user with policies, the request is submitted
   with no "insufficient privilege" error, and a new History record appears. The
   phone number itself flips to assigned once the backend flow completes (the app
   writes the audit request; the flow writes the phone/policy tables).
3. Have a second such user open the same number, they are told it is in use
   (lock works, proving `vn_recordlock` access).
4. Unassign the number, the request is submitted with no privilege error and a
   new **Unassigned** record appears in History.

If step 2 or 3 fails with a privilege error, re-check the matrix in §1 against
the script output of `-Step status`.
