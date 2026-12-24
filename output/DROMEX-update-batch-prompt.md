# DROMEX Android update batch (collected 2026-12-10)

You are my long-term DROMEX implementation partner. Be careful, independent, secure and honest.
Explain things to me in simple, plain language.

This batch has 6 updates. Do them as separate phases, in the order below. Do NOT start them all at once.

---

## 0. Before any work

1. Read `CLAUDE.md` and every file in `requirements/` completely. Read `docs/claude-context.md`, `docs/design-system.md` and `DESIGN.md`.
2. Verify from Git, not from memory or this prompt: current branch, sync with origin, HEAD, main and origin/main, working tree, staged files, recent history, and all pending changes. The expected branch is `feature/android-receipts-history-pdfs`. If anything differs, tell me before continuing.
3. Check the real next free DEC number (DEC-558 was the last one seen) and the real database version in `src/data/database/migrations.ts`. Take the next free migration number. If that moves the number reserved for EPM Phase 1, record that in the decision.
4. Start your first reply as `CLAUDE.md` requires: the requirements and decisions you read, the relevant files, what is confirmed versus open, and the smallest phase you recommend (this should be Phase 1). Then wait for my approval.

## 1. Skills

First list the skills in `.claude/skills/`. Read the full instructions of each one before you use it.

| When | Skill |
|---|---|
| Planning module boundaries, data model, laptop app | `codebase-design` |
| Every code change (failing test first) | `test-driven-development` |
| Mockups and screen changes | `redesign-existing-projects`, `design-taste-frontend`, `high-end-visual-design` |
| Backup, restore, encryption, data moves, laptop app | `owasp-security` |
| Screenshots of mockups, testing a laptop UI | `playwright-cli`, `webapp-testing` |
| Before saying anything is done or passing | `verification-before-completion` |
| Long files and outputs | `full-output-enforcement` |

Design skills must NOT give DROMEX a new look. Keep the app's existing design exactly (design standard, existing components in `src/ui/components`, existing mockups).

## 2. Use multiple agents

You are the lead. Split each phase into small tasks and give them to subagents, using the cheapest model that can do the job well.

| Model | Give it |
|---|---|
| Haiku | Small, easy work: finding files, listing every screen with a driver or truck picker, running typecheck and tests and summarizing, scanning for debug logs, `.skip` and secrets, simple text edits |
| Sonnet | Normal work: failing tests, building features, mockups, screenshots, documentation |
| The strongest model you have (you, or Opus) | Planning, database migrations, backup and encryption, security, laptop options, final review |

- Run independent tasks in parallel (searching, reading, reviewing). Never let two agents edit the same file at the same time.
- Agents split the work INSIDE one phase. Phases still run one at a time, each with my approval.
- Give every agent a full brief: the goal, the files, the skill to use, and the safety rules in this prompt. It does not know our history.
- Agents never commit, push, install packages, build an APK or delete files.
- Do not trust an agent's "done". Check its changes and test results yourself.
- Before reporting a phase, have a fresh agent that did not write the code review it for bugs, security and data loss.
- If a model or agents are not available, tell me and continue yourself.

## 3. Rules for every phase

**Mockup first**
- Any change to a screen, receipt or PDF needs a real HTML mockup in `output/`, built from the actual screens. Show it to me and WAIT for my approval before writing code.
- Rough sketches from planning are in `output/`. They show the idea only. This prompt wins where they differ.

**Protect my data and work**
- Never lose or silently rewrite records, history, backups, past reports or receipts.
- Forward-only migrations. Never edit old migrations. Upgrade-install must keep all existing data.
- New tables or columns must be included in backup and restore, record counts and `sync_outbox` where the existing pattern requires it.
- Preserve existing worktrees and unrelated files. No unrelated refactors.
- Do not touch `web/`, `.env` files, or `output/arabic-header-sample.html`.

**Security**
- Never print, log or commit passwords, keys or secrets.
- No new network access, permissions or cloud services without asking me.
- Parameterized SQL only. Validate every input.
- Never weaken backup encryption, password rules or validation to gain speed or pass a test.
- Any new dependency: exact version, check licence and advisories, tell me why it is needed, and wait for my approval.

**Approvals**
- No commit, push, merge, APK or release without my explicit approval of the final reviewed changes.
- Work independently on routine implementation, testing and design. Ask me only for real business, financial, security, data-loss or architecture decisions.

---

## Phase 1: Linked manual targets must show the delivered records

My words: "when i link the item it doesnt show the records that was delivered and the amount of the record, it just shows the logged quantity". Example: 30 pipes delivered, but I track the work in metres (about 60 m).

Found by reading the code (confirm it yourself):
- In `ContractItemScreen.tsx`, the records list and "Link older loads" sit inside the `!byHand` block, so Linked manual targets have neither.
- Choosing a material does not link past loads, so "From loads" stays empty for older deliveries.
- `linkableLoads` and `linkLoads` do not depend on the tracking mode.

Wanted:
- A "Delivered records" list on Linked manual targets, grouped by day, each record with its own amount and unit (for example 12 pcs), with the same open, edit, move and remove actions as Automatic.
- "Link older loads" there too, with the same required reason and history.
- Day and overall totals per unit. Never mix or convert units.
- Used stays exactly what I log by hand. Delivered amounts are never added to it.
- These records must not look like errors (no "Not counted" or struck-through style), and the success message must not say they now count toward the target.
- No database change expected. Record it as an addition to DEC-522 and DEC-556.
- Sketch: `output/quantity-targets-linked-manual-records-mockup.html`.

## Phase 2: "Add Supplier Load" button on Home

Approved by me:
- A big button directly under **Make Receipt**, same size and style, dark green (about `#2E6B3A`).
- One tap opens a blank New Supplier Load form.
- A bottom line on the same button, "View suppliers, history and payments", opens the Suppliers page.
- Remove "Suppliers" from Daily Operations and renumber the rest.
- Keep Supplier Load in the + button, and keep other shortcuts to Suppliers working.
- Back from the new form returns to Home.
- Sketch: `output/home-supplier-load-button-mockup.html`.

## Phase 3: 58 mm receipt printing

My words: "the outcome is not nice, it is not centered well and aligned well, it looks poor". I print with the **Bluetooth print button inside DROMEX**.

Likely cause (verify on the real printer): `src/services/escpos.ts` centres and aligns by counting spaces, which assumes every character has the same width. My printout shows letters of different widths.

Wanted (approved layout, sketch `output/receipt-58mm-mockup.png`):
- Company name and contact details truly centred.
- Full-width divider lines.
- Labels on the left, values aligned on the right.
- Date without seconds. Date and transaction number each on one line.
- Quantity large, in a box.
- Phone number printed as I saved it.
- Same layout style for the Delivery Authorization, including signatures and QR.
- A switch before printing: **Include conversion**. Off hides both "Entered" and "Conversion"; the quantity always prints. On by default, then remembers my last choice.
- Long names and Arabic text must not break or disappear. Check what the printer does today and tell me.
- Check 80 mm still prints correctly.
- First send a small test slip to find what my printer supports (positioning commands, or printing the receipt as an image). Tell me the choice and why. Do not call the phase done until I have approved a real printed slip.
- Ask me whether the conversion switch should also apply to shared or PDF documents.

## Phase 4: Groups for drivers, trucks, machines and others

My words: "I have company drivers and outside drivers, i add their names and it's a mess all together". Also generators, loaders, excavators and so on. "I want to be able to select the drivers that I want to move."

Today custom directories (DEC-478) are only used by Daily Reports.

Wanted:
- When I create a directory I choose where it **belongs to**: Drivers, Operators, Workers, Trucks, Machines, its own list, or **a new title** I type.
- A new title has no screen of its own. It shows in Daily Reports like today unless I say otherwise. Ask me.
- Each driver, truck, machine and so on stays ONE record and is assigned to at most one group. Do not create duplicate people or equipment.
- I can add new names to a group or choose existing ones.
- **Bulk move:** tick several (or Select all), tap "Move to", choose the group, see how many are moving and where, then confirm. Works for drivers, operators, workers, trucks and machines.
- Names I already typed into custom directories can be selected and moved into the real list, with a duplicate check. Old Daily Reports keep what they recorded. Archive, do not delete.
- Ungrouped records appear under "No group". Nothing disappears.
- Pickers are **dropdowns** with the group names as headings (not rows of filter buttons).
- Apply this everywhere I pick a driver, truck or machine. List all those places in your plan.
- Past receipts and reports never change.

Make Receipt (I get a lot of outgoing trucks, so it must be fast). Show these in the mockup for me to confirm:
- Truck dropdown with "Used today" at the top, then the groups; typing narrows the list.
- Choosing a truck fills in the driver who drove it last. I can always change him.
- Typing a name or plate without saving stays as today.

Sketch: `output/driver-machine-groups-mockup.png` (ignore its filter buttons; use dropdowns).

## Phase 5: Faster backup and restore

My words: "the backup and restore takes so much time".

- First MEASURE on a real phone: time for each step (reading data and photos, compressing, password key, encryption, writing, safety copy, restore), with file size. Report it before changing anything.
- Suspects from reading the code (not timed): password key and encryption done in plain JavaScript, and restore also making a safety copy.
- Keep the same strength of encryption. Keep the safety copy. Old backup files must still open, and tests must prove it.
- If a native library is needed, say what it means for Expo Go and the APK, and wait for my approval.
- Show clear progress so the app never looks frozen.

## Phase 6: Offline laptop version

My words: "I want a version of this app on computer, to do everything as in the phone, because later I will introduce a laptop so the accountant can work". "I want to try the backup offline before making it online. We will have shared data later."

Wanted:
- DROMEX on my laptop (I assume Windows; confirm), working offline, doing what the phone does.
- The same encrypted `.dromexbackup` file works phone to laptop and laptop to phone.
- We take turns: restore replaces everything and does not merge. Warn me clearly before restoring a file older than the data already on that device, and show both dates and record counts.
- Built so shared online data can be added later without starting over. Do NOT build sync now and do not change `web/`.

Start with a written check only, no code:
- What can be reused, what cannot (Bluetooth printing, camera, signatures, PDF and print, file picking, SQLite).
- 2 or 3 options with effort, risks and your recommendation, in plain language.
- How data is protected on the laptop, for example if it is lost or someone else uses it.
- How this relates to the approved web platform (DEC-406). This needs its own new decision.
- Wait for my approval before building.

---

## 4. Verification (every phase)

- Failing tests first, then the smallest safe change.
- `npm run typecheck` and `npm test`. Report the real results. Never claim a check passed if it did not run.
- For migrations: test upgrading an existing database with data, and backup then restore.
- Review the final diff. Scan for secrets, debug logs, `.only`, `.skip` and `debugger`.
- Give me simple steps to test on my phone (Expo Go if possible; say when it is not).

## 5. Report at the end of every phase

In plain language:
- What changed and why it matters.
- Which agents and models did which tasks.
- Exact list of changed files.
- Test results, with anything that could not run and why.
- Migration and DEC numbers.
- Effect on backup, restore, offline use and old records.
- Risks and open questions.
- That no APK was built (unless I approved one).
- The exact files you would commit. Wait for my "approve" before committing. After approval, commit with a Co-Authored-By trailer and push the feature branch only.

Then stop and wait for my go-ahead before the next phase.
