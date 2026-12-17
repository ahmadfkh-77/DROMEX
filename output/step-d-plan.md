# DROMEX Step D plan: reports, PDFs, Excel and totals for sub-projects and whole projects

Status: PLAN ONLY, awaiting Owner approval. No code written. Step D of DEC-585 (6)(D).
Date: 2026-12-17. Branch: `feature/android-receipts-history-pdfs` at `8ec71ed`. `DATABASE_VERSION` = 74.

## 1. What was read

- `CLAUDE.md`; `requirements/decisions.md` DEC-585, DEC-586, DEC-587, DEC-588 (withdrawn), DEC-589, DEC-590 and its three amendments.
- Code: `src/domain/projectPlace.ts`, `src/data/repositories/projectPlace.ts` (`projectNameSql`, `resolveRecordProject`),
  `src/ui/components/ProjectPicker.tsx` (`useProjectTree`: `mainIdOf`, `hasSubProjects`, `subNameOf`, `nameOf`),
  `ProjectCommandCenterScreen.tsx`, `DromexApp.tsx` (project routes), `SqliteWorkspaceRepository.ts`,
  `SqliteProjectReportRepository.ts`, `ReportsScreen.tsx`, `SqliteProjectTotalsRepository.ts`, `ProjectTotalsScreen.tsx`,
  `src/ui/components/totals/TotalsExplorer.tsx`, `SqliteCompanyTotalsRepository.ts`, `domain/companyTotals.ts`, `SqliteBusinessReportRepository.ts`,
  `domain/businessReports.ts`, `SqliteFinancialRepository.ts`, `LoadHistoryScreen.tsx`, `LoadHistoryExport.tsx`,
  `domain/loadHistoryPdf.ts`, `WasteDumpScreen.tsx`, `WasteHistoryView.tsx`, `domain/wasteHistory.ts`,
  `SqliteWasteRepository.ts`, `ContractExportSheet.tsx`, `domain/contractReport.ts`, `WholeTargetRepository.ts`,
  `domain/wholeTargets.ts`, `domain/companyDailyReport.ts`, `PavementCalculatorScreen.tsx`, `FuelTrackingScreen.tsx`,
  `SqliteCompanyHeaderRepository.getProjectHeaderDefault` (already falls back to the main project's header).
- Migration 72 already indexes `projects(parent_project_id)` (`idx_projects_parent`).

## 2. Confirmed facts that shape the plan

- One level only. Every record has exactly one `project_id`: the main project (old "General" records, DEC-585 (5)) or one sub-project.
- A sub-project record's name is saved/shown as "Main · Sub" (`projectNameSql`, `loads.sub_project_name`, migration 73).
- Today almost every report query filters `project_id = ?`. Opened on a main project it shows ONLY the main project's own
  records; sub-project records are invisible there. Company-level lists show each sub-project as its own
  "Main · Sub" project, not grouped.
- Whole-project Quantity Targets (DEC-586, DEC-590): a whole target adds only its linked sub-project targets (at most one per
  sub-project). Main-project targets are never in a whole total (DEC-589 (3)). `computeWholeTarget` already gives
  `members`, `assigned`, `unassigned`, `overAssigned`, `money`.
- Receipts and Daily Reports do not change (DEC-586 (6)). One Daily Report per location (DEC-585 (4)).

## 3. Owner's binding answers (2026-12-17) applied

1. Whole-project report = one section per location PLUS a section for the main project's own records, then a combined total.
   Header: "Sample Towers · Locations: A, B".
2. Main Command Center counts and timeline = whole-project figures with a split by location; every timeline record labelled
   with its location.
3. Project Load Records opened from a main project: all family loads by default, a location label on each, a location filter.
4. Quantity Targets PDF and Excel on a main project: include whole-project targets, split by location, unassigned amount.
5. Company Totals and Business Excel: locations grouped under their main project.
6. Issues/photos of a sub-project are listed on the main page with a location label.
- Waste Dump History PDF file name carries the project name ("Main · Sub" made file-safe).
- A sub-project's own reports keep showing "Main · Sub" (no change).

## 4. The "nothing counted twice" rule (applies to every phase)

- R1 Family. `family(main) = {main.id} ∪ {non-archived children with parent_project_id = main.id}`. A sub-project's family is
  itself only. One SQL helper builds it: `project_id IN (SELECT id FROM projects WHERE id = ? OR (parent_project_id = ? AND is_archived = 0))`.
  Never a JOIN that can repeat a record; never matching by name text (the `8ec71ed` lesson).
- R2 One owner per record. Each record is counted in exactly the section of its own `project_id`. The main project's section
  holds only `project_id = main.id` records. Its label is "Main project's own records" everywhere (screens, PDFs, Excel
  `Location` column), and it is always the LAST section, after every location.
- R3 Combined = sum of sections. The whole-project total is computed by adding the section totals in the domain (or by the
  same SQL with `IN family`), and a test asserts both are equal. Units are never added across units; money adds only priced
  values and keeps the Unpriced count.
- R4 Targets. A whole-project target's figures come only from `computeWholeTarget` over its linked members (DEC-590). Main-project
  targets and unlinked sub-project targets are listed in their own sections and are never added into a whole-project total, and
  no "grand total of all targets" is invented. `unassigned` is shown only for "set and divide" targets.
- R5 Excel per-record sheets (e.g. Loads and Sales, Project Loads, Supplier Loads) carry one row per record, never a subtotal
  or "whole project" row (a column sum must stay correct). Grouping is by sort order plus new columns `Main Project ID`,
  `Main Project`, `Location`, appended at the END of each existing per-record sheet. Subtotals (per main project, per location,
  per material and unit) appear only on ONE new sheet named "Project Groups" (the existing "Summary" sheet is left as it is).
- R1 applies everywhere, including Company Totals (D8) and Business Excel (D9): an archived sub-project is outside the family,
  so its records are handled the same way in every output (OQ-D3 decides whether they are left out or shown separately).
- R6 Status filters are unchanged (Active only, cancelled/archived excluded) and are applied before grouping. Example: the
  Load History PDF stays company loads only and Active loads only (Confirmed / Corrected); supplier loads never enter it.

## 5. Inventory: every report, PDF, Excel and total

"Location" = opened on a sub-project. "Whole" = opened on a main project that has sub-projects. "Today" = current behaviour.

| # | Output (entry point) | Today | One location | Whole project | Files / functions to change |
|---|---|---|---|---|---|
| 1 | Command Center metrics (`ProjectCommandCenterScreen.tsx` lines 98-113): Site Activity = Loads (company loads only), Delivered (t), Supplier Loads, Waste Dumps, Fuel Used (L); Project Control = Daily Reports, Open Issues; Planning & Engineering = Open Schedule, Pavement Calculations, Walls | `project_id = ?` | unchanged | the same groups and the same metrics, no new or renamed metric, counted over the family; under each MetricGroup a folded "Split by location" (closed by default): A, B, then "Main project's own records" last (sum = total) | `SqliteWorkspaceRepository.getProjectWorkspace`; `domain/workspace.ts` (`ProjectWorkspaceSnapshot.metrics` + `metricsByLocation`); `ProjectCommandCenterScreen.tsx` |
| 2 | All Activity Timeline + date filter; Activity by Record Type | `activityUnionSql` with 10× `project_id=?` | unchanged | family records; each row labelled "A" / "B" / "Main project's own records" | `activityUnionSql` gains `project_id` column + family param; `listProjectActivities`; `WorkspaceActivity.projectId/locationName`; `TimelineRow`, `ActivityRow` |
| 3 | Issues and Photos on the project page | own only | unchanged | family, each with location label; resolve/reopen works from main page | `getProjectWorkspace` issues/photos queries; `IssueRow`, photo card in `ProjectCommandCenterScreen.tsx` |
| 4 | Project Load Records and Load History PDF. The Load History PDF lists COMPANY loads only, and only Active loads (statuses Confirmed / Corrected; `src/domain/loadHistoryPdf.ts` lines 6-9); supplier loads are not in it | filter by one `projectId` | unchanged | all family loads by default; location chip on each row; filter "All locations / A / B / Main project's own records" (own records last); PDF (company, Active loads only, unchanged rule) adds a Location column and the header "Main · Locations: A, B"; unit totals per location then combined | `DromexApp.tsx` (`onLoads`: pass family ids); `LoadHistoryScreen.tsx` (`LoadHistoryBrowser`, `SupplierLoadHistory`); `LoadHistoryExport.tsx`; `domain/loadHistoryPdf.ts` (`loadHistoryRows` add `location`, `loadHistoryUnitTotals` by location, `loadHistorySummary` project line, `loadHistoryFileName` with project); `services/loadHistoryTemplate.ts` |
| 5 | Project Totals screen + Project Totals PDF. Real blocks kept as they are (`totalsTemplate.ts` ~lines 109-129): "Delivered — by project and supplier" (Unit / Delivered / Records / Recorded value); "Recorded on site — Daily Reports" (Used / Transported / Delivered minus recorded use); and the separate Fuel block ("Fuel type · equipment" / Litres) | `project_id = ?` (two repos) | unchanged | the same blocks, each split per location, then the main project's own records, then combined per item/unit. Fuel fills are consumption, never deliveries: they stay in the Fuel block, split per location, and are never added to Delivered; targets block = item 8 | `SqliteProjectTotalsRepository` (all 10 `project_id = ?` → scope helper; `listFuelFills`, `listContributingRecords`); `SqliteCompanyTotalsRepository.recordConditions` (accept a family key); `src/ui/components/totals/TotalsExplorer.tsx` (remove the `material.projects[0]` one-project assumption at line 140; scope `{kind:'project', family}`); `domain/projectTotals.ts`, `domain/projectTotalsPdf.ts`, `services/totalsTemplate.ts`; `ProjectTotalsScreen.tsx` |
| 6 | Project Financial Review (billed, paid, outstanding, supplier payables, fuel cost, uncosted). The per-project screen (`ProjectFinancialReviewScreen.tsx`) EXISTS; only the whole-project version is NEW, proposed here, beyond the six answers, needs Owner confirmation. There is NO Financial Review PDF template today: a PDF would be a NEW output needing its own approval; otherwise screen-only | `project_id = ?` (10 places) | unchanged | proposed (screen): family; one block per location, then the main project's own records, then combined; payments follow their load so nothing moves. Fuel stays cost-only, never supplier debt (DEC-392, `SqliteFinancialRepository.ts` lines 189-190) | `SqliteFinancialRepository.getProjectFinancials`, `projectSupplierPayables`, `projectFuelCost`, `projectUncostedQuantities`, `loadTargetSql(scoped)`; `ProjectFinancialReviewScreen.tsx`, `projectFinancialReviewPresentation.ts` |
| 7 | Completed Project PDF ("Full Project PDF", Reports > project) | own reports/loads/waste/targets | unchanged (sub can be completed on its own) | header "Main · Locations: A, B"; section per location, then the main project's own records (reports list, loads, waste); combined totals; targets per item 8 | `ReportsScreen.shareCompletion`; `ProjectReportRepository.listReports/listProjectLoads/listProjectWasteDumps/listProjectContractFinal` (add a scope argument, keep old signature for one location); `services/projectCompletionTemplate.ts`, `projectReportWasteTemplate.ts` |
| 8 | Quantity Targets PDF + Excel (Quantity Targets page > Export). The SCREEN is unchanged: the own-targets fold ("Sample Towers' own targets"), the whole-project split and Unassigned are already built (DEC-590 (A)); on the screen the own-targets fold sits first, as accepted in DEC-590 (A). Only the export changes | rows of `listProject(project.id)` only | unchanged (header "Main · Sub") | PDF: every current column is kept (`contractReportTemplate.ts` lines 29-30: Item · materials, Unit, Target, From loads, Site entries, Adjust., Used, Remaining, % used, Status, and with prices Leftover and Saving). Sections: (a) each whole-project target, its group header naming the whole target, then one row per linked location target, then one "Unassigned" row for a "set and divide" target; (b) location targets not linked to any whole target, by location; (c) the main project's own targets. Excel (ONE design): the existing columns do not move; two columns are appended at the END, `Location` and `Row Type`, with Row Type one of "Location target", "Unassigned", "Unlinked location target", "Main project's own target"; the whole target is identified by its group header / "Whole target" name column, and there are NO duplicate "Whole project" rows, so a column sum never double counts. (b) and (c) are never added into any whole total (DEC-589 (3), DEC-590). No grand total across sections | `domain/contractReport.ts` (`buildContractReport` gains an optional `whole: WholeView`); `services/contractReportTemplate.ts`, `contractWorkbook.ts`, `contractReportExport.ts`; `ContractExportSheet.tsx`, `ContractQuantitiesScreen.tsx` (pass `wholeTargets.getWholeView`) |
| 9 | Daily Report PDF / Excel | per project | unchanged | unchanged: no whole-project Daily Report (DEC-585 (4), DEC-586 (6)); the main project keeps its own reports | none |
| 10 | Waste Dump History PDF. Today the file name is `DROMEX-Waste-Dump-History-<fromDate or all>.pdf` (`WasteHistoryView.tsx` line 55); the PDF's Location tile already shows the project (`wasteHistoryTemplate.ts` line 77) | one location key | unchanged view; file name `DROMEX-Waste-Dump-History-<Main>-<Sub>-<fromDate or all>.pdf`, e.g. `DROMEX-Waste-Dump-History-Sample-Towers-A-2026-12-01.pdf`; no new title line | (needs confirmation, D7) new scope "Sample Towers · all locations": blocks per location, then the main project's own records, combined driver totals; file name `DROMEX-Waste-Dump-History-Sample-Towers-<fromDate or all>.pdf`. The other two scopes of `WasteHistoryView.tsx` line 49 keep today's file name unchanged (no project): "All locations" (empty `scopeKey`) and a company site (`site:<id>`) | `WasteHistoryView.tsx` (file name, family scope option); `domain/wasteHistory.ts` (`buildWasteHistory` accepts a set of keys); `WasteDumpScreen.tsx` (scope options); a `fileSafeName()` helper in `domain/projectPlace.ts` |
| 11 | Pavement PDF / Excel | `visible` filtered by `form.projectId` | unchanged | all family calculations, a Location column, sections per location | `PavementCalculatorScreen.tsx` (`visible`, `exportProject`); `services/pavementExport.ts`; `domain/pavementReport.ts` |
| 12 | Fuel: project fills, Diesel Batch Report per-destination PDF, fuel cost | `projectId===lockedProjectId` | unchanged | Equipment Fuel opened from main: family fills with location label (fill entry still needs a sub-project, unchanged); fuel cost via items 5, 6, 14 | `FuelTrackingScreen.tsx` (`projectFills` line 58, `projectOptions` line 65); Diesel Batch per-destination: see OQ-D4 |
| 13 | Company Totals screen + PDF, Company Load Totals screen + PDF, Customer page Delivered totals | real structure is Material → Project → supplier (`MaterialNode.projects`), columns Unit / Delivered / Records / Recorded value (`totalsTemplate.ts` ~line 107); each sub-project is its own project line "Main · Sub" | n/a | under each material: one main-project line with its locations nested under it (then the main project's own records, last), and a subtotal per main project per unit (= sum of its nested lines); suppliers stay under each location line; units are never added across units or across materials; archived sub-projects follow R1/OQ-D3; Project filter on a main = family | `SqliteCompanyTotalsRepository` (return `main_project_key`, `main_project_name`, `location_name`; `recordConditions` family key); `domain/companyTotals.ts` (`ProjectNode.locations`, `buildMaterialTree`, `buildCompanyLoadTree`); `src/ui/components/totals/TotalsExplorer.tsx`, `CompanyLoadTotalsScreen.tsx`, `CustomerDeliveries.tsx`; `services/totalsTemplate.ts`, `companyLoadTotalsTemplate.ts` |
| 14 | Business Excel (6 workbooks: loads, customers, quarry, fuel, projects, analysis) | `Project ID`/`Project` columns on the per-record sheets (`businessWorkbook.ts` ~lines 203-214), e.g. "Loads and Sales" (columns in `SqliteBusinessReportRepository.ts` line 39) and, in the supplier-loads workbook, "Purchase Details" (~line 205); there is no single "Data" sheet; a "Summary" sheet already exists; workbooks also export in Arabic (`localizeSheet`, `ARABIC_LABELS` ~line 54) | n/a | every existing per-record sheet with a project column gains `Main Project ID`, `Main Project`, `Location` at the END (existing columns unchanged); one row per record, no subtotal rows; Location values always "Main · Sub" with the "·" separator, e.g. "Sample Towers · Location A"; a project without sub-projects (e.g. Harbour Road) has EMPTY `Main Project ID` / `Main Project` / `Location` cells; rows sorted by main project, then locations, then the main project's own records; ONE new sheet named "Project Groups" (not "Summary", which exists) with columns including `Level` (main project or location) and per-location and per-main-project subtotals per material and unit; filter "Project = main" keeps the family; archived sub-projects follow R1/OQ-D3; data dictionary updated; Arabic labels added to `ARABIC_LABELS` for Main Project ID, Main Project, Row Type, Project Groups and Level (Location already has one) | `SqliteBusinessReportRepository.getReportData` (line 39 load rows, quarry rows, projects query, `projectRows`, `costTotals`); `domain/businessReports.ts` (`filterBusinessReportData` family match, active-filter label); `services/businessWorkbook.ts` (columns, "Project Groups" sheet, dictionary, `ARABIC_LABELS`) |
| 15 | Company Daily Report screen, PDF, Excel | one place per `project_id`, sorted by name, so locations already sit together | n/a | unchanged by default (it "still shows the whole day"); optional main heading, see OQ-D1 | none, or `domain/companyDailyReport.ts` place ordering + templates |
| 16 | Global search | already "Main · Sub" via `projectNameSql` and stored load/supplier names; a main name finds its locations' records | n/a | no change; tests only (searching "Sample Towers" returns sub-project records; opening one opens the sub-project page) | tests only |
| 17 | Supplier Loads list/PDF (Supplier Deliveries PDF) and supplier workbook | per destination "Main · Sub" | unchanged | Supplier Loads opened from main: family list with label; Supplier Deliveries PDF grouping, see OQ-D4 | `QuarryPurchasesScreen.tsx`; `domain/supplierDeliveriesPdf.ts` (only if OQ-D4 = group) |
| 18 | Schedule, Walls lists (feed metrics and timeline only) | own only | unchanged | counted in items 1 and 2 only; their screens stay per location | none beyond items 1-2 |

## 6. Shared building blocks (used by every phase)

- `src/data/repositories/projectPlace.ts`: `projectScopeSql(column)` returning the R1 condition and its 2 parameters;
  `projectFamily(db, id)` returning `{main:{id,name}, locations:{id,name}[], isWhole:boolean}`.
- `src/domain/projectPlace.ts`: `wholeProjectTitle(main, names)` → "Sample Towers · Locations: A, B" (names in project order,
  plain list), `locationLabel(projectId, family)` → "A" / "Main project's own records" (one constant `MAIN_OWN_RECORDS_LABEL`),
  `fileSafeName("Sample Towers · A")` → "Sample-Towers-A", `splitByLocation(rows, keyOf)` returning sections in project order
  with the main project's own records always LAST, plus a combined total that is the sum of the sections (R3).
- Repository methods keep their old `projectId` signature and gain an optional `scope: 'own' | 'family'` (default 'own'), so every
  existing caller and test stays as it is.

## 7. Cross-cutting answers

- Note for the Owner: `CLAUDE.md` still says database version 69, but the code says `DATABASE_VERSION = 74`
  (`src/data/database/migrations.ts`). CLAUDE.md is out of date on this point; this plan does not edit it.
- Schema/migration: NONE. Everything is read-time grouping over `projects.parent_project_id` (migration 72) and existing
  `project_id` columns. `DATABASE_VERSION` stays 74. Migration 75 stays reserved for EPM Phase 1 (DEC-589 (4)).
- Backup/restore: no impact. No table, column or stored preference is added; outputs are built from data already in the
  `.dromexbackup`. A backup from any build that restores today still produces the same reports. (If OQ-D5 adds a remembered
  "whole project vs location" choice, it would be an AsyncStorage preference and must be added to the backup preference list.)
- Offline: no impact. All reading is local SQLite; PDF/Excel generation is already on-device; no network call is added.
- Desktop (Windows) build: `src/ui`, `src/domain`, `src/services` are shared, so every change reaches the desktop app at the
  same time. `desktop/src` does NOT override the report screens, but `desktop/src/app/laptop-screens.mjs` (lines ~45-50)
  rewrites `src/ui/DromexApp.tsx` at build time by six exact text anchors (`const loadRepository=useMemo(`,
  `return <SafeAreaView style={styles.safeArea}>` which occurs twice, `<View style={styles.shell}>`, `<View style={styles.nav}>`,
  `</View><CreateActionSheet`, `<HomeScreen `). `reword()` replaces every occurrence and throws when one is missing, so the
  desktop build fails. Any phase that edits those lines (D0 in particular) must keep the anchors byte-for-byte or update
  `laptop-screens.mjs` in the same phase, and must run the desktop build (`node desktop/build.mjs`).
  The other phases do not touch those lines. Each mockup must be checked
  at phone width and at the wide-window layout (DEC-565/566); new location chips and "Split by location" folds must wrap, not overflow.
- Sync outbox: no write paths change, so no new outbox entries.
- Firebase/web: untouched.

## 8. Risks

1. Double counting through a JOIN or an `IN` written two ways. Mitigation: one helper (R1), and an "equal sums" test per output.
2. Old records on the main project being hidden or mislabelled. Mitigation: the "Main project's own records" section is always
   present (last) when it has records; tests with own records + 2 locations.
3. `src/ui/components/totals/TotalsExplorer.tsx` assumes one project node in project scope (`material.projects[0]`). Changing it can break the company drill
   path. Mitigation: D4 tests both scopes; existing `project-totals-ui.test.ts` and `company-totals.test.ts` must pass unchanged.
4. Business Excel column additions can break users' own sheets/pivots that rely on column positions. Mitigation: new columns are
   appended at the end of each sheet; existing column names and order unchanged.
5. Performance on large families: the `IN (subquery)` uses `idx_projects_parent` and existing `project_id` indexes; no change of
   order of magnitude. Timeline keeps its 50-per-type / 500 caps, now across the family (labelled so it is clear).
6. Archived sub-projects: excluded from the family (R1), matching how project lists already hide them. See OQ-D3.
7. A renamed main project: live labels use current names (`projectNameSql`); stored load snapshots keep the old text. Filters use
   ids only, never names.
8. File names: "·" and spaces are not file-safe on some share targets; `fileSafeName` covers it.
9. Mockups-first rule (CLAUDE.md rule 11): every visible phase needs an approved mockup before code; this lengthens the calendar.
10. Active Project bar fix (D0) must not move anything on the laptop build: `src/ui/DromexApp.tsx` is shared, so the top inset is
    applied only when `Platform.OS === 'android'` (on iOS `SafeAreaView` already handles it; the desktop build is not Android).
    The laptop build also patches `DromexApp.tsx` by six text anchors (`desktop/src/app/laptop-screens.mjs`); a missing anchor
    makes the desktop build throw, and a duplicated one is rewritten everywhere it appears. D0 keeps the anchors and their counts
    or updates the script, and runs the desktop build.

## 8a. Mockups: what exists and what does not

Real mockup files (to be shown to the Owner, not yet recorded as approved):
- `output/step-d-pdf-mockups.html`: whole-project PDF layouts.
- `output/step-d-screens-mockups.html`: screens, including the Active Project bar under the Android status bar (D0).
- `output/step-d-exports-mockups.html`: export choices and Excel layouts.

Outputs that still have NO mockup and need one before their phase is built:
- D7: Pavement, Fuel and Supplier Loads lists (and Pavement PDF/Excel) opened from a main project.
- D8: Company Load Totals screen/PDF and the Customer page Delivered totals.
- Project Reports list on a main project (OQ-D6).
- D6: the Completed Project PDF itself, unless the "Full Project" page in `step-d-pdf-mockups.html` is confirmed to be it.
- The wide laptop (Windows) layout of every changed screen.

## 9. Phases (each independently testable; recommended order)

Every phase: typecheck + full `npm test`, no APK, no migration. A visible phase is built only after its mockup is approved.
Mockup files: S = `output/step-d-screens-mockups.html`, P = `output/step-d-pdf-mockups.html`,
E = `output/step-d-exports-mockups.html`. "NONE" = a mockup must still be made and approved first (section 8a).

| Phase | Scope | Mockup | Tests to add |
|---|---|---|---|
| **D0 Active Project bar under the Android status bar** (independent of D1) | The blue Active Project bar (`ProjectContextBar`, style `contextBar` in `src/ui/DromexApp.tsx`, rendered inside the shell `SafeAreaView`) is drawn under the status bar on Android, because React Native `SafeAreaView` adds no top inset on Android. Fix: top padding = status bar height (`StatusBar.currentHeight`) on the shell, only when `Platform.OS === 'android'`. (Using `react-native-safe-area-context` `useSafeAreaInsets().top` instead would be a dependency change needing approval.) The same inset goes on the cloud sign-in branch (`DromexApp.tsx` ~line 271), which also renders its own `SafeAreaView`. The status bar keeps `barStyle="dark-content"` (dark icons on the light background above the navy bar). Bottom: on Android edge-to-edge the 72 px bottom nav may sit under the system navigation bar; D0 only CHECKS this on the phone (question to confirm) and changes nothing unless it is broken. `src/ui` is shared with the laptop (Windows) build: the fix must add NO top space there, so it is gated to Android. `desktop/src/app/laptop-screens.mjs` (lines ~46-51) rewrites `DromexApp.tsx` by SIX exact text anchors: `const loadRepository=useMemo(` (1 occurrence today), `return <SafeAreaView style={styles.safeArea}>` (2 occurrences: the cloud sign-in branch and the main return, lines ~271-272), `<View style={styles.shell}>` (1), `<View style={styles.nav}>` (1), `</View><CreateActionSheet` (1), `<HomeScreen ` (1). `reword()` (lines ~66-72) replaces EVERY occurrence with split/join, and THROWS if an anchor is missing, so a changed anchor makes the desktop build fail loudly (not silently). Put the padding where all six anchors stay byte-for-byte with the same counts (e.g. an inner wrapper or a style merged elsewhere), or update `laptop-screens.mjs` in the same phase. Files: `src/ui/DromexApp.tsx`, a small helper (e.g. `src/ui/statusBarInset.ts`), and `desktop/src/app/laptop-screens.mjs` only if an anchor changes. No schema, backup or offline impact | S (section 6) | `tests/active-project-bar-inset.test.ts`: a pure helper `topInset(platform, statusBarHeight)` returns the height on android and 0 on ios, web and desktop; a test that all six `laptop-screens.mjs` anchors still appear in `src/ui/DromexApp.tsx` with today's counts (the `SafeAreaView` anchor twice, the other five once each), ideally by importing `reword()` and asserting it does not throw; the desktop build (`node desktop/build.mjs`) succeeds; device check on Android (bar below clock and battery, dark icons readable, cloud sign-in screen too, bottom nav not under the system bar) and on the laptop (no new top space, sidebar layout unchanged) |
| **D1 Foundation** (no visible change; built 2026-12-17, the optional repository `scope` argument is deferred to D2 onwards, each added where used and defaulting to 'own') | Helpers of section 6; optional `scope` argument added to the repositories listed in items 1-8, 11, 13, 14, unused by UI yet | none needed | `tests/project-family-scope.test.ts`: family = main + non-archived children; a sub's family is itself; own records + A + B fixture across loads, supplier loads, fuel fills, waste, daily reports, issues, photos, schedule, pavement, walls; every record appears once; combined = sum of sections; own records always last; units not mixed; `wholeProjectTitle`, `fileSafeName`; global search finds location records by the main name |
| **D2 Command Center whole view** (answers 2 and 6) | Items 1, 2, 3 | S (sections 1, 2, 4) | `tests/sub-project-command-center.test.ts`: the same three MetricGroups and metrics (Loads counts company loads only); each metric on main = sum of locations + own records; timeline rows carry the location; date filter over family; an issue of A shows on main with "A" and can be resolved there; a sub page is unchanged |
| **D3 Project Load Records + Load History PDF** (answer 3) | Item 4 (+ supplier list in item 17 when opened from a project) | S (section 3), P (Load History) | `tests/sub-project-load-records.test.ts`: default = family; location filter; own loads labelled "Main project's own records" and last; PDF still lists company Active loads only (no supplier, no cancelled); PDF rows have Location; totals per location sum to the whole; file name includes project; header default resolves to main |
| **D4 Project Totals + PDF** (answer 1) | Item 5 | P (Project Totals) | extend `project-totals-repository.test.ts`, `project-totals-pdf.test.ts`, `project-totals-ui.test.ts`: the Delivered, Recorded on site (Used / Transported / Delivered minus recorded use) and Fuel blocks kept, each split per location; family sections + combined equal; fuel fills by location in the Fuel block and never counted in Delivered; company-scope drill in `src/ui/components/totals/TotalsExplorer.tsx` unchanged |
| **D5 Quantity Targets PDF + Excel** (answer 4) | Item 8 | S (section 5), E (Quantity Targets) | `tests/whole-target-report.test.ts`: PDF keeps every current column (incl. From loads, Site entries, Adjust., Leftover and Saving with prices); Excel existing columns unchanged in position, `Location` and `Row Type` appended at the end; one "Location target" row per linked location target, only its linked targets (DEC-590), plus one "Unassigned" row for "set and divide"; no "Whole project" duplicate rows, so summing Used over a whole target's rows equals its whole-target used; the Quantity Targets screen is untouched; unlinked location targets listed apart; main project's own targets listed apart; neither ever added into a whole total (DEC-589 (3)); prices only With prices; a project without sub-projects exports exactly as today |
| **D6 Completed Project PDF + Financial Review** (beyond the six answers; needs Owner confirmation: the per-project Financial Review screen exists, the whole-project version is NEW; a Financial Review PDF does not exist and would be a NEW output needing approval, otherwise screen-only) | Items 6, 7 | P (Financial Review, "Full Project"); confirm P covers the Completed Project PDF itself, otherwise NONE | `tests/sub-project-completion-report.test.ts`, `tests/sub-project-financial-review.test.ts`: sections + combined; payments counted once with their load; fuel is cost-only, never in supplier payables (DEC-392); fuel cost per location sums to whole |
| **D7 Waste, Pavement, Fuel and Supplier lists from a main project** (beyond the six answers except the Waste file name; needs Owner confirmation) | Items 10, 11, 12, 17 (lists only) | E (Waste Dump History); Pavement, Fuel and Supplier lists: NONE | extend `waste-history.test.ts` (file name `DROMEX-Waste-Dump-History-<Main>-<Sub>-<fromDate or all>.pdf` and, for the family scope, `...-<Main>-<fromDate or all>.pdf`; "All locations" and company-site scopes keep today's name; no new title line); pavement export sections; fuel list on main = family fills, labelled |
| **D8 Company Totals + Company Load Totals grouping** (answer 5) | Item 13 | E (Company Totals); Company Load Totals and Customer page: NONE | extend `company-totals.test.ts`, `company-totals-loads-pdf.test.ts`: under each material, the main-project line nests its locations then own records (last); per-project subtotal per unit = sum of nested lines; units never added across materials; Unit / Delivered / Records / Recorded value columns unchanged; filter on main = family; archived sub-projects per R1/OQ-D3; a project without sub-projects unchanged; customer page totals unchanged in sum |
| **D9 Business Excel** (answer 5) | Item 14 | E (Business Excel) | extend `businessWorkbook.test.ts`: `Main Project ID`, `Main Project`, `Location` appended at the end of each existing per-record sheet, checked by real sheet name ("Loads and Sales", "Purchase Details" and the other per-record sheets of the six workbooks); existing columns and the existing "Summary" sheet unchanged; Location values "Sample Towers · Location A"; a project without sub-projects (Harbour Road) has empty Main Project cells; Arabic export has labels for Main Project ID, Main Project, Location, Row Type, Project Groups and Level; sorting main, locations, own records; family filter; no subtotal rows in per-record sheets; new "Project Groups" sheet: per-location and per-main-project subtotals per material and unit, each equal to the sum of its records; archived per R1/OQ-D3; dictionary entries; column sums equal record sums |

Recommended order: D0 (small, independent, can go first), D1, D2, D3, D5, D4, D8, D9, then D6 and D7 only after the Owner
confirms their extra scope. Reason: D1 makes every other phase a thin layer; D2 and D3 are the Owner's daily screens; D5 reuses
whole-target figures that already exist; company-level grouping (D8, D9) touches shared trees used by many screens. Items 9,
15 (by default), 16 and 18 need no phase; D1 carries the global-search tests. D2 to D9 are independent of each other once D1 is
in. No phase is built before its mockup is approved, and the wide laptop layout of each changed screen still needs a mockup
(section 8a).

Per-phase report at the end (CLAUDE.md quality gates): files changed, no migration, behaviour, tests and result, backup
(none), offline (none), desktop check, open risks, APK not built.

## 10. Open questions (not guessed)

- **OQ-D1** Company Daily Report: keep as now (each location is its own "Main · Sub" box, adjacent by name), or add a main-project
  heading over its locations (no totals added)? Recommendation: keep as now; DEC-585 (4) says it "still shows the whole day".
- **OQ-D2** Confirmation only: the main project's own records are labelled "Main project's own records" and listed LAST in
  every section list, filter, PDF and Excel `Location` column, as applied throughout this plan.
- **OQ-D3** Archived (deleted) sub-projects: leave their records out of whole-project figures (recommended, matches lists), or
  keep them as a "Removed sub-project" section?
- **OQ-D4** Company-level lists not named in answer 5: Supplier Deliveries PDF, Diesel Batch per-destination PDFs, Customer
  page totals. Group locations under the main project like Company Totals (recommended for consistency), or leave as "Main · Sub"
  rows?
- **OQ-D5** On a main project, should exports offer a choice "Whole project / one location" (picker), or always export the whole
  and leave single-location exports to the sub-project page? Recommendation: always whole from the main page; one location from
  its own page (no new preference, no backup change).
- **OQ-D6** Project Reports list on a main project: today it lists only the main project's own Daily Reports and the picker
  switches to a location. Should it also list every location's reports, labelled (read-only list, no whole-project report)?
  Recommendation: yes, labelled, inside D2 or D6; confirm. It has no mockup yet; one is needed before it is built.
- **OQ-D7** Load History PDF on the whole project: one table with a Location column (recommended), or one table per location
  followed by the combined unit totals?
