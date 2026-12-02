# Direct Routing extension numbers

Teams stores a Direct Routing **extension number** as one number, for example `+912066992000;ext=2070403`. The part before
`;ext=` is the **base number**; the digits after it are the **extension**. Version 2.0.0.0 manages extensions as numbers of
their own, under their base number.

## The rules

- An **extension** is one row, with its own status, assigned user and three policies. It is assigned and unassigned exactly
  like any other number.
- An extension always has the **same country, site and range as its base number**. The app takes them from the base number,
  so the two can never disagree.
- A **base number that has extensions is only a parent.** It is not counted in Total, Assigned or Available, and it has no
  Assign, Unassign or Remove. Only its extensions are counted and can be assigned. The `ProcessInitiatedAssignment` flow
  refuses a base number that has extensions even if a request is created by other means.
- A base number is **never uploaded to Teams** by this app, because only the extensions are Teams numbers.
- Extensions are written `+base;ext=NNN`, 1 to 8 digits, with leading zeros kept (`;ext=0003` and `;ext=3` are different
  numbers).

## What you see in Phone Number Management

Open the country, the site and the range that holds the base number. The base number appears as a parent row that says how
many extensions it has and how many are assigned. Click it to open its extensions, one row each, with the usual Status,
Assigned To, Voice Routing, Dial Plan, Calling Policy and Assign / Edit / Unassign actions. A base number with many
extensions pages its extensions. Searching for a base number, for `ext 2001` or for `extension` finds extensions and opens
the first one.

A base number that is not in the inventory yet but has extensions is shown in the site the extensions were added to, under
the label **Extension numbers**; this range is a label, not a span of numbers, and cannot be removed as a range. A range that
holds any base number with extensions has its range **Remove** buttons disabled; remove such a base number with its
extensions instead (see **Removing extension numbers**).

## Removing extension numbers

Removal needs the approver, exactly as for other numbers ([INVENTORY-AND-OFFBOARDING.md](INVENTORY-AND-OFFBOARDING.md)).

- An **unassigned extension** has its own **Remove** button.
- A **base number** has **Remove the base number and all its extensions**. It is disabled while any extension is assigned or
  while Teams shows the base number itself as assigned (unassign it in Teams admin center first).
- **Typed requests** (Remove Numbers, or History, Inventory history, Request offboarding) accept:
  `+912012345678;ext=2001` (one extension), `+912012345678;ext=2001 - 2010` or
  `+912012345678;ext=2001 - +912012345678;ext=2010` (a range of extensions of one base number, same number of digits), and
  `+912012345678;ext=*` (the base number and all its extensions). A semicolon still separates entries, except the one in `;ext=`.
- A plain number or range that contains a base number which has extensions is **refused**: a base number is never released
  while extensions remain under it. Remove the extensions, or the base number with all of them.
- Only unassigned numbers are removed, an assigned extension refuses the whole request, and the approval, the Teams release
  (`TTM-ReleasePhoneNumbers`, which accepts `;ext=` numbers) and the deletion of each row work as for normal numbers. Teams
  confirms each number is gone before its row is deleted.

## Adding extension numbers

Phone Number Management, **Add Numbers**. Use **Several ranges** and paste lines or upload a CSV or Excel file with the same
header as for ranges (`CountryCode`, `Location`, `StartNumber`, `EndNumber`).

| CountryCode | Location | StartNumber | EndNumber |
| --- | --- | --- | --- |
| *(blank)* | *(blank)* | `+912066992000;ext=2070403` | |
| IN | Pune | `+912066993000;ext=1001` | `+912066993000;ext=1020` |

- **One row per extension**, or a **range of extensions of one base number** (the first and last extension must have the same
  number of digits, at most 1,000 per row).
- **The base number is already in the inventory:** leave the country and site blank. The extensions take its site. If you do
  give a country or site, they must be the same as the base number's, or the row is refused.
- **The base number is not in the inventory:** give its country and site on at least one of its rows (the other rows of the
  same base number may be blank). A blank site means countrywide. A site that does not exist yet needs the spelling
  confirmation, as for any new site.
- One bad row blocks the whole file, with the reason shown next to it.

The preview groups the rows by base number and says, for each, whether the base number is in the inventory (the extensions
take its site) or will be created. Choose **Add**.

**Large files.** A request is a small piece of text, so a big file is sent as several requests (about 100 base numbers each),
one after another, shown as "Submitting request n of N". The `ProcessExtensionImport` flow handles them one at a time. For
each base number it:

1. creates the base number if it is missing (status Unassigned, in the chosen site; the range label is the base number's own
   range, or **Extension numbers** for a base number created for this purpose),
2. adds only the extensions that do not exist yet, with the base number's site (extensions already in the inventory are left
   exactly as they are),
3. asks Teams which of the extensions it already lists and uploads only the missing ones, then asks again and trusts only
   what Teams reports (`TTM-UploadExtensionNumbers`; the base number itself is never uploaded),
4. records the base number in **Inventory history** (`Added`, `TeamsIncomplete`, `Failed` or `NotProcessed`, with the reason)
   and emails the requester a summary for the request.

Allow time: for thousands of base numbers the whole load takes hours. It needs no attention, and repeating a file is safe:
what already exists is kept and only what is missing is added.

## Assigning, unassigning and the full import

- **Assign** and **Unassign** on an extension row work as for a normal number, from the row, **Bulk Assignments** (a CSV or
  Excel file with the extension number in the phone number column) or the Assign window. The base number cannot be selected.
- **The full import** (`StartImport`) brings the assignment status, the assigned user and the policies of every number that is
  already in the inventory, including each extension (the policy export keeps `;ext=`). It does not create numbers: add the
  extensions first. The import writes no tag for extensions, which is harmless because an extension takes its range from its
  base number.
- A base number that Teams reports as assigned while it also has extensions is treated as a parent: the import records its
  status, but it is not counted and has no actions.

## Checking a load

1. Inventory history shows the requests, each with the base numbers and a result.
2. Phone Number Management, search for a base number: the extensions are there under its site.
3. In Teams admin center, Voice, Phone numbers, search the base number: the extensions are listed (Direct Routing).
4. Assign one extension to a test user and unassign it again.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| The base number is refused: "This number has extensions" | Expected. Assign one of its extensions. |
| A row says the base number is not in the inventory | Give its country and site on that row or on another row of the same base number. |
| A row says the base number is already at another site | An extension sits where its base number sits. Leave the site blank or use the same one. |
| A request stays at `Requested` | The `ProcessExtensionImport` flow is off or a connection is unbound: re-bind the flow connections and turn the flow on. Requests queue and run one at a time. |
| An item says `Teams: Failed` or `PartiallyUploaded` | The extensions are in the app but Teams did not take them all. Open the runbook job output for `TTM-UploadExtensionNumbers` (it lists each base number with `status`, `uploaded`, `failed`, `errormsg`), fix the cause (runbook not published, missing Teams role, invalid extension) and submit the same rows again. |
| Extensions exist in Teams but not in the app | The full import never creates numbers. Add them with **Add Numbers**, then run the import. |
