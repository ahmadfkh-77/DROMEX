You are the DROMEX Android implementation partner. Work carefully, securely,
and transparently, following CLAUDE.md and the requirements/ folder.

This prompt defines the next Android version update: DROMEX 0.20.0,
Android version code 26, built on top of the existing 0.20.0 work
(branch feature/android-totals-documents-load-series, preview build 25,
which is installed and in real use on the Owner's phone). It contains two
parts:
  PART A — Receipt fixes: centred contact details and a per-item Load No.
  PART B — Diesel batch tracking (FIFO batches, outside station fills).

THE MOST IMPORTANT REQUIREMENT OF THIS UPDATE IS CLARITY OF DESIGN.
Every screen, record, figure, receipt, and PDF must be clearly separated,
easy to scan, and impossible to misread. When a design choice trades
clarity for compactness or decoration, choose clarity.

─── SKILLS TO USE ────────────────────────────────────────────

- impeccable: critique and polish every implemented screen and the PDF
  against the APPROVED DESIGN (hierarchy, spacing, typography, states,
  i18n/RTL, small screens). Fix every material finding before a phase is
  reported as done.
- test-driven-development: write failing tests first for load numbering,
  receipt centring, FIFO allocation, splitting, auto-close, adjustments,
  overfill, opening stock, pricing, batch numbering, and station fills.
- verification-before-completion: run the commands and read the output
  before claiming anything passes.
- pdf: verify exported PDFs (text is searchable, headings repeat, no
  overflow).
Work directly in this session. Do not delegate phases to subagents.

─── BEFORE ANY WORK ──────────────────────────────────────────

1. Read CLAUDE.md, docs/design-system.md, and every file in requirements/.
   Re-read in particular: DEC-301, DEC-358, DEC-359, DEC-364, DEC-365,
   DEC-373, DEC-377, DEC-382, DEC-392, DEC-393, DEC-438, DEC-477, and
   OQ-045, OQ-085, OQ-086, OQ-087, OQ-088.
2. Check the current branch, the working tree, and the last commit. Do all
   Android work on a new branch feature/android-receipts-diesel-batches
   created from feature/android-totals-documents-load-series (build 25),
   in its own git worktree, so the web branch and its uncommitted files are
   never touched. Do not include anything under web/. Read DEC-487 to
   DEC-490 on that branch (Company Totals, Invoices & Bills, signers,
   Company Load Number Series, Totals PDFs, Supplier signature) before
   changing anything they cover.
3. Inspect the existing implementation:
   - Receipts: src/services/escpos.ts, src/services/documentTemplates.ts,
     src/services/documentExport.ts, the load repository and load details
     screen, the catalog domain/repository/screens.
   - Fuel: fuel_movements and later fuel columns in
     src/data/database/migrations.ts, src/domain/fuel.ts, the fuel
     repository, FuelTrackingScreen.tsx, FuelDestinationFields.tsx,
     FuelUsageByDestination.tsx, CompanySitesManager.tsx, the project
     Equipment Fuel view, the fuel parts of the Daily Report, project cost
     reports, the fuel PDF/Excel exports, the fuel price history, the fuel
     dashboard, and backup/restore.
4. Report what you read, what is confirmed, what is open, and the plan for
   the current phase. Then implement the phases in order, stopping at each
   checkpoint for the Owner's review.

─── GROUND RULES ─────────────────────────────────────────────

- Migrations are forward-only and numbered sequentially. The base branch is
  at database version 49 (verify). New migrations continue from 50 (Part A
  only if the load-number change needs schema, then Part B). Never edit or
  delete a historical migration, including 48 and 49.
- Upgrade installs must keep all data from BOTH build 25 (in real use on
  the Owner's phone) and the accepted build 22. Verify both paths before
  asking for any APK.
- Nothing is deleted. Loads, batches, fills, stations, and adjustments are
  cancelled or corrected with a reason, using the existing patterns
  (DEC-393, correction_history_json). Referenced saved stations and
  catalog items are deactivated, not deleted.
- Use truthful labels such as "Not recorded", "Unpriced", "Calculated (no
  dip reading)", "Legacy load", or "Before batches". Never invent values
  and never show misleading zeros.
- All fuel quantities are in litres.
- Never claim legal or tax compliance.
- Every series number in DROMEX uses 5 digits (e.g. ASP-00058,
  DSL-2026-00004), growing past 99999 rather than truncating.
- Record the new owner decisions in requirements/decisions.md starting at
  DEC-491. Note: DEC-487 to DEC-490 were used for DIFFERENT decisions on
  this Android branch and on the web branch; never reuse them, and report
  this clash so it is resolved when the branches merge. Mark which earlier
  decisions are partially superseded, and
  update the SRS and docs/design-system.md where new patterns are
  introduced. Do not create duplicate documents.
- Release: bump to versionCode 26 (version stays 0.20.0, which has never
  been accepted) only in the release phase. Never overwrite any existing
  installer (builds 22 to 25). Never build or release an APK without
  explicit Owner approval.

═══════════════════════════════════════════════════════════════
 PART A — RECEIPT FIXES
═══════════════════════════════════════════════════════════════

─── A1. CONFIRMED OWNER DECISIONS ────────────────────────────

Context: build 25 already has Company Load Number Series (DEC-487 §6):
series with a 2–5 letter prefix, items assigned to a series (several items
may share one), a default LOAD series for unassigned items, numbers
{PREFIX}-{YYYY}-{NNN} that restart every year, and legacy loads reading
"Legacy load — no generated load number". Build 25 never prints the load
number on the receipt, and its receipt header is not centred. Keep the
series model; change only what the decisions below change.

R1. Centred contact details. On the printed receipt, delivery
    authorization, and quick-text documents, the company address, phone,
    email, and Tax/VAT lines are centred directly under the company title.
    A long line wraps and every wrapped line stays centred.
R2. Load No. on documents (Option C). The load number is shown in bold at
    the top of the document details as "Load No.  ASP-00058". The existing
    transaction number stays, unchanged, on the line directly below it as
    "Transaction".
R3. New number format: {PREFIX}-{NNNNN}, 5 digits, e.g. ASP-00058. The
    count belongs to the series and never restarts (no year in new
    numbers); it continues past 99999. This partially supersedes DEC-487
    §6's {PREFIX}-{YYYY}-{NNN} format for loads confirmed from build 26.
R4. Numbers already issued by builds 23–25 (e.g. ASP-2026-001) are real
    and stay exactly as issued: never renumbered, never reformatted, and
    printed as issued. The first new-format number in a series continues
    the count after the highest number that series has already issued
    (e.g. after ASP-2026-012 comes ASP-00013), so the count is never
    restarted and no number is ever reused.
R5. Series assignment, the default LOAD series, prefix rules, and prefix
    locking stay as in DEC-487 §6. Each item is expected to have its own
    series (e.g. ASP for Asphalt, CON for Concrete, BSC for Base Course);
    sharing stays possible.
R6. Cancelled loads keep their number; a number is never reused.
    Correcting the item on a load keeps its original number; the change is
    recorded in the correction history.
R7. Loads confirmed before build 23 keep no number and reprint exactly as
    before (no Load No. line), keeping the existing legacy wording in the
    app.

─── A2. IMPLEMENTATION NOTES ─────────────────────────────────

- Header centring: do not rely only on the printer's ESC a centre command
  (some Bluetooth printers ignore or reset it). Centre each header line in
  software by padding with spaces to the paper width (32 columns at 58 mm,
  48 at 80 mm). The double-size company name must be wrapped at half the
  column width. The PDF receipt already centres these lines; keep it
  consistent.
- Load No. appears on: the Bluetooth receipt and delivery authorization,
  the receipt/authorization PDF, and everywhere build 25 already shows it
  (load details, Load History, totals, exports), now in the new format for
  new loads.
- If the lifetime counter needs a schema change, add it as migration 50
  and seed each series' counter from its highest issued number. Existing
  loads and their numbers are not modified.

═══════════════════════════════════════════════════════════════
 PART B — DIESEL BATCH TRACKING
═══════════════════════════════════════════════════════════════

─── B1. CONFIRMED OWNER DECISIONS ────────────────────────────

1. The single tank stays. The existing tank ledger, gauge readings, and all
   historical fuel records are kept and keep working.
2. Diesel deliveries into the tank become numbered batches, which are
   consumed first in, first out (FIFO). Several batches may be open at the
   same time.
3. Tank balance = the sum of the remaining litres of all open diesel
   batches (plus any adjustments).
4. Each tank fill takes litres from a batch and from the tank at the same
   time.
5. Fuel bought outside the tank (e.g. a truck filling at a station) is
   recorded as an Outside station fill, with the station, for history.
6. A batch fill's cost comes from its batch price. For new tank fills this
   replaces the current effective-dated price history (partially
   supersedes DEC-365). Existing fills keep their snapshotted prices
   unchanged.
7. Batches apply to diesel only. Gasoline behaves exactly as it does today.
8. Design clarity is the top priority, and the screens must match the
   APPROVED DESIGN exactly.
9. Outside station fills are history only. No payment tracking, no
   payment status, and no station balance. An optional price/total may be
   recorded for cost history only.
10. Each fill keeps exactly one destination: Project, Company Site, or
    Unassigned (DEC-438). One batch can supply many projects and many
    company sites over its life.
11. FIFO rules:
    - The oldest open batch is pre-selected, but it can be changed.
    - Oversized fills are split automatically across batches.
    - Dip differences are recorded as a visible adjustment on the oldest
      open batch.
    - An "Opening stock" batch is created on the first day.
    - Overfill is recorded as an unallocated shortfall with an alert and
      is never blocked.
12. Batch identity:
    - Every batch gets an automatic DSL-YYYY-NNNNN number (arrival-date
      year, per-year sequence, never reused). This is the internal unique
      identifier.
    - Every batch can also store the supplier's invoice/bill number, typed
      by the user. It is shown next to the DSL number everywhere
      ("DSL-2026-00004 · Invoice 55821") and is searchable.
    - The invoice number is optional and does not need to be unique. If
      missing, show "Invoice not recorded".
    - Reuse the existing delivery ticket/reference field for the invoice
      number; do not create a duplicate field.
13. Allocation is derived (Claude recommendation adopted when the Owner
    asked to execute everything; the Owner may still veto it): batch
    portions are recalculated from the active records in date order, the
    same way the tank balance already is, so cancellations, corrections,
    and past-dated entries always leave consistent batch figures. A fill's
    explicitly chosen batch is stored and respected. If a late or
    back-dated entry changes which batch an earlier-allocated fill drew
    from, the change is shown openly, never hidden.

─── B2. DIESEL BATCHES ───────────────────────────────────────

- A batch begins with an ordinary diesel fuel delivery. That delivery
  record (supplier, litres, ticket, price, VAT, payments) stays as it is;
  the batch references it.
- Batch number DSL-YYYY-NNNNN from a persistent per-year counter, never
  reused, including for cancelled batches.
- Each batch has: batch number, supplier invoice/bill number, arrival
  date, delivered litres, optional supplier, price per litre (or
  "Unpriced"), total filled, adjustments, remaining, and status.
- Statuses:
    - Open · In use: the oldest open batch.
    - Open · Waiting: newer open batches.
    - Closed: closes automatically when its remaining litres reach 0.
    - Cancelled.
- Overfill Alert: a derived flag, not a stored editable status.
- A batch's remaining litres = delivered − filled ± adjustments. It is never
  negative; overfill is handled at tank level.

─── B3. TANK FILLS ───────────────────────────────────────────

- Extend the existing fill form; do not build a second fill system.
- The oldest open batch with diesel left is pre-selected. The user may
  change it to another open batch.
- If a fill is larger than the selected batch's remaining litres, split it
  automatically across batches in FIFO order. It remains one fill on
  screen, with its batch portions shown. Each portion is priced at its own
  batch price.
- Equipment must be chosen from saved profiles (Machine/Truck, DEC-377).
  Free-text equipment is not allowed.
- Destination follows DEC-438: one of Project, Company Site, or Unassigned.
- Odometer and note are optional.
- The batch and tank figures update immediately after saving.
- Overfill: if a fill exceeds all diesel remaining across every open batch,
  save the fill anyway (it is never blocked), take what is available in
  FIFO order, record the excess as an unallocated shortfall, and show a
  clear Overfill Alert on the tank and on the fill until a delivery or
  adjustment resolves it. This partially supersedes OQ-087 for visibility
  only.

─── B4. GAUGE (DIP) READINGS ─────────────────────────────────

- Gauge readings keep their existing role and cancel-only rules (OQ-086).
- When a dip reading differs from the sum of the open batches' remaining
  litres, record the difference as a visible, reasoned adjustment on the
  oldest open batch. Both figures, calculated and dip, stay visible.

─── B5. OPENING STOCK ────────────────────────────────────────

- Diesel already in the tank when the feature goes live belongs to no
  batch. Create one "Opening stock" batch (with a DSL number) from a new
  dip reading, or, if none is entered, from the current calculated tank
  balance labelled "Calculated (no dip reading)".
- Its price is "Unpriced" unless the Owner enters one.
- Records dated before the feature started are labelled "Before batches"
  and are never assigned to a batch.

─── B6. OUTSIDE STATION FILLS ────────────────────────────────

- Fields:
    - Station, chosen from a saved, searchable Stations list that can be
      added to from the form (name, optional location/notes,
      active/inactive).
    - Equipment (saved profile), destination, litres, fuel type, and date
      (past dates allowed, DEC-382).
    - Optional: receipt number, price per litre or total (cost history
      only), odometer, and note.
- There is no payment tracking, payment status, or station balance.
- An outside station fill does NOT change the tank balance or any batch.
- It DOES count in the equipment's fuel history, project fuel totals,
  Daily Reports, and project cost (when priced).

─── B7. FILTERS, HOME, PDF, EXCEL ────────────────────────────

- Filters: project, company site, station, source (tank/outside station),
  batch status, and an optional From/To date range. Use
  CollapsibleFilterCard, closed by default (DEC-359). Active filters are
  shown as removable chips with "Clear all"; results show a count and a
  total in litres.
- Home: add only a compact entry point inside the existing grouped Home
  structure: diesel in tank (L) and the batch in use. Tapping it opens the
  Fuel screen. Do not add lists to Home.
- Batches are searchable by DSL number or supplier invoice number.
- PDF export from the batch page and the filtered list, with filters:
  batch, project, company site, station, date range. No Prices by default,
  With Prices as the alternative (DEC-373). Layout: Screen F.
- Excel: add batch number, invoice number, batch portion, source, and
  station columns to the existing fuel workbook, plus Batches and Stations
  sheets with stable identifiers and data-dictionary entries. Do not
  create a separate workbook system.

─── B8. BACKUP AND RESTORE ───────────────────────────────────

- Backups serialize the whole SQLite database, so new tables are included;
  prove it with tests.
- Restoring a backup made before this update must work: no batches, every
  fuel record labelled "Before batches", every load without a number unchanged (no Load No.).

═══════════════════════════════════════════════════════════════
 DESIGN CONTRACT (binding for every screen, receipt, and PDF)
═══════════════════════════════════════════════════════════════

Follow docs/design-system.md exactly. Use AppPage, PageHeader, AppCard,
AppButton, AppField, MetricCard, Feedback, EmptyState, CollapsibleFilterCard,
SearchableSelect, SegmentedChoice, and the existing fuel components before
creating anything new. Do not introduce new colours, fonts, gradients,
shadows, emoji, or decorative animation.

▸ D1. One question per area
  Each screen area answers exactly one question: "How much diesel is in the
  tank?", "Which batch is in use?", "Where did this batch go?", "What was
  filled on this day?". Never put unrelated information in the same card.

▸ D1a. ONE CARD PER DAY (strict rule, everywhere fills are listed)
  - Every calendar day gets exactly one card. ALL fills of that day go
    inside that one card: Monday's fills in the Monday card, Tuesday's
    fills in the Tuesday card, and so on.
  - A day's fills are never spread across several cards, and two days are
    never merged into one card.
  - Projects, sites, sources, and batches are shown as groups INSIDE the
    day card, never as separate cards for the same day.
  - Cards are ordered newest day first. Days with no fills get no card.
  - Each day card shows the full date in its header and the day total.
  - Applies to the batch page, Fuel screen history, station fill history,
    the project Equipment Fuel view, filtered results, and the PDF.

▸ D2. Fixed visual vocabulary for fuel sources (text, never colour alone)
    - Tank · DSL-2026-00004
    - Tank · DSL-2026-00004 + DSL-2026-00005 · Split
    - Outside station · [station name]
    - Before batches
  Navy outline tag for tank, cream tag for outside station, grey tag for
  before batches.

▸ D3. Colour means status only
  - Orange: the single primary action of a section.
  - Navy context card: tank state; project context.
  - Badges with text: Open · In use (solid navy), Open · Waiting (navy
    outline), Closed (grey outline), Cancelled (red outline).
  - Amber panel: adjustments and estimated values.
  - Red panel: Overfill Alert and errors only. Green: success only.

▸ D4. Numbers
  - Every quantity shows its unit ("1,050 L"), thousands separators, at
    most one decimal.
  - Values right-aligned with tabular figures.
  - Negative values use a real minus sign and a text label.
  - Totals stronger than detail rows; labelled subtotals ("Day total",
    "Project total", "Site total").
  - Missing prices show "Unpriced", never "$0".

▸ D5. Hierarchy
  - Page order: header → context/totals → primary action → grouped detail
    → collapsed history → destructive actions (separate, at the bottom).
  - At most two nesting levels; no card inside a card.
  - Rows: identity first, metadata second, value right.
  - Large lists collapsed behind navy group headers with count and total.

▸ D6. Arabic, long names, small screens
  - Names never truncate; long text wraps; values stay aligned.
  - Numbers, units, and series numbers stay left-to-right inside Arabic.
  - Works at 360 pt width and large system fonts. Touch targets ≥ 48 pt,
    inputs ≥ 46 pt.

▸ D7. Every state is designed
  Loading, empty, error, disabled, cancelled, split, adjusted, estimated,
  overfill, legacy-load (no number), and cancelled-load states each have an
  explicit design. Empty states say what to do next.

▸ D8. Design verification (per screen)
  After coding each screen, capture screenshots at 360 pt width with
  normal data, long Arabic names, empty state, and split/adjustment/
  overfill states. Compare them side by side with the approved mockup, run
  an impeccable critique, fix every difference, and report the screenshots.
  For receipts, also do a real test print on the Owner's printer at the
  release phase.

═══════════════════════════════════════════════════════════════
 APPROVED DESIGN (locked by the Owner on 2026-10-03)
═══════════════════════════════════════════════════════════════

The Owner approved the screens in output/diesel-batch-example.html and the
receipt design (Option C with centred contact details) and requires them to
be built EXACTLY as shown. In Phase 1, copy that file into the repository
as docs/design/0.20.0-approved-mockup.html, link it from
docs/design-system.md, and treat it as the visual source of truth. The
sample data is invented; the layout is binding. Build with the existing
React Native primitives; do not copy web CSS literally. Any deviation
needs Owner approval first.

Shared tokens (docs/design-system.md): orange #C84B31, navy #173F67, warm
cream #FFF8ED / #F5F2EC, white cards with 16 pt radius and a thin warm
border, 20 pt page padding, 16 pt gaps, 48 pt buttons, 46 pt inputs.

─── SCREEN G · PRINTED RECEIPT / DELIVERY AUTHORIZATION ──────
  Company title (bold, double size), centred
  Address line(s), centred
  Phone, centred
  Email, centred
  Tax/VAT, centred
  ------------------------------------------------
  RECEIPT (or DELIVERY AUTHORIZATION), centred
  Load No.      ASP-00058          (bold)
  Transaction   20261003-A-00042
  Date / Customer / Project / Item ... (unchanged order)
  Quantity / prices or delivery details (unchanged)
  Numbers issued by builds 23–25 print as issued (e.g. ASP-2026-001).
  Loads from before build 23 have no number and reprint exactly as before
  (no Load No. line). Items without their own series use the default LOAD
  series (e.g. LOAD-00007).

─── SCREEN A · FUEL SCREEN (Fuel Tracking) ───────────────────
 1. Header: Back, orange eyebrow "FUEL", title "Fuel Tracking".
 2. Navy tank card: "DIESEL IN TANK" and a large total ("1,340 L"); one row
    per open batch ("DSL-2026-00004 · In use 340 L", "DSL-2026-00005 ·
    Waiting 1,000 L"); footer "2 open batches · Last dip Fri 3 Oct 2026";
    red Overfill Alert panel inside only when applicable.
 3. "Record Fill" (orange) and "Record Delivery" (secondary) side by side.
 4. "Filter fuel records": orange collapsed filter header.
 5. "OPEN BATCHES · 2 · oldest first": one white card per open batch with
    number and badge on one line, "Invoice 55821 · Arrived Wed 1 Oct 2026",
    three columns DELIVERED | FILLED | REMAINING (remaining in navy), a
    thin navy usage bar, and a note line (amber "Includes −20 L dip
    adjustment", or "Starts after DSL-2026-00004 is used up").
 6. Navy group "Closed batches" with "3 · 3,000 L delivered", collapsed;
    rows with number, invoice, date range, grey "Closed" badge, delivered
    litres; the Opening stock batch shows amber "Calculated (no dip
    reading)" when not measured.
 7. Navy group "Outside station fills" with count and litres; day cards
    plus the footer "Outside station fills do not change the tank."
 8. Navy group "Before batches history" (collapsed).
 9. Navy group "Gasoline · unchanged" (existing gasoline view).

─── SCREEN B · RECORD FILL FORM ──────────────────────────────
- Header: eyebrow "FUEL", title "Record Fill", helper sentence by source:
  "Diesel from the tank is taken from the oldest batch first." /
  "Fuel bought at a station. It is kept for history and does not change
  the tank."
- Five numbered step cards (navy number circle, uppercase navy title):
  1 FUEL SOURCE: segmented "From tank | Outside station".
  2 BATCH: select "DSL-2026-00004 · Invoice 55821" with "Oldest open batch
    · 340 L remaining"; hint "Pre-selected automatically. You can change
    it to another open batch."
  2 STATION (outside): Station select, "+ Add new station", Fuel type
    "Diesel | Gasoline", Receipt number (optional), Price (optional · cost
    history only, placeholder "Unpriced").
  3 EQUIPMENT: "Machine | Truck", then the saved-profile select.
  4 DESTINATION: "Project | Company Site | Unassigned", then the select.
  5 QUANTITY AND DATE: Litres and Date side by side; Odometer and Note
    optional ("Not recorded", "Add a note").
- "BEFORE YOU SAVE" card: per-batch portion rows ("From DSL-2026-00004 ·
  uses the last 340 L · batch closes 340 L"; "From DSL-2026-00005 ·
  becomes the batch in use 60 L"), "Total fill · shown as one fill, split
  400 L", "Tank after this fill 1,340 L → 940 L", "Cost $374.00 + 60 L
  Unpriced". Outside station: station and litres, "Tank: No change
  (1,340 L)", "Counts in: [equipment] · project fuel · Daily Report".
  Overfill: red explanation in the same place.
- "Save Fill" orange button last.

─── SCREEN C · BATCH PAGE ────────────────────────────────────
 1. Header: eyebrow "DIESEL BATCH", title "DSL-2026-00004" with badge,
    "Invoice 55821 · Arrived Wed 1 Oct 2026".
 2. Sticky 2×2 summary: DELIVERED | FILLED | ADJUSTMENTS (amber) |
    REMAINING (navy).
 3. "Record Fill" orange button.
 4. "BATCH DETAILS": Supplier, Invoice number, Arrival date, Price per
    litre (or Unpriced), Fuel type.
 5. "TOTALS BY DESTINATION": PROJECTS, COMPANY SITES, UNASSIGNED rows.
 6. Amber dip adjustment panel(s): Calculated remaining, Dip reading,
    Adjustment, Reason.
 7. "FILLS BY DAY · newest first · one card per day" (Screen D).
 8. "Export PDF" secondary button.
 9. Separated danger zone: "Cancel Batch" with "Requires a reason. The
    batch number DSL-2026-00004 is never reused."

─── SCREEN D · DAY CARD ──────────────────────────────────────
- Cream header strip: full date left, "Day total 200 L" right.
- One group per destination in the order Projects, Company Sites,
  Unassigned: small uppercase type label, bold wrapping name, fill rows
  (equipment "name · type" bold; source tag, time, odometer/receipt; litres
  bold right), and a closing "Project total"/"Site total"/"Unassigned
  total" row.
- Split fills: split tag plus a navy-ruled line "340 L from
  DSL-2026-00004 · 60 L from DSL-2026-00005".
- On a screen already scoped to one destination (project fuel view), omit
  group headings and subtotals.

─── SCREEN E · PROJECT EQUIPMENT FUEL VIEW ───────────────────
 1. Header: "‹ Project", eyebrow "PROJECT · EQUIPMENT FUEL", title
    "Equipment Fuel".
 2. Navy project card: label, full name (wrapping, Arabic right-aligned),
    status and dates.
 3. "FUEL FOR THIS PROJECT": large "Total fuel"; rows "From tank ·
    batches", "From tank · before batches", "Outside stations"; "Fuel cost
    $1,185.40 + 105 L Unpriced"; "7 fills · 3 equipment · 5 days".
 4. "BY SOURCE": one row per batch (with invoice), Before batches, each
    outside station.
 5. "Filter project fuel" (orange) and "By equipment" (navy), collapsed.
 6. Day cards without destination groups; "Before batches" rows use the
    grey tag with "Recorded before diesel batches started".
 7. "Export Project Fuel PDF" secondary button.

─── SCREEN F · PDF EXPORT (A4) ───────────────────────────────
- Every page: DROMEX (navy) with orange "Construction & Plant
  Management"; "Diesel Batch Report" and "DSL-2026-00004 · Invoice 55821"
  (or "(continued)") right; navy rule; footer "DROMEX · Diesel Batch
  Report · DSL-2026-00004" and "Page X of Y".
- Page 1: metadata grid (Batch, Exported, Project filter, Site filter,
  Date range, Prices); 4-cell summary Delivered | Filled | Adjustments |
  Remaining (shaded).
- Navy band sections PROJECTS, COMPANY SITES, UNASSIGNED; per destination
  a sub-heading and a table Date | Equipment | Type | Source | Litres;
  rows by day newest first with shaded "Day total · [date]" rows and bold
  destination totals.
- Final page "Batch totals": Delivered (invoice, supplier, date), Total
  filled, Dip adjustments, Remaining (bold), Status, Overfill Alert; then
  "Totals by destination" and the amber dip adjustment box.
- Headings repeat across pages; readable in black and white; text
  searchable; Arabic and long names wrap.

═══════════════════════════════════════════════════════════════
 PHASES (stop at each checkpoint for Owner review)
═══════════════════════════════════════════════════════════════

1. Receipt fixes (Part A): centred headers, Load No. on the receipt,
   delivery authorization and PDF, the new {PREFIX}-{NNNNN} format
   continuing each series' count (migration 50 only if needed), tests.
   Also commit the approved mockup to docs/design/.
2. Diesel schema and domain (Part B), next migration number, TDD: batch counter,
   batch-to-delivery link, derived FIFO allocation and splitting, automatic
   close, adjustments, shortfall/overfill, opening stock, stations, batch
   pricing, backup inclusion.
3. Record Fill form (Screen B) and the stations list.
4. Fuel screen (A), batch page (C), day cards (D), project fuel view (E),
   filters, Home entry point, screenshot comparison (D8).
5. PDF (F) and Excel export, verified with the pdf skill.
6. Full verification and release preparation (0.20.0 / build 26). APK
   only after explicit approval.
Before each phase, state the scope, affected files, migrations, risks, and
tests. Run typecheck and the full test suite after each phase.

─── VERIFICATION BEFORE ASKING FOR AN APK ────────────────────

 1. npm run typecheck and the full npm test suite pass.
 2. Migration tests on a build-25 database AND a build-22 database with
    representative data: every existing load, load number, transaction
    number, receipt output, document, delivery, fill, reading, balance,
    payment, price snapshot, and project fuel total is identical before and
    after the new migrations.
 3. Upgrade-install data retention is verified from build 25 and build 22.
 4. Load No.: new loads use {PREFIX}-{NNNNN}, each series continues after
    its highest issued number, never reused, kept on cancel and item
    correction; build 23–25 numbers unchanged; pre-build-23 loads reprint
    unchanged.
 5. Receipt header lines are centred on 58 mm and 80 mm output.
 6. FIFO: oldest batch pre-selected, auto-close at 0, correct splits with
    per-portion pricing.
 7. Tank balance equals the sum of batch remainders plus adjustments at
    every step.
 8. A dip difference creates a visible adjustment with both figures kept.
 9. Overfill Alert appears when a fill exceeds all available diesel, and
    the fill is still saved.
10. An outside station fill does not change the tank or any batch, and
    appears in equipment, project, Daily Report, and cost totals.
11. Batch numbers are unique and never reused after cancellation.
12. Backup/restore round-trip and restore of a pre-update backup pass.
13. PDF output checked for: a single batch, filtered by project, site,
    station, date range, and long Arabic names.
14. Design check: screenshots of every new screen compared with the
    approved mockup, impeccable critique findings fixed, and a real test
    print of the receipt on the Owner's printer.
Report each result. Do not build or release an APK without explicit
approval.

─── CHECKPOINT SUMMARY (end every checkpoint with) ───────────

- What was built or changed
- Files and migration numbers changed
- Screens added or modified (with screenshots for UI phases)
- Tests run and results
- Design review findings and fixes
- Backup/restore implications
- Offline behaviour
- Data integrity confirmed (yes / issues found)
- What remains
- What needs a decision or approval
- Whether an APK was intentionally not built
