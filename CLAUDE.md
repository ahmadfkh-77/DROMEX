# DROMEX - Claude Project Handoff

This file is the implementation handoff for Claude Code. It describes the current
application and the rules for future work. Read it together with every file in
`requirements/` before changing code.

## Operating rules

1. `requirements/` is the authoritative product record. Read it completely.
2. Treat confirmed decisions as binding. Treat draft/open questions as unresolved.
3. Inspect the existing implementation before proposing a rewrite.
4. Preserve working workflows, historical records, and the existing visual style.
5. Do not introduce Firebase/VPS/PostgreSQL sync, web support, or multi-user access
   unless that phase is explicitly approved.
6. Work in small phases. Before each phase, state scope, affected files, schema
   migrations, risks, and tests. Implement only the approved phase.
7. Never silently rewrite confirmed historical business data. Use correction,
   cancellation, replacement, or audit history where appropriate.
8. Do not create duplicate requirements or design documents. Extend existing ones.
9. Run typecheck and the relevant tests after every implementation phase.
10. Do not build or release an APK without explicit approval.
11. Mockups come before acceptance. For any phase that adds or changes a screen,
    PDF, receipt, or other visible output, build a mockup (HTML in `output/`, or a
    design file in `docs/design/`) and show it to the Owner first. Do not mark the
    phase accepted, merge it, or build an APK until the Owner has seen and approved
    the mockup. This applies to every project and phase, Android and web.

## Product identity and current release

DROMEX is a phone-first, offline-first construction and plant-management
application. It records outgoing company loads, incoming supplier loads, projects,
daily reports, equipment, fuel, waste, walls, pavement calculations, finances,
documents, and backups.

Current source release metadata is version `0.30.0`, Android version code `50`,
SQLite database version `74` (`DATABASE_VERSION` in
`src/data/database/migrations.ts`), package/bundle identifier
`com.dromex.management`, and Expo SDK 54. The source is on
`feature/android-receipts-history-pdfs`, which is not yet merged into `main`: it
is 109 commits ahead of `origin/main` (and 135 ahead of the older local `main`,
which is 26 commits behind `origin/main`), checked from git on 2026-11-14. Signed installers up to
`output/DROMEX-0.30.0-build50.apk` exist on the build machine only. The latest
installer the Owner has recorded as installed in place and accepted is
`output/DROMEX-0.20.0-build28.apk` (accepted 2026-10-04); no later build is
recorded as accepted in `requirements/` or `docs/claude-context.md`, so builds 30
onward are previews pending physical-device review. Per-release history
(features, migrations, artifact hashes, acceptance state) is in
`docs/claude-context.md` and the decision log in `requirements/decisions.md`;
treat those and the code, not this paragraph, as authoritative when they differ.
Build 28 carries the 0.20.0 work: Company Totals, Invoices & Bills, authorized
signers and Company Load Number Series (migration 48, DEC-500), Totals and Loads
History PDFs (DEC-501), Project Totals fuel and block-layout PDFs (DEC-502), the
Delivery Authorization Supplier signature (migration 49, DEC-503), the receipt
Load No. and centred contact details (DEC-504), and diesel batches, outside
station fills, the History and Usage day cards, per-destination PDFs and the
Company Settings header on the Diesel Batch Report (migration 50, DEC-505 and its
two amendments). `output/DROMEX-0.19.0-build22.apk` (migration 47, DEC-482 to
DEC-486) is retained unchanged as the earlier accepted installer.

Release APKs are no longer committed to Git from build 14 onward (DEC-396):
`output/*.apk` is ignored, so the signed artifact lives in `output/` on the
build machine only. Builds 6 through 13 remain in Git history untouched. An
accepted installer is still never overwritten, but it is no longer guaranteed
to be present in a fresh clone.

The first production rollout is a single-admin, offline-only deployment. Firebase
cloud code exists as a later/config-gated slice; SQLite remains the immediate
source of truth on the device until cloud configuration and acceptance testing are
explicitly approved.

## Source-of-truth precedence

When information conflicts, use this order and report the conflict:

1. The latest confirmed decision in `requirements/decisions.md`.
2. Confirmed requirements in `requirements/SRS.md`.
3. The current implementation and database migrations.
4. `requirements/elicitation-state.md` and `requirements/interview-transcript.md`.
5. `docs/` explanatory material.
6. Assumptions proposed by Claude (must be labeled as assumptions).

Open questions in `requirements/open-questions.md` must not be guessed. Ask the
owner or propose a clearly isolated option.

## Technology and architecture

- Expo React Native, React 19, React Native 0.81, strict TypeScript.
- SQLite through `expo-sqlite`, with WAL mode, foreign keys, and forward-only
  migrations in `src/data/database/migrations.ts`.
- Repository boundary: UI calls domain/repository interfaces; SQLite adapters
  persist data and append a `sync_outbox` entry in the same transaction.
- Offline-first: forms must work without network access and survive app restarts.
- Optional cloud layer: Firebase REST/Auth/Firestore/Storage services under
  `src/services/cloud` and `src/config/firebase.ts`; disabled when environment
  identifiers are absent.
- Bluetooth Classic receipt printing through
  `react-native-bluetooth-classic`; PDFs and native sharing use Expo services.

Dependency direction:

```text
UI -> repository interface -> SQLite adapter -> SQLite
                                      -> sync_outbox -> optional cloud worker
```

## Repository layout

- `src/domain/`: framework-independent types, validation, calculations, and
  business rules.
- `src/data/database/`: schema and migrations. Never edit old migrations in a way
  that breaks an existing database; add a forward migration.
- `src/data/repositories/`: interfaces and SQLite implementations.
- `src/ui/DromexApp.tsx`: application shell and navigation.
- `src/ui/screens/`: feature screens.
- `src/ui/components/`: reusable selectors, cards, filters, menus, and primitives.
- `src/services/`: PDF/Excel export, Bluetooth, backup, media, and cloud services.
- `tests/`: fast domain, repository, migration, export, backup, and sync tests.
- `requirements/`: elicited requirements, decisions, transcript, and state.
- `docs/`: architecture, design system, setup, audit, and device test guides.

## Implemented feature areas

### Home and navigation

Home is the command center. It uses grouped, colorful action cards and expandable
labels. Expandable sections are closed by default. Parent labels reveal related
child actions; do not replace this organization with a flat list without approval.

### Catalog and setup

The catalog supports user-defined categories, items, measurement units, conversion
options, active/inactive state, internal codes, and supplier enablement. Supplier
load selectors show only active items explicitly enabled for Suppliers, grouped by
category. Referenced configuration is deactivated rather than deleted so history
stays valid.

### Company, customers, suppliers, people, and equipment

Customers remain named **Customers**. In project PDFs, the business is identified
as the **Contractor**; this does not rename the Customers module. Suppliers are the
incoming external-delivery workflow (legacy database names may still say quarry).
Machines and trucks are both supported and editable. Confirmed transactions keep
historical snapshots when a profile is later edited.

### Company loads and receipts

Make Receipt records an outgoing company load. It supports project/customer,
destination, item, driver/truck, direct quantity or weighbridge quantity, unit and
conversion, optional price/VAT, notes, signature, receipt, and delivery
authorization. Confirmation is irreversible except through the reasoned correction
or cancellation paths. Receipt and authorization share one underlying load record.

### Supplier Loads

Supplier Loads record incoming deliveries. They support supplier, project, item,
unit, quantity, date, optional price, VAT, delivery details, ticket, notes, and
either Our Driver or Supplier Delivering. Supplier Delivering does not require a
company driver or truck; a supplier plate is optional. Pricing choices are visibly
`Per Unit` or `As a Whole`; the field is labeled only `Price`. Price, VAT treatment,
rate, subtotal, and total are snapshotted. Counters create separate numbered
deliveries and never duplicate a ledger entry.

Supplier Loads appear in project Daily Reports under Loads delivered that day,
separated from Company/Plant Loads. Load History shares one entry point but keeps
company and supplier source labels. Canceled loads can be corrected and reactivated
in place with a reason; active payments constrain supplier reassignment/reactivation.

### Projects, schedules, and command centers

Projects have active/completed state, dates, completion/reactivation, and a Project
Command Center. Project activity is grouped by record type (Loads, Daily Reports,
Supplier Loads, Waste Dumps, Fuel, Scheduled Work, Pavement, Walls, Issues, Photos)
and also has a bounded mixed timeline with inclusive date filtering. Dates outside
the project operating period are rejected.

The current Schedule screen is the foundation for future engineering scheduling.
The approved roadmap is WBS -> activities -> dependencies -> CPM -> resources and
cost -> baseline -> progress/control -> PERT and compression. Do not implement a
large scheduling engine without a separate approved phase.

### Daily reports and safety

Daily Reports store work, time, attendees, materials, loads, supplier deliveries,
fuel used, waste, issues, photos, and Worker Safety/PPE. Truck drivers appear as
workers with their own PPE status. Reports can be exported with prices or with all
financial values excluded; no-prices is the operational default.

Past-date entry is supported for operational records. Preserve the selected
effective date separately from the actual entry timestamp.

### Fuel

Fuel is a single-tank, offline ledger. It supports physical baseline readings,
fuel purchases, equipment fills, cancellation-aware history, project/equipment
filters, supplier pricing/VAT, and a dashboard for today and the calendar month.
Fuel purchases and fills snapshot price and cost. A missing price is explicitly
`Unpriced`; it is not silently treated as zero. Project fills appear in the
project Daily Report and project cost reports.

Hour-meter/odometer consumption calculations and abnormal-consumption alerts are
deferred. The optional odometer remains reference-only.

### Waste, walls, and pavement

Waste Dump Tracking supports one-tap counters, multiple trucks/drivers, dates,
materials, locations, cancellation, history, and Daily Report inclusion. Walls
support reinforced concrete, rock/stone systems, concrete plus rocks, and per-wall
consumption records for concrete, rebar, cement, sand, gravel, filling concrete,
and related inputs. Pavement tools support kg/m² quantities, thickness rules,
loose/compacted factors, and advanced sections.

### Finance and exports

Payments and balances cover priced company loads, supplier loads, customer/supplier
opening balances, partial in-person payments, statuses, and reasoned cancellation.
No electronic payment processing is in scope.

Reports include Daily Reports, project completion reports, business analysis,
supplier-specific Excel workbooks, fuel/project cost reports, pavement exports,
photos, and PDFs. Excel workbooks should preserve stable identifiers, numeric
columns, filters, frozen headings, summaries, and a data dictionary.

### Backup, restore, and printing

Backups are password-encrypted `.dromexbackup` packages containing SQLite data,
preferences, and referenced media. Restore validates and previews, saves a
separately passworded safety copy, then replaces the current database; it does not
merge records. Android uses the system picker/Downloads/USB/Drive providers. iOS
uses Apple Files/iCloud/On My iPhone/providers. Bluetooth printing is native to the
mobile app and is not directly reusable by a browser; the web version would need a
browser-supported printer or a companion service.

## UI and interaction contract

Read `docs/design-system.md` before visual work. Preserve the colorful DROMEX
identity, card hierarchy, rounded controls, clear labels, grouped workflows,
searchable selectors, closed-by-default expandable sections, readable result
highlighting, and phone-first touch targets. Reuse components from
`src/ui/components` before creating new ones. Loading, empty, error, confirmation,
and disabled states must be explicit.

## Engineering project-management roadmap

The EPM knowledge base should be maintained as a separate Claude skill/reference
pack. Its implementation phases are:

1. Schedule data model: WBS, activities, milestones, durations, calendars,
   quantities, productivity, areas, and responsibility.
2. CPM engine: FS/SS/FF/SF links, lag, forward/backward pass, early/late dates,
   total/free float, critical path, and finish date.
3. Schedule UI: activity tree, editor, dependency editor, Gantt, filters, and
   critical-path highlighting.
4. Resources/cost: labor, equipment, trucks, materials, suppliers, fuel,
   subcontractors, availability, and over-allocation warnings.
5. Baseline/control: baseline, status date, actual progress, units complete,
   tracking Gantt, delays, causes, and corrective actions.
6. Earned value: planned value/BCWS, earned value/BCWP, actual cost/ACWP, SV, CV,
   SPI, CPI, EAC, ETC, and S-curves.
7. Advanced planning: PERT, resource leveling, what-if scenarios, and
   normal/crashed schedule cost-time comparisons.

Each phase must be independently testable and must integrate with existing daily
records rather than create a second disconnected data-entry system.

Phase 1 scope is recorded in DEC-547 to DEC-553 and OQ-171 to OQ-178 (extend
`schedule_tasks` in place, migration 75 (69 is taken by the Quantity Target site entries, DEC-556, 70 by bitumen fills, DEC-557, 71 by directory groups, DEC-563, 72 and 73 by sub-projects, DEC-585, and 74 by whole-project Quantity Targets, DEC-586; the General target moves migration 75 of DEC-588 was removed unreleased, DEC-589), WBS depth 4, Mon to Sat workday
calendars). DEC-554 records that Phase 5 derives progress from the linked
Quantity Target (open: OQ-179), and DEC-555 that diagrams are activity-on-node,
Gantt first, in Phase 3. Phase 1's four mockups are
`output/epm-phase1-*-mockup.html`; no Phase 1 code is written until the Owner
approves them.

## Web platform (approved, in progress)

A private DROMEX web application, secure API, and self-hosted PostgreSQL on a
business-controlled VPS are now the **approved future production architecture**
(DEC-406). This supersedes the Firebase-first production synchronisation
decision (DEC-231) and the owner-only account decision (DEC-038) wherever they
conflict. Operating rule 5 above should be read with that in mind: the VPS and
PostgreSQL direction **has** been explicitly approved; web support and
multi-user access are approved for the web application only.

What that does **not** change:

- The Android application stays offline-first on local SQLite and is unchanged.
- `src/data/database/migrations.ts` stays untouched; server migrations are a
  separate, independently versioned sequence.
- The Firebase implementation stays present and dormant, and is removed only
  after the PostgreSQL API and Android synchronisation are implemented,
  migrated, tested, and explicitly accepted (DEC-407).
- No synchronisation exists yet, and none may be built before the central
  schema and API rules are approved and stable.

All web work lives in `web/`, a **self-contained npm workspace** that does not
modify the repository root `package.json`. Its documentation is in
`docs/web/`, starting with [docs/web/README.md](docs/web/README.md), which
carries a per-document implementation-status table. Read that before making any
change to the web system.

Current state: a local development foundation only. There is no authentication,
no business table, no shared domain package, no deployment, and no production
data. Open questions **OQ-157** (authentication solution), **OQ-158** (whether
real infrastructure meets the recovery objectives), and **OQ-159** (how domain
rules are shared without a forked copy) gate the phases that follow.

## Commands and quality gates

```powershell
npm install
npm run typecheck
npm test
npm start
npm run demo:backup
```

Before a phase is accepted, report:

- files and database migrations changed;
- behavior added or corrected;
- tests run and their result;
- backup/restore implications;
- offline behavior;
- unresolved risks or open questions;
- whether an APK/build was intentionally not created.

For release work, verify the Expo version, Android version code, package identity,
signing identity, APK artifact, data-retention behavior during in-place install,
and the complete test suite. Keep release artifacts versioned and do not overwrite
an accepted installer.

## First instruction to Claude

Start every new task by saying which requirements and decisions you read, which
current implementation files are relevant, what is confirmed versus open, and
which smallest phase you recommend. Wait for approval before implementing any
non-trivial change.
