# DROMEX: full project handover

Written 2026-12-24, before changing or formatting the computer.

This one file explains what DROMEX is, where the work stands, what to save, how to
set up the new computer, and how to continue. It has no passwords or keys in it.
It does describe how the business system is built, so post it only in a private channel.

**On the new computer, start here:** section 3 (save), section 4 (set up), then section 12 (first message to Claude).

---

## 1. Where we are now

| Item | State on 2026-12-24 |
|---|---|
| Working branch | `feature/android-receipts-history-pdfs` |
| Last code commit | `1a91c45` (2026-12-23, DEC-600) |
| On GitHub? | Yes. Every commit of every local branch is on GitHub |
| Merged into `main`? | No. The branch is 159 commits ahead of `origin/main` and 0 behind |
| Version in the source | 0.30.0, Android version code 55 |
| Database version | 74 (`src/data/database/migrations.ts`) |
| Newest phone installer | `DROMEX-0.30.0-build55.apk`, built 2026-12-11, **not yet accepted** |
| Last accepted installer | `DROMEX-0.20.0-build28.apk`, accepted 2026-10-04 |
| Windows installer | `DROMEX-Setup-0.30.0.exe`, built 2026-12-12, installed and seen working |
| Web/server | Test databases only. No server is deployed and nothing syncs |
| Last decision number | DEC-600 on the Android branch, DEC-714 on the web branch |

**Important:** build 55 and the Windows installer do **not** contain the work done after
2026-12-12: sub-projects, whole-project reports, the Suppliers filter, the new Completed
Project Report and the "all locations" choices. That work is finished in the code but is
in no installer yet. The phone needs a new build to get it.

---

## 2. What DROMEX is

An offline app that runs a construction and plant business for one Owner. It has three parts:

1. **Android app** (main product). Works with no internet. All records are in a database on the phone.
2. **Windows program** (`desktop/`). The same screens and the same code as the phone, in a wide layout. Also offline. Phone and laptop exchange data only through an encrypted backup file.
3. **Web/server** (`web/`). Planned: a private website for the Owner only, and a central database so phone and laptop can sync. Partly built, tested on disposable databases, switched off.

What the app covers today:

- **Company loads:** Make Receipt, weighbridge or direct quantity, conversions, price and VAT, signatures, receipt and delivery authorization, corrections with history, cancel with reason, own load-number series, QR code.
- **Supplier loads:** four-step form, truck counters, pricing per unit or as a whole, corrections, supplier PDFs, link to Stock.
- **Projects:** Command Center, sub-projects (one for each location), whole-project view, issues, photos, schedule, completion.
- **Reports:** Daily Report, Company Daily Report with attendance, Completed Project Report, Company, Customer, Supplier and Project Totals, Load History, Fuel, Waste, Pavement and Excel workbooks.
- **Quantity Targets:** targets per project or whole project; tracked automatically, linked manually, or manually. In the code they are called "contract quantities".
- **Fuel, bitumen and stock:** deliveries as batches, use from the oldest batch first, fills, gauges, outside stations, usage rules, closing a batch by hand.
- **Site tools:** asphalt calculator, walls and foundations, lifts and stone, curing, waste dumps.
- **Money:** payments and balances, invoices and bills, opening balances. It records payments but does not process them. Currency is USD.
- **People and equipment:** drivers, operators, workers, trucks, machines, supervisors, groups, signers.
- **Setup:** catalog, units, conversions, company setups, PDF settings, appearance.
- **Backup and restore:** password-encrypted `.dromexbackup` files. Restore **replaces** the data; it never merges.
- **Printing:** Bluetooth 58 and 80 mm receipts, printed as a picture so Arabic lines up.

---

## 3. What to save before formatting

GitHub has the code and documents. It does **not** have the items below, so use a hard disk.

### 3.1 The most important: your real business records

Formatting the laptop does not touch the phone, but make fresh backups anyway.

1. **Phone:** More > Backup & Restore > save a backup. Copy the file to the hard disk and to a second place such as Google Drive.
2. **Laptop:** open the DROMEX program and save a backup the same way.
3. Write down both backup passwords somewhere safe. **Without the password a backup cannot be opened by anyone.**
4. Test one: on the new computer, restore a backup and check that the records are there **before** you delete anything old.

### 3.2 Files to copy to the hard disk

| What | Where (inside your Windows user folder) | Why |
|---|---|---|
| Project folder | `Desktop\Dromex\DROMEX` | Mockups, test backups and installers that are not on GitHub |
| Accepted installer, build 28 (also 26, 27) | `Desktop\Dromex\DROMEX-receipts-diesel\output` | Only copy found on this computer |
| Installers, builds 20 to 25 | `Desktop\Dromex\DROMEX-wall-worktree\output` | Only copies found on this computer |
| Claude's project memory | `.claude\projects\C--Users-fakih-Desktop-Dromex-DROMEX` | Your saved rules and past chats (about 680 MB; the `memory` folder is the essential part) |
| Claude skills and agents | `.claude\skills` and `.claude\agents` | The user-level design skill |
| Laptop program data | `AppData\Roaming\dromex-desktop` | The Windows program's database; a spare besides its backup |
| Data copy and safety backups | `Desktop\DROMEX-data-copy` and `Desktop\backups dromex` | Real records from 2026-12-11 and 12 |
| Newest safety backup | `Downloads\DROMEX-Safety-Before-Restore-2026-12-23...` | Made before a restore on 2026-12-23 |
| SSH key, only if you use it for the server | `.ssh` | Private key. Never upload or share it |

Also copy your own files (Desktop, Documents, Downloads, Pictures). The Desktop has other
folders, such as `Dromex Quarry`, that this document did not check.

**Do not drag the project folder in File Explorer.** `firebase\functions\node_modules` has a
link back to the project itself, so a normal copy can loop. Use the commands below. They skip
`node_modules`, which is downloaded again later. Replace `E:` with your hard disk's letter.

```powershell
robocopy "$env:USERPROFILE\Desktop\Dromex" "E:\DROMEX-move\Dromex" /E /XJ /XD node_modules /R:1 /W:1
```

```powershell
robocopy "$env:USERPROFILE\.claude" "E:\DROMEX-move\claude" /E /XJ /XF .credentials.json /R:1 /W:1
```

```powershell
robocopy "$env:APPDATA\dromex-desktop" "E:\DROMEX-move\dromex-desktop" /E /XJ /R:1 /W:1
```

```powershell
robocopy "$env:USERPROFILE\Desktop\DROMEX-data-copy" "E:\DROMEX-move\DROMEX-data-copy" /E /XJ /R:1 /W:1
```

```powershell
robocopy "$env:USERPROFILE\Desktop\backups dromex" "E:\DROMEX-move\backups-dromex" /E /XJ /R:1 /W:1
```

The copy needs about 6.5 GB. Close the DROMEX program before copying its data. Robocopy exit codes 0 to 7 mean success; 8 or more means some files failed.
The hard disk will hold business records and a local password file (`web\.env`), so keep it somewhere safe.

### 3.3 Accounts you must still be able to open

- **GitHub:** holds the code.
- **Expo (EAS):** builds the Android app and **holds the signing key**. If this account is lost, new builds cannot install over the app on the phone. Check the login and its two-factor codes before formatting. For a spare copy of the key, run `npx --yes eas-cli@24.7.0 credentials`, choose Android, and use the download option. Store it like a password.
- **Claude:** sign in again on the new computer.
- **Server provider and domain**, if you have them. Only the Owner uses these.
- Any phone or authenticator app that gives codes for the accounts above.

### 3.4 Checklist before you press Format

- [ ] Phone backup made, copied to two places, password written down
- [ ] Laptop program backup made, password written down
- [ ] Hard disk has `DROMEX`, the build 28 installer and Claude's `memory` folder
- [ ] A few files on the hard disk opened, to prove the copy works
- [ ] GitHub and Expo logins tested in another browser or on the phone
- [ ] This file is on GitHub, Discord or the hard disk
- [ ] Personal files copied

---

## 4. Setting up the new computer

### 4.1 Install

| Program | Version used until now | Needed for |
|---|---|---|
| Git | any recent | Everything |
| Node.js | 24.20.0 (npm 11.19.0) | Everything |
| Claude desktop app | current | Continuing the work |
| Docker Desktop | 28.5.1 | Only the web/server part |

Android Studio and Java are not needed: the app is built on Expo's servers.

### 4.2 Get the project

Use the **same folder path** (`Desktop\Dromex\DROMEX`) and, if you can, the same Windows user
name. Claude finds its memory by the folder path.

```powershell
git config --global core.longpaths true
```

```powershell
git clone https://github.com/ahmadfkh-77/DROMEX.git "$env:USERPROFILE\Desktop\Dromex\DROMEX"
```

```powershell
cd "$env:USERPROFILE\Desktop\Dromex\DROMEX"
```

```powershell
git switch feature/android-receipts-history-pdfs
```

```powershell
npm install
```

The switch matters: a fresh clone opens `main`, which is 159 commits behind the real work.
Set your Git name and email again before the first commit.

### 4.3 Bring back the local files

- Hard disk `Dromex\DROMEX\output` into the new `output` folder (mockups and installers).
- Hard disk `Dromex\DROMEX\.claude\skills` into the new `.claude\skills`.
- Hard disk `claude\skills` and `claude\agents` into `.claude` in your user folder.
- Hard disk `claude\projects\C--Users-fakih-Desktop-Dromex-DROMEX\memory` into the same place under `.claude\projects`. If your user name or folder changed, open the project in Claude once, find the new folder it made there, and copy `memory` into that one.

Do not copy the old extra folders (`DROMEX-android`, `DROMEX-android-p2`, `wt-batch6` and so on)
back into use. They are old Git working folders, their commits are on GitHub, and their links break when moved.

### 4.4 Check that it works

```powershell
npm run typecheck
```

```powershell
npm test
```

Result on 2026-12-24: typecheck clean; 299 test files, 3,718 tests. One backup test (`tests/desktop-phase2.test.ts`) hit its 5-second limit while the computer was busy, and passed when that file was run alone. If only that happens, rerun it with `npx vitest run tests/desktop-phase2.test.ts`. If other `desktop-` tests fail on a fresh copy, run `npm install --prefix desktop` first.

To see the app on a phone during development, run `npm start` and open it with Expo Go for SDK 54.
Bluetooth printing is native code, so test it with an installed APK.

### 4.5 The Windows program

To use it, run `DROMEX-Setup-0.30.0.exe` from the hard disk (`desktop\release`), then restore your
backup inside it. Windows may warn that the program is unsigned; it is not code-signed.

To work on it:

```powershell
npm install --prefix desktop
```

```powershell
npm start --prefix desktop
```

`npm run dist --prefix desktop` makes a new installer. It needs the Owner's approval first.

### 4.6 The web/server part (only when that work resumes)

The current web code is on `verify/demo-run`, not on the Android branch. It needs Docker Desktop
and a new `web/.env` made from `web/.env.example` with new local passwords. The old local test
database is not worth moving; it has no real data.

---

## 5. How the code is organised

```text
UI -> repository interface -> SQLite adapter -> SQLite
                                            -> sync_outbox -> (future server)
```

| Folder | What is in it |
|---|---|
| `src/domain/` | Business rules and calculations. No screens, no database |
| `src/data/database/migrations.ts` | Database structure, versions 1 to 74 |
| `src/data/repositories/` | Reads and writes for each area (`Sqlite...Repository.ts`) |
| `src/ui/DromexApp.tsx` | App shell and navigation |
| `src/ui/screens/` and `src/ui/components/` | Screens and shared parts |
| `src/services/` | PDFs, Excel, printing, backup, photos, dormant Firebase code |
| `tests/` | Automated tests |
| `desktop/` | Windows program; replaces only the phone-specific parts |
| `web/` | Server and Owner website |
| `requirements/` | The official record: requirements, decisions, open questions |
| `docs/` | Explanations, design system, device checklist |
| `scripts/` and `demo/` | Demo and test backup files |
| `output/` | Mockups, sample PDFs, installers |

Built with Expo SDK 54, React Native 0.81, React 19, strict TypeScript, SQLite and Vitest. The
Windows program uses Electron. The server uses Fastify, PostgreSQL 18 and Better Auth.

Recent database changes:

| Version | Added |
|---|---|
| 65 | Link from a supplier load to a stock batch |
| 66 | Road sections in the asphalt calculator |
| 67 | Quantity Targets |
| 68 | Daily attendance |
| 69 | Quantity Target tracking modes and site entries |
| 70 | Bitumen fills |
| 71 | Groups for drivers, trucks and machines |
| 72, 73 | Sub-projects, and their name saved on loads |
| 74 | Whole-project Quantity Targets |

The next free number is 75. An old migration is never edited; a change is always a new one.

---

## 6. What was finished recently

- **2026-12-23:** Load History and Fuel history offer "all locations" with a tick-box Location list (DEC-600). Completed Project Report has the shared report look (DEC-598) and lists every location's targets (DEC-599). A laptop dashboard layout fix.
- **2026-12-22:** Suppliers screen filter (DEC-597).
- **2026-12-17 to 21:** Whole-project screens, PDFs and Excel grouped by location (DEC-591, 593, 595, 596). Delivered tonnes count weights only (DEC-592). Home leaves out cancelled loads (DEC-594).
- **2026-12-14 to 17:** Sub-projects (DEC-585), whole-project targets (DEC-586, 589, 590), larger printed receipt (DEC-587).
- **2026-12-11 and 12:** Windows program (DEC-565, 566), faster backup with a fix for backups that could not be reopened (DEC-564), groups (DEC-563), receipts printed as a picture (DEC-562), Add Supplier Load button on Home (DEC-561).

Full history: `requirements/decisions.md` and `docs/claude-context.md`.

---

## 7. What is left

**Waiting for the Owner**

1. Test on the phone. Nothing after build 28 is recorded as accepted. Use `docs/device-testing-checklist.md`, and back up first.
2. Decide on a new Android build. It should contain everything up to DEC-600, with a version code above 55.
3. Decide on a new Windows installer, so phone and laptop match. An older program refuses a backup from a newer database, so **update both together**.
4. Print a real receipt and check the larger layout (DEC-587).
5. Decide when the Android branch goes into `main`.

**Known gaps**

- The laptop cannot use the handheld's built-in printer directly. A Bluetooth helper was offered; the answer was "not now".
- On the laptop, pop-ups still stretch across the whole window.
- Bitumen fills have open rules on back-dating and batch edits (OQ-180).
- `CLAUDE.md` still says version code 50 and 109 commits ahead. The correct values are in section 1.

**Ideas put aside:** a production batch for precast work (OQ-169), OQ-166 and OQ-167 on operators,
and camera road-width measurement (OQ-149).

**Dropped:** engineering scheduling (EPM). The Owner said on 2026-12-21 to forget it. Its mockups and decisions stay in the files, but nobody should propose it as the next step.

---

## 8. The web and sync plan

Latest direction (DEC-701 to DEC-714, on branch `docs/web-sync-0`):

- One private **website for the Owner only**: devices, accounts, permissions, recovery, read-only activity log.
- The phone and Windows apps only sign in and sync. Daily work always works offline.
- No customer accounts and no customer website. Only the Owner uses the apps for now.
- The server gives official numbers. Sign-in needs a password and an authenticator code.
- No VPN. A security review is required before the website goes online.

Built, on test databases only: sign-in with authenticator, device sign-in, confirmation before
adding or removing a device, server-only Owner recovery (switched off), a Recovery status page,
and a guided demo on a fake server.

Not built: sync, business tables on the server, the finished dashboard, sign-in inside the apps, any deployment.

| Branch | What it holds |
|---|---|
| `feature/android-receipts-history-pdfs` | Current Android and Windows code. **Main working branch** |
| `verify/demo-run` | Newest web code (2026-12-23) |
| `docs/web-sync-0` | Newest web decisions and plan (section 26 of the authentication document) |
| `verify/web-android` | Web and Android joined on 2026-12-14; lacks later Android work |
| `main` | Old: Android 0.21.0, build 29 |

Other `verify/...` and `feature/...` branches are older steps. Leave them; do not delete them.

---

## 9. Making a new Android build

Only after the Owner says "build the APK".

1. Back up the phone.
2. Raise `versionCode` in `app.json` and the matching value in `src/appVersion.ts`. The next one is 56.
3. Run typecheck and all tests, then commit.
4. Build:

```powershell
npx --yes eas-cli@24.7.0 build --platform android --profile preview
```

5. Save the file as `output/DROMEX-<version>-build<code>.apk`. Never overwrite an older one.
6. Install it **over** the existing app. **Never uninstall first: that deletes the records.**

The signing key must stay the same one held by Expo. An app signed with a different key cannot be
installed over the current app. The free Expo plan has a monthly build limit.

---

## 10. Working rules

These are the Owner's standing rules. Any assistant must follow them.

1. `requirements/` is the official record. The latest confirmed decision wins. Open questions are never guessed.
2. Mockup first. No screen, PDF or receipt change before the Owner sees and approves an openable mockup.
3. Small phases: state the scope, files, database changes, risks and tests, then wait for approval.
4. No commit, push, merge, APK or installer without clear approval. "Auto-approve" modes do not count.
5. Stage exact files. Never `git add -A`. Never stage `output/arabic-header-sample.html`.
6. Never rebase, force-push, rewrite history, or delete branches, worktrees, containers or files.
7. Confirmed business records are never silently changed. Use correction, cancellation or replacement, with a reason.
8. Old migrations are frozen, comments included.
9. Run typecheck and all tests after every phase.
10. Claude never connects to the server (VPS) and never reads `web/.env` or other secrets.
11. Docker time-sensitive tests need a 2.5-minute clock check first. The old laptop failed it, so those tests ran on GitHub Actions.
12. Design: keep the colourful DROMEX look and large touch targets. No coloured side stripes on cards.
13. Subagents are allowed with one lead who checks their work; two agents never edit the same file.
14. Explain things in plain words, with an example.

---

## 11. Where to read more

| File | For |
|---|---|
| `CLAUDE.md` | Main instructions for Claude |
| `requirements/decisions.md` | Every decision |
| `requirements/SRS.md` | Full requirements |
| `requirements/open-questions.md` | What is still undecided |
| `docs/claude-context.md` | Release history and build details |
| `docs/architecture.md` | Technical structure |
| `docs/design-system.md`, `DESIGN.md`, `PRODUCT.md` | Look, feel and product aims |
| `docs/device-testing-checklist.md` | What to test on the phone |
| `docs/laptop-offline-options.md`, `desktop/CHECKLIST.md` | Windows program |
| `docs/web/` | Web and server (newest version on `docs/web-sync-0`) |
| `docs/portable/` | Skills and design rules for reuse |

---

## 12. First message to Claude on the new computer

Open the `DROMEX` folder in Claude and paste this:

```text
I moved to a new computer. Read CLAUDE.md, docs/PROJECT-HANDOVER.md, and the latest
decisions in requirements/decisions.md. Check that we are on branch
feature/android-receipts-history-pdfs, that it matches GitHub, and that typecheck and
all tests pass. Do not change anything. Then tell me in plain words where we are and
the smallest next step you recommend, and wait for my approval.
```

Recommended next step: make a new Android build and a matching Windows installer, so
everything finished since 2026-12-12 can be tested on real devices.
