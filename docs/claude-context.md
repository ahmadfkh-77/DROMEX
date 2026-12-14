# Claude Context Handoff

Short, living handoff for whichever Claude Code session picks this project up next.
`CLAUDE.md` at the repo root is still the primary operating contract — read that
first. This file is a pointer to current state, not a replacement for it.

## Web Phase 2 Gate A/B — authentication and authorization design (2026-09-12)

**Research and documentation only. Nothing is implemented.** Better Auth is
the selected authentication foundation (DEC-418, closing OQ-157), subject to
mandatory conditions recorded in DEC-419 through DEC-423 and DEC-431. The
full design — threat model, session architecture, mandatory-MFA policy, the
Owner-recovery procedure, the permission-block and per-user-override model,
API enforcement, PostgreSQL row-level-security decision, audit model, and
testing strategy — is in
`docs/web/authentication-and-authorization-architecture.md`. Five related
questions remain deliberately open: OQ-160 (session lifetime), OQ-162
(Android authentication model), OQ-163 (offline-revocation policy), OQ-164
(Daily Report finalization boundary), OQ-165 (CI security tooling). Do not
answer any of these without a fresh Owner directive. **OQ-161 (email
delivery) was closed on 2026-09-16 as a design decision by DEC-439 through
DEC-442** (Resend via HTTPS API, Admin invitations with restricted web TOTP
enrolment, password reset for every enabled account, fragment-only token
links; architecture §14A). Only the email transport foundation (checkpoint
4A) and the Owner's side of Admin invitations (checkpoint 4B1) are
implemented, tested on capture transports and disposable databases only;
invitation acceptance and password reset are not, nothing is production
configured, and no email has been sent. **DEC-443 keeps real Owner activation blocked** until that reset path is
implemented, verified, production configured, and physically rehearsed and
the command is separately approved. Before
starting the next web implementation phase, read that document in full,
`docs/web/security-and-accounts.md`, and the relevant `requirements/`
decisions and open questions — do not rely on this paragraph alone.

### Web Phase 2C continuation checkpoint (branch `web/phase2c-auth-foundation`)

- **Checkpoint 4A (email transport) — complete.** Committed as
  `feat(web): add secure transactional email transport`. Includes the
  verified Resend HTTP 409 policy recorded in DEC-439: in-progress retried with
  the same key and body; conflict and unclassifiable 409 never retried.
  Verified on exact Node 24.20.0 in a disposable container (unit 434/434,
  integration 246/246, 17/17 + 9/9 mutations), host Playwright 12/12, Android
  537/537. Not wired to the server.
- **Checkpoint 4B1 (Owner-managed Admin invitations) — complete.** Committed
  as `feat(web): add Owner-managed Admin invitations`. Migration `0008`, the
  `owner` route classification, `src/invitations/`, list/create/resend/cancel
  routes under `/api/owner/invitations`. Verified on exact Node 24.20.0
  (unit 456/456, integration 290/290, 32/33 mutations killed with one
  equivalent), host Playwright 12/12, Android 537/537. No acceptance; the
  running server passes no email configuration.
- **Next: checkpoint 4B2** (restricted Admin invitation acceptance). Before
  implementing, confirm the Owner has decided the states DEC-440 leaves open
  (see the phase report): what happens to a partially created Admin identity
  when acceptance is abandoned, expires, or its invitation is cancelled or
  superseded, and how the principal's pending state is represented. Verify
  the branch is synchronised with `origin` and the tree is clean first.
- Verification harness used: a disposable `node:24.20.0-trixie-slim`
  container with the Docker socket mounted for Testcontainers, fed a tar of
  Git-listed and untracked-unignored `web/` files (so `web/.env` is never
  copied), `npm ci` from the lockfile.
- Owner activation and terminal recovery still refuse every run. No real
  provider, key, email, account, VPS, or `web/.env` was involved.

## Design context (Impeccable)

- `PRODUCT.md` (repo root) — product truth captured via `/impeccable init`:
  single-admin, offline-first plant/construction app; Android is the confirmed
  primary platform; field/outdoor usage (glare, dust, gloves, one-handed) is a
  confirmed design constraint; long-term direction is that other similar
  businesses may eventually run their own instance, so business identity stays
  data-driven rather than hard-coded. Checked against the Home-screen work below
  on 2026-09-03: no conflict found, not edited.
- `DESIGN.md` (repo root) + `.impeccable/design.json` — the documented visual
  system, generated via `/impeccable document` from the actual shipped code,
  cross-checked against `docs/design-system.md` (the pre-existing,
  still-authoritative "DROMEX Interface Standard"). `DESIGN.md` carries an
  **Approved Refinement Targets** section — a graded typography-weight
  hierarchy and restrained non-color domain identifiers. **As of 2026-09-03,
  both targets are implemented on the Home screen** (`refined`) **and, in a
  richer second layer, on Project Command Center** (`refined`+`polished`) —
  see `DESIGN.md`'s "Implemented on Home" and "Implemented on Project Command
  Center" sections. Project Command Center is **not** just a copy of Home's
  treatment: it adds an attached numbered ledger tab, a connected
  header/body seam (animated Signal Orange), and layered white-on-cream
  content rows that Home does not have — see "`refined` vs `polished`" below.
  **Supplier Loads (`QuarryPurchasesScreen.tsx`) additionally implements the
  typography-weight target as its full 4-step scale** (900/700/600/500 — see
  `DESIGN.md`'s "Implemented on Supplier Loads"), but **does not** use
  `ExpandableMenuSection`/`refined`/`polished` at all — it stays fully
  bespoke by explicit decision, and did not adopt the domain-visual-identity
  target (kept its existing two-tier Supplier/Project color hierarchy
  instead). **Daily Reports (`ReportsScreen.tsx`) additionally implements
  both targets a third time** — the full 4-step typography scale (second
  screen to do so) and a third independently-built numbered-ledger-tab
  domain-identity device (see `DESIGN.md`'s "Implemented on Daily Reports")
  — also fully bespoke, not `ExpandableMenuSection`. Every other screen, and
  `src/ui/theme.ts`'s global tokens, still match the base/default (pervasive
  weight-900, no domain markers) description. `.impeccable/design.json`
  (the sidecar) **is kept in sync as of 2026-09-04** with Home's, Project
  Command Center's, Supplier Loads', and Daily Reports' current code — see
  its own narrative/components for the `polished`-specific and
  Supplier-Loads/Daily-Reports-specific entries.

## Home screen — UI phase complete

**Status: done, approved, not shipped.** Read `docs/ui-improvement-log.md` in
full — it has four dated entries (phase 1, phase 1's correction, phase 2's
redesign, and a 2026-09-03 **final summary** that consolidates all of it:
original problems, every change, the final layout/hierarchy/colors/animations,
the four Attention states, the Draft Center and refined-navigation treatment,
accessibility/touch-target/reduced-motion work, every file changed, and how the
six other `ExpandableMenuSection`/`MenuAction` consumers stayed protected). The
final summary entry is the one to read for "what does Home actually look like
and why" — don't reconstruct it from the earlier entries individually.

**Physically verified**: reviewed live in Expo Go on an Android phone
(LAN, `exp://192.168.10.25:8081`) and approved by the owner — layout, colors,
hierarchy, the Make Receipt card, the expandable navigation sections, and the
animations.

**`ExpandableMenuSection`/`MenuAction` now carry two independent boolean
props**, both default `false`:
- **`refined`** — Home's exact shipped, physically-approved treatment.
  **Used by `HomeScreen.tsx` only.**
- **`polished`** — a richer additional layer (attached tab, connected
  header/body seam, header shadow/press feedback, capped staggered reveal,
  white floating rows, weight-600 labels), always passed *alongside*
  `refined`, never alone. **Used by `ProjectCommandCenterScreen.tsx` only.**

The remaining five screens (`DraftCenterScreen`, `PavementCalculatorScreen`,
`WallConstructionScreen`, `WorkspaceHubScreen`, `PavementAdvancedSections`)
pass neither prop and render the original base/default treatment, unchanged.
**Before extending `ExpandableMenu.tsx` again, check all three states** —
`refined` only (Home), `refined`+`polished` (Project Command Center), and
neither (the five other screens) — a change that looks like a simplification
could silently alter any of the three.

**Lessons for future sessions**:
- When a `getAttentionSnapshot()`-shaped total is computed via
  `Object.values(x).reduce(...)`, verify the visible breakdown text actually
  enumerates *every* field being summed — a partial breakdown that looks
  complete is the same bug as no breakdown.
- `grep` for `minHeight` finds under-sized controls but not un-sized ones; a
  real touch-target audit means reading every `Pressable`/`TouchableOpacity`
  call site.
- Correctness fixes (state logic, touch targets, a11y) and visual redesign
  (typography weight, card treatment, color discipline, spacing rhythm) are
  different kinds of work with different visible payoff — doing the first
  thoroughly does not produce the second, and a user asking for "professional"
  or "noticeably different" after a correctness pass is asking for the second.
- When a design system doc (`DESIGN.md`) says a refinement target is "not yet
  implemented anywhere," that claim expires the moment any screen implements
  it — update the doc in the same pass rather than leaving a stale absolute
  claim standing next to new code that contradicts it.

**Not committed, not pushed, no APK built.** Do not commit/push/build on behalf
of a future session without a fresh, explicit instruction — approval of the
Home redesign does not extend to any other action.

## Project Command Center — UI phase complete, approved, not shipped

**Status: implemented, typechecked, tested, and physically approved on
Android via Expo Go — twice.** See `docs/ui-improvement-log.md`'s 2026-09-03
**final summary** entry (the last dated entry in the file) for the complete
record; two earlier entries above it cover the two individual passes in
detail. Score: 24/40 (Acceptable) → 36/40 (Excellent), code-reasoned.

**Two passes, both approved**:
1. **Workflow/correctness redesign**: fixed an unreachable initial-load
   error state (same bug class as Home's original Attention defect, worse
   here — no Back button either), promoted "Manage Project" to a real 48dp
   button, regrouped the ten existing metrics into three labeled clusters
   (*Site Activity*, *Project Control*, *Planning & Engineering* — all
   values/calculations unchanged), added progressive "Show More Photos"
   reveal, added clarifying copy about the timeline/grouped-view
   relationship.
2. **Visual correction pass** (triggered by physical-review feedback that
   the first pass's mixed navy/orange/cream headers looked busy and the
   opened sections looked like generic cards): unified all seven section
   headers onto one Structural Navy treatment; added an attached numbered
   ledger tab, a connected header/body folder seam (animated Signal Orange),
   and content-specific internal layouts — most notably a real vertical
   timeline rail for "All Activity Timeline." Introduced the `polished` flag
   (see above) specifically so none of this touched Home.

**The screen's seven sections, their names, order, closed-by-default state,
and the latest-20/50/500 caps are exactly what `requirements/SRS.md` FR-086
requires — none of that was touched by either pass, only presentation.**

**`src/ui/components/DatePickerField.tsx`** (shared with Home) had its
modal's touch targets raised to 48dp during pass 1 — verified no Home
regression. Not touched again in pass 2.

**Remaining, not resolved this phase**: `project_issues`/`project_media`
repository queries are still unbounded at the query layer (photos got a
client-side progressive-reveal mitigation; issues did not); no text search
beyond the existing date-range filter; no shortcuts/bulk actions.

**Not committed, not pushed, no APK built.** Do not begin another UI phase
(including the Waste Dump Outsider feature) on behalf of a future session
without a fresh, explicit instruction.

## Supplier Loads — UI phase complete, approved, not shipped

**Status: implemented, typechecked, tested, and physically approved on
Android via Expo Go, in one pass** (no separate correction pass was needed,
unlike Home and Project Command Center). See `docs/ui-improvement-log.md`'s
2026-09-03 **"Supplier Loads: critique, refinement, and phase complete"**
entry (the last entry in the file) for the complete record.

**Deliberately not migrated to `ExpandableMenuSection`.** Unlike Home and
Project Command Center, Supplier Loads (`src/ui/screens/QuarryPurchasesScreen.tsx`)
keeps a fully bespoke, screen-local disclosure implementation — Structural
Navy supplier headers, warm cream-tan project headers, soft blue-gray
supplier containers, the Supplier → Project → Supplied Materials hierarchy —
per an explicit decision to refine, not replace or generalize, an
already-approved and already-liked design. **Before extending
`ExpandableMenuSection` again, remember this screen is not one of its
consumers** and never has been.

**What's new**:
- Local text search (supplier, project, material, reference/ticket number,
  driver, truck plate) combined with the existing date-range filter, both
  applied before a per-project progressive "Show More" reveal (20 at a
  time).
- A new screen-local `SuppliedMaterialRow` record component implementing a
  fixed 13-point reading order — material name leads, quantity-and-unit is
  one inseparable large value, and the purchase/ticket reference number
  (previously the card's most prominent 900-weight line) is now demoted to
  600-weight metadata near status.
- A Status-Warning "Reactivated" badge, derived only from
  `status==='Active' && cancelledAt!=null` (no new field).
- A locally-computed "Trip N of M" connected-rail device for repeated
  same-day, same-signature deliveries — display-only, never merges
  underlying records.
- A shared-component fix: `GroupedSearchableSelect.tsx`'s `groupEyebrow`
  raised from 8px/900 to 11px/600, verified safe for both of its consumers
  (`MakeReceiptScreen.tsx`, this screen).

**Lessons reinforced, not new this phase**: the touch-target audit was done
by reading every `TouchableOpacity` individually (not `grep`-ing `minHeight`
alone) and found three controls with no sizing style at all — the same
category of gap Home's phase-1 correction first surfaced.

**Not committed, not pushed, no APK built.** Do not begin another UI phase
(including the Waste Dump Outsider feature) on behalf of a future session
without a fresh, explicit instruction.

## Daily Reports — UI phase complete, approved, not shipped

**Status: implemented, typechecked, tested, and physically approved on
Android via Expo Go, across two passes** (the main redesign, then a focused
follow-up adding the initial-load `loading`/`error`/`ready` state machine
before physical review). See `docs/ui-improvement-log.md`'s 2026-09-04
**"Daily Reports: critique, refinement, and phase complete"** entry (the
last entry in the file) for the complete record.

**Scope boundary, strictly kept**: only the per-project workflow
(`src/ui/screens/ReportsScreen.tsx`'s project's report list, ten-section
editor, and PDF generation) and the PDF template
(`src/services/projectReportWasteTemplate.ts`) were touched. The
whole-business "Report Generation" Excel-workbook section living in the same
screen file — its JSX and every style it or its sub-components
(`ExportOption`, `BusinessWorkbookOption`, `WorkbookLanguagePicker`) depend
on — is confirmed byte-identical to before this phase, after a mid-
implementation typography sweep briefly leaked into several of its shared
styles and was caught and fully reverted. **Before touching this file again,
re-run that same check**: extract every `styles.*` name the Report
Generation JSX line references (directly or via its sub-components) and
diff each one before assuming a styling change is scoped correctly.

**Deliberately not migrated to `ExpandableMenuSection`.** Like Supplier
Loads, Daily Reports' ten sections use a fresh, screen-local `LedgerSection`
disclosure device (Structural Navy header, attached Ledger-Cream numbered
tab `01`–`10`, rotating `+`/`×`, Signal-Orange-topped body) — the third
independently-built bespoke implementation of this general idea this
session, not shared code with Home/PCC's `refined`/`polished` mechanism or
with Supplier Loads' own bespoke pattern.

**What's new**: a project/date identity card with the operating period
stated in plain text; a "Sections with entries: N of 10" summary (never
called "completion," since nine of ten sections are optional — only Work
Information's badge goes Status-Warning when empty); a live duplicate-date
warning computed from the project's already-loaded report list; split
(not reinterpreted) validation-error messages; a unified company/supplier
`LoadRow` (Signal Orange vs. Structural Navy accent); 48dp PPE status
controls; one "Generate PDF" flow with No Prices as the explicit default;
a Final Review summary before Save; and a visual-only PDF template pass that
replaced four decorative, unrelated summary-card colors with the DROMEX
orange/navy/cream hierarchy, verified against real generated With/No-Prices
sample HTML (No-Prices: zero `$` figures, zero financial column headers).

**A real correctness bug was found and fixed during this phase's own
self-review** (not by the owner): `LoadRow` never displayed the driver's
name for a supplier load actually picked up by DROMEX's own driver, because
the driver/truck line was only wired to render on the `source==='company'`
branch. Caught by tracing all four delivery-method/source combinations by
hand, not by only checking the common case.

**No RN component-rendering test harness exists anywhere in this codebase**
(no `@testing-library/react-native` or `react-test-renderer`) — confirmed by
checking `package.json` before deciding not to add test coverage for the
new `loading`/`error`/`ready` state machine; every existing test is
domain/repository/migration/export logic, not component rendering.

**Not committed, not pushed, no APK built.** Do not begin another UI phase
(including the Waste Dump Outsider feature) on behalf of a future session
without a fresh, explicit instruction.

## Known open items (not yet scheduled)

- No drawn icon system exists anywhere in the app; the "domain visual identity"
  target is implemented on Home via a numbered chip only, not icons.
- The `detect.mjs` design-token scanner reports ~13 advisory "color outside
  DESIGN.md" findings (legitimate one-off tint/border colors never added to
  `DESIGN.md`'s frontmatter) — pre-existing, unrelated to the Home redesign,
  worth a future `/impeccable document`/`extract` refresh (which would also
  resync the `.impeccable/design.json` sidecar mentioned above).
- **Font scale 1.3 and exact 320/360/412dp layout were reasoned about in code,
  not measured on the device used for physical review.** The physical review
  covered visual approval (colors/hierarchy/cards/animations), not these two
  specific checks. A quick `adb shell settings put system font_scale 1.3` on
  that same phone would close this gap with real evidence.
- "Daily project reports" and "Reports center" on Home both route to the same
  handler; left as-is (destinations are out of scope for UI phases), but worth
  a product decision if they should ever diverge.
- Project Command Center's remaining performance/scope items are listed in
  its own section above (unbounded queries, no text search, no shortcuts) —
  not repeated here.
- Supplier Loads' remaining items: `repository.listPurchases()` is still an
  unbounded query (search/progressive-reveal are client-side only);
  `CollapsibleFilterCard.tsx`'s internal `LayoutAnimation` is not
  reduced-motion-gated (shared, pre-existing, out of this phase's scope);
  `SearchableSelect.tsx`'s own 10px `eyebrow` style is a similar sub-11px gap
  to the one just fixed in `GroupedSearchableSelect.tsx`, but was not named
  in the approved decisions and was left untouched — see
  `docs/ui-improvement-log.md`'s Supplier Loads entry for detail.
- Daily Reports' remaining items: the pre-existing sub-48dp language-picker
  and business-filter controls inside the untouched Report Generation
  section were deliberately left as-is; `repository.getSetup()`'s
  `loading`/`error`/`ready` fix has no automated test coverage (no RN
  component-rendering harness exists in this codebase); the PDF template's
  visual polish did not touch its data completeness or field set — see
  `docs/ui-improvement-log.md`'s Daily Reports entry for detail.

## Release — DROMEX 0.8.0, Android build 11 (2026-09-04)

**Shipped.** This release bundles the four physically-approved UI phases
above — Home, Project Command Center, Supplier Loads, and Daily Reports.
Waste Dump Outsider and all other new business functions remain deferred,
untouched, and unstarted.

- **Version**: `package.json`/`app.json` bumped `0.7.0`→`0.8.0`,
  `android.versionCode` `10`→`11`. Package identity
  (`com.dromex.management`) and the existing EAS Android signing credentials
  (keystore `wtQXwzktVi`) were reused unchanged — confirmed via
  `√ Using Keystore from configuration: Build Credentials wtQXwzktVi
  (default)` in both build logs.
- **EAS builds**: first attempt `725ab734-8df3-46fb-acff-459fc32ed430`
  **errored** — root-project Gradle `classpath` configuration failed to
  resolve because EAS's own internal Maven cache
  (`maven.production.caches.eas-build.internal`) returned `504 Gateway
  Timeout` on several artifacts, followed by a Gradle daemon communication
  failure. Confirmed as an EAS-infrastructure issue, not a project defect,
  by reading the full "Run gradlew" phase log: every failing lookup targets
  EAS's internal proxy (not a repository this project configures), the
  affected artifacts are generic Android-tooling transitive dependencies
  unrelated to anything DROMEX's own code depends on, and the identical
  dependency graph had built successfully three days earlier (build
  `820217d0`, 0.7.0/build10). Retried once with identical version/package/
  signing identifiers, per that diagnosis: **`f6130859-babf-4625-809d-120ef1536c33`
  finished successfully.**
- **Artifact**: downloaded to `output/DROMEX-0.8.0-build11.apk`, 82,855,810
  bytes (~79 MB). SHA-256: `565113f66548dbea2e97dbb78420993513ace58197cbaed98f99a8e4bca040ca`.
  Verified as a structurally valid ZIP (correct local file header `504b0304`
  and end-of-central-directory signature `504b0506`) before committing —
  not just trusted on file size alone.
- **Committed and pushed**: commit `32b47b7` on `main` (staged narrowly —
  only `output/DROMEX-0.8.0-build11.apk`, `app.json`, `package.json`; every
  other file this session touched was deliberately left uncommitted, since
  committing them wasn't requested). The initial push failed twice with
  `HTTP 408` (GitHub-side timeout on the ~79MB single-file transfer over the
  default 1MB git HTTP post buffer) — fixed by raising this repository's
  local `http.postBuffer` to 500MB (explicit user approval obtained first;
  this is a repo-local config value, not global) and pushing again, which
  succeeded. GitHub's push response warned the file exceeds its recommended
  50MB threshold and suggested Git LFS — informational only, did not block
  the push; worth a future decision if release APKs keep growing.

**Not done this session**: no App Bundle (`production` EAS profile) was
built, only the `preview`/APK profile, matching every prior release in
`output/`. No GitHub Release was created for the artifact — it lives only
as a committed binary in `main`'s history via the repo-local push above.

## Release — DROMEX 0.9.0, Android build 12 (2026-09-04/05)

**Shipped.** Company Load audited correction and cancellation (reason
required, before/after history, no reactivation — supersedes the earlier
direct-edit-only model recorded in DEC-060/061; database version 28),
project start-date correction with linked-record date-conflict blocking
(database version 29), optional Consultant Sign-off for Daily Reports
(off by default, never implies approval when incomplete, prior data only
removed via an explicit confirmed action; database version 30), and
in-place editing for Worker and Driver profiles (previously only Trucks
and Machines supported this — additive `updateWorker`/`updateDriver`
repository methods, no schema change). See `requirements/decisions.md`
DEC-385 through DEC-388 for the corresponding product decisions.

Also shipped: a display-layer-only design/accessibility pass across six
screens reached from Business Directory — Financials, Workspace Hub
(Business Directory grouping only), Projects, Customers, People &
Equipment, and Item Catalog. Each phase added 48dp touch targets, full
`accessibilityRole`/`accessibilityLabel`/`accessibilityState` coverage
(several of these screens had none before), search/sort/active-inactive
filtering, consistent loading/empty/no-results states, and visual
treatment consistent with the existing Foreman's Field Ledger identity
(navy hero headers, collapsible bands, the app's existing color tokens
only — no new palette). **Resolved.** `/impeccable document` was run for these six screens in
commit `0ed24e2`, so `DESIGN.md`/`PRODUCT.md` cover them, and the missing
`docs/ui-improvement-log.md` entry was backfilled on 2026-09-06 from the
shipped code (the original session's conversation history was already gone,
which the entry states rather than papering over).

- **Version**: `package.json`/`app.json` bumped `0.8.0`→`0.9.0`,
  `android.versionCode` `11`→`12`. Package identity
  (`com.dromex.management`) and the existing EAS Android signing
  credentials were reused unchanged.
- **EAS build**: `ca288d1a-e30e-4658-b5b4-59b01f8afeb0` finished
  successfully (the local `eas build` CLI process was killed twice by the
  machine's own low-memory condition while waiting/polling — the remote
  EAS build was unaffected both times, since EAS builds run server-side;
  status was recovered via `eas build:view <id> --json`).
- **Artifact**: downloaded to `output/DROMEX-0.9.0-build12.apk`,
  82,919,462 bytes (~79 MB). SHA-256:
  `818340f9bebb80e137dea86c33dd2e739f482da0ea18ef87e41728abdd4222c6`.
  Verified as a structurally valid ZIP (correct local file header
  `504b0304` and end-of-central-directory signature) before committing.
- **Committed and pushed**: commit `c917872` on `main`. Unlike the
  0.8.0/build11 release, this commit staged and pushed **all** of the
  session's application-code changes (not just the release-artifact
  files) — 46 files, including every UI phase, the new
  `updateWorker`/`updateDriver` repository methods, migrations through
  database version 30, and the corresponding test files — since the user
  asked for the accumulated work to be committed and pushed, not only the
  release identifiers. Deliberately excluded: `.claude/`, `.codex/`,
  `.cursor/`, `skills-lock.json` — local AI-tool configuration, not
  application code. The push succeeded on the first attempt (no `HTTP
  408` this time); GitHub again warned the APK exceeds its 50MB
  recommended threshold (informational only, did not block).

**Not done this session**: no App Bundle build; no GitHub Release. The two
documentation gaps originally listed here — the `/impeccable document` run
and the missing improvement-log entries — were both closed later, in commit
`0ed24e2` and in the 2026-09-06 documentation pass respectively.

## Releases — DROMEX 0.10.0/0.11.0/0.12.0, Android builds 13/14/15 (2026-09-05)

**Backfilled 2026-09-06.** These three releases shipped without a handoff
entry. Contents attributed from the release commits, not from memory.

- **Build 13 — 0.10.0, commit `c178c1a`.** Ministry header, split Consultant
  sign-off placement, and Consulting Agency Name for Daily Report PDFs
  (DEC-388 to DEC-391); the Supplier Delivery Summary organised Supplier →
  Project → Material; the first Project Financial Review (customer revenue
  only); the zero-value exclusion fix, where three
  `final_total_usd_cents > 0` filters conflated NULL/Unpriced with 0/No
  Payment Due against DEC-099 and FR-054; and the `getOverview()`
  performance fix, measured 103,153ms → 962ms.
- **Build 14 — 0.11.0, commit `9121734`.** Fuel types with per-type pricing
  (DEC-392) and in-place fuel correction repository paths (DEC-393), both
  data layer only. The supplier-name staleness fix reported from the device.
  This commit also added `output/DROMEX-0.10.0-build13.apk` to Git — the
  last APK that will be committed, per DEC-396.
- **Build 15 — 0.12.0, commit `5f58ef5`.** Project Financial Review expanded
  to its three sections: customer revenue, supplier payables, and project
  costs, with no combined total (now DEC-395).

**None of builds 13, 14, or 15 has been verified on a physical device.**
Build 13 shipped a `recordGauge` defect (nine columns bound to ten value
slots) that no test called; it was found and fixed later by reading, not by
running.

## Releases — DROMEX 0.13.0/0.14.0, Android builds 16/17 (2026-09-06/07)

- **Build 16 — 0.13.0, commits `c984fe2` and `84179e7`.** The Units &
  Conversions rename and redesign (DEC-394), the Project Financial Review
  extraction and refinement (DEC-395), the Fuel Ledger fuel-type and
  correction UI, and a documentation pass that backfilled the missing
  Business Directory, Financials, and Ministry/Consultant improvement-log
  entries. `output/*.apk` was ignored from this point (DEC-396) and the local
  copies of builds 6 through 12 were deleted to reclaim disk space; their
  committed blobs remain in history.
- **Build 17 — 0.14.0, commits `7aa9d48` and `8e4d65d`.** PDF Settings and
  the three independent bilingual document headers (DEC-397 to DEC-403,
  database version 34), the Project Financial Review supplier blocks
  (DEC-405), and Edit Project Information (DEC-404).

**Build 17 is the first release in this sequence verified on a physical
device**, and the verification mattered: DEC-400 deliberately carried a
condition that Arabic shaping be confirmed on Android before the header
feature could be accepted, because no test in this repository can establish
it. It was confirmed — the system font stack shapes Arabic correctly and the
font-bundling fallback was never needed. Builds 13, 14, 15 and 16 remain
unverified on hardware.

Two things from build 17 worth carrying forward. The version-34 migration
**backfills** `show_consulting_agency` rather than defaulting it, so existing
reports keep printing their agency line; a plain `DEFAULT 0` would have
silently changed already-issued documents. And `saveCompanySettings` was
narrowed to the company columns when PDF Settings took ownership of the header
columns, because it had been a full upsert that would have blanked the moved
values on its next save.

## Release — DROMEX 0.15.0, Android build 18 (2026-09-11)

- **Build 18 — 0.15.0, merge commit `9c06dd6` (feature branch tip `bdc0d55`)
  plus the docs-only follow-up `9598138`.** Saved Consulting Agencies
  (DEC-416, DEC-417, database version 35), the camera-photo blank-PDF fix,
  and the Daily Report fuel table's Fuel Type column (from the earlier
  merge `52ba1f6`). Package identity (`com.dromex.management`) and the
  existing EAS Android signing credentials were reused unchanged, so this
  installs in place over build 17.
- **EAS build**: `eca4a4fe-7b10-4d5a-81c1-bd0e38d50252`, submitted and
  monitored with `eas-cli@24.3.0` invoked through `npx` (not installed as a
  project dependency or globally). Finished successfully; profile
  `preview`, distribution `INTERNAL`.
- **Artifact**: downloaded once to `output/DROMEX-0.15.0-build18.apk`,
  83,052,782 bytes (~79 MB). SHA-256:
  `cba6604af88a816ad34aa169e206e49b3feeac11e0fce145e5c8e9c69acb2adc`.
  Verified as a structurally valid ZIP (correct local file header and
  end-of-central-directory signature, `AndroidManifest.xml` and
  `classes.dex` both present) before the owner installed it. All five
  prior APKs (builds 13 through 17) were confirmed untouched.
- **Physically verified.** The owner installed build 18 over the existing
  app after confirming an in-app encrypted backup, applying forward
  migration 35, and reported it working correctly — existing projects,
  reports, agencies, loads, payments, fuel records, and PDF settings all
  preserved.
- **Not done as part of this build**: the version bump
  (`package.json`/`app.json`/`CLAUDE.md`, `0.14.0`→`0.15.0`,
  `versionCode` `17`→`18`) and this documentation were prepared before the
  release and were not yet committed at build time; the commit recording
  them follows this entry once the owner approves it.

## Release — DROMEX 0.16.0, Android build 19 (2026-09-15)

- **Build 19 — 0.16.0, feature commit `f066f54` plus the release-metadata
  commit `4fa449c`.** Fuel Destinations and saved Company Sites (DEC-438,
  database version 36): an equipment fill records a destination of Project,
  Company Site, or Unassigned, and Fuel Usage by Destination replaces the
  former fuel-cost-by-project view. Package identity
  (`com.dromex.management`) and the existing EAS Android signing credentials
  were reused unchanged, so this installs in place over build 18.
- **EAS build**: `064e6578-1986-43c2-9839-d463018f22c3`, built from commit
  `4fa449c`. Finished successfully on 2026-09-15; profile `preview`,
  distribution `INTERNAL`, Expo SDK 54.
- **Artifact**: `output/DROMEX-0.16.0-build19.apk`, 83,083,830 bytes
  (~79 MB). SHA-256:
  `37a3a1ebdb31c3f75eea1647d39b1616025f4f738e4747a722fbde2101bd69ab`.
  Ignored by `output/*.apk` and untracked (DEC-396); build 18 and earlier
  local installers are untouched.
- **Physically verified.** The owner installed build 19 over build 18 on
  their phone. Existing data was preserved, forward migration 36 succeeded
  on the device, Fuel Destination and Company Sites worked correctly,
  Unassigned fills were visible and inspectable, and the signed APK was
  confirmed working. Build 19 is now the accepted internal artifact.

## Wall Construction consumption improvements — feature branch, not released (2026-09-17)

- **Branch** `feature/android-wall-consumption-improvements`, developed in the
  separate worktree `C:\Users\fakih\Desktop\Dromex\DROMEX-wall-worktree` so the
  web authentication work in the main checkout was never touched. Not merged,
  no APK, release metadata unchanged (still 0.16.0 / build 19).
- **Decisions** DEC-450 to DEC-456 (numbered above the web branch's
  in-progress DEC-434 to DEC-444 to avoid a collision when the branches meet).
- **Database versions 37 and 38** (DEC-454, DEC-456): `wall_concrete_purposes` table and
  nullable saved-purpose, correction, and volume-calculation columns on
  `wall_consumptions` (migration 37's area columns remain unused).
  Structure-only; no existing row is changed. Backups carry the new data
  automatically because they serialize the whole SQLite database.
- **Volume calculation** (DEC-455, superseding DEC-450's covered area during
  Expo device testing): optional for Stone and Ready Mix, the section 1 inputs
  and `calculateWallVolume` without allowance; the net volume fills the
  consumed quantity, which stays editable; the snapshot is stored with the
  record; an uncalculated quantity reads "Entered directly".
- **Saved purposes** (DEC-451): normalized, case-insensitive unique against
  saved and built-in purposes, label snapshotted on each record, no rename or
  delete.
- **Corrections** (DEC-452): `WallRepository.correctConsumption` corrects in
  place with a required reason and a before/after `correction_history_json`
  trail; the wall and project are not correctable.
- **Daily Report** (DEC-453): `ProjectReportRepository.listLinkedWallWork` links
  by project and `used_on` = work date and is read at generation time like every
  other linked section. Editor section `08 Wall Construction` (later sections
  renumbered 09–13), PDF section `Wall construction that day`, and a
  `Wall Construction` workbook sheet share `describeWallConsumptionQuantity`, so
  the three cannot disagree.
- **Wall diagram and layers** (DEC-457, DEC-458, migration 39): `src/domain/wallDiagram.ts`
  builds a deterministic element model; `wallDiagramToSvg` serializes it for the PDF and
  `WallDiagramView` renders the same model with `react-native-svg` on the phone. Layers are
  optional, ordered by phase, validated against the wall thickness within 5 mm, and never
  auto-adjusted. No generated imagery, no stored bitmap, no external reference.
- **Base and curing** (DEC-459, DEC-460, migration 40, refined by DEC-463): `src/domain/wallBase.ts`
  holds the lifecycle (planned, constructed, curing, cured) and the shared base volume.
  `SqliteWallRepository.assertWallHasBase` gates `addConsumption` and `saveLayers` on **a base
  existing**, nothing more — `walls.base_required` is 0 for every wall that existed before
  migration 40, so legacy walls stay usable with no invented base. **Curing itself never gates
  wall work** (DEC-463): `describeWallStageLock`'s `locked` is true only when a required base is
  missing, `validateWallWorkDate` no longer refuses a date for curing chronology, and
  `describeWallWorkDateNotice` gives a purely informational note instead. Reverting a cured base to
  curing, and correcting its curing/cured dates, never touch existing wall records. Daily Reports
  show base events on their own date and the stage reached by that date, never a later one, plus a
  concise "Base curing not confirmed on this work date" note beside any wall material recorded
  before the base reached cured — the material is never hidden.
- **Composite foundation model** (DEC-461, DEC-462): `src/domain/wallFoundation.ts` holds the
  Stone-core/estimated-concrete math (aggregate active quantity, capacity refusal, variance,
  Simple/Detailed geometry validation); `src/domain/wallFoundationDiagram.ts` draws the Stone core
  inside the outer foundation boundary, reusing `wallDiagramToSvg` for serialization, and exposes
  `foundationDiagramDragBounds`/`viewBoxPointFromTouch`/`stoneCorePositionFromViewBoxPoint` for the
  Simple-mode drag gesture (DEC-464). `SqliteWallRepository` addresses composition directly by
  `foundationId` (`getFoundationComposition`, `setFoundationMode`,
  `saveStoneCorePosition`/`saveStoneCoreOffsets`, `addFoundationCompositionRecord` /
  `cancelFoundationCompositionRecord` / `correctFoundationCompositionRecord`) against
  `foundation_composition_records`, and revalidates active Stone against the net volume whenever
  `correctFoundation` changes a foundation's own geometry.
- **Project → Construction Section → Foundation → Wall** (DEC-464, DEC-465, migration 42):
  `src/domain/constructionSections.ts` and `src/domain/foundations.ts` add the two new entities;
  `foundations` reuses `wallBase.ts`'s shared volume/status functions (narrowed to `Pick`/`Omit`
  types so both the legacy per-wall base and the new independent Foundation satisfy them without
  duplicating the logic). `walls.foundationId` (nullable, unique where set) replaces the old
  1:1 base-per-wall relationship for anything created after this phase; `wall_bases`/
  `wall_base_composition_records` are **never dropped or renamed** by migration 42 — see its own
  comment for why (migrations 37-41's own tests replay against an already-current database,
  relying on those two tables always being safe to recreate with `IF NOT EXISTS`). The UI:
  `WallConstructionScreen.tsx` is now a Section/Foundation directory (plus an untouched "Legacy
  walls" area for `base_required = 0` walls), `FoundationWorkspaceScreen.tsx` is the five-stage
  workspace (`FoundationStageStepper.tsx`, `FoundationGeometryForm.tsx`,
  `FoundationCuringPanel.tsx`), and `FoundationDiagramView.tsx` gained a real `PanResponder` drag
  for the Simple-mode Stone core, committed once per gesture on release. The Daily Report PDF and
  workbook now group by Construction Section → Foundation → linked wall/activity
  (`LinkedFoundationActivity` for a foundation with no wall linked yet).
- **Cyclopean lift model** (DEC-466, migration 43, commits `a7ec062`, `7581799`, `5894039`): a
  foundation or wall is built as an ordered series of lifts — place Stone, then pour the concrete
  matrix around that same Stone — in `src/domain/wallCyclopeanLift.ts`, persisted one row per
  aggregate in `cyclopean_lifts` so a concrete phase can never pair with the wrong lift. The
  separated workflow screens sit under `FoundationConstructionNavigator.tsx`, and
  `src/domain/cyclopeanLiftDiagram.ts` draws one lift, a whole parent's stack, or a combined
  foundation + wall, with real finger dragging of the Stone region in Simple and Detailed modes.
- **Cyclopean construction in the Daily Report** (DEC-467): `src/domain/cyclopeanLiftReport.ts`
  projects each lift back to the report's own work date — a later Stone placement, concrete pour or
  correction is removed rather than blanked, a concrete phase is always dropped when its Stone phase
  is not yet visible, and status/totals are then re-derived with Phase 1's own `deriveLiftStatus`
  and `reconcileLifts`, so the report holds no arithmetic of its own. The PDF gains
  `Foundation Cyclopean Lifts` and `Wall Cyclopean Lifts` groups inside the existing
  `Wall construction that day` section, each lift carrying its own Phase 4 figure; the workbook gains
  a `Cyclopean Lifts` sheet (numeric cells, frozen filterable header, empty is never written as
  zero). Curing stays informational, and a pre-lift foundation keeps its
  `Imported legacy composite stage` block with nothing invented for it.
- **Foundation records capacity, not consumption** (DEC-468, migration 44): found during Phase 6
  device testing — a `planned` foundation could not be saved without claiming a consumed quantity,
  because `foundations.quantity` was `NOT NULL CHECK (quantity > 0)`, and the form additionally
  validated a *substituted* calculated volume so Save looked enabled while the repository refused the
  real `null`. Migration 44 rebuilds only `foundations` so `material_type`/`quantity`/`quantity_unit`
  are nullable and all-or-nothing (enforced by a table CHECK); the material selector, consumed
  quantity, unit, purpose, consumption date, manual override and "Use Calculated" are removed from the
  Foundation screens; the result is labelled **Structural envelope volume**; and actual Stone and
  concrete are recorded only through Cyclopean Lift phases. An existing populated record survives
  untouched and is shown read-only as **Legacy foundation material record**.
- **Nine device-testing corrections** (DEC-469): found by the Owner using the workflow on a real
  phone, all invisible to typecheck and the automated suite. Stone was drawn at ~11% of the envelope
  area instead of its true volume share (both axes now scale by `sqrt(ratio)`); poured concrete lost
  its hatch so colour alone distinguished it; the Stone editor showed a stale estimated concrete
  (9 m³ beside 4.5 m³ of Stone in a 9 m³ lift); Detailed-mode offsets could not accept a decimal at
  all and lagged while typing; Back could not return from the Concrete Matrix to the Stone phase
  (replaced by the unit-tested `ui/navigation/foundationViewStack.ts` history stack); History was
  permanently empty because it read only corrections; and `correctLift` had no UI entry point at all,
  which is why no correction could ever be written. Plus the Owner's wording change
  ("Cyclopean Lifts" → "Lifts" in-app) and an explanation of the Structural capacity figures.
- **Verification**: typecheck clean and the complete Vitest suite green — **1172 tests across 82
  files** after DEC-475. The React Native screens are verified by typecheck and source-contract tests
  plus the Owner's own Expo Go session, which confirmed the DEC-468 foundation fix and the
  Stone → Concrete flow end to end. The Owner confirmed the DEC-469 fixes, the
  DEC-473 rename, migration 45, the DEC-474 Foundation structural-envelope diagram and the corrected
  PDF wording in an Expo Go session on 2026-09-19, including that existing Lift records survived the
  `cyclopean_lifts` → `construction_lifts` rename. **That acceptance covers Expo Go only. No APK has
  been built or installed, so upgrade-install behaviour against the Owner's real on-phone database is
  still unverified — Expo Go uses its own separate database.**

## People roles, directories, supervisors and totals — feature branch, not released (2026-09-23)

- **Branch** `feature/android-people-directories-supervisors-totals`, created from the synchronized
  build-20 commit `0dc768b` in `C:\Users\fakih\Desktop\Dromex\DROMEX-wall-worktree`. Not merged, no APK,
  release metadata unchanged (still 0.17.0 / build 20).
- **Decisions** DEC-476 to DEC-481; open questions OQ-166 and OQ-167.
- **Database version 46** (one forward-only step; 1–45 untouched):
  - `driver_profiles` is the unified People table (legacy name kept so every foreign key stays valid) with
    `person_role`, `job_title`, `legacy_worker_id`, `role_history_json`; `worker_profiles` rows are moved
    in, verified, then the table is dropped. Idempotent and completes an interrupted run.
  - `loads.driver_role` (NULL on older receipts, displayed as Driver).
  - `daily_project_reports.operators_json`, `custom_resources_json`, `supervisor_signoffs_json`.
  - `custom_directories`, `custom_directory_entries`, `supervisors` (unique normalized-name indexes).
  - No normalization runs inside the migration, so none had to be frozen.
- **New modules**: domain `people`, `customDirectories`, `supervisors`, `supplierLoadGroups`,
  `projectTotals`; repositories `SqliteCustomDirectoryRepository`, `SqliteSupervisorRepository`,
  `SqliteProjectTotalsRepository` (People lives on `LoadRepository`: `listPeople`, `createPerson`,
  `updatePerson`, `setPersonActive`); PDF sections in `services/dailyReportSectionsTemplate.ts`;
  screens `CustomDirectoriesScreen`, `SupervisorsScreen`, `ProjectTotalsScreen`; shared components
  `FocusedSheet`, `SegmentedChoice`, `PeopleDirectory`, `CustomResourcePicker`, `SupervisorSignoffPicker`.
- **Signatures** are stroke JSON in the database (never files): backups carry them automatically; the sync
  queue and any cloud row never carry them (`cloudSafeRow`); every stroke is validated on save and print.
- **Totals** aggregate in SQL; delivered and used never combine; units never convert; construction sources
  never add to each other or to Daily Report use (no record links them).
- **Workbook**: new sheets (`Custom Resources`, `Supervisor Sign-off`, `Supplier Load Subtotals`) are
  appended after Photos so every earlier sheet keeps its position.
- **Tests**: 98 files, 1,349 tests green; typecheck clean. Physical Expo acceptance pending.
- **Known limitations**: Waste and Supplier Load driver pickers remain Drivers-only (OQ-166); the financial
  Receipt still does not print the person (OQ-167); the dormant cloud sync schema was not extended to the new
  tables (their outbox entries would be reported as unsupported types, as consulting agencies already are);
  the deprecated, unrouted `DriversTrucksScreen` was only adjusted to compile.

## Release — DROMEX 0.19.0, Android build 22 (2026-09-24)

- **Build 22 — 0.19.0**, three commits on `feature/android-payment-and-balances-redesign`, created from
  the build-21 commit `d9c3e7f` in `C:\Users\fakih\Desktop\Dromex\DROMEX-wall-worktree`. Not merged into
  `main`.
  - `7ff538a` — Projects list, Project Totals, Project Command Center action cards and Project Financial
    Review redesign (DEC-484, presentation only; `feature/android-project-list-and-totals-redesign` points
    here). Verified on its own before committing: typecheck clean, 102 files / 1,384 tests green.
  - `569915a` — account payments, Apply unallocated payment, Open Balance cancellation and the Payments &
    Balances account statement (DEC-482, DEC-483, DEC-485, DEC-486), **database version 47**.
  - `c47b058` — release metadata: 0.18.0 → 0.19.0, versionCode 21 → 22 in `package.json`, `app.json`,
    `src/appVersion.ts` and `CLAUDE.md`.
- **Database version 47** (one forward-only step; 1–46 untouched): `opening_balances` gains `status`
  (Active/Cancelled, default Active), `cancellation_reason`, `cancelled_at`, `status_before_cancellation`;
  new `account_payments` table; `payment_entries.account_payment_id` (NULL for every existing payment).
  No existing row changes meaning. Backups carry the new data automatically; `opening_balances` and
  `account_payments` were added to the backup record counts, and `account_payments` to the dormant sync
  table order (rank 35, before `payment_entries`).
- **Tests**: 106 files, 1,435 tests green; typecheck clean. Each feature was physically tested in Expo Go
  and approved by the Owner before committing.
- **EAS build**: `c334e581-1fba-4be4-a9b7-abad44c3015c`, built from commit `c47b058` with eas-cli 24.7.0;
  profile `preview`, APK, account `drofk12`. Remote credentials reused unchanged
  (`Using Keystore from configuration: Build Credentials wtQXwzktVi (default)`), so it installs in place.
- **Artifact**: `output/DROMEX-0.19.0-build22.apk`, 83,556,498 bytes (~80 MB). SHA-256:
  `1b21d35146f7da3efc44d334369574a043bf31fce172fdc7d1ed011ecc0b1283`. Ignored by `output/*.apk` and
  untracked (DEC-396); builds 13, 20 and 21 in `output/` are untouched.
- **Physically verified.** The Owner installed build 22 in place on their phone and confirmed it installed
  and works. Build 22 is now the accepted internal artifact; build 20 stays the previous accepted installer.
  Build 21 was a preview that was never separately accepted and is superseded by build 22.
- **Known follow-up**: the workbook's supplier Total Billed still excludes supplier Open Balances (predates
  DEC-482, recorded in DEC-486 and the SRS).

## Release — DROMEX 0.20.0, Android build 28 (2026-10-04)

- **Branch**: `feature/android-receipts-diesel-batches`, from `feature/android-totals-documents-load-series`
  (build 25). Not merged into `main`. Its decisions were renumbered DEC-500 to DEC-505 on 2026-10-04 (from
  DEC-487 to DEC-492) so they no longer clash with the web branch (which has since used DEC-487 to DEC-499).
- **Scope**: receipt Load No. and centred contact details (DEC-504); diesel batches, FIFO allocation, dip
  adjustments, overfill, Opening stock, outside station fills, the Fuel Batches tab, batch page, project
  Equipment Fuel view, Diesel Batch Report PDF and workbook sheets (migration 50, DEC-505); the History and
  Usage tabs in the day-card design with per-destination PDFs (first amendment); the Company Settings logo,
  name and contacts on the report header (second amendment).
- **Upgrade safety**: `tests/upgrade-from-build22-and-build25.test.ts` upgrades real build-22 (v47) and
  build-25 (v49) databases and proves every existing row unchanged, fuel read identically, old receipts
  reprinted unchanged and load numbering continued.
- **Tests**: 137 files, 1,858 tests green; typecheck clean.
- **EAS build**: `004bbcf9-3caf-4079-baf1-2df2194edc3b`, built from commit `605375d` with eas-cli 24.7.0;
  profile `preview`, APK, account `drofk12`. Remote credentials reused unchanged
  (`Using Keystore from configuration: Build Credentials wtQXwzktVi (default)`), so it installs in place.
- **Artifact**: `output/DROMEX-0.20.0-build28.apk`, 83,923,714 bytes (~80 MB). SHA-256:
  `52b9382ee592af96c87fcc1988dcec2e5744905b1cf14898b0f4b1b7c844bffa`. Ignored by `output/*.apk` and
  untracked (DEC-396). Preview builds 26 (`c8a23985…`, SHA-256 `04ce9983…`) and 27 (`d651352c…`,
  SHA-256 `871cb379…`) are kept beside it.
- **Accepted.** The Owner installed build 28 in place and accepted it on 2026-10-04. Build 28 is now the
  accepted internal artifact; build 22 stays the previous accepted installer; builds 23 to 27 are superseded.

## Release — DROMEX 0.22.0, Android build 30 (2026-10-09)

- **Branch**: `feature/android-receipts-history-pdfs` (pushed; not merged into `main`). Feature commit `0fb63c1`, release
  commit `1874730` (`app.json` and `package.json` only: 0.21.0 to 0.22.0, version code 29 to 30).
- **Scope (DEC-506)**: diesel batches carry a supplier, invoice number and optional price (Unpriced, never $0), with each
  supplier's own Diesel deliveries block (litres only); Edit Batch with free supplier/invoice/price, a reason for litres
  and date, litres never below what was used, and a visible Edit history; a Supplier filter and one date range for the
  batch list, totals and PDF, plus an export panel with its own filters and new Excel columns; Supplier Loads use a
  Destination (project, company site or unassigned) instead of Linked project, with site loads under the site's name and
  never in a project's totals; Export PDF inside an opened supplier on the Supplier Loads page ("Totals" and the
  supplier's name, every load listed with its number); Customize header (logo, name, details) on list PDFs. Migration 53
  (additive): `quarry_purchases.destination_type`, `quarry_purchases.company_site_id`, `fuel_batches.correction_history_json`.
- **Upgrade safety**: the build 22 and build 25 upgrade fixtures still show every existing row identical; a project-linked
  Supplier Load written by an earlier build reads, totals and numbers exactly as before; backup then restore keeps batch
  suppliers, edit history and load destinations.
- **Tests**: 153 files, 2,057 tests green; typecheck clean. One earlier full run showed 7 failures that did not repeat in
  three later runs; the cause was not found.
- **EAS build**: `ce169ac9-f7f3-4225-b06e-7b5b2dc2ccf2`, built with eas-cli 24.7.0 from the working tree at `1874730`;
  profile `preview`, APK, account `drofk12`. Remote credentials reused unchanged
  (`Using Keystore from configuration: Build Credentials wtQXwzktVi (default)`), so it should install in place.
- **Artifact**: `output/DROMEX-0.22.0-build30.apk`, 84,111,678 bytes (~80 MB). SHA-256:
  `78f3b225dd6866c6c77c44503d7218b47d814965c913750bea2a7e5435733858`. Ignored by `output/*.apk` and untracked (DEC-396);
  earlier installers in `output/` are untouched.
- **Not yet accepted.** Physical-device review and an in-place install over build 29 are pending. The phone screens were
  checked by the type checker and source tests only, not rendered on a device.

## Release — DROMEX 0.22.0, Android build 31 (2026-10-09)

- **Why**: build 30 showed "v0.21.0 · build 29" on Home because `src/appVersion.ts` was not bumped with `app.json`
  (the app was 0.22.0 / 30 underneath). Build 31 fixes the label and adds DEC-507. Build 30 is superseded.
- **Branch**: `feature/android-receipts-history-pdfs`. Commits `724b815` (DEC-507) and `4816c84` (release: version code 31,
  `src/appVersion.ts` 0.22.0 / 31). Not pushed at the time of the build; not merged into `main`.
- **Scope (DEC-507)**: the own-company customer can be the Project Company (preselected when nothing is saved); "Use as
  Project Company" / "Edit Project Company details" and a Project Company pill on the Customers page; projects of the
  Project Company customer start on that header on every PDF picker (a remembered choice still wins); the daily
  project report headings read Loads delivered, Fuel used, Waste dumps completed and Wall construction.
- **Tests**: 154 files, 2,062 tests green; typecheck clean.
- **EAS build**: `efc3fd2b-6b17-46ed-b9d2-d18bec47301d`, eas-cli 24.7.0; profile `preview`, APK, account `drofk12`. Remote
  credentials reused unchanged (`Build Credentials wtQXwzktVi (default)`), so it should install in place.
- **Artifact**: `output/DROMEX-0.22.0-build31.apk`, 84,113,298 bytes (~80 MB). SHA-256:
  `571a2f8ef66fee7bc2592c82e71a9c0214658c88b5e2ab2bedb6df3e9f17ccb7`. Ignored by `output/*.apk` and untracked (DEC-396). Its
  JavaScript bundle contains "Use as Project Company" and no "that day" headings.
- **Not yet accepted.** Physical-device review and the in-place install over build 30 are pending.

## Release — DROMEX 0.22.0, Android build 32 (2026-10-10)

- **Why**: saving the Plant Company in Company Settings overwrote the own-company customer's name and details, so the
  customer carried the plant's name. Build 32 adds DEC-508: the customer is named from the Project Company setup
  (a Company name field for the own-company customer), and Company Settings only creates that customer when none
  exists. Builds 30 and 31 are superseded.
- **Branch**: `feature/android-receipts-history-pdfs`. Commits `c034b98` (DEC-508) and `ef0ebeb` (release: version code 32).
  Not pushed at the time of the build; not merged into `main`.
- **Tests**: 154 files, 2,067 tests green; typecheck clean.
- **EAS build**: `b5fcc539-cdc4-429b-87c4-a13614467dd3`, eas-cli 24.7.0; profile `preview`, APK, account `drofk12`. Remote
  credentials reused unchanged, so it should install in place.
- **Artifact**: `output/DROMEX-0.22.0-build32.apk`, 84,114,294 bytes (~80 MB). SHA-256:
  `130f405b2887cdcca8da172f043f84a68281ab5f69eb466024937c3849850283`. Ignored by `output/*.apk` and untracked (DEC-396).
- **Not yet accepted.** The Owner will test it on 2026-10-10. An own-company customer already overwritten with the plant's
  name keeps it until the Project Company name is saved.

## Build 39 — DROMEX 0.23.0, Android version code 39 (built 2026-10-17, not yet accepted)

- **Artifact**: `output/DROMEX-0.23.0-build39.apk` (84,461,074 bytes, SHA-256 `0e9a268d566b9985dfb19e567fe19ab0e8da231b0dc4b8490ba915dbe3286e7f`), package `com.dromex.management`, versionCode 39, versionName 0.23.0. EAS build `408ed80e-06e4-43cc-bab2-70e92bb4b89d` (profile `preview`, account drofk12), built from commit `63b40b5`.
- **Signing**: certificate SHA-256 `a4b21ecf…33e8`, the same as build 37, so it installs in place over earlier builds and keeps the data.
- **Contents**: everything under "Unreleased work after build 38" below, including migrations 57 to 64 (the last is closing a batch by hand, DEC-516). Database version 64.
- **Status**: awaiting the Owner's phone testing. `output/*.apk` is git-ignored; the earlier accepted installer `output/DROMEX-0.20.0-build28.apk` is unchanged.
- **Commits not pushed at the time of writing**: `cfde1d5`, `9d38268`, `63b40b5` (and this note).

## Unreleased work after build 38 — feature branch, no build made (2026-10-15 to 2026-10-17)

- **Branch**: `feature/android-receipts-history-pdfs`. Source version is still 0.22.0 / version code 38; no APK was built, and the Owner wants these updates collected and built together at the end. Nothing here is merged into `main`.
- **Migrations 57 to 64** (all additive except 62, which rebuilds two tables): 57 diesel batch to use first; 58 bitumen batches; 59 bitumen use from asphalt loads; 60 Stock items, batches and use (DEC-510); 61 account VAT choice (DEC-511); 62 waste dumps at a project or company site (DEC-514); 63 Stock usage rules (DEC-515); 64 close a batch by hand, one `batch_closures` table for Bitumen, Diesel and Stock (DEC-516).
- **Commits, oldest first**: `8bfa796` (57), `e1ed22e` (58), `60bd567` (59), `5380d23` Company Totals PDF lists loads, `fd1fd01` fuel price with five decimals (DEC-509), `9ff3f45` Stock (60), `28e6714` VAT (61), `60a26c9` New Supplier Load in four steps (DEC-512), `ae5ac99` Create sheet (DEC-513), `64fd1a5` this file's build 32 note, `f799fce` VAT change on a saved load, `acecff4` waste dumps by Location (62), `1570ed1` Stock reports as PDF and Excel, `e1e1e3d` site-dump rule confirmed. The Stock usage rules (63) follow in the next commit.
- **Tests**: 184 files, 2,444 tests green (one backup test needed a rerun alone because of a 5-second timeout under load); typecheck clean after closing a batch by hand.
- **Behaviour changes to know about**: VAT is no longer added automatically (DEC-511); receipts hide VAT lines for a load without VAT; a fuel correction keeps the saved VAT; supplier loads and the Create sheet look different; waste screens ask for a Location.
- **Close this batch** (DEC-516, not yet committed when written): the same Close and Reopen cards on Bitumen, Diesel and Stock; Diesel recalculates its allocation from the records, so a closed batch sets its leftover aside.
- **Not built yet**: a production batch for precast work (OQ-169). The mockups are in `output/` and are untracked.
- **Owner rules kept**: no APK without approval; push only on request (the branch was pushed on 2026-10-17 up to `64fd1a5`); explicit paths when staging; `output/arabic-header-sample.html` is never staged.
- **Not yet accepted.** Physical-device review of every item above is pending.

## After build 39 — committed on the feature branch, not built (2026-10-19)

- **Source is still 0.23.0 / version code 39.** No APK has been made for these commits, and the Expo free build quota resets on 2026-11-01.
- **Supplier Load to Stock link** (DEC-517, migration 65): `22166d9` (repository and rules), `cf1d79e` (Stock screens: Add batch switch, loads picker, source line), `157d2c1` (Stock deliveries block on the supplier page and the In Stock tag). One load becomes one batch; a linked load cannot be cancelled until its batch is; the batch keeps its own numbers. Database version 65.
- **New Supplier Load step 1 as an open form** (`1f111cc`, no migration): WHEN, WHO and WHERE groups, underlined fields through an opt-in `variant="open"`, and one Project / Company Site / Unassigned switch. Steps 2 to 4 still use the striped card.
- **Supplier truck counters** (`6728427`, no migration): grouped by place with a day summary and place chips; Finish, Resume and Finish all keep a per-day stored preference (`dromex.supplier-counters-finished.v1`) and never touch a Supplier Load; each trip has Edit, which opens the existing reasoned correction.
- **Asphalt Calculator redesign** (DEC-518, DEC-519, migration 66): Phase A (road-section rules, migration 66 `area_sections_json`, saving) and Phase B (the three pages, the Road sections editor and the rule note, More tools and Saved pages) and Phase C (the seven tools as pages, with `src/domain/pavementTools.ts` holding their unchanged formulas) are done; Phase D is done (the PDF lists each calculation's road sections and their total; the workbook gets an Area Sections sheet, and a trailing Calculation ID on Pavement Calculations only when a calculation has sections), so the redesign awaits device review. The mockup is `docs/design/pavement-calculator-redesign-mockup.html`. Database version 66.
- **Report PDF look** (DEC-520): Phase 1 done: `buildTotalsHtml` (Company, Customer, Project, Supplier Totals and Loads History) uses the shared theme in `src/services/pdfTheme.ts`: square boxes, navy bars with an orange rule, no badges or pills, Total rows, Notes, Page x of y, section bar repeated in load-list table headers, the yellow notice removed. Phase 2 done: the supplier Totals PDF (materials table grouped by category, Totals by material under each destination), Load History and Waste Dump History PDFs use the same theme. Not checked on a phone.
- **Tests**: 187 files, 2,475 tests green before the Asphalt Calculator work; typecheck clean.
- **Not done**: the + Create sheet project dropdown and the draft-conflict fix for Make Receipt (the Owner dropped it; the cause is that a saved receipt draft's project wins over the one just chosen, `MakeReceiptScreen.tsx` line 85); the open-form look for steps 2 to 4; a Company Totals PDF redesign (the Owner chose to keep it as it is).
- **Not yet accepted.** Physical-device review is pending. Mockups for this work are in `output/` and are untracked.

## Build 53 — DROMEX 0.30.0, Android version code 53 (built 2026-11-18, not yet accepted)

- **Artifact**: `output/DROMEX-0.30.0-build53.apk` (84,584,455 bytes, SHA-256 `90d437c98e0d38f54d2052e79fd9aac05c02c827600d0c5ce93cbd21e96358fc`), package `com.dromex.management`, versionName 0.30.0. EAS build `fd020723-fd3f-438d-ac48-95e1eb96ddfd` (profile `preview`, account drofk12), built from commit `f97dd73` with the existing EAS signing credentials. Checked only as a structurally valid ZIP; not installed on a device.
- **Why 53 and not 52**: `output/DROMEX-0.30.0-build52.apk` (made 2026-11-14) predates the Bitumen Record Fill work and was left untouched. The version code was raised to 53 in `app.json` and `src/appVersion.ts`.
- **New since build 52**: Bitumen Record Fill (DEC-557, migration 70, database version 70): fills from a batch into a truck, in kg, oldest open batch first and split across batches, cancelled with a reason (never edited or deleted), with the fills section on the Bitumen Batch Report PDF; Quantity Target tracking modes and site entries (DEC-556, migration 69); bitumen fills data and rules (commit `701b90b`); Company Daily Report with Customer and Supplier columns and a box for loads to a customer with no project (`3054862`).
- **Open**: OQ-180 (backdating a fill against batch closure, batch edit and cancel rules, project reports). Two cost assumptions await the Owner: a whole-batch price is spread over the delivered kg, and VAT is left out of a fill's cost. EPM Phase 1 will take migration 71 (DEC-548 amended); no EPM code exists.
- **Status**: awaiting the Owner's phone testing of the Record Fill screens and the Bitumen Batch Report PDF. `output/*.apk` is git-ignored; the accepted installer remains `output/DROMEX-0.20.0-build28.apk`. Nothing is merged into `main`.

## Build 54 — DROMEX 0.30.0, Android version code 54 (built 2026-11-26, not yet accepted)

- **Artifact**: `output/DROMEX-0.30.0-build54.apk` (84,607,319 bytes, SHA-256 `7b21bde77f4d61fb854105becd3a482ef3ff38fa2f4e4402297e2fe5a4186f8c`), package `com.dromex.management`, versionName 0.30.0. EAS build `ec73db01-ded6-4495-8401-3c6d167f5c3a` (profile `preview`, account drofk12, eas-cli 24.7.0), built from commit `c046d47` with the existing EAS signing credentials. Checked only as a structurally valid ZIP; not installed on a device.
- **Why 54 and not 53**: `output/DROMEX-0.30.0-build53.apk` predates the Quantity Target screens and was left untouched. The version code was raised in `app.json` and `src/appVersion.ts`.
- **New since build 53** (DEC-556, no new migration; database version stays 70): the Quantity Target screens for the three tracking modes (target form, badges, Log used quantity sheet, Site entries list, From loads box); changing how used is tracked with a preview, a confirmation and a reason (Automatic to a manual mode saves an Opening value, a manual mode back to Automatic stops the entries counting without deleting them); the Quantity Targets PDF and Excel Site entries column and section; the AUTOMATIC / LINKED MANUAL / MANUAL badge in the Daily Report, Company Daily Report, Project Totals PDF and Completed Project Report and the Tracking column in the two Excel sheets. Commits `e1d5a4d`, `03d367f`, `17ccfec`.
- **Tests**: typecheck clean, 240 files and 3,175 tests green before the build.
- **Open**: none of the new screens or PDFs has been run on a device. Whether the Site entries section should cap its list, and whether entries should be checked against a project completion date, are undecided. Automatic to Manual stays refused while materials are linked (use Linked manual).
- **Status**: awaiting the Owner's phone testing. `output/*.apk` is git-ignored; the accepted installer remains `output/DROMEX-0.20.0-build28.apk`. The release commit `c046d47` is not pushed. Nothing is merged into `main`.

## Build 55 — DROMEX 0.30.0, Android version code 55 (built 2026-12-11, not yet accepted)

- **Artifact**: `output/DROMEX-0.30.0-build55.apk` (84,831,375 bytes, SHA-256 `56d20447b3ce6ca31252ed5ff9a28b9e18f518a4d303bf26bf51bef9b247d677`), package `com.dromex.management`, versionCode 55, versionName 0.30.0. EAS build `1e7c619e-eb97-4801-9161-c6e732828aee` (profile `preview`, account drofk12, eas-cli 24.7.0), built from commit `ddaf6d4` plus the uncommitted version code change in `app.json` and `src/appVersion.ts`. Same signing certificate as build 54 (SHA-256 `a4b21ecf…33e8`); ZIP structure checked; not installed on a device.
- **New since build 54**: the update batch, phases 1 to 5, including receipts printed as a picture (DEC-562), groups for drivers, trucks and machines (DEC-563, database version 71), and faster backup and restore with the fix that lets app-made backups be opened again (DEC-564).
- **Tests**: typecheck clean, 256 files and 3,344 tests green before the build.
- **Status**: awaiting the Owner's phone testing and approval of a printed receipt and of the backup progress box.

## Standing rules this project expects every session to follow

Everything in `CLAUDE.md`'s "Operating rules" applies without exception, notably:
`requirements/` is authoritative product record; work in small, explicitly
approved phases; never silently rewrite confirmed historical business data; run
`npm run typecheck` and `npm test` after every phase; never build/release an APK
without explicit approval.
