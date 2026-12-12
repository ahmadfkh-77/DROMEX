# Android Synchronisation Strategy

> **2026-12-12:** the scope is now every device, the desktop included. See
> [the dated section at the end](#direction-of-2026-12-12-several-devices-offline-one-database).

Status: **planned. Nothing in this document is implemented.** No
synchronisation code, endpoint, or schema exists.

Synchronisation is not built until the central schema and API rules are
approved and stable. This document records the design constraints so that the
work, when it starts, is answerable to a written rule rather than inventing one.

## What already exists and will be reused

The Android application already writes a durable outbox. Every mutating
repository method wraps its business-table write and a `sync_outbox` insert in
the same SQLite transaction:

```sql
CREATE TABLE sync_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
```

That atomic local write is the hard part of offline-first, and it is already
correct. The `SyncSchema` table-ordering ranks used by the Firebase code are
also reusable as dependency-safe apply ordering, independent of transport.

## What must be added

| Requirement | Why the current code does not satisfy it |
| --- | --- |
| Durable mutation ID | The outbox's autoincrement `id` is local-only and cannot identify a mutation across devices. A `mutation_uuid` column is needed. |
| Server-side idempotency | The server must dedupe by mutation ID so a retried push after a dropped connection is a no-op rather than a duplicate record. |
| Ordered change cursor | The server assigns a monotonic sequence per applied write; clients pull "changes since N". |
| Transactional pull application | A pulled batch applies inside one local SQLite transaction, and the cursor advances **only after** that transaction commits. |
| Non-blocking retry | The existing Firebase push re-throws on the first failing item, so one bad row blocks the whole queue. The replacement must isolate a failing mutation. |
| Visible status | Pending count, last sync time, and recoverable errors surfaced to the user. |

## Conflict policy

Governed by DEC-412, which supersedes the newest-edit-wins rule of DEC-058 and
DEC-059 for the operations named here.

**Financially significant operations must never use blind last-write-wins.**
That covers payments, corrections, cancellations, and confirmed records. A
stale mutation against one of these is **rejected**, and the client must
refresh and deliberately reapply the change.

Ordinary reference data may resolve through record versions, but an
administrator's change is never silently lost. **Every rejected conflict must be
observable and auditable**, recorded in the server audit-event table (DEC-411).

The reasoning: newest-edit-wins was accepted (RISK-009) when one owner used one
device, where conflicts were nearly impossible. With an Owner, two Admins, a
browser, and a phone able to touch the same record, silent discard stops being a
remote edge case, and the values at stake are payments and corrections to
customer-facing financial documents. A rejected write is recoverable because
the user is told; a silently discarded payment is not.

## Transaction numbers under synchronisation

> **2026-12-12:** DEC-568 and DEC-569 give the newer direction; DEC-578 confirms
> replacing the device-coded sequence. See the section at the end.

Governed by DEC-413.

- Existing transaction numbers are preserved exactly.
- The server issues numbers for records created through the web application.
- Android keeps its existing device-coded local sequence for offline-created
  records until this phase provides a reviewed replacement.
- Uniqueness is enforced centrally.
- A confirmed historical record is **never silently renumbered**.
- A collision enters an explicit reconciliation workflow.

The existing format is `YYYYMMDD-{device_code}-{sequence}`, where `device_code`
is four random base-36 characters generated once per install and registered with
no central authority. Two installs can therefore produce the same code, and on
the same day at the same sequence, the same transaction number. That is
harmless while each database is separate and unacceptable once records merge.
Renumbering silently would rewrite a number already printed on a delivered
customer document, so a collision must become work for a person.

## Testing required before acceptance

Simultaneous edits, interrupted synchronisation, duplicate delivery, payments,
corrections, cancellations, project renaming, and transaction numbering, each
tested explicitly rather than assumed.

## Direction of 2026-12-12: several devices, offline, one database

Recorded in DEC-567 to DEC-572 and DEC-577. **Nothing here is implemented.**
Where this section and the text above differ, this section is the Owner's newer
direction; DEC-578 confirms the numbering and document points except those open in OQ-192
and OQ-193; other items marked proposed still await confirmation.

### Devices

The Android phone, the Windows desktop program and later devices all follow the
same rule: save locally first with a durable client-generated unique ID, queue
the change as pending, send it when online, receive the others. The server
applies each mutation once, by ID. After sync, devices hold the same records,
limited to what their user may see (DEC-575).

The desktop extends the built app of DEC-565 and DEC-566. Today it blocks every
network request and only one device may record real entries; that stands until
synchronisation is accepted. Each laptop needs Windows disk encryption
(BitLocker or Device Encryption) and a Windows password. Not every Windows 11
Home device offers Device Encryption
([Microsoft](https://support.microsoft.com/en-us/windows/device-encryption-in-windows-cf7e2b6f-3e70-4882-9532-18633605b7df),
accessed 2026-12-12), so check the real laptop.

### Numbers and provisional receipts

| State | What the person sees |
| --- | --- |
| Saved, not yet synced | **Waiting for number**, plus a temporary reference: a short code from the unique ID, with date and time |
| Printed while offline | The receipt says **Provisional, official number to follow** and carries the reference |
| Synced | The server's plain sequential number, with no device code (prefixes: DEC-578, OQ-192); the temporary reference stays visible; the receipt can be reprinted |

Existing records keep their numbers. The server numbers every series, one
sequence each; internal batch numbers keep their prefixes (DEC-578). Load No.
and Supplier Load prefixes are still open (OQ-192). The
receipt and screen changes need an approved mockup before any code.

Official Invoices and Bills (DEC-569): gapless and date-ordered, numbered by the
server only at issue, online. Drafts have no number. Cancelled documents keep
theirs. Corrections are new documents that reference the original. Existing
numbers never change. The format stays `PREFIX-YYYY-NNN`, one series per kind
and year; the issue date is not before the last issued one and not in the future;
a reissued document references the cancelled one. Whether internal statements
are included is open (OQ-193).

**Continuing existing document numbers (design only, not done).**

1. Freeze issuing on every device at an agreed cutover date.
2. Collect every issued document and every counter from every device and backup
   that ever issued. A counter may have been raised above the last issued number.
3. Report duplicates, gaps, typed overrides and out-of-date-order numbers to the
   Owner. None is renumbered or filled in.
4. Start each server series above the highest value found; gapless is promised
   from that point only (DEC-578).
5. Release the server issue and the removal of local issue together.

Follow-up, not a blocker: the Owner will ask their accountant about local rules.

### Order and conflicts

Order comes from the event date and time plus the server-received time, never
from a number (DEC-570). New records never conflict. Edits, cancellations and
payments against the same record are rejected when stale and shown to a person
(DEC-571, DEC-412). Possible duplicates are flagged, never merged. Totals are
computed from synced records; issued documents are immutable.

Records from a deactivated account: DEC-499 holds them for Owner review; the
per-record accept or discard detail awaits confirmation (OQ-188).

### Gaps in what exists today

These must be designed before any synchronisation code.

- `sync_outbox` has no mutation ID, base version or intent, and several payloads
  are partial. The statement above that the local write "is already correct"
  covers atomicity only.
- Many record types are not in the Firebase table list (`SyncSchema.ts`), and
  not every write path has been checked for an outbox entry.
- Most tables have no version or updated-at value.
- A backup restore copies the device code and every number counter, so two
  devices set up from one backup issue identical numbers (OQ-200).
- Some new records can still collide on a natural key (one Daily Report per
  project and date, unique names and codes). The one-row `load_drafts` table
  must not sync.
- Balances, stock, fuel levels and allocations are computed on the device, so
  two offline devices can spend the same balance, and a device with partial data
  shows wrong figures. Restricted users get server figures or none (DEC-578);
  the double-spend risk remains for design.
- The dormant Firebase code is last-write-wins and is not to be reused.
