# 03 · End-User Guide

**Product:** Teams Telephony Management v2.0.1
**Audience:** Telephony administrators and viewers

This guide explains how to use the app day to day. It assumes the app has been
deployed to your environment and shared with you, and that reference data
(countries, locations, policies) and phone-number inventory are loaded.

---

## 1. What the app is for

Teams Telephony Management lets you manage your organisation's Microsoft Teams
phone-number inventory in one place: see coverage at a glance, assign and
unassign numbers to people along with their telephony policies, and review a
full history of every change.

The app is the front end; **Microsoft Dataverse** is the system of record and
**Microsoft Teams** is provisioned behind the scenes when you assign a number.

---

## 2. Getting in

1. Open the **Play URL** your administrator shared with you in a current version
   of Microsoft Edge or Google Chrome.
2. Sign in with your work account if prompted.
3. Your name and photo appear in the app, confirming you are signed in.

---

## 3. The navigation

The left-hand navigation has three main areas:

| Icon | Area | What you do there |
| --- | --- | --- |
| Dashboard | **Dashboard** | See KPIs, charts, and recent activity. |
| Phone | **Phone Number Management** | Browse, search, assign, and unassign numbers. |
| History | **Assignment History** | Review and search past assignment changes. |

---

## 4. Dashboard

The Dashboard gives a real-time overview of your telephony estate.

- **KPI tiles**: totals for phone numbers, assigned vs unassigned, active users,
  and country/location coverage.
- **Inventory by location**: a chart of how numbers are distributed across
  locations.
- **7-day activity trend**: assignment activity over the last week.
- **Recent assignments**: the latest changes, newest first.

### The location filter

Every view on the Dashboard respects the **location filter** in the top-right.
It is a single, searchable picker organised by country:

1. Click the location button (it shows a globe/pin and the current selection).
2. Choose **All Locations** to see everything, **or**
3. Click a **country** heading to filter to that whole country (the small pill
   shows how many offices it has), **or**
4. Expand a country and click a specific **office** to focus on it.
5. Start typing to search across both country and office names.

When a filter is active, a badge shows the current location and all KPIs and
charts recalculate to match.

---

## 5. Phone Number Management

This is where you do the core work of assigning numbers.

### Finding a number

Numbers are organised as a hierarchy: **Country → Location → Range** (ranges
group numbers by their last four digits for easy scanning). To narrow down:

- **Search**: type any part of a number.
- **Status filter**: show only *Assigned* or only *Unassigned* numbers.
- **Location filter**: the same country/office picker described above.

Active filters appear as badges; clear them to return to the full list.

### Assigning a number

1. Find an **unassigned** number and choose to assign it.
2. **Search for the user**: start typing a name; pick the person from the
   directory results.
3. **Choose the policies** that apply:
   - **Voice routing policy**
   - **Tenant dial plan**
   - **Teams calling policy**
4. Confirm. You'll see a success message, the row updates to show the assignee,
   and the change is recorded in History. Behind the scenes the Teams side is
   provisioned automatically.

> Only the policies you set are applied. If a particular policy doesn't apply to
> a number, you can leave it unset.

### Unassigning a number

1. Find an **assigned** number and choose to unassign it.
2. Confirm. The user and the policy values are cleared from the number, the
   change is logged in History, and Teams is updated accordingly.

### Why a number can be "in use"

If another administrator is already working on the same number, the app holds a
short-lived lock so two people can't change it at once. If you're told a number
is in use, wait a moment and try again, locks release automatically when the
other person finishes (and expire on their own after two minutes if a session is
abandoned).

---

## 6. Assignment History

The History screen is a complete, searchable audit of assignment changes.

- **Search**: by user or number to find specific events.
- **Sort**: reorder (for example by date) using the sort control.
- **Filter**: by status, type, or location.
- **Pagination**: move between pages; changing a filter starts you back on page
  one and applies across the **entire** history, not just the page you're on.

Each row shows who was assigned, the number, the policies, and when the change
happened.

---

## 7. Data freshness

The app keeps itself current automatically:

- **Phone numbers and history** refresh frequently (they change as people work),
  so a change you make appears within a short window.
- **Reference data** (the directory, locations, countries, and policy lists)
  refreshes less often because it changes rarely, this keeps the app fast.

If you ever think you're looking at stale data, refresh the page.

---

## 8. Tips & good practice

- Use the **location filter** to keep large estates manageable, set it once and
  every screen follows.
- Before assigning, confirm the **correct user** from the directory search;
  names can be similar.
- If an **import** you expected didn't land, ask your administrator to check the
  failure-notification mailbox, the system emails details when an import fails.
- If something looks wrong, note the **number, the time, and what you did**, and
  report it through your support channel (see the Support Model document).

---

## 9. Getting help

For access problems, missing data, or errors, contact your internal support
channel as agreed for this rollout. During UAT, log issues using the defect
process in [Support Model & Rollback Plan](07-Support-Model-and-Rollback-Plan.md).
