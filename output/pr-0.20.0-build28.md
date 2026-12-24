## DROMEX 0.20.0, Android build 28 (accepted 2026-10-04)

Brings the accepted build 28 into `main`: the 0.20.0 work from builds 23 to 25 plus the receipt and diesel batch work in builds 26 to 28. The Owner installed build 28 in place and accepted it on 2026-10-04.

### Builds 23 to 25 (DEC-500 to DEC-503)
- Company Totals, Invoices & Bills, authorized signers and Company Load Number Series (migration 48)
- Totals and Loads History PDFs; Project Totals fuel list and block-layout PDFs
- Saved Supplier signature on the Delivery Authorization (migration 49)

### Receipts (DEC-504)
- Company title, address, phone, email and Tax/VAT centred in software on every Bluetooth document
- **Load No.** in bold above Transaction on the Receipt and Delivery Authorization (paper and PDF)
- New load numbers `{PREFIX}-{NNNNN}`, a lifetime count per series that never restarts; numbers issued by builds 23 to 25 stay exactly as issued and each series continues after them

### Diesel batches and outside station fills (DEC-505, migration 50, two amendments)
- Each diesel delivery after tracking starts is a batch `DSL-YYYY-NNNNN`, never reused; Opening stock from a dip reading or the calculated balance
- Derived first-in-first-out allocation: oldest open batch or the one chosen, automatic splits, auto-close at zero, visible dip adjustments, Overfill Alert without blocking, cost from batch prices (Unpriced, never $0)
- Outside station fills from a saved Stations list, never changing the tank
- Screens in the approved design (`docs/design/`): five-step Record Fill with "Before you save", Fuel Batches tab, batch page, one card per day everywhere, project Equipment Fuel view, History and Usage tabs as day cards, Home fuel line
- Diesel Batch Report PDF by batch, project, site, station, Unassigned or dates, with the Company Settings logo, name and contacts; workbook batch, source and station columns plus Diesel Batches and Fuel Stations sheets

### Data safety
- Migrations 48 to 50 only add tables and empty columns; no historical migration was edited
- `tests/upgrade-from-build22-and-build25.test.ts` upgrades real build-22 (v47) and build-25 (v49) databases and proves every existing row unchanged, fuel read identically, old receipts reprinted unchanged and load numbering continued
- Backups carry the new tables; restore of a pre-update backup is tested

### Verification
- `npm run typecheck` clean; `npm test` 137 files, 1,858 tests passing
- EAS build `004bbcf9-3caf-4079-baf1-2df2194edc3b` from `605375d`, signing key `wtQXwzktVi` reused; APK SHA-256 `52b9382ee592af96c87fcc1988dcec2e5744905b1cf14898b0f4b1b7c844bffa`

### Before merging
- **Decision numbers:** this branch's decisions were renumbered DEC-500 to DEC-505 (from DEC-487 to DEC-492) so they no longer clash with the web branch `web/phase2c-auth-foundation`, which uses DEC-487 to DEC-491. Each entry in `requirements/decisions.md` records its former number. Committed migration comments and earlier commit messages keep the original numbers.
- Remaining device checks listed in `docs/device-testing-checklist.md` (for example the real receipt print and the large-font and TalkBack checks).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
