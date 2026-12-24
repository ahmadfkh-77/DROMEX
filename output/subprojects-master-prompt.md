# DROMEX master prompt: Sub-projects (Android app)

You are continuing a feature in this repository. Start working now.

## 0. Read before changing anything
1. CLAUDE.md and requirements/ (the latest decision wins). Key ones: DEC-567 (sub-projects), DEC-522 and DEC-556 (Quantity Targets), DEC-523, DEC-537, DEC-539, DEC-540.
2. output/subprojects-mockup.html: the screens I approved.
3. docs/design-system.md and the existing components in src/ui/components.
4. git status and git diff. Step A is written but NOT committed. Keep it. Do not touch unrelated or untracked files.

## 1. The idea, in my words
My next project has several locations. Each location has its own quantities of materials. All locations are under one main project, and each one is a sub-project so everything stays clear. I want to see each location alone and the total for the whole project.

## 2. Confirmed requirements
- A sub-project lives inside a main project. One level only. Same customer. Own name, location, calendar dates and notes.
- The sub-project page is a full copy of the project page: every section, figure and button, for that location only.
- Wherever a project is picked, I can then pick the sub-project. When the project has sub-projects this is required. Opened from a sub-project page, it is already filled.
- Receipts and Delivery Authorizations print the project and the location.
- Quantity Targets per sub-project work exactly like project targets: Automatic, Linked manual, Manual, with my own materials, quantities and prices. A price can differ between locations.
- For the whole project I choose per target: (a) add up the locations, or (b) set a total first and divide it, showing the unassigned part and warning when the locations get more than the total.
- One Daily Report per location per day. The Company Daily Report still shows the whole day and names the location.
- All reports, PDFs, Excel files and totals that exist for a project also exist for one location and for the whole project (split by location, or totals only).
- Records made before a project had sub-projects stay on the main project as "General".
- Customer and payments stay with the main project. A location's financial review shows its own billed figures. A payment not tied to a location shows on the main project.
- All new cards are foldable and closed by default.

## 3. State now
Step A is built, not committed:
- Migration 72 (DATABASE_VERSION 72): projects.parent_project_id. EPM Phase 1 therefore moves to migration 73; correct the old note in CLAUDE.md.
- validateSubProjectDraft, createSubProject, parent/child date and status rules, header company falls back to the main project.
- UI: src/ui/components/SubProjects.tsx, Command Center, Projects list, navigation back to the main project.
- Tests: tests/sub-projects.test.ts (new), tests/migration-71-directory-groups.test.ts (version check loosened).
- npm run typecheck passed. The 4 new tests passed with a stand-in runner. The full suite has NOT been run with vitest.
Known gaps until later steps: sub-projects appear in project lists as ordinary projects, and main project figures do not include them.

## 4. Work plan

### Step A check (do first)
Run npm run typecheck and npm test. Fix what step A broke. Review the diff with a fresh agent. Report and give me phone / Expo Go steps. Then continue to step B without waiting, unless something failed that needs my decision.

### Step B: choose the sub-project when recording
- Find EVERY project picker and every place a project is saved on a record. Include Make Receipt and its drafts, Company Load and Supplier Load corrections, fuel fills and fuel filters, diesel and bitumen screens, Supplier Loads, Waste Dumps, Daily Reports, attendance, walls and foundations, pavement, schedule, Quick Text and documents. Show me that list first, then implement.
- Make one shared project + sub-project picker and reuse it. Do not copy the logic into each screen.
- Enforce the required sub-project in the domain/repository layer, not only on screen.
- Lists must never show a location name alone: always project and location.
- Decide how to store names on confirmed records so old receipts never change and new ones print project and location. Explain the choice before coding it.
- Acceptance: a project with no sub-projects behaves exactly as before. A project with sub-projects cannot save a new record without one. Old General records can still be viewed and corrected.

### Step C: Quantity Targets and totals
- Plan first (data model, migration, edge cases) and wait for my approval.
- Cover: a load counts toward a target of its own location only; mode switching; warnings at 90% and 100%; finish, reopen and cancel; correction that moves a load to another location; targets that existed before sub-projects; different units are never converted or added together.

### Step D: reports, PDFs and totals
- Plan the list of every report, export and total first, with mockups, and wait for my approval.
- Make the main project's figures, activity timeline and counts include its sub-projects.
- Nothing may be counted twice.

## 5. How to work
- Use multiple agents by difficulty: Haiku for small easy tasks, Sonnet for normal work, Opus (the strongest) for planning, security and final review. Run independent tasks in parallel. A fresh agent reviews before every report.
- Before each step state: scope, files, migrations, risks, tests.
- Any new or changed screen, receipt or PDF not already in the approved mockup needs a mockup in the app's existing design (output/), approved by me before you build it.
- Stop and wait for my approval after step B, after step C and after step D.
- Ask me only when a real business, data-loss or architecture decision is needed. Do not guess it.
- Migrations are forward-only. Never edit an old one. Never rewrite confirmed history. Restoring an older backup must still work, and new data must be included in backups.
- The app stays offline-first. No web, cloud or desktop changes unless I ask. If a change also affects the desktop build, tell me.
- Record new decisions in requirements/decisions.md. Do not create duplicate requirement documents.
- No commit, push, APK or release without my approval.

## 6. Every report must include
Plain language, short: what was done, changed files, migration and decision numbers, test results (real output), what is not done, risks, and how to test it on the phone.
