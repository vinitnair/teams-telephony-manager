# Adding ranges, removing numbers and email notifications

This guide covers the inventory features of Teams Telephony Manager: adding number ranges, removing numbers with
approval, and who receives which email. Extension numbers are described in [EXTENSION-NUMBERS.md](EXTENSION-NUMBERS.md).

## Adding ranges in the app (any time, before or after the full import)

Use this when you get new numbers. It does not need the full import.

1. Open **Phone Number Management** and choose **Add Numbers**.
2. **One range:** pick the country, pick the site (the list shows the sites that already exist for that country; the last
   entry, **+ Create a new site…**, lets you type a new one) and enter the first and last number.
   **Several ranges:** paste lines (`country code, site, first number, last number`) or upload a CSV or Excel file with a
   header row (`CountryCode`, `Location`, `StartNumber`, `EndNumber`).
   **Download template** gives an example file.
3. Read the preview. It shows every range, whether the site is new or existing, how many numbers already exist (those are
   kept exactly as they are) and any problem. A site name that is one or two letters away from an existing one is flagged
   ("Did you mean SYDNEY?"). Creating a new site or country needs a tick in the confirmation box, so a typo cannot create
   one by accident. A site that differs from an existing one only by letter case, spaces or accents is treated as the
   existing site.
4. Choose **Add**. The request is saved; the `ProcessRangeImport` flow then checks it again on the server, creates a missing
   country or site, adds the numbers to the inventory in batches of 1,000 (about a minute for 10,000 numbers), uploads them
   to Teams as Direct Routing numbers with their range tag (`TTM-UploadPhoneNumbers`), records every range in **Inventory
   history** and emails the requester. There is no approval step; the history is the audit trail.

Limits: 10,000 numbers per range, 30 ranges and 30,000 numbers per request; numbers in full international format
(`+61272270600`); a range may not cross a 1,000,000 boundary (split it in two). Adding the same range again is safe.
If Teams cannot take some numbers, the range shows as incomplete in the history and the email; the numbers that were added
already work in the app, and running the same request again retries only what is missing.

**Extension numbers** (`+912012345678;ext=2001`) are added the same way, from the same **Add Numbers** window; they are a
separate kind of request and are explained in [EXTENSION-NUMBERS.md](EXTENSION-NUMBERS.md).

## Removing numbers (offboarding)

Removal always needs the approver.

1. In **Phone Number Management** open a country, a site and a range. The range row has **Remove the whole range** (disabled
   while a number in it is assigned) and **Remove part of this range** (enter the first and last number to remove; they must
   lie inside the range). Every unassigned number has its own **Remove** button. **Remove Numbers** in the page header, or
   History, Inventory history, **Request offboarding**, accepts typed numbers and ranges
   (`+33157990710`, `+33157990720 - +33157990799`) and can find a range by site, country or number.
   Extension numbers: an unassigned extension has **Remove**, a base number has **Remove the base number and all its
   extensions**, and typed requests accept `+base;ext=2001`, `+base;ext=2001 - 2010` and `+base;ext=*`
   (see [EXTENSION-NUMBERS.md](EXTENSION-NUMBERS.md)). A plain range that contains a base number with extensions is refused.
2. Give a reason and confirm.
3. The flow works out the exact numbers on the server, refuses the whole request if any of them is assigned, and asks the
   approver. Nothing changes before approval.
4. After approval, only unassigned Direct Routing numbers are released in Teams. A number is removed from the app only after
   Teams confirms it is gone. The result of every number is kept in the history.

Limits: up to 4,999 numbers and 90 ranges per request; the approver has 7 days to respond; assigned numbers must be unassigned first.

## Email notifications

Every email sent by the solution flows uses one design: a coloured banner by severity, a short summary, a table of key
facts and, for administrator emails, an **Open the failed run** button. Error emails show the actual error message from
each failed step; when several steps fail, they are listed in a table (the first 25). Emails to users carry no flow or run
details. Every email ends with "Kind regards, IT Telecom". Who receives what:

| Email | To | Cc |
| --- | --- | --- |
| Number assigned, number removed, policy change (about the user's own number) | The user | The person who made the request |
| Inventory work: ranges or extensions added, offboarding completed, partly done or rejected | The requester | `vn_AdminEmail` |
| Every failure, anomaly and import report | `vn_AdminEmail` | |

User emails only say what changed; they carry no instructions. All emails are sent from `vn_SenderEmail`.
