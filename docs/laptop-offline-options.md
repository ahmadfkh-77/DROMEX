# DROMEX on a laptop, working offline: options check (batch Phase 6)

Status: **written check only. No laptop code exists. Waiting for the Owner's choice.**
Date: 2026-12-11. Facts below come from reading the code; nothing was built or tried on a laptop.

## What you asked for

- DROMEX on a laptop (assumed **Windows**, please confirm), working offline, doing what the phone does.
- The same encrypted `.dromexbackup` file, phone to laptop and laptop to phone.
- You take turns. A restore replaces everything. A clear warning before restoring older data.
- Built so that shared online data can be added later without starting over.

## What can be reused

| Part | Reuse |
|---|---|
| Business rules and calculations (about 12,000 lines) | As they are |
| Database, its upgrade steps and record saving | Almost all, with a small new "driver" for the laptop |
| PDF and report layouts | As they are (they are web pages already); page margins need checking |
| Backup file format and encryption | As they are |
| Screens (about 23,700 lines) | Depends on the option below |

## What must be built for the laptop

- Saving and opening files (backup, restore, PDF, Excel).
- Printing. Bluetooth receipt printing on a laptop is separate work.
- Photos: the laptop would pick files; taking pictures is optional.
- The "Are you sure?" boxes. The phone's version **does nothing** in a browser engine, and there are 56 of them. They must all be replaced, or confirmations would silently fail.
- Signature drawing with a mouse.
- Backup and restore screen and its safety copy.

## Three options

### Option A: the same screens, in a Windows program (recommended)

The phone's screens are shown by a web engine inside a normal Windows program (Electron). The program holds the database and the files.

- **Effort:** large, about 5 to 7 phases.
- **Good:** one set of screens and rules, so a change on the phone also reaches the laptop. Works fully offline. No server.
- **Risks:** the screens were designed for a tall phone and will look narrow on a laptop until adjusted. Some parts may not behave in a browser engine; a short trial is needed first. It adds new libraries, which need your approval.

### Option B: new laptop screens, same rules

A Windows program with screens designed for a big screen, reusing the rules and database code.

- **Effort:** very large (every screen rebuilt), likely 15 or more phases.
- **Good:** best on a laptop, especially for an accountant working with tables.
- **Risks:** every future change must be made twice, and the two can drift apart.

### Option C: run the Android app on the laptop

Install the same APK in an Android emulator on Windows.

- **Effort:** very small; mostly setup.
- **Good:** nothing to build; everything behaves as on the phone.
- **Risks:** heavy and slow to start, awkward with keyboard and mouse, file transfer to and from it is clumsy, printing is unreliable. Fine as a short trial, not for an accountant's daily work.

## Recommendation

**Option A**, starting with one small trial phase that must pass before anything else: the program opens a real phone backup, shows one list and one PDF, and writes a backup that the phone opens. If the trial fails, we stop and reconsider with little lost.

If the accountant only needs to read and print for now, say so: a much smaller "reports only" version of A is possible.

## Taking turns safely (all options)

- Before restoring, show both sides: date and record counts of the file and of the device, with a strong warning when the file is older.
- Receipt numbers carry the device's code and live inside the database. A restore copies them. **If both machines record new entries between transfers, you get duplicate numbers, and one side's work is lost at the next restore.** Rule to decide: only one machine records at a time; the other only reads.
- Phone and laptop must be updated together: a backup from a newer database is refused by an older app.

## Protecting the data on a laptop

Today the phone's own lock and app storage protect the database. A laptop is different: anyone who gets the files can read them.

- Turn on Windows disk encryption (BitLocker, or Device Encryption on Windows Home) and a Windows password. This is the main protection if the laptop is lost.
- A separate Windows user for the accountant, and the screen locks by itself.
- An app password when DROMEX opens is possible. It stops casual use but does not by itself encrypt the files.
- Encrypting the database itself is possible with an extra library. Recommended only if disk encryption cannot be turned on.
- No network access in the laptop program.

## Relation to the approved web platform (DEC-406)

The approved plan for shared online data is a server with PostgreSQL and a private web application. This laptop program is **not** that: it is a second offline copy, used by taking turns. It needs **its own new decision**. Nothing in `web/` changes and no synchronisation is built.

To keep the later step possible: keep the same record identifiers (DEC-410), keep the sync queue the app already writes, and do not add laptop-only data formats.

One caution: if the web application is coming soon, the accountant could use it instead, and this program would be short-lived. OQ-159 (sharing business rules without copying them) affects both.

## Questions for you

1. Windows laptop, yes?
2. Which option: A (recommended), B or C?
3. Does the accountant **enter** records, or mainly read and print? Who records while the accountant works?
4. Does the laptop need to print receipts on the Bluetooth printer?
5. Can you turn on disk encryption on that laptop?
