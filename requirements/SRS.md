# Software Requirements Specification

## 1. Document Control

- Status: Living requirements baseline
- Version: 1.00
- Last updated: 2026-08-27
- Interview status: High-impact version-one requirements are sufficient for implementation planning; lower-impact refinements and physically discovered printer details remain open

## 2. Purpose and Product Vision

The proposed product is a configurable plant-management system, not limited to asphalt and concrete. The business can define categories and items to track outgoing production/loads and incoming purchases such as quarry-truck deliveries. The intended outcome is centralized visibility into quantities, counterparties, payments, operational history, statistics, and reports. (Sources: Turns 1–4, 10, 15, and 21; status: Confirmed at a high level.)

## 3. Scope

### 3.1 In Scope

The system shall support user-defined categories and items. It shall record outgoing production and loads for the owner's own projects and outside customers and incoming purchases such as quarry-truck deliveries, including quantity and payment status. Asphalt and concrete are initial examples rather than fixed limits. (Sources: Turns 1–4, 10–12, 15, and 21; status: Confirmed at scope level.)

The first version is a single-user application for the owner. Staff accounts and multi-user permissions are deferred to a later release. (Sources: Turns 45–46; status: Confirmed.)

The first version shall be phone-first and shall print receipts using a compatible Bluetooth POS printer. (Source: Turn 47; status: Confirmed at capability level.)

### 3.2 Out of Scope

- Electronic payment collection, transfer, or processing. Payments occur in person; the system only records and tracks them. (Source: Turn 22; status: Confirmed.)
- Inventory or stock-balance updates derived from quarry deliveries. These records are for quantity and payment tracking only. (Source: Turn 30; status: Confirmed; amended by DEC-517: only when the Owner links a Supplier Load into Stock.)
- App-specific fingerprint, Face ID, or PIN locking in version one. (Source: Turn 62; status: Confirmed.)
- Payroll, wages, and employee-attendance management. (Source: Turn 249; status: Confirmed.)
- Equipment-maintenance scheduling. (Source: Turn 249; status: Confirmed.)
- Raw-material inventory balances other than the confirmed single fuel-tank balance. (Source: Turn 249; status: Confirmed.)
- Plant-machine control, automated weighbridge integration, and GPS truck tracking. (Source: Turn 249; status: Confirmed.)
- Customer or supplier login portals, online ordering, and electronic payment processing. (Sources: Turns 22 and 249; status: Confirmed.)
- Full accounting and government tax-filing functionality. (Source: Turn 249; status: Confirmed.)

### 3.3 Future Considerations

Version-one workflows are bounded by the confirmed load/document/customer/payment/project/quarry/fuel/reporting scope and the explicit exclusions in Section 3.2. Further adjacent workflows are future considerations rather than unbounded version-one elicitation.

- Staff accounts, role-based permissions, and multi-user operation may be added after the first release. (Source: Turn 46; status: Deferred.)

## 4. Definitions and Domain Vocabulary

- Asphalt plant: The interviewee's business facility; its operating model and domain terminology remain to be elicited.
- Asphalt: An in-scope material measured from kilograms and reported in tons using 1,000 kg = 1 ton.
- Concrete: An in-scope material weighed in kilograms and reported as a converted volume in cubic metres using a configurable conversion rate.
- Category: A user-defined grouping whose business meaning and behavior remain to be clarified.
- Item: A user-defined trackable product, material, or record type associated with a category; exact semantics remain to be clarified.
- Quarry purchase: An incoming material purchase delivered by one or more trucks and tracked for quantity, payment, and history.

## 5. Stakeholders and User Classes

- Plant owner/manager/project foreman: The interviewee currently performs all three roles, needs plant-wide visibility, controls default pricing, and creates/edits project daily reports. (Sources: Turns 2, 9, 32, and 38; status: Confirmed.)
- Other application user classes are deferred beyond version one.
- Individual asphalt customers: People who obtain asphalt from the plant. They are represented in records and have no direct version-one system access. (Sources: Turns 4 and 45-46; status: Confirmed stakeholder class.)
- Company asphalt customers: External companies that obtain asphalt and require a quantity history. They are represented in records and have no direct version-one system access. (Sources: Turns 4 and 45-46; status: Confirmed stakeholder class.)
- Plant/batch operator: Produces batches for loading but is not recorded on individual version-one load records and has no version-one account. (Sources: Turns 6 and 296; status: Confirmed represented-person exclusion.)
- Wheel-loader operator: Feeds material to the plant but is not recorded on individual version-one load records and has no version-one account. (Sources: Turns 6 and 296; status: Confirmed represented-person exclusion.)
- Plant oversight role: May observe or supervise loading but is not recorded on individual version-one load records and has no version-one account. (Sources: Turns 6 and 296; status: Confirmed represented-person exclusion.)
- Truck driver: Brings the truck through empty weighing, loading, and loaded weighing. Truck ownership and system interaction are unknown. (Source: Turn 6; status: Draft stakeholder class.)
- Weighbridge personnel or recordkeeper: Records truck weights; the responsible role has not been explicitly identified. (Source: Turn 6; status: Assumed stakeholder class.)
- Project foreman: Creates reports describing project work, attendance, and material use or transport. (Source: Turn 32; status: Confirmed user class.)
- Application user: The owner is the only application user in the first version. Other people are represented in records but do not have accounts. (Sources: Turns 45–46; status: Confirmed.)
- Future staff users: Staff accounts may be introduced after version one. Roles and permissions are deferred. (Source: Turn 46; status: Deferred.)

## 6. Context and Current-State Process

The plant currently uses paper and books for management and recordkeeping. This limits the owner's ability to see plant information comprehensively and obtain reports. The detailed workflows and paper records remain to be elicited. (Source: Turn 2; status: Confirmed.)

Some production batches are not recorded, so no complete batch history exists. There is no tracked history linking truck drivers to paving days, no operational statistics, and fuel is recorded on paper. (Source: Turn 3; status: Confirmed.)

The plant mainly produces asphalt for the owner's projects. Individuals and companies also sometimes request asphalt; the owner wants their quantities and histories recorded. (Source: Turn 4; status: Confirmed.)

For an outside-customer collection, a truck is first weighed empty. It proceeds to the plant, where one person produces the batch, a wheel-loader operator feeds material to the plant, and another person oversees activity. The truck is loaded based on the customer's optional desired weight and then returns to the weighbridge for its loaded weight to be recorded. The owner then reviews and irreversibly confirms the shared load/batch record, which creates the delivery authorization and receipt/invoice bill and supports separate in-person-payment tracking. (Sources: Turns 6, 104, 155, 221, 264, and 273-274; status: Confirmed.)

After final weighing, two documents are required: a delivery authorization and a receipt. There is no third invoice document. The delivery authorization contains the company name and configured contact details, driver name, plate number, empty weight, full weight, net weight, converted quantity and output unit, destination address, and a signature. It omits the conversion name/rate/formula and all financial details. The Receipt contains the converted quantity with output unit and applicable price/VAT totals. Both documents can be printed, generated as PDF, and sent from the phone. (Sources: Turns 7, 102–104, 256–257, 308–309; status: Confirmed at document-set level.)

This workflow applies to both outside work and the owner's projects. For an owner project, the owner's company is recorded as the customer. (Sources: Turns 10–11; status: Confirmed.)

Concrete follows the same basic workflow and final two-document setup as asphalt: empty truck weighing, loading, full truck weighing, record creation, a delivery authorization, and a receipt/invoice bill. (Sources: Turns 15 and 104; status: Confirmed.)

The business also buys materials from a quarry. Each quarry truck and its quantity, payment status, and related details must be recorded and available historically. The current paper workflow remains to be elicited. (Source: Turn 21; status: Confirmed at scope level.)

The business also needs fuel-stock tracking and project work reporting. Fuel issues are associated with machines and quantities. A foreman records project activity, attendees, and material use or transport. (Source: Turn 32; status: Confirmed at scope level.)

## 7. Product Overview and System Boundary

The proposed product is an asphalt-plant management application intended to centralize information currently kept in paper records and expose reports to the owner. Its boundary relative to production controls and broader business operations remains open. (Sources: Turns 1–2; status: Draft.)

## 8. Assumptions and Dependencies

- Detailed digital transaction history starts at go-live. Initial setup carries forward currently used configuration/master data, active projects, equipment profiles, customer and supplier Opening Balances, and the current physical fuel-tank reading. Pre-go-live paper records remain authoritative. Version one provides no bulk import or manual recreation of pre-go-live operational transactions. (Sources: Turns 276–280; status: Confirmed migration boundary.)

## 9. Functional Requirements

### FR-001
- Statement: “The system shall maintain digital records for every in-scope asphalt load and project activity, including the owner's projects and outside projects or customers.”
- Rationale: Plant management currently relies on paper and books.
- Actors: Plant owner; other record-entry actors to be identified.
- Trigger: An in-scope plant event or record must be captured or updated.
- Preconditions: The applicable workflow and authorized actor are known.
- Main behavior: Store and make available a digital record of the event or information.
- Alternate and exception behavior: To be elicited.
- Postconditions: The plant record is available digitally.
- Priority: Must
- Acceptance criteria: Records can be retrieved for both the owner's projects and outside projects/customers; detailed completeness criteria remain to be defined.
- Source: Interview turns 2 and 10
- Status: Confirmed at scope level

### FR-002
- Statement: “The system shall provide the plant owner with reports derived from the digital plant records.”
- Rationale: The owner wants reports covering plant operations.
- Actors: Plant owner.
- Trigger: The owner requests or accesses a report.
- Preconditions: Relevant records exist in the system.
- Main behavior: Present a report based on selected plant information.
- Alternate and exception behavior: Behavior for incomplete or unavailable data is to be elicited.
- Postconditions: The owner can view the requested report.
- Priority: Must
- Acceptance criteria: Deferred until report types, contents, filters, timeliness, and output formats are identified.
- Source: Interview turn 2
- Status: Draft

### FR-003
- Statement: “The system shall maintain a history of recorded asphalt production batches.”
- Rationale: Some batches are currently unrecorded, leaving no production history.
- Actors: Plant personnel responsible for production records; exact role to be identified.
- Trigger: A truck-load/business-record draft is confirmed.
- Preconditions: The load passes confirmation validation and represents exactly one production batch.
- Main behavior: Use the same underlying load record as the production-batch record and expose it as one entry in the unified Load History without separate batch entry or a separate Batch History screen.
- Alternate and exception behavior: Corrections to the shared record update both history views. A separate duplicate batch record shall not be created.
- Postconditions: The batch can be retrieved in historical records and used in statistics.
- Priority: Must
- Acceptance criteria: Confirming one truck load creates one underlying batch/load record visible in Load History; no separate Create Batch form, separate Batch History screen, or duplicate record is required. Opening the entry shows the complete transaction and both documents.
- Source: Interview turn 3
- Status: Confirmed association, creation behavior, and unified history; summary fields pending

### FR-004
- Statement: “The system shall record which truck and driver participated in each paving day.”
- Rationale: The plant currently has no such tracking history.
- Actors: Dispatch or operational personnel; exact role to be identified.
- Trigger: A truck and driver are assigned to or participate in a paving day.
- Preconditions: The paving day, truck, and driver can be identified.
- Main behavior: Associate the truck and driver with the paving-day record.
- Alternate and exception behavior: Driver or truck changes and multiple trips remain to be elicited.
- Postconditions: The assignment or participation is available in history and reports.
- Priority: Must
- Acceptance criteria: A selected paving day shows its participating trucks and drivers; further details remain to be confirmed.
- Source: Interview turn 3
- Status: Draft

### FR-005
- Statement: “The system shall maintain digital fuel records for the single stored fuel tank and for the two supported fuel types, Diesel and Gasoline.”
- Rationale: Fuel is currently recorded only on paper.
- Actors: Owner.
- Trigger: A physical-gauge baseline or correction, fuel delivery, equipment fill, or cancellation occurs.
- Preconditions: The applicable supplier, equipment, project, quantity, price, and reference data are available as required by the specific movement type.
- Main behavior: Store the movement offline, update the baseline-governed fuel ledger, retain its confirmation/cancellation state, and expose it in history and reports. General Fuel History provides a closed-by-default filter combining saved project, equipment, movement type, Active/Cancelled status, and optional inclusive From/To dates, with a matching-record count and Clear action. When Equipment Fuel is opened from a Project Command Center, show only that project's active equipment fills, totals, and closed-by-default equipment groups; each group opens to its individual fills. Keep the originating project selected and non-changeable for new fills from this path.
- Alternate and exception behavior: Diesel is the stored, balanced fuel; Gasoline is fill-only, has no tank balance, gauge reading or delivery, and its fills never affect the diesel balance (DEC-392). Each fuel type keeps its own current price and price history, and every fill snapshots the price it used; all fuel records predating DEC-392 are Diesel. Confirmed fills and deliveries may be corrected in place with a mandatory reason and field-level before/after audit history, recalculating ledger and financial effects; a delivery cannot be corrected to Unpriced while active payments exist, and reducing it below the amount already paid is permitted and shown as Overpaid without refund logic; cancelled fuel movements are not reactivated (DEC-393). Gauge readings remain cancel-only. Physical gauge readings reset the current baseline without rewriting prior movements. Cancelled movements remain visible and reverse their ledger effect only within the segment governed by the applicable baseline. A positive equipment fill may exceed the calculated balance without warning or blocking.
- Postconditions: The fuel record is retained, the current calculated balance is updated consistently, and the record is available for reporting.
- Priority: Must
- Acceptance criteria: The owner can establish a gauge baseline, add a delivery, subtract an equipment fill, correct the physical balance, cancel a mistaken movement with a reason, and reconcile the resulting history and current balance under FR-026, FR-027, FR-063, FR-064, FR-071, and BR-037–BR-043. General History can isolate one project and equipment, one movement type/status, and an inclusive period without changing records, and Clear restores all movements. From a Project Command Center, Equipment Fuel shows no other project's fills, identifies the equipment, totals litres and fills, groups usage by equipment, and saves a new fill only to the locked project.
- Source: Interview turns 3, 32, 39–41, 181–193, and 429–430
- Status: Confirmed for version one and project-filtered Command Center usage implemented; physical mobile acceptance pending

### FR-006
- Statement: “The system shall maintain a record of asphalt supplied to each external individual or company customer.”
- Rationale: External customers obtain asphalt, and their quantities need to be recorded.
- Actors: Plant personnel responsible for external customer transactions; exact role to be identified.
- Trigger: Asphalt is supplied to an external customer.
- Preconditions: A customer profile with required type and name exists or can be created.
- Main behavior: Require selection of a saved customer profile and associate the supplied quantity with that customer's transaction record. Provide quick Add Customer inside receipt entry when a new profile is needed.
- Alternate and exception behavior: Duplicate, anonymous, or one-time customer handling, corrections, cancelled orders, and returns remain to be elicited.
- Postconditions: The transaction contributes to the customer's history.
- Priority: Must
- Acceptance criteria: A receipt cannot confirm with only free-text customer text. Selecting an existing profile or completing quick Add Customer provides the persistent customer association visible in history.
- Source: Interview turn 4
- Status: Confirmed association and creation behavior; duplicate handling pending

### FR-007
- Statement: “The system shall provide an authorized user with the historical asphalt quantities recorded for an external customer.”
- Rationale: The owner wants individuals and companies to have a transaction history.
- Actors: Plant owner; other authorized users and any customer access remain to be identified.
- Trigger: An authorized user opens a customer's history.
- Preconditions: A customer profile exists; it may have zero or more recorded transactions.
- Main behavior: Display the customer's recorded asphalt-supply transactions and quantities.
- Alternate and exception behavior: A customer with no transactions displays an empty history. Duplicate-customer handling remains to be elicited.
- Postconditions: The customer's history is available for review.
- Priority: Must
- Acceptance criteria: A customer's history lists every recorded asphalt-supply transaction and quantity associated with that customer.
- Source: Interview turn 4
- Status: Draft

### FR-008
- Statement: “For a receipt using the Weighbridge quantity method, the system shall record the empty and loaded weighbridge measurements for the truck load.”
- Rationale: The truck is weighed before and after loading to establish the supplied amount.
- Actors: Weighbridge personnel or another authorized recordkeeper.
- Trigger: A customer truck is weighed before loading or after loading.
- Preconditions: The truck collection can be identified.
- Main behavior: Accept manual entry of empty and full weights as whole kilograms and store both measurements as part of the load record.
- Alternate and exception behavior: A receipt using Direct quantity does not request, display, or document empty/full/net weights and instead follows FR-094. Missing measurements, reweighing, corrections, weighbridge failure, and multiple weighed loads remain to be elicited.
- Postconditions: The collection record contains the available pre-load and post-load weights.
- Priority: Must
- Acceptance criteria: An authorized user can manually enter and later retrieve whole-kilogram empty and full weights for a completed truck load; decimal-kilogram entries are rejected.
- Source: Interview turns 6, 10–11, and 13
- Status: Confirmed for the Weighbridge method; Direct quantity exception confirmed in Turn 417

### FR-009
- Statement: “The system shall record the desired asphalt weight for each applicable truck load.”
- Rationale: Loading is performed based on the weight requested by the customer.
- Actors: Personnel accepting or fulfilling the project or customer request; exact role to be identified.
- Trigger: A desired amount of asphalt is specified for a load.
- Preconditions: The associated own project or outside project/customer is identifiable.
- Main behavior: Store and display the desired quantity as an informational value for comparison with the actual measured net quantity.
- Alternate and exception behavior: A difference does not block confirmation and does not trigger a threshold or warning. Changes, maximum truck capacity, and invalid requests remain to be elicited.
- Postconditions: The target and variance remain associated with the relevant project/customer, while billing uses actual measured quantity.
- Priority: Must
- Acceptance criteria: A collection record shows requested and actual quantities for comparison. A differing quantity can be confirmed and bills the actual measured amount without a variance warning.
- Source: Interview turns 6 and 10
- Status: Confirmed

### FR-010
- Statement: “The system shall generate one delivery authorization for every completed truck load and item, whether for an owner project or an outside customer.”
- Rationale: The delivery authorization is one of two required documents after loading.
- Actors: Authorized plant personnel; recipient and issuer roles remain to be identified.
- Trigger: The load has a valid weighed or direct quantity and is ready for authorization.
- Preconditions: A saved customer, item, driver, truck, applicable project/destination context, and either valid Weighbridge inputs/conversion or valid Direct quantity/unit are available. Signature is optional.
- Main behavior: Generate a delivery authorization containing the snapshotted company header with configured contact details beneath the company name, document title, automatic shared transaction number and original date/time, customer and applicable project or destination, item, driver name, plate number, destination address, applicable quantity details, and optional driver signature. Weighbridge authorizations contain optional requested quantity, empty/full/net kg, and converted quantity/output unit. Direct-quantity authorizations contain one `Quantity` with the entered value and snapshotted unit and contain no weight or conversion fields. Omit the requested-quantity label and value when blank. Use colon-separated `Label: Value` fields. Render a compact primarily single-column 58 mm template and a more spacious aligned 80 mm template with identical applicable information. Show no selected conversion name, conversion rate/formula, unit price, subtotal, VAT, payment, or total values.
- Alternate and exception behavior: Missing data, corrections, reprints, cancellations, and voiding remain to be elicited.
- Postconditions: The authorization is associated with exactly one truck load, one item, and its corresponding receipt and is available in the required output form.
- Priority: Must
- Acceptance criteria: Confirmation is blocked without a saved customer, item, saved driver/truck, applicable destination context, and the selected method's quantity inputs. Weighbridge requires valid weights and conversion; Direct quantity requires a positive quantity and active unit and never requires or displays weights/conversion. An own-company load requires a saved project; an outside-customer load requires a saved project or destination address. Requested quantity, price, signature, and notes may be blank. The authorization uses the same automatic transaction number as its receipt, contains no monetary values, and can be sent as PDF.
- Source: Interview turns 7, 10–11, 256–258, and 274
- Status: Confirmed field split and confirmation requirements

### FR-094
- Statement: “The system shall allow an outgoing receipt quantity to be entered directly in a configured measurement unit without empty or full weights.”
- Rationale: Pipes and other count-, length-, or bundle-based goods are not established by a weighbridge.
- Actors: Owner.
- Trigger: The owner selects Direct quantity while making a receipt.
- Preconditions: An active load-enabled item and measurement unit exist.
- Main behavior: Hide requested/empty/full/net weight and conversion inputs; require a positive direct quantity with no more than six decimal places and an active unit; calculate subtotal/VAT/total from the direct quantity and optional price per selected unit; snapshot method, quantity, unit name, and symbol on confirmation; keep the normal customer, project/destination, saved driver/truck, payment, correction, history, receipt, and delivery-authorization associations.
- Alternate and exception behavior: Switching back to Weighbridge restores that method's inputs without using direct quantity in its calculation. Direct receipts can be Unpriced or intentionally zero-priced under existing rules. Historical output is unaffected by later unit edits/deactivation.
- Postconditions: The confirmed transaction is retrievable and printable without fabricated user-facing weight data.
- Priority: Must
- Acceptance criteria: Entering `50` with unit `pc` and price `$4.25` bills 50 pieces and calculates `$212.50` before VAT; both documents show `50 pc`; no empty, full, net, requested, or converted-weight fields appear; the record remains in the normal load/customer/project/payment history.
- Source: Interview turn 417
- Status: Confirmed and implemented in code; physical mobile acceptance pending

### FR-011
- Statement: “The system shall generate one receipt for every completed truck load and item, whether for an owner project or an outside customer.”
- Rationale: A receipt showing the converted billable quantity and price is required after loading.
- Actors: Authorized plant personnel; recipient and issuer roles remain to be identified.
- Trigger: The load's net weight and applicable price are available.
- Preconditions: The completed load is identifiable.
- Main behavior: Generate a minimal financial document titled `Receipt` containing the snapshotted company header, automatic shared transaction number and original date/time, customer name, project name when selected, a `Quantity` field containing the calculated converted value with its output-unit symbol, unit price, subtotal, VAT rate and amount, and final total. Use colon-separated `Label: Value` fields in both the compact 58 mm and spacious 80 mm templates. Round converted quantity to the selected conversion's displayed decimal places for billing and display that value, while omitting the conversion name, rate, and formula. Always omit raw net weight, driver, plate, requested quantity, empty/full weights, destination, signature, and payment/balance information.
- Alternate and exception behavior: Omit project when none is selected. Blank and intentional zero prices are permitted for own-company and outside-customer receipts: blank displays Unpriced without VAT/total, while zero displays the applicable zero-value financial lines. Reprints and corrections are covered elsewhere.
- Postconditions: The receipt is associated with exactly one truck load, one item, and its corresponding delivery authorization and is available in the required output form.
- Priority: Must
- Acceptance criteria: Every completed load can produce a receipt showing its customer, applicable project, `Quantity` with converted value/output unit, financial/VAT lines, and the same automatic transaction number as its delivery authorization while omitting raw weights, operational details, and payment details. If a conversion result of 7.3486 is configured for three displayed decimals, the Receipt displays `Quantity: 7.349` with its output unit and billing uses 7.349; at $90 per unit subtotal displays $661.41 before applicable VAT, without printing the conversion name/rate/formula. Any receipt can be confirmed with a blank price or an intentional $0.00 price under their established display rules.
- Source: Interview turns 7 and 10–12
- Status: Confirmed field split

### FR-012
- Statement: “The system shall allow the owner to set or change the default price per output unit used for priced transactions.”
- Rationale: The applicable price per output unit may vary.
- Actors: Plant owner/manager.
- Trigger: The owner edits a default price in the dedicated price-settings section.
- Preconditions: The authenticated user has the manager role.
- Main behavior: Accept the new default price per output unit and present it on subsequent applicable receipts until the owner changes the setting again.
- Alternate and exception behavior: Invalid prices and audit behavior remain to be elicited. Receipt-level overrides are handled separately and do not modify this setting.
- Postconditions: The new default price per output unit is retained and presented for subsequent applicable sales.
- Priority: Must
- Acceptance criteria: Each item can retain a distinct default price per output unit. Changing an item's default in the dedicated settings section changes the initially presented price on later receipts for that item; overriding a price inside one receipt does not change the saved item default.
- Source: Interview turns 8–9
- Additional source: Interview turns 112–113
- Status: Confirmed

### FR-053
- Statement: “The system shall allow the owner to override the price per output unit for one receipt without changing the saved default price.”
- Rationale: A particular customer or order may use a special price while later receipts should return to the configured default.
- Actors: Owner.
- Trigger: The owner edits the price shown while preparing a receipt.
- Preconditions: A priced receipt is in draft and a default price is available.
- Main behavior: Apply the edited price only to the current receipt and calculate its total using that overridden value; later receipts return to the selected item's saved default.
- Alternate and exception behavior: Changing the persistent default requires the dedicated price-settings section.
- Postconditions: The receipt retains its transaction price, and a subsequent receipt presents the unchanged saved default.
- Priority: Must
- Acceptance criteria: With a saved default of $70 per unit, changing one draft receipt to $65 uses $65 for that receipt; starting the next applicable receipt presents $70.
- Source: Interview turns 110–113
- Status: Confirmed

### FR-054
- Statement: “The system shall distinguish an unpriced receipt from an intentionally zero-priced receipt.”
- Rationale: A missing price and a deliberate free transaction represent different business facts.
- Actors: Owner; system.
- Trigger: A receipt is confirmed with a blank or $0.00 price.
- Preconditions: The receipt otherwise passes confirmation validation.
- Main behavior: Label a blank price as Unpriced, give it no payment balance, and exclude it from financial totals. Include an intentional $0.00 price as a zero-value order with no payment due.
- Alternate and exception behavior: A later direct correction may change blank, zero, or positive price and shall recalculate dependent totals and status.
- Postconditions: Customer balances and financial reports distinguish missing prices from intentional zero values.
- Priority: Must
- Acceptance criteria: An unpriced receipt is labeled Unpriced and omitted from summed revenue; a $0.00 receipt appears in order history as a zero-value order with no amount due.
- Source: Interview turns 124–125
- Status: Confirmed

### FR-055
- Statement: “The system shall automatically assign each truck load a transaction number that remains unique when records are created offline on multiple devices.”
- Rationale: Both documents must remain traceable to one load without duplicate or changed identifiers after synchronization.
- Actors: System.
- Trigger: A valid truck-load draft is explicitly confirmed.
- Preconditions: The device has an assigned device code and maintains its local sequence; the draft passes confirmation validation.
- Main behavior: At confirmation, generate a number combining local confirmation date, device code, and device-local sequence, such as 20260807-A-00123; capture the original confirmation date/time; and display both on the delivery authorization and receipt.
- Alternate and exception behavior: Offline creation shall not require a server-assigned number. Synchronization shall not renumber the transaction. Deleted draft numbers and confirmed transaction numbers shall never be reused.
- Postconditions: Both documents share one immutable identifier and original confirmation date/time that remain stable across owner devices.
- Priority: Must
- Acceptance criteria: Create transactions offline on two devices on the same date and verify that their numbers differ; synchronize them and verify neither number changes; verify both documents for each load show its same number.
- Source: Interview turns 136–138
- Status: Confirmed

### FR-056
- Statement: “The system shall capture the driver's digital signature on the phone and retain it with the transaction.”
- Rationale: The owner needs signed transaction history and signed printable/shareable documentation.
- Actors: Driver; owner.
- Trigger: The driver signs before confirmation or the owner adds a signature to a confirmed unsigned transaction later.
- Preconditions: The transaction exists and the phone supports touch input.
- Main behavior: Present a drawing area, allow the driver to sign with a finger, store the current drawing with the transaction, include it on every printed/PDF delivery authorization only, and display Signed on the shared transaction in history.
- Alternate and exception behavior: Signature is optional at confirmation. An unsigned transaction may remain unsigned indefinitely or receive a signature later. The owner may clear and replace an incorrect or unreadable stored drawing, including after confirmation. No signature-change log or prior drawing is retained. The receipt does not display the signature.
- Postconditions: The transaction is visibly identified as Signed when it has a stored signature and Unsigned otherwise.
- Priority: Must
- Acceptance criteria: A transaction can be confirmed without a signature and history shows Unsigned. A signature can be added later, after which history shows Signed and every subsequent delivery-authorization print/PDF includes it. The owner can clear it to return the transaction to Unsigned and capture a replacement; the linked receipt never displays it.
- Source: Interview turns 141–142
- Status: Confirmed

### FR-057
- Statement: “The system shall provide a unified Load History with one summary entry per confirmed batch/load transaction.”
- Rationale: The owner needs a clear history of completed loads without separate batch and load lists.
- Actors: Owner.
- Trigger: The owner opens Load History or selects an entry.
- Preconditions: Zero or more confirmed load transactions exist.
- Main behavior: List transaction number/date, customer, applicable project, item and quantity, truck plate, Signed/Unsigned state, and payment status. Allow results to be grouped under Project or Customer and narrowed through combinable Project, Customer, inclusive From date, To date, and free-text filters matching transaction number, item, driver, or truck plate. Selecting an entry opens all remaining transaction details, its delivery authorization, and receipt.
- Alternate and exception behavior: An empty history displays a clear empty state; loads without a project appear under `No project`; clearing filters restores all loads.
- Postconditions: The owner can identify and open any confirmed load transaction and its documents.
- Priority: Must
- Acceptance criteria: Each confirmed batch/load appears exactly once with all confirmed summary fields; grouping and combined filters show only matching loads and a matching count; clearing filters restores the full history; selecting a result opens the matching full transaction, signature workflow, and both documents.
- Source: Interview turns 155–156 and 321
- Status: Confirmed

### FR-058
- Statement: “The system shall calculate receipt and priced quarry-purchase VAT using a universal percentage configured in tax settings.”
- Rationale: The owner needs VAT added consistently to numeric-priced sales and purchases using a centrally managed rate.
- Actors: Owner; system.
- Trigger: The owner changes the VAT setting or the system calculates a receipt or priced quarry-purchase total.
- Preconditions: A valid universal VAT percentage is configured and the transaction's pricing state is known.
- Main behavior: Calculate a subtotal from quantity and price per unit. For every numeric-priced receipt or quarry purchase, calculate VAT using the universal configured percentage and add it to produce the final total. Show subtotal, VAT rate, VAT amount, and final total.
- Alternate and exception behavior: A $0.00 transaction has $0.00 VAT. An Unpriced receipt or quantity-only quarry purchase has no VAT calculation. A confirmed transaction retains its applied VAT rate after tax-setting changes and uses that retained rate when corrected/recalculated.
- Postconditions: Applicable confirmed receipts and purchases permanently retain their VAT rate, VAT amount, subtotal, and final total.
- Priority: Must
- Acceptance criteria: A positive numeric receipt or quarry purchase shows subtotal, configured VAT rate, VAT amount, and final total; a $0.00 transaction shows $0.00 VAT; an Unpriced transaction has no VAT; changing the tax setting affects subsequent transactions but not the rate stored on an existing confirmed transaction.
- Source: Interview turns 158–159 and 174
- Status: Confirmed

### FR-059
- Statement: “The system shall require each receipt to reference a saved customer profile and provide quick customer creation during receipt entry.”
- Rationale: Customer histories and balances require one persistent customer identity rather than repeated free text.
- Actors: Owner.
- Trigger: The owner selects or adds a customer while creating a receipt.
- Preconditions: A receipt draft is open.
- Main behavior: Search/select an existing profile or open a quick Add Customer form, save the valid new profile, and return it as the selected receipt customer.
- Alternate and exception behavior: Free-text-only customer input cannot satisfy confirmation. When a new profile matches an existing name, phone number, or Tax/VAT number, show possible matches and a warning; the owner may continue after review and may keep profiles separate. Existing duplicates may be merged through FR-060. A referenced profile cannot be deleted and may only be deactivated/reactivated; it remains in history and reports but is hidden from new transaction selection. A never-used profile may enter recoverable Trash. The own-company profile cannot be deactivated while an Active project references it.
- Postconditions: The receipt is associated with one saved customer profile and contributes to that profile's history.
- Priority: Must
- Acceptance criteria: The owner can add a new customer without abandoning the draft; the created profile becomes selected; confirmation is blocked until one saved profile is selected. Matching name, phone, or Tax/VAT number displays existing profiles and a warning but does not absolutely block creation. A referenced inactive profile remains historical and can be reactivated but is absent from new choices; only a never-used profile can enter Trash; own-company deactivation is blocked while an Active project references it.
- Source: Interview turn 160
- Status: Confirmed

### FR-060
- Statement: “The system shall allow the owner to optionally merge duplicate customer profiles through a safeguarded manual workflow.”
- Rationale: Accidental duplicates split histories and balances, while legitimate same-name customers must remain separable.
- Actors: Owner.
- Trigger: The owner selects Merge Customers.
- Preconditions: Two distinct customer profiles exist.
- Main behavior: Select the retained and duplicate profiles; preview affected receipts, payments, balances, and totals; explicitly confirm; move transaction associations to the retained profile; recalculate its summary; and archive the duplicate as Merged into the retained profile.
- Alternate and exception behavior: Cancelling changes nothing. The owner may keep possible duplicates separate. Previously issued document contents are not rewritten by the merge.
- Postconditions: The retained profile owns the consolidated associations and summary; the duplicate cannot be selected for new receipts and identifies its retained profile.
- Priority: Must
- Acceptance criteria: Cancelling the preview leaves profiles unchanged. Confirming moves all associated history and recalculates totals, archives the duplicate with a merged-into reference, and leaves issued document content unchanged.
- Source: Interview turns 161–163
- Status: Confirmed

### FR-061
- Statement: “The system shall maintain saved quarry/supplier profiles and their purchase/payment histories.”
- Rationale: Incoming-delivery quantities and balances must be traceable to persistent suppliers.
- Actors: Owner.
- Trigger: The owner creates/selects a supplier or opens supplier history.
- Preconditions: None for creation; a saved profile exists for history.
- Main behavior: Require supplier name; optionally retain phone, email, address, Tax/VAT number, and notes; provide quick creation during quarry-delivery entry; list associated purchase, opening-balance, and payment records. During creation, warn without blocking when name, phone, or Tax/VAT number resembles an existing profile.
- Alternate and exception behavior: The owner may keep possible duplicates separate or preview and explicitly confirm a merge. A merge moves quarry-purchase, opening-balance, and payment-history associations to the retained supplier, recalculates summaries, archives the duplicate with a merged-into reference, and preserves historical transaction/document snapshots. A referenced supplier cannot be deleted and may only be deactivated/reactivated; it remains in history/reports but is hidden from new transactions. A never-used supplier may enter recoverable Trash. A merged duplicate remains archived under its merged-into reference.
- Postconditions: Quarry deliveries reference a saved supplier and contribute to its history.
- Priority: Must
- Acceptance criteria: A new supplier can be created without abandoning a delivery draft, becomes selected, and later displays that confirmed delivery and its payment state in supplier history. Similar identifying values warn without blocking. A previewed and confirmed merge transfers all associations, recalculates the retained summary, archives the duplicate, and leaves historical snapshots unchanged. A referenced inactive supplier remains historical and can be reactivated but is absent from new choices; only a never-used supplier can enter Trash.
- Source: Interview turns 170 and 297
- Status: Confirmed, including duplicate handling

### FR-062
- Statement: “The system shall track payments for a priced quarry purchase using the same rules as customer-order payments.”
- Rationale: Supplier balances require the same traceable partial-payment behavior as customer balances.
- Actors: Owner.
- Trigger: The owner records, corrects, or cancels a payment for a priced quarry purchase.
- Preconditions: The purchase has a numeric final total.
- Main behavior: Create separate dated partial-payment entries linked to exactly one purchase; derive paid amount, remaining balance, and Unpaid/Partially Paid/Paid/Overpaid status; apply confirmed payment validation and cancellation rules.
- Alternate and exception behavior: An unpriced quantity-only purchase has no payment balance or payment entries.
- Postconditions: Supplier purchase history and summary reflect active payments and exclude cancelled payments.
- Priority: Must
- Acceptance criteria: Multiple valid partial payments update one purchase's balance/status; an excessive payment is blocked; cancellation remains visible but no longer contributes; an unpriced purchase does not expose payment entry.
- Source: Interview turn 179
- Status: Confirmed

### FR-013
- Statement: “The system shall associate each recorded asphalt load with either an owner project or an outside project/customer.”
- Rationale: All work in both categories must be recorded and distinguishable in history.
- Actors: Authorized operational personnel; exact roles remain to be identified.
- Trigger: A load record is created.
- Preconditions: The relevant customer is known; when applicable, a saved project with required identity fields exists.
- Main behavior: Always show a searchable dropdown of all active projects during Make Receipt. Selecting a project automatically selects its associated customer and stores the project link on confirmation. Require every load to select a customer. If the customer is the owner's company, also require a saved project. For an outside customer, allow an optional saved project and otherwise use the load's destination address.
- Alternate and exception behavior: An own-company load without a project cannot be confirmed. An outside-customer load without a project may be confirmed when its required destination is present. Mixed-purpose and corrected associations remain to be elicited.
- Postconditions: The load appears in the correct project or customer history.
- Priority: Must
- Acceptance criteria: The project dropdown is visible before customer selection; selecting a project selects its associated customer. An own-company load cannot confirm without a selected saved project. An outside-customer load can confirm without a project when it has a destination. All loads appear in the selected customer's history, and project-linked loads also appear in project history and in the matching project/work-date daily report.
- Source: Interview turn 10
- Status: Confirmed

### FR-014
- Statement: “The system shall calculate net weight in kilograms as full weight minus empty weight.”
- Rationale: Net supplied asphalt weight must be derived from the two manually entered weighbridge readings.
- Actors: System; authorized record-entry user.
- Trigger: Both empty and full weights are entered or changed.
- Preconditions: Both readings are present as whole kilograms and pass applicable validation.
- Main behavior: Subtract empty weight from full weight and present the resulting net weight in kilograms.
- Alternate and exception behavior: Missing, equal, or lower full weight and corrections remain to be defined.
- Postconditions: The calculated net weight is available to documents, history, reports, and pricing.
- Priority: Must
- Acceptance criteria: For an empty weight of E kg and full weight of F kg, the displayed net weight equals F − E kg.
- Source: Interview turn 13
- Status: Confirmed

### FR-015
- Statement: “The system shall convert calculated net kilograms using the saved conversion option manually selected while preparing the receipt.”
- Rationale: Asphalt is reported in tons, while other material contexts such as concrete may be reported in cubic metres.
- Actors: System; configuration actor to be identified.
- Trigger: The receipt preparer selects a saved conversion option.
- Preconditions: A valid conversion rule and output unit are selected.
- Main behavior: Show all active saved conversion rates in a dropdown without filtering by selected item. Display each option's name, input/output units, and rate; apply the option manually selected by the owner and present the result using that option's configured decimal places. Before confirmation, the in-app entry/review interface clearly shows the selected conversion name, rate, input/output units, and calculated result. The asphalt option uses 1,000 kg = 1 ton and displays three decimal places so each whole kilogram is preserved exactly.
- Alternate and exception behavior: A conversion is required for confirmation, but the app does not infer compatibility or block an active conversion based on the selected item. The owner is responsible for the selection. Historical conversion snapshots remain governed by FR-052 and DR-018.
- Postconditions: The converted quantity is available to documents, history, reports, and pricing.
- Priority: Must
- Acceptance criteria: Every active conversion appears regardless of selected item and visibly identifies its name, input/output units, and rate in the app. Review shows the selected rule and result before confirmation. Choosing the asphalt 1,000 kg/ton option displays 20.555 tons for 20,555 net kg rather than rounding it to 20.56 tons. The issued receipt omits conversion details; the delivery authorization shows the converted result and output unit but not the conversion name, rate, or formula.
- Additional source: Interview turn 102
- Source: Interview turns 13–14 and 18–19
- Status: Confirmed behavior, review safeguard, document privacy, and configurable precision

### FR-016
- Statement: “The system shall record the selected active load-enabled catalog item for each load; asphalt and concrete are initial examples rather than a fixed material enumeration.”
- Rationale: Both materials are in scope and require different converted units and rates.
- Actors: Authorized record-entry user.
- Trigger: A new load record is created.
- Preconditions: The material to be loaded is known.
- Main behavior: Present a manual material choice and associate it with the load. Conversion is selected separately while preparing the receipt.
- Alternate and exception behavior: Material changes after weighing and future materials remain to be defined.
- Postconditions: The load is identifiable as asphalt or concrete.
- Priority: Must
- Acceptance criteria: Every completed load identifies exactly one material, independently of the receipt's selected conversion option.
- Source: Interview turns 15–18
- Status: Confirmed as refined through Turns 250-268

### FR-017
- Statement: “The system shall allow authorized users to add saved conversion-rate options.”
- Rationale: Receipt preparers need to choose a conversion rate suited to the load.
- Actors: Owner.
- Trigger: A required conversion option is not available or must be configured.
- Preconditions: The user is the manager or has been authorized to manage conversion options and knows the rate and units.
- Main behavior: Save a reusable conversion option containing its case-insensitively unique name, input unit, output unit, rate, displayed decimal places, and active state for later receipt selection. Distinct names may intentionally use the same rate.
- Alternate and exception behavior: A conversion referenced by any confirmed record cannot be deleted. It may be deactivated, edited for future transactions, and reactivated; confirmed snapshots and calculated results remain unchanged. A never-used conversion may be moved to recoverable Trash. Conversion mechanics remain internal and absent from both issued documents.
- Postconditions: The option is available for permitted receipt workflows.
- Priority: Must
- Acceptance criteria: The owner can add or change a valid conversion option, including its displayed decimal places, and subsequently select it while preparing a receipt. Duplicate names are blocked regardless of case, while distinct names may share a rate. Used options cannot be deleted and edits do not alter confirmed results; never-used options may enter Trash.
- Source: Interview turns 19–20 and 46
- Status: Confirmed for version one, including lifecycle through Turn 304

### FR-018
- Statement: “The system shall allow an authorized user to create and name categories.”
- Rationale: The system must support business-defined tracking areas beyond asphalt and concrete.
- Actors: Owner.
- Trigger: The business needs a category that does not yet exist.
- Preconditions: The user has permission.
- Main behavior: Create and retain a named active category for organizing catalog items. Permit reactivation of a deactivated category.
- Alternate and exception behavior: A category containing any item cannot be deleted. It may be deactivated only after all active items in it are moved to another active category or deactivated. A deactivated category is unavailable for new item creation and new-entry selection but remains represented by historical item snapshots. An empty category that has never been used may be moved to recoverable Trash.
- Postconditions: The category is available for item organization.
- Priority: Must
- Acceptance criteria: The owner can create and select an active category when defining an item. Deactivation is blocked while active items remain. A deactivated category is absent from new choices, remains visible historically, and can be reactivated. Only an empty never-used category can move to Trash.
- Source: Interview turns 21, 28, 46, and 294
- Status: Confirmed behavior and lifecycle

### FR-019
- Statement: “The system shall allow an authorized user to create and name items within a category.”
- Rationale: The owner needs to define what the business tracks.
- Actors: Owner.
- Trigger: A required item does not yet exist.
- Preconditions: The target category exists and the user has permission.
- Main behavior: Maintain one shared Item Catalog. Require item name, category, and at least one enabled usage area of Loads, Quarry Purchases, and/or Daily Reports. Optionally retain internal code, description/notes, default unit, and default receipt price when Loads is enabled. New items start Active. In the Active Items area, group every item beneath its category name in category-name order; show each category's active-item count; start every category closed on page entry; and use `+` closed / `×` open to reveal its item cards and Edit actions. In Make Receipt, organize the Load-enabled item selector the same way: open a searchable modal containing closed category labels and counts, then open a category to choose one of its alphabetic load-enabled items; searching a category or item reveals only matching groups/options. After selection, the receipt field and both issued documents identify the selected item; category remains supporting picker organization/snapshot context and never replaces the Item value. Give every active item an Edit action covering all its fields. Filter each workflow to active items enabled for it, while allowing one item record to serve multiple areas. Provide Quick Add Item within all three workflows; saving immediately selects the new item. Receipt conversion remains separately selected and is not stored as an item default.
- Alternate and exception behavior: At confirmation, snapshot the selected item's name, optional internal code, category, and unit. Later catalog edits or category movement affect only future entries and never alter confirmed documents or reports. An item referenced by any record cannot be deleted and may only be deactivated; a never-used item may move to restorable Trash. Deactivation hides it from new selections while retaining history and allowing reactivation. Reject a duplicate nonblank internal code. Warn without blocking when the name matches or closely resembles an existing item, show the possible match, and allow an intentionally distinct item to be saved.
- Postconditions: The item is available for applicable records and reports.
- Priority: Must
- Acceptance criteria: The owner can create an item under a category, enable it for one or more usage areas, and later select the same active item in every enabled workflow but not in disabled usage areas. Active Items initially displays closed category labels and counts; opening one category displays only its items, usage areas, and Edit actions. Make Receipt initially displays closed category labels in its load-item modal; opening one shows only its load-enabled items; selecting `PVC Pipe` under `Pipes` leaves `PVC Pipe` as the selected and printed Item rather than `Pipes`. From each enabled transaction workflow, Quick Add saves the item to the catalog and returns with it selected.
- Source: Interview turns 21, 28, 46, 250–252, 266, 418, and 420
- Status: Confirmed; grouped Active Items and receipt item picker implemented through Turn 420

### FR-070
- Statement: “The system shall display live Receipt and Delivery Authorization blueprints while the owner enters or edits load data.”
- Rationale: The owner wants to see both expected printed/PDF transaction documents before confirmation.
- Actors: Owner.
- Trigger: The owner opens receipt creation or correction.
- Preconditions: The receipt form is available.
- Main behavior: Update both blueprints as shared load values change and expose separate Receipt and Delivery Authorization preview tabs. On phones, keep the form full width and expose a persistent Preview button or tab; closing the preview shall preserve all entered values. Permit the owner to view the configured English/Arabic and 58/80 mm variants, omit blank optional fields, and allow form and preview to appear side by side on larger screens. Render each document using its confirmed width-specific template and document-specific field split.
- Alternate and exception behavior: Before confirmation, mark both previews DRAFT PREVIEW, show em dashes for missing required values, omit blank optional fields, and place validation messages in the entry form rather than the document. Disable print, PDF, and share for draft previews.
- Postconditions: Before confirmation, the owner can compare entered data with both expected document appearances.
- Priority: Must
- Acceptance criteria: Changing shared load data updates the corresponding content in both preview tabs without confirming the transaction. Each tab contains only fields allowed by its confirmed document layout, and switching tabs or closing Preview loses no entered data. An incomplete entry is unmistakably marked DRAFT PREVIEW, uses placeholders only for missing required fields, omits blank optional fields, and offers no print, PDF, or sharing action.
- Source: Interview turns 252–262
- Status: Confirmed

### FR-020
- Statement: “The system shall record each incoming quarry-truck purchase.”
- Rationale: The owner needs to see how much material is purchased and whether it has been paid.
- Actors: Authorized purchasing or receiving staff; exact roles remain to be confirmed.
- Trigger: A truck delivers a purchased item from a quarry.
- Preconditions: A saved quarry/supplier profile and item can be selected or a new supplier can be created quickly; the supplier ticket/invoice provides the delivered quantity.
- Main behavior: Select a saved quarry/supplier or create one quickly, manually copy the positive whole cubic-metre quantity from the supplier ticket/invoice without requiring empty/full weighbridge entries, and record item, delivery method, automatic confirmation date/time, optional supplier ticket/invoice number, up to 20 optional ticket/invoice photos, and payment information without processing the payment. `Our Driver` requires a saved company driver and truck. `Supplier Delivering` requires neither and offers an optional supplier truck/plate; a blank plate displays as Supplier Delivering rather than an empty driver. Automatically compress photos at readable quality. Optionally accept USD price per cubic metre, calculate purchase subtotal as quantity multiplied by that unit price, apply universal VAT, and calculate final purchase total. For the current local work date, group active company deliveries by project, supplier, item, saved driver, and saved truck; group supplier deliveries by project, supplier, item, and normalized optional supplier plate, with blank plates together and different entered plates separate. Each counter shows trip count, cumulative m³, and the latest trip quantity. Pressing `+1 Trip` opens a confirmation panel prefilled with that latest quantity; the owner may change it for this trip only. Confirmation creates a new independently numbered and timestamped normal quarry purchase using the counter's project, supplier, item, delivery method/transport identity, price, VAT, and notes while leaving supplier ticket/photos empty for the new trip. Make every delivery and attachment available offline and in synchronized supplier history. Organize Purchase History as closed-by-default Supplier → Linked Project → Purchase disclosures ordered by supplier then project name, with `No project linked` last. Supplier and project labels show filtered purchase counts and active cubic-metre totals; supplier labels also show their linked-project count. Date filtering rebuilds the hierarchy and totals from matching purchases.
- Alternate and exception behavior: Price is optional; a quantity-only delivery may be confirmed without financial tracking or VAT. A confirmed priced purchase retains its applied VAT rate and supports separate partial payments, balances, statuses, and final payment cancellation under the customer-order rules. A counter increment rejects zero, negative, decimal, cancelled-source, and prior-day reuse; a new work date requires confirming its first purchase. A changed increment quantity does not change the next saved configuration globally—it becomes the latest quantity for that counter because it is the most recent real trip. A rejected delivery remains an unconfirmed draft and may be deleted to recoverable Trash. A mistaken or duplicate confirmed purchase may be permanently marked Cancelled after a warning, required reason, and automatic cancellation time, but only when it has no active linked payments; ordinary field mistakes use direct correction. Rejected and cancelled purchases affect no active quantities, balances, inventory, counter totals, or report totals.
- Postconditions: The delivery is available in quarry purchase and payment history; no inventory balance is changed.
- Priority: Must
- Acceptance criteria: The owner can confirm a quantity-only quarry delivery with a positive whole number of cubic metres and without price, VAT, supplier reference, photos, or payment balance; zero, negative, and decimal quantities are rejected. Supplier Delivering confirms without a company driver or truck and with a blank or entered supplier plate. Confirming the first 20 m³ delivery today creates a one-trip counter; confirming `+1 Trip` at the unchanged value creates a second separately numbered 20 m³ purchase and shows 2 trips / 40 m³; changing the next panel to 18 creates only that trip at 18 m³ and shows 3 trips / 58 m³. Another company driver/truck or different entered supplier plate has a separate counter, blank supplier plates group together, cancelled purchases are excluded, and tomorrow requires a new first purchase. A priced purchase supports multiple order-linked payments, derived balance/status, and final payment cancellation. Confirmation records date/time; up to 20 readable-quality compressed attachments work offline/sync; the record appears in supplier history and never alters inventory. Purchase History initially shows closed supplier labels; opening one reveals only projects used with that supplier plus `No project linked` when applicable; opening a project reveals its matching purchase cards.
- Source: Interview turns 21–22, 26–30, 419, 424, and 433–434
- Status: Confirmed and implemented through Turn 434; physical Android supplier-delivery acceptance pending

### FR-021
- Statement: “The system shall display a customer profile summary containing total quantity taken and total price.”
- Rationale: The owner needs an immediate overview of each customer's activity and value.
- Actors: Owner.
- Trigger: An authorized user opens a customer profile.
- Preconditions: The customer profile exists and has zero or more orders.
- Main behavior: Aggregate the customer's recorded order quantities separately by item and unit and present those separate totals; aggregate eligible USD prices under the confirmed blank/zero rules.
- Alternate and exception behavior: Never add quantities for different items or units into one total. Blank-price orders are excluded from financial totals. Cancelled-order behavior and date filtering remain to be defined.
- Postconditions: The user can see the customer's current aggregate summary.
- Priority: Must
- Acceptance criteria: A customer with 10 tons of asphalt and 8 cubic metres of concrete sees separate item/unit totals and no combined quantity of 18; corresponding receipts remain separate history entries.
- Source: Interview turn 23
- Status: Confirmed aggregation behavior; other inclusion rules pending

### FR-022
- Statement: “The system shall display every recorded order associated with a customer in that customer's history.”
- Rationale: The owner needs to review all customer orders and their payment state.
- Actors: Owner.
- Trigger: An authorized user opens customer history.
- Preconditions: The customer profile exists.
- Main behavior: List the customer's separate receipts/orders with item, quantity, unit, automatic financial status, amount paid, payment dates, and remaining balance where applicable. Status is Unpriced, No Payment Due, Unpaid, Partially Paid, Paid, or Overpaid according to the confirmed rules.
- Alternate and exception behavior: Partial/multiple payments, corrected or cancelled orders, and empty history remain to be defined.
- Postconditions: The user can trace customer totals and balances to individual orders.
- Priority: Must
- Acceptance criteria: Every included order for the customer is visible and shows its payment tracking information.
- Source: Interview turn 23
- Status: Draft

### FR-023
- Statement: “The system shall allow authorized users to record an in-person payment against a customer order.”
- Rationale: Payments occur outside the system but must be tracked.
- Actors: Owner.
- Trigger: The customer makes an in-person payment.
- Preconditions: The target customer order exists.
- Main behavior: Create a separate payment entry containing amount and date linked to the selected order, update that order's total paid and remaining balance, and show its payment status.
- Alternate and exception behavior: Multiple partial payments are allowed for the same order. If one real-world payment covers multiple orders, create separate entries for each order's allocated amount. Correction-created overpayment is handled elsewhere. A confirmed payment recorded by mistake can be marked Cancelled but not deleted. Cancellation requires an explicit warning and reason; the system records cancellation date/time. Cancelled entries and their cancellation details remain visible and do not affect totals or balances. Cancellation cannot be undone; create a new payment if needed.
- Postconditions: The customer profile and order history reflect the recorded payment.
- Priority: Must
- Acceptance criteria: Recording several partial payments against order 1 creates separate dated entries under order 1, does not attach them to order 2, and updates order 1's total paid and remaining balance without executing a financial transfer. A payment covering orders 1 and 2 requires one entry under each order. Cancelling opens a warning, requires a reason, records cancellation time, removes its amount from calculations, retains the entry/details visibly, and cannot be reactivated.
- Source: Interview turns 22–25
- Status: Confirmed
- Amended by DEC-482 and DEC-485: one real payment may now be recorded once for a whole customer or supplier account and applied overall (left unallocated), oldest first, or to selected records, and unallocated money may be applied to records later. Amounts applied to records remain separate entries each linked to exactly one record; see *Payments & Balances Account Statement* below.

### FR-024
- Statement: “The system shall display the payment history for a selected customer order.”
- Rationale: Users need to see how much was paid and when for each specific order.
- Actors: Owner.
- Trigger: An authorized user views an order's payment details.
- Preconditions: The order exists.
- Main behavior: List every payment entry linked to that order with its amount, date, and Active or Cancelled state.
- Alternate and exception behavior: An order with no payments displays an empty payment history and its full unpaid balance.
- Postconditions: The user can reconcile the order's total paid and remaining balance with its payment entries.
- Priority: Must
- Acceptance criteria: The sum of non-cancelled listed payment amounts equals the order's displayed amount paid; each entry shows its date, and cancelled entries remain visible but are excluded from the sum.
- Source: Interview turn 25
- Status: Confirmed

### FR-025
- Statement: “The system shall allow authorized users to add configurable measurement units.”
- Rationale: User-defined items may require units beyond tons and cubic metres.
- Actors: Owner.
- Trigger: A required measurement unit is not available.
- Preconditions: The user has permission.
- Main behavior: In Units & Conversions (named Receipt Setup before DEC-394), organize units under Active and Inactive labels. Require and save a display name and symbol for selection in applicable item and transaction records. Compare names and symbols case-insensitively and require each to be unique. Permit direct editing, safe Remove, and Reactivate actions.
- Alternate and exception behavior: A unit referenced by any record cannot be deleted and may only be deactivated. Deactivated units are hidden from new selections, remain in history, and may be reactivated. A never-used unit may be moved to recoverable Trash. Confirmed records permanently retain the unit name and symbol used at confirmation.
- Postconditions: The unit is available for applicable configuration and records.
- Priority: Must
- Acceptance criteria: The owner can add and edit a uniquely named/symbolized unit and subsequently select it. Active and Inactive groups remain organized alphabetically. Duplicate name or symbol is blocked regardless of letter case. Remove permanently deletes an unused unit; a referenced unit cannot be deleted and is instead deactivated, may be reactivated, and does not change history.
- Source: Interview turns 27–28, 46, 301, and 434
- Status: Confirmed and implemented management/lifecycle through Turn 434; physical UI acceptance pending

### FR-026
- Statement: “The system shall maintain a current fuel-stock balance.”
- Rationale: The owner needs to record and see fuel stock.
- Actors: Owner.
- Trigger: Opening/current gauge litres are entered, delivered fuel litres are entered, fuel is issued to equipment, or stock is physically corrected.
- Preconditions: Fuel is tracked in litres.
- Main behavior: Treat tank quantity as Unknown until the owner enters a physical gauge reading. Continue accepting and reporting purchases and equipment fills while quantity is unknown. After a gauge establishes the baseline, add recorded purchases, subtract equipment fills, and replace the calculated balance with a later physical gauge reading when correcting/reconciling stock. Plant consumption is excluded from movement totals.
- Alternate and exception behavior: Unmeasured plant consumption creates differences resolved by physical gauge correction. Invalid readings and movement correction details remain to be defined.
- Postconditions: The displayed tracked balance reflects recorded deliveries and machine issues but may not equal physical stock.
- Priority: Must
- Acceptance criteria: An opening gauge reading of G sets balance to G; entering L delivered litres increases it by L; recording M litres issued to equipment decreases it by M; entering a later physical reading P replaces the calculated balance with P without rewriting earlier movements.
- Source: Interview turns 32 and 39–40
- Status: Confirmed

### FR-027
- Statement: “The system shall record each equipment fuel fill with its equipment, positive litre quantity, and confirmation date/time.”
- Rationale: Machine fuel consumption must be traceable.
- Actors: Authorized operational staff; exact role remains to be confirmed.
- Trigger: A machine is filled with fuel.
- Preconditions: A saved equipment profile can be selected or quickly created and the fuel amount is known.
- Main behavior: Select or quickly create equipment; require a positive litre quantity; assign the confirmation date/time automatically; optionally record project, reference-only odometer reading, and notes; copy the effective current USD price per litre into the fill; calculate and permanently retain its consumption cost as litres multiplied by the copied price; reduce a known fuel balance by the recorded amount; and add the transaction to that equipment's fuel-consumption history. The owner may override the current price for one fill only by entering a reason.
- Alternate and exception behavior: Version one has no hour-meter field or automatic fuel-consumption-rate calculation. An optional odometer reading is retained only as reference and produces no fuel-economy calculation. Historical consumption baselines, abnormal-consumption thresholds, L/hour or L/100 km warnings, and review flags are deferred. A mistaken confirmed fill is cancelled with required reason and automatic time, remains visible, and restores its litres unless a later physical gauge baseline supersedes it. A fill exceeding calculated stock receives no warning or block; the manually entered litres are recorded and normally subtracted. Version one supports exactly one tank and one fuel type; multiple tanks/types are deferred.
- Postconditions: The equipment's fuel history contains the transaction and the fuel balance is updated; cancellation preserves the entry and applies the appropriate ledger reversal.
- Priority: Must
- Acceptance criteria: The owner can select or quickly create equipment; confirmation is blocked unless litres are positive; the saved fill shows equipment, litres, automatic confirmation time, snapshotted price and cost or an explicit Unpriced state, and any optional supplied fields; it appears in equipment/project histories even when tank quantity is Unknown. Later price changes do not change it. A differing override requires a reason. No hour-meter or derived fuel-consumption-rate field is displayed.
- Source: Interview turns 32 and 182–186
- Status: Confirmed core fields; movement exceptions pending

### FR-063
- Statement: “The system shall record each fuel delivery added to the tank.”
- Rationale: Fuel deliveries must increase recorded stock and may carry supplier and purchasing references.
- Actors: Owner.
- Trigger: Fuel is delivered into the tracked tank.
- Preconditions: The delivered litre quantity is known.
- Main behavior: Maintain one current USD fuel price per litre with effective date/time, owner identity, optional reason, and permanent newest-first price history. Require a positive purchase litre quantity, assign confirmation time automatically, increase a known recorded fuel balance, and optionally retain supplier, ticket/invoice number, price, and notes. Default new purchases and fills to the current price. A priced confirmed purchase may establish a changed price as the new current price and historical entry. Calculate purchase subtotal, VAT snapshot, final total, and supplier balance under the established supplier-order rules.
- Alternate and exception behavior: A quantity-only delivery may omit supplier and price and has no VAT or payment balance. A priced delivery supports partial payments, automatic payment status, and final cancellation of mistaken payments under the established rules. A mistaken confirmed delivery is cancelled with required reason and automatic time, remains visible, and removes its litres unless a later physical gauge baseline supersedes it. Attachments remain to be defined.
- Postconditions: The confirmed delivery appears in fuel history and its litres increase the current calculated balance; a priced delivery also appears in supplier financial history with its own balance.
- Priority: Must
- Acceptance criteria: A delivery cannot be confirmed with zero or negative litres; a valid confirmed delivery increases balance by its litres, records its automatic confirmation time, and retains any supplied optional fields. For a priced delivery, subtotal equals litres × USD price/litre, universal VAT is applied using the confirmed snapshot, and payments affect only that delivery's balance. An unpriced delivery has no VAT or balance. Cancelling a delivery retains it as Cancelled with reason/time and reverses its ledger effect except where a later gauge baseline controls the current balance.
- Source: Interview turns 181 and 187–188
- Status: Confirmed fields and financial behavior; movement exceptions pending

### FR-064
- Statement: “The system shall allow the owner to export and restore a complete application backup.”
- Rationale: The owner requires an independent copy that can be stored on personally controlled hardware.
- Actors: Owner.
- Trigger: The owner selects Complete Backup or Restore Complete Backup.
- Preconditions: The owner is authenticated, supplies and confirms an owner-chosen backup password for export, and has sufficient device or storage-provider capacity available.
- Main behavior: Export one package containing all records, settings, profiles, transaction documents, payments, logs, signatures, photos, attachments, and restoration metadata, encrypted with the separate owner-chosen backup password; allow it to be saved through Android's folder picker to Google Drive/device/USB providers or through iOS Save to Files to iCloud Drive/On My iPhone/USB/other Files providers. Opening or restoring requires that password. Validate a selected compatible package through the platform document picker, show its backup date and record counts, require explicit confirmation, require a newly entered owner-chosen password of at least 12 characters for the automatic safety backup of current data, export that safety copy through the applicable platform destination, and then replace the current dataset without merging. Platform storage/account credentials remain outside DROMEX.
- Alternate and exception behavior: A newer app version shall restore a valid backup created by an older version and automatically migrate its data. An older app version shall reject a backup created by a newer unsupported version before replacement and show a clear Update the app first instruction. Insufficient storage, interrupted export/import, invalid or corrupted file, incompatibility, and incorrect or forgotten backup password shall not partially change live data; if replacement succeeds but proves unwanted, the automatic safety export supports reversal. The package cannot be opened without its password.
- Postconditions: A successful export creates an independently retained complete backup; a successful restore reconstructs its validated application state.
- Priority: Must
- Acceptance criteria: Export a representative full dataset and transfer it off-device. On restore, verify the preview date/counts, confirmation, and current-data safety export occur before replacement; verify all restored records, settings, documents, payments, logs, signatures, photos, attachments, and relationships match the backup with no duplicates or merge. Verify a newer version migrates a valid older backup, while an older version rejects an unsupported newer backup with Update the app first guidance. Invalid, incompatible, or interrupted restore leaves current data unchanged.
- Source: Interview turns 210–213 and 275
- Status: Implemented in code through Turn 403 with password-authenticated encryption, complete SQLite/preferences/media packaging, Android document-provider and iOS Apple Files export/selection, preview, compatibility and integrity validation, separately passworded pre-restore encrypted safety export, full replacement, and failure rollback; physical Google Drive Android and signed iPhone/iCloud Files round-trip acceptance remain pending

### FR-071
- Statement: “The system shall allow the owner to establish and settle customer-receivable and supplier-payable opening balances at go-live.”
- Rationale: Outstanding pre-go-live money must carry forward without inventing incomplete operational transactions from paper records.
- Actors: Owner.
- Trigger: Initial setup identifies an unpaid customer or supplier amount from the paper records.
- Preconditions: The applicable saved customer or supplier profile exists and the positive USD amount and as-of date are known.
- Main behavior: Create a separate Opening Balance containing the profile, positive USD original amount, required as-of date, and optional note or paper-book reference. Permit multiple partial payments under the established payment validation and final-cancellation rules, and derive paid, remaining, and payment status values.
- Alternate and exception behavior: An Opening Balance has no item, quantity, VAT, load, quarry delivery, receipt, or delivery authorization. It remains separate from post-go-live transactions in histories and reports.
- Postconditions: The applicable profile and financial reports include the outstanding carried-forward amount and its payment history without implying operational detail.
- Priority: Must
- Acceptance criteria: A $5,000 customer Opening Balance can receive a valid $2,000 partial payment and display $3,000 remaining with Partially Paid status. It appears separately from new receipts and creates no quantity, VAT, or transaction document. The same behavior applies to a supplier payable.
- Source: Interview turns 278–279
- Status: Confirmed

### FR-028
- Statement: “The system shall allow a project foreman to create one daily work report for each project workday.”
- Rationale: The foreman needs to document what occurred during work.
- Actors: Project foreman.
- Trigger: The owner opens Reports, selects the needed project, and chooses Make Report for a project workday.
- Preconditions: A saved project has been selected from the Reports project list and the owner is identifiable.
- Main behavior: Provide a separate Projects management area on Home for creation and Active/Completed lifecycle management. From Reports, show an explicit searchable project selector and Open Project Reports action plus Active and Completed project lists. Opening a project displays its report area and existing report history with Make Report; that action creates the report already associated with the chosen project. Require work date and short description of work performed. Present sections for work description, workers, drivers, truck plates, machines, materials, notes, problems/delays/incidents, weather/site conditions, working time, and next work planned. Working time may contain start time, end time, and break duration; when supplied, calculate net working time as end minus start minus break. For workers, drivers, truck plates, and machines, provide both a searchable saved-value dropdown and a manual comma/new-line text field; both methods may be combined in one report and duplicate values are ignored. Saved driver/truck profiles appear in their applicable dropdowns, and previously entered values remain reusable. Allow material entries containing item, quantity, unit, and used/transported classification; allow up to 20 optional photos from the phone camera or device library, automatically compressed at readable quality, that remain available offline and synchronize with the report; generate a shareable and printable PDF containing every section and all attached photos; and provide an Excel export with structured data in normal worksheets and embedded reduced-size photos in a separate Photos worksheet. The PDF shall provide colored summary squares for net working time, linked-load count, active-waste count, and photo count; colored information panels; neat section tables; and a two-column photo gallery, with deliveries/waste/notes/evidence beginning on a deliberate second page and long content continuing naturally.
- Alternate and exception behavior: Workers, drivers, trucks, machines, materials, notes, problems/delays/incidents, weather/site conditions, working time, next work planned, and photos may remain empty. An empty working-time section produces no duration; when entered, end cannot precede start and break cannot exceed the start/end interval. The report remains editable after saving and does not require approval or locking. It retains creation and latest-update date/time only, with no detailed edit history or prior versions. Today and past work dates are allowed; future dates are rejected. If the selected project/date already has a report, open it for editing instead of creating a duplicate. Completed projects expose history/export but no Make Report action until reactivated.
- Postconditions: The editable report is retained in project history.
- Priority: Must
- Acceptance criteria: Reports shows saved projects; selecting one opens that project's report history and Make Report action; the new report is pre-associated with that project. It cannot be saved without a non-future work date and non-empty work description. Every report displays all confirmed sections and may be saved when every optional section is empty. Each workers/drivers/truck-plates/machines field accepts dropdown selection, manual text, or both; adding the same value twice with different capitalization does not duplicate it. A time interval 07:00–17:00 with a 01:00 break yields 09:00 net; an end before start or break over 10 hours is rejected. Any supplied material entry identifies item, quantity, unit, and used/transported classification. Optional camera/library photos remain accessible with the report offline and after synchronization. Its generated PDF is printable/shareable, contains every section and all attached photos, and renders its colored summary squares, panels, tables, second-page operational detail, and photo gallery without clipping or overlap. Its Excel export contains structured worksheets and a separate Photos worksheet with embedded reduced-size copies of all attachments. A second creation attempt for the same project/date opens the existing report rather than saving a duplicate.
- Source: Interview turns 32–38 and 194–202
- Status: Confirmed

### FR-029
- Statement: “The system shall allow an authorized user to manually correct the recorded fuel balance after checking the physical tank.”
- Rationale: Plant fuel consumption is not measurable through the system, so calculated stock can differ from actual stock.
- Actors: Owner.
- Trigger: A physical tank check shows a different amount from the recorded balance.
- Preconditions: The actual tank quantity in litres is known.
- Main behavior: Require a non-negative actual gauge-litre reading and a reason; automatically retain the previous calculated balance, signed difference added or removed, and correction date/time; optionally retain notes; and replace the current calculated fuel balance with the entered actual litre amount as the new baseline.
- Alternate and exception behavior: Zero is valid and negative litres are rejected. A mistaken correction is cancelled with required reason and automatic time and remains visible. If it is the latest valid baseline, restore its stored previous balance and apply subsequent active movements; if a newer valid correction exists, it continues to govern current balance.
- Postconditions: The recorded balance equals the entered physical-tank amount, subsequent movements use it as the current baseline, and earlier fuel movements remain unchanged.
- Priority: Must
- Acceptance criteria: Confirmation requires actual litres of zero or more and a reason; it stores the previous balance, signed difference, automatic date/time, and optional notes; the current balance becomes the entered actual reading without altering prior delivery or equipment-fill records. Cancellation retains the correction with reason/time and produces the baseline-aware recalculation described above.
- Source: Interview turns 40–41 and 189
- Status: Confirmed

### FR-030
- Statement: “The system shall provide a prominent ‘Make Receipt’ action on the home screen.”
- Rationale: Creating a receipt is the owner's highest-priority home-screen task.
- Actors: Owner.
- Trigger: An authorized user selects “Make Receipt.”
- Preconditions: The user has receipt permission.
- Main behavior: Open the receipt-creation workflow.
- Alternate and exception behavior: Unsaved work and missing prerequisite settings remain to be defined.
- Postconditions: The user can begin entering the receipt/load information.
- Priority: Must
- Acceptance criteria: An authorized user can begin receipt creation directly from the home screen with one selection of the visible action.
- Source: Interview turn 44
- Status: Confirmed

### FR-031
- Statement: “The system shall provide selectable home-dashboard summaries.”
- Rationale: Users want access to all relevant summaries but control over what is visible.
- Actors: Owner.
- Trigger: A user opens or configures the home dashboard.
- Preconditions: Summary data and dashboard access are available.
- Main behavior: Keep Make Receipt prominent, then provide one shared Today, last 7 days, last 30 days, or custom inclusive date range across a horizontally swipeable Production Overview and Financial Overview, with Production first, labelled tab controls, and position indicators. Production includes period loads/net tonnes, active projects, current fuel balance with period fuel use, period quarry volume, unpriced receipts, missing active-project/day reports, and active-project activity. Financial includes period sales, active received customer payments, remaining customer receivables, supplier payables, attention count, and largest grouped balances. Allow each known summary to be shown or hidden, allow the complete Plant Overview to collapse into one compact restore row, remember that whole-overview choice across navigation and restart, and make applicable widgets open their corresponding detail with the selected date range carried forward. Count a missing daily report only when an active project has at least one confirmed load for a date in scope and no report for the same project/date; remove it when the report is created.
- Alternate and exception behavior: Empty periods show zero totals and purposeful empty states. Current fuel balance always shows the latest active ledger balance; only fuel used follows the selected period. The owner can restore any hidden summary through Customize and can restore the hidden complete overview through its compact Show control.
- Postconditions: The dashboard displays the selected summaries.
- Priority: Must
- Acceptance criteria: Each known summary can be shown or hidden while Make Receipt remains prominent; Hide collapses the entire Plant Overview into one compact row, Show restores it, and the choice survives leaving Home and restarting the app without briefly expanding the hidden dashboard. Selecting a visible widget opens the correct detailed report and reproduces the widget's active filter scope. A confirmed load for active Project A today with no report adds one missing-report warning; creating that report removes it; an active Project B with no load adds none.
- Source: Interview turns 44–45, 236, 241–243, and 381
- Status: Confirmed; shared-period swipe design implemented in Slice 11

### FR-032
- Statement: “The system shall support a Draft → Review → Confirm → Print receipt workflow independent of printer availability.”
- Rationale: A printer may be disconnected or printing may fail, but the business record must not be lost.
- Actors: Owner.
- Trigger: The owner creates a draft, reviews it, and selects Confirm.
- Preconditions: Required receipt data is valid.
- Main behavior: Save receipt data as a draft and present entry as four clearly identified stages: Customer and Destination, Load Information, Conversion and Price, then Final Review. Use distinct muted orange/cream, navy/blue, and warm-clay section treatments, followed by the document preview and explicit confirmation before printing is enabled. Staged entrance, conditional-field layout, and calculated-value response motion shall remain brief and shall not delay entry.
- Alternate and exception behavior: Printer unavailable or print failure leaves the receipt saved and available on the current screen for another print attempt.
- Postconditions: The confirmed receipt is non-deletable and printable; persistence does not depend on print success.
- Priority: Must
- Acceptance criteria: A draft cannot print; after review and explicit Confirm, the receipt can print and cannot be deleted; unavailable printer does not prevent confirmation. The entry screen visibly distinguishes all four stages, preserves autosave and validation, and its animations complete without blocking field interaction or record access.
- Source: Interview turns 53, 76–77, and 370
- Status: Confirmed; Android Bluetooth Classic ESC/POS pairing, selection, test printing, confirmed Receipt printing, history printing, Delivery Authorization signature raster printing, and Quick Text printing are implemented in code. Physical printer acceptance and the COPY/reprint-log portion of FR-033 remain pending.

### FR-033
- Statement: “The system shall allow a receipt to be printed repeatedly without a fixed copy limit, both while open and after reopening it from history.”
- Rationale: The owner may need multiple physical copies.
- Actors: Owner.
- Trigger: The owner selects print while viewing a newly created or historically reopened receipt.
- Preconditions: A compatible printer is available.
- Main behavior: Send another copy to the selected printer without changing the original transaction identity or confirmation date/time. Mark the output as a copy, print the current copy date/time, and create a lightweight reprint-event log entry containing document identity, reprint date/time, and device.
- Alternate and exception behavior: Print failure does not change the saved receipt. Show Retry and Reconnect printer. Until the app reports one successful original print, retry attempts remain original outputs; only successful later attempts use COPY behavior and create reprint-log entries.
- Postconditions: Another physical copy is produced when printing succeeds, visibly distinguishable from the original output, and its event is retained in the reprint log without duplicating document contents.
- Priority: Must
- Acceptance criteria: The owner can print multiple copies, leave the receipt screen, reopen the saved receipt from history, and print it again. A failed original followed by Retry remains unmarked until the first app-reported successful print. Each successful later reprint retains the original confirmation date/time, is marked as a copy, shows its reprint date/time, and creates a log entry identifying the document, time, and device. Failed attempts create no reprint entry, copy number, or duplicate document record.
- Source: Interview turns 53–54 and 204
- Status: Confirmed

### FR-034
- Statement: “The system shall support core application workflows without an internet connection.”
- Rationale: The owner works where internet may be unavailable.
- Actors: Owner.
- Trigger: The device has no internet connection.
- Preconditions: The app is installed and accessible.
- Main behavior: Allow creation/editing of in-scope records, receipt creation/saving, Bluetooth printing, daily-report creation/editing, capture/reopening of attachments, and PDF/Excel report generation/local saving using local data.
- Alternate and exception behavior: Functions requiring unavailable remote data, synchronization, and storage exhaustion remain to be defined.
- Postconditions: Offline changes are retained locally without data loss.
- Priority: Must
- Acceptance criteria: With network disabled, the owner can create and reopen a receipt, print over Bluetooth, create/edit a daily report, generate and save representative PDF/Excel reports, and retain changes after restarting the app.
- Source: Interview turns 56 and 232
- Status: Confirmed and implemented for local workflows; automatic synchronization is implemented in code and pending production Firebase/two-device acceptance

### FR-035
- Statement: “The system shall automatically synchronize locally retained offline changes when internet connectivity returns.”
- Rationale: The owner needs offline continuity and the same data on another phone.
- Actors: System; owner.
- Trigger: Connectivity becomes available while unsynchronized changes exist.
- Preconditions: The device can authenticate to the synchronization service.
- Main behavior: Persist every change first in the on-device database and pending queue. When connected, authenticate through Firebase Authentication; synchronize structured records, settings, profiles, payments, logs, and restoration metadata to Cloud Firestore; synchronize photos, signatures, and attachments to Cloud Storage; and make the complete cloud state downloadable into the local database of another signed-in owner device. Production Firebase/Google Cloud resources shall reside in a project owned and controlled by the business.
- Alternate and exception behavior: On failure, retain local changes, show the pending-change count and last-synchronized time, and retry automatically. Warn before sign-out, restore, or other destructive actions while changes remain pending. If the same record changed on two offline devices, keep the newest edit; the owner may then manually correct the result. Data held only on a permanently lost or destroyed offline phone and never synchronized is unrecoverable.
- Postconditions: The complete successfully synchronized dataset is durable in cloud storage and available on other signed-in owner devices.
- Priority: Must
- Acceptance criteria: Create records with settings, documents, payments, logs, signatures, photos, and attachments offline and verify they appear in the pending count. Attempt a destructive action and verify a pending-data warning. Restore connectivity and verify automatic retry, cleared pending state, updated last-sync time, and complete appearance on another signed-in device. Create conflicting edits on two devices, verify the newest edit is retained, then manually correct and synchronize the result. Recovery documentation explicitly states that never-synchronized data on a permanently lost device cannot be restored.
- Source: Interview turns 57, 67, 214, and 284–288
- Status: Confirmed and implemented in code through the version-19 outbox worker, Firestore/Storage REST transport, retry/conflict handling, and Account & Cloud UI; production provisioning and two-device acceptance pending

### FR-036
- Statement: “The system shall restore all synchronized owner data after the owner installs the app and signs in on a replacement device.”
- Rationale: The owner must recover from a lost, damaged, or replaced phone.
- Actors: Owner.
- Trigger: The owner signs in on a newly installed or replacement device.
- Preconditions: Authentication succeeds and synchronized data exists.
- Main behavior: Download and reconstruct the owner's synchronized records and settings.
- Alternate and exception behavior: No connectivity, failed authentication, incomplete restore, storage limits, and point-in-time recovery remain to be defined.
- Postconditions: The replacement device contains the synchronized data.
- Priority: Must
- Acceptance criteria: Synchronize a known dataset from device A, install on device B, sign in, and verify that all synchronized records and settings are restored.
- Source: Interview turn 58
- Status: Implemented for current synchronized Firestore rows and Cloud Storage media; replacement-device physical acceptance and the separate 30-day snapshot recovery slice remain pending

### FR-037
- Statement: “The system shall authenticate the owner using an email address and password.”
- Rationale: Synchronized business data and replacement-device recovery require owner authentication.
- Actors: Owner.
- Trigger: The owner signs in on a device.
- Preconditions: An owner account exists.
- Main behavior: Verify the supplied email address and password and grant access on success.
- Alternate and exception behavior: Invalid credentials are rejected. Forgotten password uses a secure email reset link. After successful initial sign-in, the session remains available offline without an account-password prompt on each app opening. Lockout and remote revocation remain to be defined.
- Postconditions: The authenticated owner can access application data and synchronization.
- Priority: Must
- Acceptance criteria: Valid credentials grant access; invalid credentials do not; requesting password recovery sends a secure reset link to the owner account email.
- Source: Interview turns 59–61
- Status: Implemented with encrypted native session storage, 12-character client enforcement, Firebase rate limiting, verified-email sync gating, and persistent offline access; production authentication configuration pending

### FR-038
- Statement: “The system shall allow the owner to reset a forgotten password through a secure link sent to the registered email address.”
- Rationale: The sole user needs self-service account recovery.
- Actors: Owner.
- Trigger: The owner requests password recovery.
- Preconditions: The submitted email corresponds to the owner account.
- Main behavior: Send a time-limited reset link and allow a new password to be set.
- Alternate and exception behavior: Unknown email, expired/used link, delivery failure, and repeated requests require secure handling.
- Postconditions: A successful reset invalidates the prior password, signs out all other device sessions, and permits sign-in with the new password.
- Priority: Must
- Acceptance criteria: The registered email receives a usable reset link; an expired or used link cannot reset the password; after successful reset, previously signed-in devices require the new credentials once they receive the revocation.
- Source: Interview turns 60 and 64
- Status: Implemented through Firebase password-reset email with a local request cooldown; Firebase automatically revokes existing refresh tokens after password reset, while an offline device receives revocation only after reconnecting

### FR-039
- Statement: “The system shall export reports in PDF and Excel formats.”
- Rationale: The owner needs fixed-layout documents and structured data for further analysis.
- Actors: Owner.
- Trigger: The owner selects an export format while viewing a report.
- Preconditions: The report and its data have been generated.
- Main behavior: Within the Reports screen, present Active Projects, Completed Projects, and Business Reports. Active projects open history and Make Report; completed projects open history/export only until reactivated. Business Reports provides five groups—Loads and Sales, Customer Balances and Payments, Quarry Purchases and Supplier Balances, Fuel Movements and Current Balance, and Projects and Daily Work Reports. Allow applicable filtering by date range, category/item, customer/project, and payment status, then produce a PDF or Excel file representing the filtered report. Also provide one offline Export Analysis Workbook action spanning every confirmed analysis domain, with structured raw-data sheets, a Data Dictionary, summaries, and standard charts. Every export shows company header/report title, generation date/time, all active filters, and totals for each numeric section. PDF repeats column headings and shows page numbers; Excel freezes header rows and provides filterable columns. Output uses the selected English-LTR or Arabic-RTL layout.
- Alternate and exception behavior: Generate and locally save files from on-device data while offline. Internet is needed only for synchronization or an online share destination. For large exports, show records generated and provide Cancel. Cancellation, failure, or application closure removes incomplete output and creates no partial file; the owner may restart later. Empty results, sharing, and report printing remain to be defined.
- Postconditions: The generated file is available locally on the phone regardless of internet connectivity.
- Priority: Must
- Acceptance criteria: With network disabled, each of the five groups can be viewed and locally exported in PDF and Excel from on-device data. Applying supported filters changes the displayed/exported dataset consistently; PDF and Excel contain the same records/totals within the selected scope and all shared presentation elements. Multi-page PDF headings repeat with correct page numbers; Excel opens with frozen header rows and per-column filters; both languages use the correct direction. Cancelling or closing a large export after progress begins leaves no incomplete file, and restarting can complete normally.
- Source: Interview turns 65–66, 225–233, and 291
- Status: Confirmed content, presentation, offline generation, Analysis Workbook, and large-export interruption behavior

### FR-072
- Statement: “The system shall export one analysis-ready Excel workbook covering the complete confirmed reporting dataset.”
- Rationale: The owner needs a portable dataset suitable for independent spreadsheet work, charting, and optional AI-assisted analysis.
- Actors: Owner.
- Trigger: The owner selects Export Analysis Workbook and chooses applicable filters.
- Preconditions: The relevant records are stored locally on the phone.
- Main behavior: Generate offline one workbook with separate raw-data sheets for loads/sales, customers/opening balances, payments, quarry purchases, supplier payments, fuel movements/equipment totals, projects/daily reports, and materials; include a Data Dictionary, summary sheets, and standard charts. Raw sheets use stable record identifiers, explicit dates and units, separate numeric columns, frozen/filterable headers, and no decorative merged cells.
- Alternate and exception behavior: Large-workbook progress, cancellation, failure, and cleanup follow the common export rules. AI tools may generate additional interpretations or charts after the owner shares the workbook, but those outputs are advisory and do not modify application records.
- Postconditions: A complete, internally reconcilable workbook is locally available for spreadsheet or AI-assisted analysis.
- Priority: Must
- Acceptance criteria: With internet disabled, export representative data and verify every confirmed domain has the expected raw sheet, identifiers, dates, units, numeric columns, Data Dictionary entries, summaries, and standard charts. Workbook totals reconcile with DROMEX reports. Uploading or editing the workbook cannot change application data.
- Source: Interview turn 291
- Status: Confirmed

### FR-065
- Statement: “The system shall provide a Loads and Sales report combining operational and financial load information.”
- Rationale: The owner needs one filtered view for load review, sales totals, payment follow-up, and signature follow-up.
- Actors: Owner.
- Trigger: The owner opens or exports Loads and Sales.
- Preconditions: Zero or more load records exist.
- Main behavior: List transaction number/date-time, customer/project, item, driver/plate, net weight, billed quantity/unit, unit price, subtotal, VAT, final total, paid amount, remaining or overpaid amount, payment status, and Signed/Unsigned status for each matching load.
- Alternate and exception behavior: Unpriced and No Payment Due loads use their established financial statuses; optional project and overpaid values display only when applicable. Empty result and export failures follow common report behavior.
- Postconditions: The viewed and exported report represents the active filter scope.
- Priority: Must
- Acceptance criteria: For the same active filters, screen, PDF, and Excel contain the same matching loads and all listed columns, with correct separate quantity units and derived financial/signature states.
- Source: Interview turns 225–226
- Status: Confirmed columns; layout pending

### FR-066
- Statement: “The system shall provide Customer Summary and Payment Details reports.”
- Rationale: The owner needs both customer-level balance follow-up and transaction-level payment reconciliation.
- Actors: Owner.
- Trigger: The owner opens or exports Customer Balances and Payments.
- Preconditions: Zero or more customer/order/payment records exist.
- Main behavior: Customer Summary lists customer name, total billed, total paid, remaining or overpaid balance, unpaid-order count, and latest payment date. Payment Details lists payment date, amount, linked transaction number, order total, balance after payment, and Cancelled status/reason when applicable. Excel uses separate Summary and Payment Details worksheets.
- Alternate and exception behavior: Customers with Unpriced or No Payment Due orders follow established inclusion rules; customers with no payments show no latest-payment date; cancelled payments remain visible but excluded from paid totals. Empty results follow common report behavior.
- Postconditions: Both views and their exports reflect the active filter scope and established balance rules.
- Priority: Must
- Acceptance criteria: Summary totals reconcile with active non-cancelled linked payments and eligible order totals; the detail sheet traces each included payment to exactly one transaction and shows cancellation data without counting cancelled amounts.
- Source: Interview turns 225 and 227
- Status: Confirmed

### FR-067
- Statement: “The system shall provide Supplier Summary, Quarry Purchase Details, and Supplier Payment Details reports.”
- Rationale: The owner needs supplier-level quantity/financial totals and traceable purchase/payment events.
- Actors: Owner.
- Trigger: The owner opens or exports Quarry Purchases and Supplier Balances.
- Preconditions: Zero or more supplier, quarry-purchase, or supplier-payment records exist.
- Main behavior: Supplier Summary lists supplier, total quantity separately by item, total billed, total paid, remaining or overpaid balance, latest delivery, and latest payment. Purchase Details lists date, supplier, ticket/invoice number, item, whole m³ quantity, driver, plate, price per m³, subtotal, VAT, final total, paid, remaining, status, and photo count. Payment Details lists payment date, amount, linked purchase, balance after payment, and cancellation details. Excel uses three corresponding worksheets.
- Alternate and exception behavior: Quantity-only purchases contribute to quantity totals but not financial balances; cancelled payments remain visible but excluded from paid totals; missing optional ticket, price, or photos appears blank under established rules.
- Postconditions: All three views and exports reflect active filters and reconcile under supplier-purchase payment rules.
- Priority: Must
- Acceptance criteria: Supplier item quantities equal included purchase quantities without combining different items; financial totals exclude unpriced purchases and cancelled payments; each payment traces to exactly one purchase; PDF/Excel contain the confirmed sections and columns.
- Source: Interview turns 225 and 228
- Status: Confirmed

### FR-068
- Statement: “The system shall provide Fuel Balance Summary, Movement Details, and Equipment Totals reports.”
- Rationale: The owner needs current stock visibility, an auditable movement ledger, and simple per-equipment litre totals.
- Actors: Owner.
- Trigger: The owner opens or exports Fuel Movements and Current Balance.
- Preconditions: The one version-one fuel tank/type has zero or more baselines or movements.
- Main behavior: Fuel Dashboard separates Today and current-calendar-month purchased litres/purchase spend from filled litres/consumption cost, shows known balance or Unknown, latest measurable variance, unpriced fill litres, fuel by project, and top-consuming equipment. Balance Summary shows the corresponding ledger facts. Movement Details shows price snapshots, fill consumption cost, any override reason, and established movement fields. Project Cost Totals and Machine Cost Totals show total/priced/unpriced litres, fill count, consumption cost, and average cost per priced litre for the selected inclusive period. Excel provides separate Movement Details, Project Cost Totals, Machine Cost Totals, and supplier Payment Details worksheets.
- Alternate and exception behavior: Quantity-only deliveries omit financial columns; cancelled movements remain visible and ledger balances follow the baseline-aware cancellation rules; equipment with no period fills may be omitted. No hour-meter or consumption-rate value is calculated.
- Postconditions: The report reflects the active filters and reconciles with the current baseline-governed fuel ledger.
- Priority: Must
- Acceptance criteria: Current balance is Unknown before a gauge and reconciles after one; cancelled movements are excluded from current totals; purchase spend and consumption cost remain separate; project/machine totals equal included active fills; unpriced litres are displayed separately rather than counted as zero-cost litres; Today, current month, and custom Excel date filters reconcile; no hour-meter calculation is present.
- Source: Interview turns 225 and 229
- Status: Confirmed

### FR-069
- Statement: “The system shall provide Project Summary, Daily Report Index, and Materials Summary reports.”
- Rationale: The owner needs project oversight, quick daily-report discovery, and structured material totals.
- Actors: Owner.
- Trigger: The owner opens or exports Projects and Daily Work Reports.
- Preconditions: Zero or more projects, loads, or daily reports exist.
- Main behavior: Project Summary lists project, customer, location, status, start/end dates, load quantities separately by item/unit, daily-report count, and latest work date. Daily Report Index lists work date, description, workers, drivers, trucks, machines, problems/delays/incidents, photo count, created date, last-updated date, and a link to the full report. Materials Summary lists project, item, unit, total used, and total transported. Excel uses three corresponding worksheets; each full daily report retains its detailed PDF and Excel exports.
- Alternate and exception behavior: Optional dates, presence entries, issues, and photos display blank or zero as appropriate. Different item/unit quantities are never combined. Links unavailable outside the app shall still preserve a report identifier sufficient to locate the record.
- Postconditions: The reports reflect active filters and link summary/index entries to their full project or daily records.
- Priority: Must
- Acceptance criteria: Project quantities remain separate by item/unit; report counts and latest dates reconcile with included daily reports; used and transported totals reconcile with material entries; the index opens the correct full report; PDF/Excel contain the three confirmed sections.
- Source: Interview turns 225 and 230
- Status: Confirmed

### FR-073
- Statement: “The system shall automatically show confirmed project-day loads in a read-only section of the matching project daily report.”
- Rationale: The owner needs the daily report to reconcile with plant load records without duplicate editable entry.
- Actors: Owner.
- Trigger: The owner opens, prints, or exports a project daily report.
- Preconditions: The report has a saved project and work date; zero or more confirmed loads may match both values.
- Main behavior: Display read-only project/day operational links. Loads Delivered That Day contains matching confirmed plant loads and active quarry/supplier purchases in separate subsections. Fuel Used That Day contains every matching active equipment fill with time, equipment, litres, immutable price snapshot or Unpriced state, consumption cost, optional odometer reference, and notes. Show total litres, costed total, and unpriced litres separately in the app, PDF, and Excel.
- Alternate and exception behavior: When no confirmed load matches, show an empty section. Manual presence and used/transported-material entries remain separate. A permitted correction made to a confirmed load in Load History automatically changes the linked read-only presentation; the daily report does not edit or copy the load record.
- Postconditions: The daily report presents its current matching confirmed loads without duplicate load ownership.
- Priority: Must
- Acceptance criteria: Confirm a project load or fuel fill and verify it appears only in the matching project/date daily report. A cancelled fuel fill is excluded. Fill price and cost reconcile with the original fuel transaction, and unpriced fills remain visible without being counted as zero cost. Corrections made in the source workflow appear in later app views and exports without changing manual report content.
- Source: Interview turn 292
- Status: Confirmed

### FR-040
- Statement: “The system shall filter reports using the applicable date range, category/item, customer/project, and paid/unpaid criteria selected by the owner.”
- Rationale: The owner needs to isolate relevant operational and financial records.
- Actors: Owner.
- Trigger: The owner changes report filters.
- Preconditions: The report supports the selected filter dimension.
- Main behavior: Recalculate the report by selecting parent business records that match all applicable criteria, then include the complete linked detail history required to reconcile those records. For a selected load, quarry purchase, fuel delivery, or opening balance, include every linked active or cancelled payment even when its payment-event date falls outside the parent-record date range.
- Alternate and exception behavior: Empty results and filter combinations not applicable to a report shall be handled clearly. A linked detail belonging only to an excluded parent record is excluded.
- Postconditions: The displayed report and subsequent exports use the active filter scope.
- Priority: Must
- Acceptance criteria: Parent records outside any selected criterion are excluded, and clearing filters restores the unfiltered report. A parent record inside an inclusive transaction-date range retains all its linked payment events, including payments entered later and cancelled payments; unrelated payments remain excluded.
- Source: Interview turns 66 and 375
- Status: Confirmed

### FR-041
- Statement: “The system shall allow the owner to directly correct a saved or issued receipt.”
- Rationale: Receipt data may need correction after issuance without a cancel-and-replace workflow.
- Actors: Owner.
- Trigger: The owner identifies incorrect receipt information.
- Preconditions: The receipt exists and is accessible.
- Main behavior: Allow permitted receipt fields to be edited and save the corrected receipt under the same receipt identity. The correction browser shall group matching loads under either Project or Customer and allow combinable Project, Customer, From date, To date, and free-text filters; free text matches transaction number, item, driver, or truck plate, and loads without a project appear under `No project`.
- Alternate and exception behavior: Prior receipt values are overwritten and no receipt-change history is retained. Existing payment records are never rewritten by a receipt correction. If recalculation makes recorded payments exceed the corrected total, display the difference as an overpaid amount; the system does not process a refund.
- Postconditions: Receipt history and reprints show corrected values; net/converted quantity, total price, remaining balance or overpaid amount, and customer summary are recalculated.
- Priority: Must
- Acceptance criteria: Correcting weight or price updates the receipt, recalculates all dependent values and customer totals, and causes later prints to show corrected values only. If a fully paid $1,000 order is corrected to $800, the original $1,000 payment remains and the app displays an overpaid amount of $200. Project/Customer grouping and combined date/search filters reduce the visible selection set correctly, and Clear filters restores all loads.
- Source: Interview turns 70–72, 91–92, and 320
- Status: Confirmed, including correction-created overpayments

### FR-042
- Statement: “The system shall move eligible deleted records to a recoverable trash area rather than permanently deleting them immediately.”
- Rationale: The owner needs to recover records deleted by mistake.
- Actors: Owner.
- Trigger: The owner deletes a record that is permitted to be deleted.
- Preconditions: The record exists and is not already in trash.
- Main behavior: Mark the eligible record deleted, remove it from normal views/totals as applicable, and make it available in trash.
- Alternate and exception behavior: Only intentionally deleted business-record drafts are eligible for trash. Confirmed business records cannot be deleted, and configuration options use deactivation rather than deletion. Trash records remain until the owner manually permanently deletes them.
- Postconditions: The record is recoverable from trash and excluded from active workflows.
- Priority: Must
- Acceptance criteria: An intentionally deleted business-record draft moves to trash and can be restored. It remains restorable beyond 30 days and disappears permanently only after the owner manually deletes it from trash. Confirmed business-record deletion is rejected, and configuration options cannot enter trash.
- Additional source: Interview turn 94
- Source: Interview turns 75–76 and 79
- Status: Confirmed

### FR-043
- Statement: “The system shall prevent deletion of a confirmed receipt.”
- Rationale: Completed business records must remain available in history.
- Actors: Owner.
- Trigger: The owner attempts to delete a confirmed receipt.
- Preconditions: The receipt has confirmed status.
- Main behavior: Reject deletion and retain the receipt.
- Alternate and exception behavior: Direct correction remains allowed; drafts may be edited or deleted before confirmation.
- Postconditions: The confirmed receipt remains available in history.
- Priority: Must
- Acceptance criteria: A confirmed receipt has no successful deletion path and remains retrievable after a deletion attempt.
- Source: Interview turn 76
- Status: Confirmed

### FR-044
- Statement: “The system shall require explicit owner confirmation after review before enabling receipt printing.”
- Rationale: The owner needs to verify data before producing a non-deletable printable receipt.
- Actors: Owner.
- Trigger: The owner selects Confirm from the receipt review.
- Preconditions: The receipt is a draft and meets confirmation validation rules.
- Main behavior: Change status to Confirmed and enable print actions.
- Alternate and exception behavior: Invalid/missing data blocks confirmation. Confirmation cannot be undone: a confirmed receipt never returns to Draft or Trash. Permitted corrections keep it confirmed and retain the same transaction identity.
- Postconditions: The receipt is confirmed, printable, and non-deletable.
- Priority: Must
- Acceptance criteria: Print is unavailable for a draft and becomes available only after explicit confirmation.
- Source: Interview turns 77 and 272–273
- Status: Confirmed, including irreversible confirmation; remaining validation rules pending

### FR-046
- Statement: “The system shall require every business record to be explicitly confirmed before it becomes final.”
- Rationale: The owner requires review and confirmation across all tracked information.
- Actors: Owner.
- Trigger: The owner finishes entering and reviewing a record.
- Preconditions: The record is a draft and all required fields and validation rules pass.
- Main behavior: Provide an explicit confirmation action that changes the record from draft to final/confirmed.
- Alternate and exception behavior: If required data is missing or invalid, block confirmation and highlight what must be fixed. Confirmation is irreversible: confirmed records never return to Draft or Trash, permanently retain their identity and confirmed state, and may be corrected only through their permitted correction behavior. Payments and fuel movements use their established cancellation rules to reverse effects. Settings save directly.
- Postconditions: The business record is confirmed, non-deletable, correctable, and included in final histories, totals, and reports.
- Priority: Must
- Acceptance criteria: A draft missing a required field cannot be confirmed and identifies that field; after required data is corrected, confirmation succeeds. A confirmed record cannot be returned to Draft or Trash and retains its identity after correction. Confirmed records are non-deletable/correctable; settings save without confirmation.
- Source: Interview turns 81–85 and 272–273
- Status: Confirmed lifecycle, including irreversible confirmation; record-specific rules pending

### FR-048
- Statement: “The system shall clearly identify every missing or invalid field that prevents business-record confirmation.”
- Rationale: The owner must be able to correct a draft efficiently.
- Actors: Owner.
- Trigger: The owner attempts to review or confirm an invalid draft.
- Preconditions: One or more required fields or validation rules fail.
- Main behavior: Block confirmation and show clear field-level messages for each issue.
- Alternate and exception behavior: Multiple simultaneous errors shall all remain discoverable.
- Postconditions: The record remains draft until the issues are corrected.
- Priority: Must
- Acceptance criteria: A load missing saved customer, item, driver name, plate, valid empty/full weights, selected conversion, or its applicable project/destination context cannot confirm, and each missing value is visibly identified. An own-company load requires a saved project; an outside-customer load requires a saved project or destination address. Negative empty or full weights and negative prices are rejected. A full weight less than or equal to the empty weight blocks confirmation and visibly identifies the invalid weight relationship. Requested quantity, price, signature, and notes are optional; blank, intentional $0.00, and positive prices remain valid.
- Source: Interview turns 85–86, 126, 144, and 274
- Status: Confirmed for load required fields, weight validation, optional fields, and price sign; other record-type validations pending

### FR-049
- Statement: “The system shall validate each recorded order payment against the order's current remaining balance.”
- Rationale: Payment tracking must not produce an invalid negative balance or require a customer-credit model.
- Actors: Owner.
- Trigger: The owner enters or confirms a payment linked to an order.
- Preconditions: The linked order has a calculated remaining balance.
- Main behavior: Accept a payment only when its amount is greater than zero and no greater than the current remaining balance.
- Alternate and exception behavior: Block zero, negative, and excessive payment amounts and identify the valid remaining balance.
- Postconditions: The order's remaining balance stays between zero and its total price.
- Priority: Must
- Acceptance criteria: For an order with a remaining balance of $1,000, payments of $0, a negative amount, or more than $1,000 are rejected; a positive payment up to $1,000 is accepted.
- Source: Interview turns 88–90
- Status: Confirmed; correction-created overpayments are handled by FR-041 and BR-024

### FR-050
- Statement: “The system shall automatically save business-record drafts during data entry.”
- Rationale: In-progress work must not be lost when the app closes, the phone loses power, or the workflow is interrupted.
- Actors: Owner.
- Trigger: The owner creates or changes data in a business-record draft.
- Preconditions: A draft business record is open.
- Main behavior: Persist draft changes automatically without requiring an explicit save action.
- Alternate and exception behavior: If synchronization is unavailable, retain the autosaved draft locally and synchronize it later under the existing offline rules.
- Postconditions: Reopening the app or draft restores the latest successfully autosaved data.
- Priority: Must
- Acceptance criteria: Enter data in a draft, close the app without confirming, reopen it, and verify that the latest autosaved draft data is restored.
- Source: Interview turn 93
- Status: Confirmed; exact autosave timing pending

### FR-051
- Statement: “The system shall require explicit confirmation before permanently deleting a record from trash.”
- Rationale: Permanent deletion is irreversible and requires protection from accidental activation.
- Actors: Owner.
- Trigger: The owner chooses to permanently delete a trash record.
- Preconditions: The record is eligible for permanent deletion and is currently in trash.
- Main behavior: Display a clear irreversible-deletion warning and require a separate confirmation action.
- Alternate and exception behavior: Cancelling the warning leaves the record unchanged and recoverable in trash.
- Postconditions: Only a confirmed permanent-deletion action removes the record irreversibly.
- Priority: Must
- Acceptance criteria: Selecting permanent deletion opens a warning; cancelling preserves the record; confirming removes it from trash and prevents restoration through the app.
- Source: Interview turn 95
- Status: Confirmed

### FR-052
- Statement: “The system shall allow configuration options to be deactivated without changing historical records.”
- Rationale: Obsolete categories, items, units, or conversions should not clutter new-entry choices, while historical documents must remain accurate.
- Actors: Owner.
- Trigger: The owner deactivates or reactivates a configuration option.
- Preconditions: The configuration option exists.
- Main behavior: Hide a deactivated option from new-record selections while retaining it for historical display; allow later reactivation.
- Alternate and exception behavior: Deactivation must not recalculate, relabel, or otherwise change an existing receipt or record. Every confirmed receipt retains its own permanent copy of the conversion values used.
- Postconditions: New workflows show only active options, and historical records remain unchanged.
- Priority: Must
- Acceptance criteria: After deactivating a conversion used by old receipts, it cannot be selected on a new receipt, remains correctly displayed on old receipts, and becomes selectable again if reactivated.
- Source: Interview turns 98–99
- Status: Confirmed, including historical conversion fields

### FR-047
- Statement: “The system shall save configuration settings without a Draft → Review → Confirm lifecycle.”
- Rationale: Requiring confirmation for categories, items, units, and conversions adds unnecessary steps.
- Actors: Owner.
- Trigger: The owner saves a valid configuration setting.
- Preconditions: Required configuration values are present and valid.
- Main behavior: Save the category, item, unit, or conversion directly.
- Alternate and exception behavior: Editing, deletion, dependencies, duplicates, and historical impact remain to be defined.
- Postconditions: The configuration becomes available to applicable workflows.
- Priority: Must
- Acceptance criteria: The owner can save a valid category, item, unit, or conversion without a separate confirmation step.
- Source: Interview turn 83
- Status: Confirmed

### FR-045
- Statement: “The system shall allow both a confirmed delivery authorization and a confirmed receipt to be generated as PDF documents.”
- Rationale: The owner needs portable digital copies of both transaction documents in addition to POS printing.
- Actors: Owner.
- Trigger: The owner selects PDF while viewing a confirmed delivery authorization or receipt.
- Preconditions: The applicable transaction document is confirmed.
- Main behavior: Generate a PDF containing the current corrected document values and allow the owner to send or share either document using phone capabilities.
- Alternate and exception behavior: File-generation or sharing failure, offline generation, and layout by paper/document size remain to be defined.
- Postconditions: The PDF is available on the phone and can be sent through an available phone sharing destination.
- Priority: Must
- Acceptance criteria: A confirmed delivery authorization and confirmed receipt/invoice bill can each be printed, generate a readable PDF containing the same current values as their print views, and open the phone's sharing options. No third invoice document is generated.
- Additional source: Interview turn 102
- Source: Interview turn 78
- Status: Confirmed; layout pending

## 10. Business Rules

### BR-001
- An outside-customer receipt using Weighbridge is weighed empty before loading and again after loading. Direct-quantity goods do not use weighbridge fields. (Sources: Turns 6 and 417; status: Confirmed as refined.)

### BR-002
- The requested quantity is retained only as an informational comparison value. Actual net quantity from the weighbridge controls the receipt and billing. No variance threshold or warning applies. (Sources: Turns 6 and 131–134; status: Confirmed.)

### BR-031
- A requested-versus-actual quantity difference shall not prevent confirmation. Billing uses actual measured quantity, and the app shall not apply a variance threshold or warning. (Sources: Turns 131–134; status: Confirmed.)

### BR-032
- At confirmation, a transaction number consisting of local date, device code, and device-local sequence and the original automatic device confirmation date/time with time-zone offset are assigned. Both are shared by the document pair, immutable, and never reused, manually edited, or changed by correction/reprint. When online, a material device/server clock difference produces a warning but never silently changes a confirmed identity. (Sources: Turns 137–138 and 283; status: Confirmed.)

### BR-033
- Every reprint shall retain the original confirmation date/time, be visibly marked as a copy, and show the reprint date/time. It shall create a log entry containing document identity, reprint date/time, and device, without a copy number or duplicate document contents. (Sources: Turns 138–140; status: Confirmed.)

### BR-034
- Receipt final total equals its calculated subtotal plus VAT calculated from the universal tax-setting percentage. VAT applies to numeric prices; zero produces zero VAT; Unpriced has no VAT. A confirmed receipt permanently retains its applied rate. USD VAT and totals use the established nearest-cent rule. (Sources: Turns 158–159; status: Confirmed.)

### BR-003
- Each completed load, whether for the owner's company or an outside customer, requires both a delivery authorization and a receipt/invoice bill. (Sources: Turns 7, 10-11, and 104; status: Confirmed.)

### BR-004
- Each item has its own variable default price per output unit. Only the owner may change it in version one. Editing a price within a receipt affects only that transaction; editing an item's price in the dedicated settings section changes its default for future receipts until changed again. A priced receipt total equals converted quantity multiplied by its selected price per output unit. (Sources: Turns 8–9, 46, 109, and 112–113; status: Confirmed.)

### BR-005
- No asphalt work is exempt from recording solely because it is for the owner's own project rather than an outside project/customer. (Source: Turn 10; status: Confirmed.)

### BR-006
- The owner's company shall be treated as the customer for loads serving its own projects, and those loads shall follow the same operational and document workflow as outside-customer loads. (Source: Turn 11; status: Confirmed.)

### BR-007
- The price field may be empty or intentionally $0.00 on any receipt, whether for the owner's company or an outside customer. Blank means Unpriced, has no payment balance, and is excluded from financial totals. Intentional $0.00 is included as a zero-value order with no payment due. (Sources: Turns 12 and 124–125; status: Confirmed.)

### BR-008
- For Weighbridge receipts, net kilograms equal full kilograms minus empty kilograms. Direct-quantity receipts have no user-facing weight values. (Sources: Turns 13 and 417; status: Confirmed as refined.)

### BR-009
- Asphalt conversion shall use 1,000 kg = 1 ton and display three decimal places, preserving each entered whole kilogram exactly. Other conversions shall use the selected configured rate and output unit; their applicability, precision, and rounding remain to be confirmed. (Sources: Turns 13–14 and 118; status: Partially confirmed.)

### BR-010
- Asphalt and concrete shall use the same basic empty-weigh, load, full-weigh, calculate, record, and document workflow. (Source: Turn 15; status: Confirmed.)

### BR-011
- Staff shall select the load material manually. While preparing the receipt, the user shall separately select an appropriate saved conversion-rate option. (Sources: Turns 18–19; status: Confirmed as corrected.)

### BR-012
- Categories and items are business-configurable and shall not be hard-coded to asphalt and concrete. (Source: Turn 21; status: Confirmed.)

### BR-013
- Payments occur in person outside the system. The system only records and tracks payment information. (Source: Turn 22; status: Confirmed.)

### BR-044
- A confirmed quarry purchase entered entirely by mistake or duplicated may be marked Cancelled but never deleted or reactivated. Cancellation requires an explicit warning, required reason, and automatic cancellation date/time and is blocked while active linked payments exist. The retained cancelled purchase contributes nothing to active quantities, VAT, balances, payment status, or report totals. Ordinary field errors use permitted direct correction. (Source: Turn 295; status: Confirmed.)

### BR-014
- Customer profiles shall aggregate quantities separately by item and unit and expose each separate receipt/order's automatic financial status and remaining balance. Unlike quantities shall never be combined. Blank-price orders are Unpriced; intentional $0.00 orders are No Payment Due; positive orders progress through Unpaid, Partially Paid, or Paid; correction-created excess is Overpaid. (Sources: Turns 23, 125, 128, and 166; status: Confirmed.)

### BR-035
- Order status shall be derived as follows: blank price = Unpriced; $0.00 total = No Payment Due; positive total with zero paid = Unpaid; paid amount between zero and total = Partially Paid; paid amount equal to total = Paid; paid amount above a corrected total = Overpaid. (Source: Turn 166; status: Confirmed.)

### BR-036
- A confirmed payment cannot be deleted but may be marked Cancelled after an explicit warning and required reason. The system records the cancellation date/time; the entry, reason, and time remain visible and contribute zero to paid totals, remaining balances, and status derivation. Cancellation is final and cannot be reactivated. (Sources: Turns 167–169; status: Confirmed.)

### BR-015
- An order may receive multiple partial payments. Each payment entry is linked to exactly one order, and remaining balance equals order total less the sum of its linked payment amounts. A real-world payment covering several orders is recorded as separate entries per order. (Sources: Turns 24–25 and 165; status: Confirmed.) Amended by DEC-482: such a payment may be entered once and split automatically into one linked entry per order; any part not applied to an order stays visible as unallocated on the account and lowers its balance, never an order's.

### BR-016
- A quarry delivery records its quantity directly and does not require the empty/full weighbridge workflow used for outgoing loads. (Source: Turn 26; status: Confirmed.)

### BR-017
- Quarry delivery quantity is manually copied from the supplier ticket/invoice as a positive whole number of cubic metres; decimal quantities are invalid. Measurement units elsewhere remain configurable. (Sources: Turns 27 and 177–178; status: Confirmed.)

### BR-018
- Quarry delivery records are for quantity and payment tracking only and shall not modify an inventory or stock balance. (Source: Turn 30; status: Confirmed; amended by DEC-517: a Supplier Load enters Stock only when the Owner links it, one load to one batch, and a batch recorded in Stock appears on its supplier's page as Stock deliveries.)

### BR-019
- Tracked fuel balance starts from the latest physical tank-gauge baseline, adds recorded deliveries, and subtracts recorded equipment fills. Plant fuel consumption is excluded, so the calculated result may differ until the next physical correction. (Sources: Turns 32, 39–41, and 181; status: Confirmed with limitation.)

### BR-020
- Daily project reports remain editable after saving and require no approval or locking in the current workflow. They retain creation and latest-update date/time only, with no detailed change log or prior versions. (Sources: Turns 38 and 202; status: Confirmed.)

### BR-021
- A manual physical-tank correction resets the current fuel-balance baseline but shall not rewrite prior fuel delivery or equipment-fill records. It retains the previous balance, signed difference, automatic date/time, required reason, and optional notes. (Sources: Turns 41 and 189; status: Confirmed.)

### BR-037
- Version one shall contain no hour-meter field and no automatic litres-per-hour calculation. (Sources: Turns 184 and 186; status: Confirmed as corrected in Turn 186.)

### BR-038
- Odometer readings recorded on equipment fills are reference-only and shall not produce a litres-per-distance calculation. (Source: Turn 185; status: Confirmed.)

### BR-039
- A cancelled fuel delivery or equipment fill remains in history with its cancellation reason and time. The original movement's stock effect is reversed only within the calculation segment governed by its baseline; a later physical gauge correction continues to control subsequent balance and is not changed by cancelling an earlier movement. (Source: Turn 190; status: Confirmed.)

### BR-040
- Cancelling the latest valid physical gauge correction restores its stored previous calculated balance and applies all subsequent active fuel movements. Cancelling a correction superseded by a newer valid gauge baseline does not alter current balance. The cancelled correction remains in history with its required reason and automatic cancellation time. (Source: Turn 191; status: Confirmed.)

### BR-041
- The calculated fuel balance shall not validate or restrict a manually entered equipment-fill quantity. A positive fill is recorded and subtracted even when it exceeds the calculated balance. (Source: Turn 192; status: Confirmed.)

### BR-042
- All version-one fuel baselines and movements belong to one shared tank and one fuel type. Separate tank or fuel-type identities are not recorded. (Source: Turn 193; status: Confirmed.)

### BR-043
- A daily project report work date cannot be in the future, and the project/work-date pair is unique. Selecting an existing pair opens its editable report. (Source: Turn 203; status: Confirmed.)

### BR-022
- Empty and full weight values shall be non-negative whole kilograms, and the full weight must be greater than the empty weight before a receipt can be confirmed. (Sources: Turns 86 and 116; status: Confirmed.)

### BR-023
- A payment linked to an order must be greater than zero and cannot exceed that order's current remaining balance. (Source: Turn 90; status: Confirmed.)

### BR-024
- Receipt or order corrections shall not alter existing payment records. When recorded payments exceed a corrected order total, the difference shall be shown as an overpaid amount. (Source: Turn 92; status: Confirmed.)

### BR-025
- Synchronized confirmed business records shall not expire or be deleted automatically; they shall remain permanently available. (Source: Turn 97; status: Confirmed.)

### BR-026
- All version-one prices, payments, balances, receipts, and financial reports shall use USD. Mixed-currency orders and currency conversion are out of scope. (Source: Turn 114; status: Confirmed.)

### BR-027
- All USD prices, totals, payments, balances, and financial-report amounts shall display two decimal places and round to the nearest cent. (Source: Turn 120; status: Confirmed.)

### BR-028
- Receipt prices shall be blank, zero, or positive; negative prices are invalid and block confirmation. (Source: Turn 126; status: Confirmed.)

### BR-029
- Receipt total equals the converted quantity rounded to its configured displayed precision multiplied by the receipt's price per output unit; the resulting USD total is then rounded to the nearest cent. (Source: Turn 127; status: Confirmed.)

### BR-030
- Each delivery-authorization and receipt pair represents exactly one truck load and one item. Multiple loads or items require separate document pairs and separate customer-history entries. (Source: Turn 129; status: Confirmed.)

## 11. Data Requirements

### DR-001
- The system shall store in-scope asphalt-plant management records digitally. The entities, attributes, ownership, validation, lifecycle, retention, classification, and migration needs remain to be elicited. (Source: Turn 2; status: Draft.)

### DR-002
- The conceptual data model shall include one underlying business record representing each one-to-one production batch and truck load, exposed through unified Load History, plus paving days, trucks, drivers, and fuel records. Remaining attributes and relationships require clarification. (Sources: Turns 3, 149, 151, and 155; status: Draft.)

### DR-003
- Each customer profile shall retain a required type of Individual or Company and a required name/company name. Phone number, email, address, Tax/VAT number, and notes are optional. Every receipt references exactly one saved profile, which associates the customer with its load/order histories and quantities; quick creation is available during receipt entry. New-profile duplicate detection compares name, phone, and Tax/VAT number and warns without blocking. An optionally merged duplicate retains archived status and a merged-into reference, while associations move to the retained profile and issued document contents remain unchanged. (Sources: Turns 4, 157, and 160–163; status: Confirmed.)

### DR-004
- Each truck load shall retain an optional requested quantity, manually entered empty whole kilograms, manually entered full whole kilograms, calculated net whole kilograms, selected conversion snapshot and converted quantity, saved customer, selected catalog-item snapshot, applicable project or destination context, driver name, truck plate, exactly one production-batch association, signature state, payment status, transaction number, and confirmation date/time. Asphalt converted tons display three decimal places. (Sources: Turns 6, 10–11, 13, 116, 118, 149, 156, 215, 223, 264, 266, and 274; status: Confirmed for version-one load identity and confirmation data.)

### DR-005
- Delivery-authorization unit display rule: on both 58 mm and 80 mm layouts, each weight or converted quantity places its configured unit symbol directly beside the numeric value, such as `12,000 kg`, `20.555 t`, or `12.500 m³`. The conversion name, rate, and formula remain absent. (Source: Turn 300; status: Confirmed.)
- A delivery authorization shall include the immutable shared transaction number in date-device-sequence format, original confirmation date/time, permanently snapshotted company header with configured contact details directly beneath the company name, customer, applicable project or destination, item, driver name, plate number, optional requested quantity, empty weight, full weight, net weight, calculated converted quantity with its output unit, destination address, and optional finger-drawn driver signature. A blank requested quantity is omitted. No selected conversion name, conversion rate/formula, unit price, subtotal, VAT, payment, balance, or final total appears. Every print/PDF includes the current signature drawing when present; a reprint additionally shows a copy mark and reprint date/time. History shows Signed or Unsigned, and an unsigned confirmed transaction may receive a signature later. Clearing or replacement retains no prior drawing or change log. (Sources: Turns 7, 134, 136–146, 217–218, 220–221, and 256–257; status: Confirmed field split as corrected.)

### DR-006
- A receipt shall include the same immutable date-device-sequence transaction number and original confirmation date/time as its delivery authorization, permanently snapshotted company header, customer name, project name when selected, a `Quantity` field containing the calculated converted value with output-unit symbol, unit price, subtotal, applied universal VAT percentage, VAT amount, and final total. A null price is labeled Unpriced and has no VAT calculation; intentional USD 0.00 represents no payment due and produces zero VAT. Project is omitted when none is selected. Raw net weight, driver, plate, requested quantity, empty/full weights, conversion name/rate/formula, destination, signature, payment status, paid amount, remaining balance, and overpaid amount are omitted. A reprint additionally shows a copy mark and reprint date/time. (Sources: Turns 7–8, 12, 109, 114, 120, 124–125, 136–138, 158–159, 217–218, 220–221, and 309–310; status: Confirmed field split as revised.)

### DR-007
- Each load record shall retain one required customer association and an optional project association. The project association is required when the customer is the owner's company and optional for outside customers. An outside load without a project retains a destination address. (Sources: Turns 10 and 147–148; status: Confirmed.)

### DR-008
- Customer records shall support the owner's company as a customer so its own-project loads appear in customer history. (Source: Turn 11; status: Confirmed conceptually.)

### DR-009
- A saved conversion option shall retain its case-insensitively unique name, rate, input unit, output unit, displayed decimal places, active state, and stable selection identity. Receipt Setup organizes conversions into alphabetic Active and Inactive groups with Edit, Remove, and Reactivate actions. Distinct names may share a rate. Conversion options are not associated with or filtered by item; every active option whose two units are active is available for manual receipt selection. A used option cannot be deleted and is deactivated by Remove; it may be edited for future use/reactivated. An unused option may be permanently removed. Confirmed records retain immutable conversion snapshots and results. (Sources: Turns 14, 19, 99, 119, 123, 303-304, and 434; status: Confirmed and implemented.)

### DR-010
- Each load shall reference one active item enabled for Loads in the shared Item Catalog and permanently snapshot the item's name, optional internal code, category, and unit at confirmation. Asphalt and concrete are initial item examples; the catalog is not limited to them. Conversion selection remains separate from item selection. (Sources: Turns 15, 19, 250, 252, and 266; status: Confirmed.)

### DR-011
- The conceptual model shall include categories and items, with each item associated with a category and retaining its own saved default price per output unit. Names, identifiers, status, validation, currency, and other item-specific attributes remain to be defined. (Sources: Turns 21 and 113; status: Draft.)

### DR-012
- A quarry purchase record shall reference one saved quarry/supplier profile and may optionally reference one saved project; leaving project blank represents a general/non-project purchase. It shall include item, required positive whole cubic-metre quantity manually copied from the supplier ticket/invoice, delivery method (`company` or `supplier`), and automatic confirmation date/time. Company delivery requires saved driver and truck identities/snapshots. Supplier delivery requires neither company profile, snapshots `Supplier Delivering`, and may retain an optional free-text supplier truck/plate. Supplier delivery-ticket/invoice number and up to 20 readable-quality compressed paper-document photos are optional. Optional pricing retains USD price per cubic metre, calculated subtotal, applied universal VAT-rate snapshot, VAT amount, final total, derived paid amount, remaining balance, and status, and relates to zero or more separate payment entries under the customer-order payment/cancellation rules. An unpriced purchase has no balance. Attachments remain available offline, synchronize, and restore with the record. The supplier profile requires name and may retain phone, email, address, Tax/VAT number, and notes. (Sources: Turns 21, 26–29, 170–179, 200, 374, and 433–434; status: Confirmed for version-one entry fields.)

### DR-013
- A customer order shall retain its customer, exactly one truck load and item reference, quantity, unit, USD price state, derived total paid, remaining balance, and automatically derived status of Unpriced, No Payment Due, Unpaid, Partially Paid, Paid, or Overpaid, with every USD value displayed to two decimal places. Different items or loads use separate receipt/order history entries. An order relates to zero or more separate USD payment entries. (Sources: Turns 23–25, 114, 120, 128–129, and 166; status: Partially confirmed; other attributes pending.)

### DR-014
- Each payment entry shall retain its USD amount to two decimal places, payment date, association with exactly one customer order, and Active or Cancelled state. A real-world payment covering multiple orders is represented by separate entries for their respective allocated amounts. A cancelled entry retains required reason and automatic cancellation date/time, remains in history, is excluded from calculations, and cannot be reactivated. Other fields remain open. (Sources: Turns 25, 120, 165, and 167–169; status: Partially confirmed.) Amended by DEC-482: an entry may also reference the account payment it was applied from (`account_payment_id`); the account payment itself (DR-014a below) retains amount, payment date, method, optional reference and note, application mode, and Active/Cancelled state with reason and time.

### DR-015
- A measurement unit shall retain a required display name, required symbol, stable identifier, and Active/Inactive state. Receipt Setup organizes units into alphabetic Active and Inactive groups with Edit, Remove, and Reactivate actions. Names and symbols are independently unique under case-insensitive comparison. A referenced unit cannot be deleted and Remove deactivates it and dependent conversion choices; it may later be reactivated. An unused unit may be permanently removed. Every confirmed referencing record retains an immutable snapshot of the unit name and symbol used at confirmation. (Sources: Turns 27, 301, and 434; status: Confirmed and implemented.)

### DR-016
- The conceptual model shall include one shared version-one fuel tank/type with opening/physical-gauge baselines, deliveries, equipment fills, physical corrections, and saved equipment profiles. Separate tank or fuel-type identities are not recorded. Equipment requires a name and may include type, plate/serial/internal code, and notes. A gauge reading contains required non-negative actual litres and reason, automatic previous calculated balance, signed difference and date/time, and optional notes; it establishes the current baseline. A fuel delivery contains positive litres added and automatic confirmation date/time, and may reference a saved supplier and contain delivery ticket/invoice number, USD price per litre, and notes. A priced delivery also retains subtotal, universal VAT-rate snapshot, VAT amount, final total, paid amount, remaining balance, status, and separate payment records; an unpriced delivery has none of those financial balances. An equipment fill references one saved equipment profile, contains positive litres subtracted and an automatic confirmation date/time, and may contain project, reference-only odometer reading, and notes. Each confirmed delivery, fill, or gauge correction may retain Cancelled status, required cancellation reason, and automatic cancellation time; cancelled entries remain visible and ledger recalculation respects later valid gauge baselines. Each equipment profile exposes its fill history. Version one has no hour-meter or derived fuel-consumption-rate field, and calculated stock does not validate or block fill quantities. (Sources: Turns 32, 39–41, and 181–193; status: Confirmed for version-one model.)

### DR-017
- A project daily work report shall be uniquely associated with one required saved project and one required non-future work date and retain its foreman/author, required short activity description, creation date/time, and latest-update date/time. It shall contain always-present, optionally empty sections for manual worker names, driver names, truck plates, machine names, material entries, notes, problems/delays/incidents, weather/site conditions, working time, next work planned, and up to 20 photo attachments. It presents a derived, read-only Loads Delivered That Day parent split into `DROMEX / Plant Loads` and `Quarry & Supplier Loads`, plus a separate Fuel Used That Day section containing every active same-project/date equipment fill with its immutable price/cost or explicit Unpriced state. Cancelled source records are excluded. Working time may retain start time, end time, and break duration. Each manually supplied material entry remains independent of linked operational records. Photos remain offline and synchronized. The report remains editable without approval or locking and retains no detailed edit log or prior versions. Its PDF includes linked loads, fuel fills, every other section, and all photos; its Excel export includes separate Linked Loads, Quarry Supplier Loads, Fuel Used, and Photos worksheets. (Sources: Turns 32–38, 194–203, 244, 292, 433–436; status: Confirmed and implemented through Turn 436.)

### DR-018
- Each confirmed receipt shall store the conversion name, input unit, output unit, conversion rate, displayed decimal places, source weight or quantity, and calculated converted quantity used at confirmation. These stored values shall remain unchanged by later configuration edits, deactivation, or reactivation. (Sources: Turns 99–101 and 119; status: Confirmed.)

### DR-019
- Each reprint event shall retain the transaction/document identity, reprint date/time, and device identity. It shall not retain a duplicate snapshot of the document contents or a copy sequence number. (Source: Turn 140; status: Confirmed.)

### DR-020
- Each project shall retain a required name, associated customer/company, location or destination address, Active or Completed status, and effective operating period. New projects start on their local creation date. Completing a project records the local completion date; reactivating clears that finish date. Legacy null dates resolve to created/updated dates for review. A project referenced by any load or daily report cannot be deleted. Completed projects are unavailable for new load and daily-report selection but retain history/exports and may be reactivated. A never-used project may be moved to recoverable Trash. (Sources: Turns 148, 305, and 428; status: Confirmed and implemented.)

### DR-021
- Tax settings shall retain one universal VAT percentage. Each confirmed numeric-priced receipt or quarry purchase shall retain its own applied VAT-rate snapshot, calculated VAT amount, subtotal, and final total. (Sources: Turns 158–159 and 174; status: Confirmed.)

### DR-022
- Company/Profile Settings shall retain one required company name and optional logo, address, phone, email, Tax/VAT registration number, and receipt footer message. Applicable configured contact details, including address and phone number, appear directly beneath the company name on transaction documents. At confirmation, each transaction's document pair permanently snapshots the configured values then in use. Later settings edits affect only new transactions; old PDFs and reprints retain their snapshot. (Sources: Turns 217–218 and 257; status: Confirmed.)

### DR-023
- An item shall retain required name, one required category association, Active/Inactive status defaulting Active, and at least one enabled usage flag for Loads, Quarry Purchases, or Daily Reports. Internal code, description/notes, default unit, and a default receipt price when Loads is enabled are optional. Categories are organizing groups rather than transaction records. The same item identity may be referenced by multiple enabled workflows; receipt conversion remains separate. Each confirmed referencing record snapshots the item name, optional code, category, and unit used at confirmation, which later catalog edits cannot change. An item referenced by any record cannot be deleted, but may be deactivated and later reactivated; only never-used items may move to restorable Trash. A supplied internal code is unique; similar names produce a non-blocking warning showing the possible match. (Sources: Turns 250–252 and 266–268; status: Confirmed.)

### DR-024
- Each customer-receivable or supplier-payable Opening Balance shall reference one saved customer or supplier profile and retain a positive USD original amount, required as-of date, optional note or paper-book reference, derived active paid amount, remaining balance, and payment status. It contains no item, quantity, VAT, load, quarry delivery, receipt, or delivery authorization. It relates to zero or more separate partial-payment entries governed by the established positive/not-over-remaining validation and final cancellation rules. Opening balances appear separately in profile histories, balances, and applicable financial reports. (Sources: Turns 278–279; status: Confirmed.)

## 12. External Interface and Integration Requirements

### IR-001
- The application shall print both transaction documents through the existing unidentified Xprinter Android POS terminal's built-in 58 mm printer and from Android and iPhone to compatible separate portable Bluetooth printers using 58 mm and 80 mm layouts. The existing terminal permits installation of the version-one Android application through the Play Store or an APK, enabling direct built-in-printer testing. A printer model is officially supported only after successful physical testing with the app; compatibility with untested Bluetooth models is not guaranteed. Version-one acceptance requires successful printing of both documents through the existing terminal and through separate 58 mm and 80 mm Bluetooth printers from both phone platforms. The owner has no exact Xprinter model, protocol, SDK, or printable-width information and does not yet own the separate portable test printers. Exact technical discovery plus selection, procurement, and physical Android/iPhone testing of compatible 58 mm and 80 mm portable models are release dependencies. (Sources: Turns 47–52, 107–108, and 269–271; status: Confirmed scope, installability, test matrix, and procurement dependency; exact models pending.)
- The Android-first implementation shall request the applicable Bluetooth runtime permissions, allow Samsung system pairing or in-app Classic-device discovery/pairing, list already paired devices, remember one selected printer and its 58/80 mm width locally, provide a DROMEX test print, reconnect when printing, and send ESC/POS data offline. It shall expose direct print actions after confirmation, in Load History, and for saved Quick Text. A Delivery Authorization shall rasterize the stored driver signature into the ESC/POS output. If the native module is absent, including Expo Go, the app shall explain that a new installed APK is required rather than losing or changing the confirmed record. (Source: Turn 421; status: Implemented in code for Android; physical ESC/POS compatibility pending.)

### IR-002
- Receipt formatting shall adapt to a user-selected 58 mm or 80 mm POS paper layout rather than assuming one fixed width. Other widths are deferred and may be added later. (Sources: Turns 49–51 and 106; status: Confirmed.)
- Direct ESC/POS output shall visually follow the approved Receipt/Delivery Authorization preview hierarchy within thermal-printer limits: company identity and document title centered; field labels in a stable left column; field values right-aligned in a separate column; long values wrapped within the value column with the label shown only on the first line; increased readable line spacing; blank vertical separation between identity, transaction, quantity/value, totals, signature, and footer groups; and divider rules before major groups and the final total. Both 58 mm and 80 mm layouts retain their own character widths. (Source: Turn 422; status: Confirmed and implemented in code.)

### IR-003
- Printer unavailability or failure shall not change a confirmed transaction or prevent its persistence. The application shall show Retry and Reconnect printer. Attempts remain the original print until the app reports one successful output; only successful later prints are marked COPY and create reprint-log entries. (Sources: Turns 53–54 and 204; status: Confirmed.)

### IR-004
- The application shall generate reports in PDF/Excel-compatible formats and both confirmed transaction documents as PDF files that can be stored or shared using phone capabilities. The owner can send the delivery authorization PDF to the customer, and every delivery-authorization print/PDF includes the stored digital driver signature. The receipt does not display the signature. (Sources: Turns 65, 78, 102–104, and 141–143; status: Confirmed for document sharing/signature placement; report layouts pending.)

## 13. Non-Functional Requirements

### NFR-001 — Portability
- The target user experience supports both Android phones and iPhones, but the first operational rollout shall be Android-first and offline-only; iPhone activation follows later. Ordinary Android phones shall support Android 10 or later. The existing Xprinter terminal is separately tested and may require lowering the minimum Android version to its older release where technically feasible. When iPhone acceptance begins, use the newest generally available iPhone model and iOS release and pin the exact model/build in the test record. Exact Android verification hardware and remaining screen-size baselines are implementation test dependencies. (Sources: Turns 47–48, 281–282, and 399; status: Android offline rollout confirmed; iPhone rollout and Xprinter exception pending physical verification.)

### NFR-002 — Availability and Offline Operation
- Core workflows shall remain available without internet and offline changes shall synchronize automatically after connectivity returns. Verification: execute FR-034 offline on Android and iPhone, restore connectivity, and verify FR-035 cross-device visibility. (Sources: Turns 56–57; status: Partially confirmed; recovery/conflict details pending.)

### NFR-003 — Backup and Recovery
- The complete synchronized dataset—including current confirmed records, settings, profiles, documents, payments, logs, signatures, photos, attachments, and restoration metadata—shall remain available permanently in the business-owned Firebase/Google Cloud project and be recoverable on a replacement device. A custom backup/orchestration layer spanning Firestore and Cloud Storage shall retain complete daily point-in-time snapshots for a rolling 30-day recovery window; expiry of an old snapshot does not delete current live data. The owner shall self-restore an available snapshot by selecting its date, previewing record counts, automatically creating a safety backup, and explicitly confirming full replacement. Eligible deleted drafts remain in Trash until manually permanently deleted after confirmation. The owner can independently export and restore an encrypted complete-backup package. Cloud/replacement recovery excludes records that remained solely on a permanently lost offline device and never synchronized. Verification: restore the full synchronized dataset to a replacement device, self-restore an eligible attachment-inclusive snapshot within 30 days, validate expiry of older snapshots without loss of live data, round-trip a complete manual backup, and verify pending-data risk is visibly communicated. (Sources: Turns 58, 75, 79, 94–95, 97, 210–214, and 284–288; status: Confirmed data coverage, provider, restore workflow, and unsynchronized-data boundary; recovery timing pending.)

### NFR-005 — Reliability
- A failed synchronization attempt shall not lose locally saved records. Pending changes shall remain identifiable and retry automatically. Same-record conflicts shall retain the newest edit. Confirmed timestamps use automatic device time plus offset and remain immutable; when connected, material device/server clock divergence shall warn without modifying confirmed records or preventing offline work. Verification: inject failures, conflicting edits, and a materially incorrect device clock, then verify durability, pending indication, retry, newest-edit behavior, warning display, and unchanged confirmed identity. (Sources: Turns 67–69 and 283; status: Confirmed; clock-warning threshold pending implementation definition.)

### NFR-004 — Security
- Initial access shall require email/password authentication with a verified owner email before cloud synchronization and a password of at least 12 characters. Repeated failed sign-in and password-reset attempts shall be rate-limited, and each new-device sign-in shall send an email notification. After initial sign-in, access remains available offline without repeated prompts. App-specific biometric/PIN locking and mandatory multi-factor authentication are excluded from version one. A successful password reset shall revoke all other device sessions once they can receive the revocation. Complete manual backups shall be encrypted with a separate owner-chosen password required to open or restore them. Verification shall cover unverified-email sync rejection, password length, rate limiting, new-device notification, reset revocation, and subsequent offline access. (Sources: Turns 59–64, 213, and 290; status: Confirmed version-one controls.)

### NFR-006 — Receipt Confirmation Performance
- On a supported ordinary phone operating offline, tapping Confirm on a valid receipt shall durably save the transaction, complete its calculations, and make both transaction documents ready for printing within 2 seconds. Bluetooth transmission and physical printer time are excluded. Verification: test representative valid receipts offline on each supported verification device and measure from Confirm input until the saved transaction and both print-ready documents are available. (Sources: Turns 205–206; status: Confirmed target; exact verification devices pending.)

### NFR-007 — History Capacity and Response Time
- On supported ordinary phones, history searches and filters shall return within 2 seconds with at least 10 years of retained data at the confirmed peak of approximately 20 loads per day, represented by a verification dataset of at least 73,000 loads and their associated records. Verification shall include common customer, project, date, item, plate, signature, and payment-status filters. (Sources: Turns 207–209; status: Confirmed target; exact verification devices pending.)

### NFR-008 — Localization and Bidirectional Layout
- All version-one application screens and generated documents shall support English using left-to-right layout and Arabic using right-to-left layout. The app provides an interface-language switch. Each print/PDF selects one language at output time and lays out only that language; the same saved transaction may be output later in the other language without data change. User-entered Arabic, English, or mixed names, addresses, descriptions, and notes are preserved exactly, rendered with appropriate bidirectional behavior, and never automatically translated; only interface/document labels are localized. Both layouts use Western digits 0–9 for dates, identifiers, weights, quantities, prices, VAT, and all other numeric values. Text alignment, field order, navigation direction, punctuation, tables, signature placement, PDFs, and 58 mm/80 mm print layouts shall remain readable in the applicable direction. Verification shall exercise every core workflow and both document layouts in each language, mixed-script business values, Western-digit numeric fields, and language switching without transaction mutation. (Sources: Turns 222–224; status: Confirmed.)

## 14. Roles and Permissions

- Plant owner/manager: Requires access to plant-wide information and reports and is the only role permitted to change the default price per ton. Other permissions remain to be elicited. (Sources: Turns 2 and 9; status: Partially confirmed.)
- Manager/foreman: The owner currently uses the same account/role context to create and edit daily project reports; no separate approval role is required. (Source: Turn 38; status: Confirmed for current operation.)
- Version-one access model: One owner account has all application capabilities. No staff accounts or role-based permissions are included. (Source: Turn 46; status: Confirmed.)
- Future access model: Staff accounts and permissions are deferred.

**This section describes the Android application, and remains accurate for
it.** For the private web application, DEC-408 deliberately supersedes the
single-owner framing above and reopens the question closed as OQ-052, with
the opposite outcome, **for the web application only**; the Android
application's single-device, single-owner operating model above is
unchanged by that decision. See §14a below for the web application's
confirmed account and permission requirements.

### 14a. Web Application Account and Permission Model

Governed by DEC-408 and DEC-418 through DEC-433. Full detail, including the
threat model, the permission-block matrix, and the per-user-override
computation, is in
`docs/web/authentication-and-authorization-architecture.md`; this
subsection records the confirmed requirements only.

- The web application shall support exactly one protected Owner and, at
  launch, two individually named Admins, with no public registration and no
  shared credential (DEC-408, DEC-426).
- Every web account shall require mandatory multi-factor authentication
  (TOTP) with no exception, enforced as DROMEX application policy
  (DEC-421).
- Authorization shall follow account → role template → Owner-controlled
  per-user overrides → optional project scope → effective permissions, deny
  by default. A permission newly introduced by a future module shall never
  be granted automatically to an existing user or template (DEC-424,
  DEC-425).
- Every protected API request shall be authorised server-side; a hidden or
  disabled interface control is never the authorisation boundary (DEC-409,
  DEC-428).
- Disabling a user shall revoke their sessions immediately and shall never
  delete their account row, so historical business records continue to
  display their name correctly (DEC-427).
- Owner recovery from total MFA loss shall combine securely stored offline
  recovery codes with a version-controlled, tested, narrowly scoped
  break-glass administrative procedure — never ad hoc manual database
  queries — and shall never create a second Owner-equivalent account,
  permanent or temporary. Claude is not authorized to execute that
  procedure against production under any circumstance (DEC-423, DEC-426).
- Transactional email for the web application shall be sent through Resend's
  HTTPS API behind a provider-neutral DROMEX email interface, with Postmark
  as the documented fallback and no self-hosted or mailbox SMTP. The
  provider key is a sending-only, domain-restricted key delivered as a
  secret file. Delivery status shall never activate an account or validate
  a token (DEC-439).
- Admins shall join only through an Owner-issued, single-use invitation
  valid for 24 hours and stored only as a token hash. An invited Admin shall
  set a password and complete a restricted web TOTP enrolment before any
  business access, after which every session is revoked. The Owner remains
  activated only through the local terminal (DEC-440, refining DEC-434).
- Every enabled web account, including the Owner, shall be able to reset a
  forgotten password through a single-use, hashed link valid for 30 minutes,
  with identical responses for every address, no automatic sign-in,
  revocation of every session, a password-changed notification, and MFA
  still required afterwards (DEC-441).
- Invitation and reset tokens shall travel only in the URL fragment, pages
  shall load no third-party content, and security emails shall be English
  only, in plain text and HTML, with no business or secret content and no
  tracking (DEC-442).
- An invited Admin whose setup was interrupted, cancelled, superseded, or
  expired shall keep a never-deleted identity with DROMEX principal status
  `pending`, which cannot sign in, hold an authorized session, or reach any
  protected route. The Owner may invite the same address again; the identity
  shall be resumed, never duplicated, and only after the invitee proves the
  password created earlier, never by replacing it. Invitation validity shall
  be re-checked at every state-changing acceptance step, and the identity
  shall be created only by a server-internal, never-routed sign-up
  capability (DEC-444).
- A real Owner shall not be activated until password reset is implemented
  and verified, email delivery is production configured with valid SPF,
  DKIM, and DMARC and a monitored `Reply-To` mailbox, a real message is
  delivered, a complete reset is physically rehearsed, and enabling the
  activation command is separately approved; local tests or documentation
  alone do not satisfy this (DEC-443).
- Authentication, authorisation, the permission model, email delivery,
  invitations, password reset, and the Owner
  recovery procedure are **not in production**. Parts are implemented and
  verified only against disposable databases (see
  `docs/web/README.md`), including Admin invitation issuance and restricted
  acceptance (checkpoints 4B1 and 4B2), password reset (checkpoint 4C), and
  Owner account and session management (checkpoint 4E, DEC-490,
  confirmed); the permission model and every production configuration
  are not implemented. This subsection records confirmed requirements, not
  production behaviour.

## 15. Constraints

### CON-001
- The system shall not process payments; it shall only record and track information about payments completed in person. (Source: Turn 22; status: Confirmed.)

### CON-002
- Quarry delivery tracking shall not implement inventory balance updates. (Source: Turn 30; status: Confirmed.)

### CON-003
- Plant fuel consumption cannot be measured and shall not be included in recorded fuel-consumption totals. (Source: Turn 40; status: Confirmed.)

### CON-004
- The first version shall have a single application user: the owner. Staff accounts are out of scope for version one. (Sources: Turns 45–46; status: Confirmed.)

### CON-005
- Version one is phone-first and depends on compatibility with the selected Bluetooth POS printer environment. (Source: Turn 47; status: Confirmed at platform level.)

### CON-006
- Production Firebase/Google Cloud billing shall belong to the business-owned account. Production configuration shall include monthly budget alerts and abnormal-usage monitoring; preserve attachment compression and avoidance of unnecessary document copies; expose administrative storage/synchronization usage; produce an expected monthly-cost estimate before launch; and require owner approval before enabling unusually expensive backup or infrastructure options. (Source: Turn 289; status: Confirmed governance; exact estimate pending architecture and load measurement.)

### CON-007
- Version one supports exactly one fuel tank and one fuel type. Multiple tanks and fuel types are deferred to a future upgrade. (Source: Turn 193; status: Confirmed.)

## 16. Acceptance and Success Criteria

- The owner confirmed that the scope summarized through Turn 42 accurately reflects the intended product direction. Measurable operational success criteria remain to be elicited.
- Receipt creation must be directly accessible from the home screen. (Source: Turn 44.)
- The owner confirmed the single-user Android/iPhone, durable receipt history, and repeated Bluetooth-printing scope through Turn 55.
- The owner confirmed the consolidated Draft → Review → Confirm lifecycle, confirmed-record correction/non-deletion, manual trash retention, and receipt weight-validation scope through Turn 87.
- A familiar user shall normally be able to enter, review, confirm, and reach Print for a representative receipt within two minutes. This is a usability benchmark only; exceeding it never times out, closes, confirms, or cancels a transaction, and draft autosave continues. (Sources: Turns 247–248.)
- A 100-load verification dataset shall produce correct net weights, displayed conversions, VAT, totals, balances, and unique transaction numbers. (Sources: Turns 246–248.)
- The app shall complete one full operating day offline, survive device/app restart, and later synchronize without lost or duplicated records. (Sources: Turns 246–248.)
- Both transaction documents shall pass the confirmed physical printer test matrix for officially supported built-in/separate 58 mm and 80 mm Android/iPhone paths. (Sources: Turns 107–108 and 246–248.)
- Complete cloud data and an encrypted manual backup shall each restore on a replacement phone with matching records, settings, photos, signatures, documents, and relationships. (Sources: Turns 210–214 and 246–248.)
- Core screens, PDFs, and printer layouts shall pass in English LTR and Arabic RTL with Western digits 0–9. (Sources: Turns 222–224 and 246–248.)
- Operational acceptance requires 30 consecutive operating days using the app as the primary business record system, with all loads/documents, quarry deliveries, fuel movements, payments, and required daily reports recorded; no confirmed data lost; and dashboard/report totals reconciled. Paper is limited to required printed outputs and external supplier paperwork. (Sources: Turns 246–248.)

## 17. Risks

### RISK-001
- The stated scope of seeing and reporting “everything” is not yet bounded and could lead to uncontrolled scope growth or missed expectations. (Source: Turn 2; status: Open.)

### RISK-002
- Existing records are incomplete because some batches have not been recorded; historical migration and resulting statistics may therefore be incomplete or unreliable. (Source: Turn 3; status: Open.)

### RISK-003
- Manual transcription of weighbridge readings can introduce errors that propagate into net weight, price, documents, history, and reports. Validation and correction controls remain to be defined. (Source: Turn 13; status: Open.)

### RISK-004
- A concrete conversion from kilograms to cubic metres can be inaccurate if the owner selects an unsuitable density or mix-specific factor. This risk is accepted with mitigation: conversion selection remains manual and unrestricted, but the in-app entry/review interface shows the selected conversion name, rate, input/output units, and calculated result before confirmation. Issued receipts and delivery authorizations do not expose the rule. (Sources: Turns 14 and 293; status: Accepted with mitigation.)

### RISK-005
- Freely configurable categories/items could result in inconsistent records. This is mitigated through required item fields and usage areas, unique optional codes, similar-name warnings, immutable historical snapshots, protected item lifecycle rules, and category deactivation/deletion safeguards that prevent orphaned active items. (Sources: Turns 21, 250–268, and 294; status: Mitigated.)

### RISK-006
- The tracked fuel balance may overstate actual stock because plant consumption is not recorded. Manual physical-tank correction is the confirmed mitigation and retains the previous balance, signed difference, required reason, automatic date/time, and optional notes. (Sources: Turns 40–41 and 189; status: Mitigated with an auditable correction record.)

### RISK-007
- Cross-platform Bluetooth printing cannot be treated as universally compatible across all POS printers and sizes. Official support is limited to models successfully tested with the app. Release testing covers the built-in Xprinter terminal plus separate 58 mm and 80 mm printers from Android and iPhone; exact models and protocols remain open. (Sources: Turns 49 and 107–108; status: Mitigated in part.)

### RISK-008
- Persistent offline access may expose business/customer data if a signed-in phone is lost. Password-reset session revocation is required, but a lost phone that remains offline may retain access until it reconnects; app-specific local locking is excluded. (Sources: Turns 61–64; status: Partially mitigated.)

### RISK-009
- Newest-edit-wins conflict handling may silently discard an older offline edit. This is accepted for simplicity in the single-user release. (Source: Turn 69; status: Accepted.)

### RISK-010
- Direct receipt correction without prior-value history reduces auditability and prevents reconciliation with copies printed before correction. The owner accepts this for simplicity. (Source: Turn 71; status: Accepted.)

### RISK-011
- A stored driver signature may be cleared or replaced without retaining the prior drawing or a signature-change log, reducing signature auditability. The owner accepts this for simplicity. (Sources: Turns 145–146; status: Accepted.)

## 18. Requirements Traceability

| Requirement | Source turn(s) | Stakeholder goal | Acceptance criteria status |
|---|---|---|---|
| FR-001 | 2 | Replace paper-based management information with digital records | Pending scope detail |
| FR-002 | 2 | Give the owner reports of plant information | Pending report detail |
| DR-001 | 2 | Make plant records digitally available | Pending data detail |
| FR-003 | 3 | Establish reliable batch history | Pending batch detail |
| FR-004 | 3 | Track truck/driver participation by paving day | Partially defined |
| FR-005 | 3 | Replace paper-only fuel records | Pending fuel detail |
| DR-002 | 3 | Represent the initially identified operational records | Pending relationships and attributes |
| FR-006 | 4 | Record asphalt quantities supplied to external customers | Partially defined |
| FR-007 | 4 | Preserve customer supply history | Partially defined |
| DR-003 | 4 | Represent individuals, companies, and their transactions | Pending data detail |
| FR-008 | 6 | Preserve the two weighbridge measurements for each customer collection | Partially defined |
| FR-009 | 6 | Record the customer's requested load target | Partially defined |
| BR-001 | 6 | Require pre-load and post-load weighing | Defined; exceptions pending |
| BR-002 | 6 | Load toward the customer's desired weight | Tolerance pending |
| DR-004 | 6 | Represent collection weights and associations | Pending attributes and validation |
| FR-010 | 7 | Produce the detailed delivery authorization | Field list partly defined |
| FR-011 | 7 | Produce the load receipt | Price calculation and fields pending |
| BR-003 | 7 | Require two documents per completed customer load | Defined; exception handling pending |
| DR-005 | 7 | Capture delivery-authorization data | Additional fields and formats pending |
| DR-006 | 7 | Capture receipt data | Commercial fields pending |
| FR-012 | 8–9 | Support manager-controlled persistent per-ton pricing | Core acceptance criteria defined; audit pending |
| BR-004 | 8–9 | Apply the manager's current default price | Defined; transaction override remains open |
| FR-013 | 10 | Preserve complete histories for own and outside work | Category rules pending |
| BR-005 | 10 | Ensure own-project work is not omitted | Defined at scope level |
| DR-007 | 10 | Distinguish and associate own and outside work | Project attributes pending |
| BR-006 | 11 | Apply one workflow to own and outside work | Internal payment treatment pending |
| DR-008 | 11 | Preserve the owner's own load history through a customer record | Defined conceptually |
| BR-007 | 12 | Allow an unpriced receipt for own-project work | Reporting semantics pending |
| FR-014 | 13 | Derive net asphalt weight from weighbridge readings | Defined |
| FR-015 | 13–14 | Convert net kilograms using a selected rule and output unit | Permissions, applicability, and rounding pending |
| BR-008 | 13 | Apply full-minus-empty formula | Defined |
| BR-009 | 13–14 | Use 1,000 kg/ton for asphalt and selected rules otherwise | Further configuration pending |
| DR-009 | 14 | Represent selectable conversion rules | Versioning and applicability pending |
| FR-016 | 15 | Distinguish asphalt and concrete loads | Selection behavior pending |
| BR-010 | 15 | Keep one simple workflow for both materials | Document terminology pending |
| DR-010 | 15 | Retain each load's material type | Mix association pending |
| BR-011 | 18–19 | Manually select material and separately select a saved conversion for the receipt | Defined; compatibility rules pending |
| FR-017 | 19–20 | Add and change reusable conversion-rate options | Core permission defined; data fields pending |
| FR-018 | 21 | Add named business categories | Permissions and lifecycle pending |
| FR-019 | 21 | Add named items within categories | Item behavior pending |
| FR-020 | 21 | Track incoming quarry purchases and payment status | Workflow and fields pending |
| BR-012 | 21 | Avoid hard-coded asphalt/concrete scope | Defined |
| DR-011 | 21 | Represent configurable categories and items | Attributes pending |
| DR-012 | 21 | Represent quarry purchase deliveries and payment | Detailed model pending |
| BR-013 | 22 | Separate payment tracking from payment execution | Defined |
| CON-001 | 22 | Exclude in-app payment processing | Defined |
| FR-021 | 23 | Summarize customer quantities and total price | Unit and inclusion rules pending |
| FR-022 | 23 | Show complete customer order/payment history | Exception handling pending |
| FR-023 | 22–23 | Track in-person payments against orders | Allocation rules defined (DEC-482, DEC-485) |
| BR-014 | 23 | Derive customer summary and order balances | Aggregation rules pending |
| DR-013 | 23 | Represent customer order payment tracking | Payment cardinality pending |
| BR-015 | 24 | Support partial order payment and remaining balance | Multiple-payment history pending |
| FR-024 | 25 | Show separate dated payments for each order | Defined |
| DR-014 | 25 | Represent order-linked payment entries | Additional fields pending |
| BR-016 | 26 | Use direct quantity entry for quarry deliveries | Unit/source pending |
| FR-025 | 27 | Add configurable measurement units | Permissions and lifecycle pending |
| BR-017 | 27 | Record quarry quantity in cubic metres | Source pending |
| DR-015 | 27 | Represent configurable units | Attributes and associations pending |
| FR-018 | 21, 28 | Manage named categories | Lifecycle pending |
| FR-019 | 21, 28 | Manage items within categories | Item behavior pending |
| FR-025 | 27–28 | Manage measurement units | Lifecycle pending |
| DR-012 | 21, 26–29 | Represent quarry truck deliveries | Inventory effect and remaining metadata pending |
| BR-018 | 30 | Keep quarry tracking separate from inventory | Defined |
| CON-002 | 30 | Exclude quarry inventory updates | Defined |
| FR-027 | 32 | Track machine refuelling and amount | Detailed fields pending |
| FR-028 | 32–37 | Create a structured daily project report | Activity fields and approval pending |
| BR-019 | 32 | Reduce recorded fuel stock for machine issues | Stock model pending |
| DR-016 | 32 | Represent fuel movements and machines | Attributes pending |
| DR-017 | 32 | Represent project work reports | Fields and lifecycle pending |
| BR-020 | 38 | Keep daily reports editable without approval | Audit history pending |
| FR-026 | 32, 39–40 | Calculate delivered-minus-machine fuel balance | Labeling/correction pending |
| CON-003 | 40 | Exclude unmeasurable plant fuel consumption | Defined |
| RISK-006 | 40 | Avoid treating machine-only balance as exact physical stock | Mitigation pending |
| FR-029 | 40–41 | Reconcile recorded fuel to a physical tank check | Audit fields pending |
| BR-021 | 41 | Preserve transaction history when correcting current balance | Derived; audit detail pending |
| FR-030 | 44 | Make receipt creation the primary home action | Defined |
| FR-031 | 44 | Let users select visible dashboard summaries | Preference scope pending |
| CON-004 | 45–46 | Limit version one to the owner as sole user | Defined |
| DEC-038 | 46 | Defer staff accounts until after version one | Defined |
| IR-001 | 47 | Print receipts through a Bluetooth POS printer | Device/protocol details pending |
| NFR-001 | 47–48, 399 | Support both Android and iPhone | Android-first offline rollout; iPhone activation deferred |
| CON-005 | 47 | Use a phone-first Bluetooth-printing environment | Compatibility details pending |
| IR-002 | 49 | Adapt receipt layout to supported paper widths | Width list pending |
| RISK-007 | 49 | Bound Android/iPhone POS-printer compatibility | Model/protocol pending |
| DEC-043 | 52 | Support existing Xprinter and portable Bluetooth printers | Integration validation pending |
| FR-032 | 53 | Save receipts independently of printing | Defined |
| FR-033 | 53–54 | Allow unlimited current and historical receipt printing | Defined |
| DEC-045 | 54 | Reopen and reprint saved receipts from history | Defined |
| FR-034 | 56 | Operate core workflows without internet | Local workflows and sync queue implemented; production acceptance pending |
| NFR-002 | 56–57 | Verify offline operation and automatic synchronization | Retry/conflict code tested; physical two-device acceptance pending |
| FR-035 | 57 | Automatically synchronize offline changes across owner devices | Implemented in code; production Firebase/two-device acceptance pending |
| FR-036 | 58 | Restore synchronized data on a replacement phone | Current cloud restore implemented; physical acceptance and snapshot recovery pending |
| NFR-003 | 58 | Verify owner data recovery after device replacement | Current restore implemented; retention/RTO/RPO and physical acceptance pending |
| FR-037 | 59 | Authenticate the owner by email/password | Implemented; production Firebase authentication configuration pending |
| NFR-004 | 59 | Protect synchronized owner data with authentication | Secure token storage and owner-scoped rules implemented; production deployment pending |
| FR-038 | 60 | Recover account through secure email reset | Implemented through Firebase reset flow; production email configuration pending |
| DEC-052 | 61 | Keep the signed-in app usable offline without repeated password prompts | Implemented with native encrypted session storage |
| RISK-008 | 61 | Protect data on a lost signed-in phone | Mitigation pending |
| DEC-053 | 62 | Exclude app-specific biometric/PIN locking | Defined |
| DEC-054 | 63 | Exclude remote lost-device sign-out | Superseded in Turn 64 |
| DEC-055 | 64 | Sign out other devices after password reset | Defined; offline timing pending |
| FR-039 | 65 | Export reports as PDF and Excel | Report scope/layout pending |
| IR-004 | 65 | Generate phone-compatible PDF/Excel files | Sharing behavior pending |
| FR-040 | 66 | Filter reports before viewing/export | Report applicability pending |
| DEC-058 | 67 | Retain, mark, and retry failed synchronization | Defined; conflicts pending |
| NFR-005 | 67–69 | Preserve pending data and apply newest-edit conflict rule | Defined |
| DEC-059 | 69 | Resolve same-record conflicts using newest edit | Defined; overwrite risk accepted |
| RISK-009 | 69 | Older conflicting offline edit may be lost | Accepted |
| DEC-063 | 73 | Allow manual correction after conflict resolution | Defined |
| FR-042 | 75–79 | Recover eligible deleted records until manual permanent deletion | Eligible types pending |
| FR-043 | 76 | Prevent deletion of confirmed receipts | Confirmation trigger pending |
| FR-044 | 77 | Require review and explicit confirmation before printing | Validation pending |
| FR-045 | 78 | Generate a confirmed receipt as PDF | Layout/sharing pending |
| FR-046 | 81–85 | Require valid confirmation before business records become final | Record-specific validation pending |
| FR-047 | 83 | Save configuration settings without confirmation | Defined; lifecycle/dependency rules pending |
| FR-048 | 85–86 | Highlight confirmation-blocking errors, including invalid weights | Other record-specific validation pending |
| BR-022 | 86 | Require non-negative weights and full weight greater than empty weight | Defined |
| FR-049 | 88–90 | Validate a payment against the linked order's remaining balance | Correction-created overpayment handling pending |
| BR-023 | 90 | Require positive payments that do not exceed the remaining balance | Defined |
| BR-024 | 92 | Preserve payments and display correction-created overpayment | Defined |
| FR-050 | 93 | Automatically save in-progress business-record drafts | Autosave timing pending |
| DEC-077 | 94 | Move intentionally deleted business-record drafts to recoverable trash | Defined |
| FR-051 | 95 | Warn and require confirmation before permanent deletion | Defined |
| DEC-078 | 95 | Protect permanent deletion with explicit confirmation | Defined |
| NFR-003 | 58, 75, 79, 94–95, 97 | Permanently retain and restore synchronized confirmed records | Recovery timing pending |
| BR-025 | 97 | Prevent automatic expiration of confirmed records | Defined |
| FR-052 | 98–99 | Deactivate configuration options without changing history | Snapshot fields pending |
| DEC-080 | 99 | Preserve historical display while hiding inactive options from new records | Defined |
| DR-018 | 99–101 | Preserve the exact conversion values used on each confirmed receipt | Defined |
| DEC-081 | 101 | Store a permanent per-receipt copy of conversion values | Defined |
| DEC-082 | 102 | Select conversion from a dropdown and send confirmed receipts as PDF | Invoice-bill distinction pending |
| DEC-083 | 103 | Generate both delivery authorization and receipt as PDF | Defined |
| DEC-084 | 104 | Use two sendable/printable documents: delivery authorization and receipt/invoice bill | Defined |
| FR-041 | 70–72 | Correct receipts, overwrite prior values, and recalculate dependencies | Overpayment exception pending |
| DEC-061 | 71 | Retain only corrected receipt values | Defined; audit risk accepted |
| RISK-010 | 71 | Earlier receipt values cannot be audited | Accepted |
| IR-003 | 53 | Preserve records and permit retry after print failure | Error UX pending |

## 19. Open Questions and Unresolved Decisions

Status note: this section preserves the original question trace, but some individual descriptions below predate later interview turns. Current status and wording are governed by `open-questions.md`, with confirmed or superseding decisions in `decisions.md`; where an older line below differs, the later recorded status applies. Through Turn 305, no unresolved elicitation question blocks implementation. Remaining record-specific exceptions are lower-impact development refinements, while exact printer models/protocols require later physical inspection and acceptance testing (OQ-054/RISK-007).

- OQ-001: Which parts of asphalt-plant management are intended to be covered, and where is the system boundary?
- OQ-002: What activities and records are included in “everything”?
- OQ-003: Closed through Turn 230 — five owner report groups, sections/columns, common filters, and PDF/Excel outputs are defined.
- OQ-004: Will the application replace paper records or supplement them?
- OQ-005: Closed in Turn 4 — both the owner's projects and external-customer supply are in scope.
- OQ-006: Closed through Turn 292 — one record represents one batch/load; project/destination and fuel associations are defined; matching confirmed project-day loads appear read-only in the daily report while manual entries remain separate.
- OQ-007: Closed through Turn 292 — required load/batch, truck/driver, project/destination, and fuel record details are defined.
- OQ-008: Closed through Turn 221 — post-weighing confirmation, document, signature, output, payment, and history behavior are defined.
- OQ-009: Closed in Turn 118 — net equals full minus empty in whole kilograms; asphalt uses 1,000 kg per ton and displays three decimal places to preserve exact kilogram precision.
- OQ-010: Closed through Turn 221 — external sale selection, pricing/VAT, payment tracking, pickup documents, saved customer history, and owner-only access are defined.
- OQ-011: Closed in Turn 134 — requested quantity is comparison-only, actual measured quantity controls billing, and no variance threshold or warning applies.
- OQ-012: Closed in Turn 296 — the batch/plant operator, wheel-loader operator, and loading supervisor/overseer are not recorded on individual version-one loads.
- OQ-013: Closed in Turn 155 — one underlying record links customer, truck, weights, one batch, and one load; it appears in unified Load History and opens the full transaction/documents.
- OQ-014: Closed in Turn 109 — a priced receipt total equals converted quantity multiplied by price per selected output unit; order-linked payments are recorded and tracked without being processed by the app.
- OQ-015: Both documents share an immutable offline-safe number and original confirmation date/time; reprints show copy time. References, issuer, signatures, and other fields remain open.
- OQ-016: Closed in Turn 143 — the driver signs digitally; every printed/PDF delivery authorization includes the stored signature, the receipt does not, and shared transaction history shows Signed.
- OQ-017: How are document copies printed, distributed, or shared?
- OQ-018: Partially resolved in Turn 9 — manager only and changes persist as the default; audit remains open.
- OQ-019: Closed in Turn 112 — the owner may override a receipt price for one transaction without changing the saved default; only the dedicated settings section changes the default.
- OQ-020: Closed in Turn 11 — the same workflow applies and the owner's company is the customer for own projects.
- OQ-021: Closed for project identity in Turn 148 — every load has a customer; own-company loads and daily reports require a saved project; outside loads may optionally select one; project fields are defined. Batch associations remain under OQ-006/OQ-013.
- OQ-022: Closed in Turn 12 — own-project receipt price may be empty.
- OQ-023: Closed in Turn 125 — blank means Unpriced and is excluded from financial totals; intentional $0.00 is included as a zero-value order with no payment due.
- OQ-024: Closed in Turn 127 — each conversion defines displayed decimal places, all active options remain manually selectable, and billing uses the displayed rounded quantity before the USD total is rounded to cents.
- OQ-025: Closed through Turn 116 — whole non-negative kg, full greater than empty, derived net, direct correction/recalculation, and no prior-value history.
- OQ-026: Closed in Turn 15 — concrete is in scope for the first version.
- OQ-027: Corrected in Turn 19 — staff select material manually and select a saved conversion option separately on the receipt.
- OQ-028: Closed through Turn 123 — owner-configured conversions are independent of item/mix and all active options remain manually selectable.
- OQ-029: Closed in Turn 104 - concrete uses the common two-document setup: delivery authorization and receipt/invoice bill.
- OQ-030: Revised in Turn 46 — the owner controls conversion options in version one; staff support is deferred.
- OQ-031: Closed in Turn 123 — name, input/output units, rate, displayed decimal places, and active state are defined; all active options remain manually selectable without item filtering.
- OQ-032: Closed in Turn 101 - confirmed receipts permanently retain the conversion values used.
- OQ-033: The owner manages categories/items in version one; their exact semantics remain open.
- OQ-034: Closed through Turn 235 — rejected deliveries remain unconfirmed drafts, delete to recoverable Trash, and affect no totals, balances, inventory, or reports.
- OQ-035: Closed in Turn 177 — unit is cubic metres and the owner manually copies the quantity exactly from the supplier ticket/invoice.
- OQ-036: Closed through Turn 169 — payment fields, exactly-one-order linkage, partial balances/statuses, and final cancellation are defined.
- OQ-037: Closed in Turn 30 — quarry records do not update inventory.
- OQ-038: Closed in Turn 165 — each payment entry belongs to exactly one order; a real-world payment covering several orders is recorded as separate entries per order.
- OQ-039: Closed in Turn 128 — different items use separate receipts/history entries and totals remain separate by item and unit; unlike quantities are never combined.
- OQ-040: Revised in Turn 46 — the owner controls these settings in version one.
- OQ-041: Closed in Turn 33 — one report per project workday.
- OQ-042: Closed in Turn 36 — use worker/driver name, truck plate, and machine name.
- OQ-043: Which work-report fields are required?
- OQ-044: Closed through Turn 203 — the sole owner creates, edits, views, prints, and exports daily reports without approval or locking.
- OQ-045: Closed in Turn 181 — gauge reading establishes opening/correction baseline, deliveries add, equipment fills subtract, and plant consumption is excluded.
- OQ-046: Saved equipment requires name and may include type, plate/serial/internal code, and notes; fill-specific fields remain open.
- OQ-047: Closed in Turn 202 — created/last-updated timestamps only; no detailed edit history or prior versions.
- OQ-048: Closed in Turn 41 — manual physical-tank correction is required.
- OQ-049: Which fields and history are retained for fuel corrections?
- OQ-050: Closed in Turn 45 — the sole owner-user chooses dashboard summaries.
- OQ-051: Which filters and periods apply to dashboard summaries?
- OQ-052: Closed in Turn 46 — version one is owner-only; staff accounts are deferred.
- OQ-053: Closed in Turn 48 — support both Android and iPhone.
- OQ-054: Current Xprinter uses 58 mm paper, but its exact model/protocol/printable width is unavailable from the owner as of Turn 269 and must be discovered through later physical inspection/testing unless the acceptance approach is revised.
- OQ-055: Closed through Turn 204 — confirmed records remain saved; Retry and Reconnect are offered; attempts remain original until first app-reported success; only successful later prints are marked and logged as copies.
- OQ-056: Closed in Turn 106 — version one supports selectable 58 mm and 80 mm POS paper layouts; other widths are deferred.
- OQ-057: Can the current Xprinter receive Bluetooth jobs from external Android/iPhone devices?
- OQ-058: Closed in Turn 54 — saved receipts can be reopened and reprinted repeatedly.
- OQ-059: Closed in Turn 57 — changes synchronize automatically and appear on another owner device.
- OQ-060: Closed in Turns 67-69 - failures remain pending and retry automatically; same-record conflicts use the newest edit.
- OQ-061: Closed in Turn 60 — email/password with secure email reset link.
- OQ-062: What backup retention and point-in-time recovery are needed?
- OQ-063: Closed in Turns 60–61 — email reset and persistent offline session.
- OQ-064: Closed as corrected in Turn 64 — local lock excluded; password reset signs out other devices.
- OQ-065: Which reports, filters, columns, and layouts require PDF/Excel export?
- OQ-066: Closed in Turn 71 — retain only corrected values, without change history.
- OQ-067: Closed in Turn 72 — all listed dependent quantities, totals, balances, summaries, and future prints recalculate.
- OQ-068: Closed in Turn 92 — keep recorded payments unchanged, display the excess as an overpaid amount, and do not process refunds.
- OQ-069: Closed in Turn 105 - only intentionally deleted business-record drafts enter trash; confirmed records are non-deletable and configuration options use deactivation.
- OQ-070: Closed in Turn 78 — drafts are editable/deletable; explicit confirmation makes the receipt saved, printable, PDF-capable, and non-deletable.
- OQ-071: Which validation rules block confirmation, and can confirmation be undone?
- OQ-072: Closed in Turn 94 — business-record drafts autosave, and intentionally deleted drafts move to recoverable trash.
- OQ-073: Closed in Turn 83 — lifecycle applies to business records; settings save directly.
- OQ-074: Receipt weight rules are defined: weights must be non-negative and full weight must exceed empty weight. Which price, payment, overpayment, and other record-specific validations are required?
- OQ-075: Closed in Turn 90 — each recorded payment must be greater than zero and cannot exceed the linked order's remaining balance.
- OQ-076: Closed in Turn 95 — permanent deletion from trash requires a warning and explicit confirmation.
- OQ-077: Closed in Turn 97 — all synchronized confirmed records remain permanently available for long-term history and replacement-phone restoration.
- OQ-078: Closed in Turn 99 — deactivate unused options for new selections, preserve their historical display, and permit reactivation.
- OQ-079: Closed in Turn 101 — every confirmed receipt permanently stores its own conversion name, units, rate, source quantity, and calculated quantity.
- OQ-080: Closed in Turn 104 — receipt and invoice bill are the same document; the final set is delivery authorization plus receipt/invoice bill.
- OQ-081: Closed in Turn 114 — version one uses USD for all financial values; mixed currencies and currency conversion are out of scope.
- OQ-082: Closed in Turn 159 — numeric-priced receipts use universal VAT; zero produces zero VAT; Unpriced has none; documents show subtotal/rate/amount/final total; confirmed receipts retain their applied rate.
- OQ-083: Closed in Turn 163 — warnings do not block; optional manual merge uses preview/confirmation, moves associations, recalculates summary, archives the duplicate, and preserves issued document contents; profiles may remain separate.

### FR-074
- Statement: “The system shall present growing saved-record choices through compact searchable dropdowns.”
- Rationale: Rendering every customer, project, item, conversion, unit, worker, driver, truck, or machine as an always-visible button makes phone forms crowded and increasingly unusable.
- Actors: Owner.
- Trigger: A form requires selection from a saved-record collection.
- Main behavior: Show the selected value in one compact control; opening it displays a searchable list with useful identifying detail and permits one selection. Apply this to customer, project, item, conversion, unit, worker, driver, truck, and machine selection. Small fixed choices may remain segmented controls.
- Postconditions: Large directories remain searchable without expanding the main form.
- Priority: Must
- Acceptance criteria: Adding many records does not create an equally long row of selection buttons; the owner can search and select each applicable saved record from a dropdown.
- Source: Turn 306
- Status: Confirmed

### FR-075
- Statement: “The system shall maintain reusable driver and truck profiles for load selection.”
- Rationale: Re-entering names and plates for every load is slow and fragments operational history.
- Actors: Owner.
- Main behavior: Require driver name and optionally retain phone, licence number, and notes. Require a case-insensitively unique truck number plate and optionally retain make/model, positive whole-kilogram capacity, owner/company, and notes. Present active drivers and trucks through searchable dropdowns during load entry.
- Alternate and exception behavior: Later profile edits affect future selection display only; every confirmed load retains its original driver-name and truck-plate snapshots.
- Postconditions: Each new load references one saved driver and truck while issued history remains stable.
- Priority: Must
- Acceptance criteria: The owner can create a driver and truck once, find each through a dropdown, select them for a load, and later retrieve the confirmed original name and plate.
- Source: Turn 307
- Status: Confirmed

### DR-025
- Driver profiles shall retain required name and optional phone, licence number, notes, and active state. Truck profiles shall retain required case-insensitively unique plate and optional make/model, positive whole-kilogram capacity, owner/company, notes, and active state. Confirmed loads reference the selected profiles and snapshot driver name and plate. (Source: Turn 307; status: Confirmed.)

### FR-076
- Statement: “The system shall maintain reusable worker and machine profiles for project-report selection.”
- Rationale: Frequently used workers and machines should not require repeated manual typing, while temporary entries must remain possible.
- Actors: Owner.
- Main behavior: Provide a People & Equipment directory with separate Workers, Drivers, Trucks, and Machines sections. A worker requires a unique name and may retain role/trade, phone, and notes. A machine requires a unique name and may retain type/make/model, a unique optional identifier/serial/plate, and notes. Active worker and machine profiles populate their project-report dropdowns.
- Alternate and exception behavior: Project reports also accept manual comma/new-line text. Spaces, commas, and line breaks remain editable while typing; the values are normalized into entries without case-insensitive duplicates. Historical manually entered values remain reusable.
- Postconditions: New project reports can quickly select saved people/equipment or record temporary entries.
- Priority: Must
- Acceptance criteria: The owner can create a worker and machine in the directory, immediately find both in a project-report dropdown, combine dropdown and manual entries, and type spaces, commas, and new lines without the input being rewritten during entry.
- Source: Turn 315
- Status: Confirmed and implemented

### DR-026
- Worker profiles shall retain required case-insensitively unique name and optional role/trade, phone, notes, and active state. Machine profiles shall retain required case-insensitively unique name and optional type/make/model, case-insensitively unique identifier/serial/plate, notes, and active state. (Source: Turn 315; status: Confirmed.)

### FR-077
- Statement: “The system shall track individual project waste dumps and summarize them in daily and completed-project reports.”
- Rationale: Excavation and site work requires a fast count and traceable history of unwanted material removed to other locations.
- Actors: Owner/operator.
- Main behavior: For a selected active project, provide a prominent + Waste Dump action that immediately stores one record with automatic plant-local work date and timestamp. Allow optional material type, dump location, saved truck, saved driver, and notes. Show active daily/project counts and individual history. Automatically include matching active records in the same project/date Daily Report and group completed-project totals by material and dump location.
- Alternate and exception behavior: Details may remain pending after the fast count and be corrected later. A mistaken dump is never deleted; it is permanently marked Cancelled after a warning and required reason, retains its automatic cancellation time, remains visible in history, and is excluded from daily and project totals. Completed projects allow history/summary but no new dumps until reactivated.
- Postconditions: Every active dump contributes exactly one to its project/day count and appears in applicable summaries.
- Priority: Must
- Acceptance criteria: Selecting an active project and tapping + Waste Dump twice creates two separately timestamped records and increases the day count by two. Adding details updates the same records without changing count. Cancelling one with a reason retains it visibly but reduces active daily/project totals by one. The matching Daily Report shows active dump total/details, and the completed-project summary groups all active dumps by material and location.
- Source: Turn 317
- Status: Confirmed and implemented

### FR-078
- Statement: “The system shall create and permanently retain full-size 58 mm and 80 mm Quick Text documents on company letterhead.”
- Rationale: The owner needs a fast general-purpose printable company document whose physical page does not collapse when the message is very short.
- Actors: Owner.
- Main behavior: Provide a Quick Text form with required message and optional title, reference, customer, project, prepared-by name, and signature line. Permit left, center, or right alignment and normal, bold, or notice-box emphasis. Show the current company identity and footer, permit 58 mm or 80 mm selection, assign a unique document number when saved, snapshot displayed company/customer/project data, retain permanent searchable history, and permit later PDF sharing or printing offline.
- Alternate and exception behavior: A message as short as one letter remains normal readable text on a Receipt-like minimum-length page; it shall not create a tiny cropped page and shall not automatically enlarge the message. Longer content expands vertically as required. Project selection automatically associates its customer.
- Postconditions: A saved Quick Text can be found and reproduced with the identity and layout used at creation.
- Priority: Must
- Acceptance criteria: Saving `A` at either supported width produces a normal-sized `A` on a full minimum-length company document. The same record appears in searchable history and can be reopened, printed, and shared. Multiline and long messages preserve line breaks and expand without clipping.
- Source: Turn 323
- Status: Confirmed and implemented

### FR-079
- Statement: “The system shall support open-ended dashboard dates.”
- Rationale: The owner must be able to inspect complete history without inventing boundary dates.
- Actors: Owner.
- Main behavior: In the dashboard Custom period, allow From and To to be cleared independently and provide a visible Clear dates action. Interpret both blank as All dates, blank From as all records through To, and blank To as all records from From onward.
- Alternate and exception behavior: An empty boundary shall not silently become today's date.
- Postconditions: Dashboard filtering supports bounded, open-ended, and all-time analysis.
- Priority: Must
- Acceptance criteria: Clearing both dates labels and calculates All dates; clearing only one applies the other as the sole inclusive boundary. A 10,000-load automated dashboard calculation reconciles its counts and totals within the test performance ceiling without inserting fixtures into the production application.
- Source: Interview turn 382
- Status: Confirmed and implemented; production test-data clauses superseded by FR-080 in Turn 383

### FR-080
- Statement: “The production application shall remove all generated test and demo records and shall not offer controls that can recreate them.”
- Rationale: Walkthrough fixtures must not remain mixed with real operating data as the application moves toward normal use.
- Actors: Owner; system migration.
- Main behavior: Remove the Slice 8, Slice 11, Customer Finance, and legacy report/filter generator controls and repository APIs. During the version-15 database upgrade, delete records carrying the reserved `slice8_test_`, `slice11_test_`, `demo_linked_`, `test_filter_`, and `test_report_` identifiers, including dependent payments, operational records, projects, catalog entries, customers, suppliers, personnel, vehicles, and equipment.
- Alternate and exception behavior: The cleanup shall not inspect visible names or notes and shall not remove ordinary records merely because a user entered words such as “test” or “demo”. Automated tests may continue to use isolated in-memory fixtures that cannot enter the application database.
- Postconditions: Existing reserved fixtures are removed once; no production screen or repository can recreate them; genuine business records remain unchanged.
- Priority: Must
- Acceptance criteria: Upgrading a version-14 database executes the scoped cleanup and advances to version 15. Every known reserved generator prefix is covered, parent records are removed only after dependants, no whole-table delete exists, and Settings, Customers, Loads, Finance, and Project Reports expose no generator action.
- Source: Interview turn 383
- Status: Partially superseded by FR-081 in Interview turn 385; generator removal remains implemented, while physical fixture deletion is withdrawn

### FR-081
- Statement: “Reserved test/demo projects and profiles shall be removed from active use without deleting their linked history.”
- Rationale: The owner wants these entries out of normal workflows but still recoverable through management screens, and physical deletion can violate historical foreign-key relationships.
- Actors: Owner; system migration.
- Main behavior: During the version-15 upgrade, mark reserved test/demo projects Completed and mark reserved customers, suppliers, categories, catalog items, workers, drivers, trucks, and machines Inactive. Preserve linked loads, reports, quarry purchases, fuel movements, payments, opening balances, Quick Text documents, and snapshot fields. Show inactive people/equipment in the Directory with Reactivate controls while excluding them from new-entry selectors.
- Alternate and exception behavior: Never deactivate the own-company customer, never match by visible name or note, and do not treat Completed projects as selectable for new quarry purchases, waste dumps, Quick Text documents, loads, or fuel activity. Completed projects may remain available in project management and historical reporting so they can be reviewed or reactivated.
- Postconditions: Reserved profiles no longer appear in normal operational choices; their history remains valid; the owner can reactivate supported profiles and projects from management screens.
- Priority: Must
- Acceptance criteria: A version-14 database with linked reserved fixtures upgrades to version 15 without a foreign-key error and without DELETE statements. Reserved projects become Completed, applicable profiles become Inactive, the own-company profile is protected, inactive directory profiles expose Reactivate, and all new-entry project/profile selectors return active entries only.
- Source: Interview turn 385
- Status: Confirmed and implemented

### FR-082
- Statement: “The owner shall be able to deactivate and reactivate existing DEMO projects and their loads from Settings.”
- Rationale: Retained walkthrough history must not inflate or clutter normal operational, reporting, dashboard, and financial results.
- Actors: Owner.
- Main behavior: Add a DEMO Record Visibility card to Settings showing the exact number of reserved DEMO projects and loads and whether they are Visible or Inactive. Deactivate sets a reversible archive flag on only those reserved projects and loads. Reactivate clears the archive flag. Database version 16 adds the project/load archive fields and initially archives existing reserved fixtures.
- Alternate and exception behavior: Archiving never deletes records, changes snapshots, or recreates demo data. Reactivating visibility does not automatically change a project's Completed lifecycle status; that is controlled separately in Projects. If no reserved DEMO project or load exists, show a calm empty status and disable the action.
- Postconditions: Archived DEMO projects and loads are excluded from Home calculations, Load History, project lists and selectors, project-report load links, Excel/business report data, linked-load summaries, and load-based financial balances. Reactivation restores their visibility consistently.
- Priority: Must
- Acceptance criteria: Settings reports matching DEMO counts, Deactivate hides every matching project/load across the listed consumers after refresh, real records remain visible, Reactivate restores matching records, and the state survives restart. A version-15 database upgrades to version 16 with archive fields and no destructive deletion.
- Source: Interview turn 386
- Status: Confirmed and implemented

### FR-083
- Statement: “The owner shall be able to plan and track upcoming work in a project-linked schedule.”
- Rationale: Construction work requires a visible daily and short look-ahead plan, not only records created after work occurs.
- Actors: Owner/manager/foreman.
- Main behavior: Provide Project Schedule from Home with Today, Week, 3 Weeks, and All views, an adjustable anchor date, and optional project filtering. Each project name in Projects opens its Project Command Center; its Planning and Today label exposes Project Schedule, whose All-dates view contains only that project's tasks and locks new tasks to that project. A scheduled task requires an active project, title, valid start/end dates, and priority; it may include a responsible person, work location, and notes. Show Planned, In Progress, Blocked, and Completed totals and allow task editing and status progression.
- Alternate and exception behavior: The end date cannot precede the start date. Moving the start beyond the existing end automatically moves the end to the same date. Tasks spanning any part of the selected inclusive date window are shown. Existing tasks remain visible after their project is completed, but the project schedule becomes read-only until that project is reactivated.
- Postconditions: The schedule retains an auditable project-linked work plan that can be reviewed by day, week, three-week look-ahead, or across all dates.
- Priority: Must
- Acceptance criteria: The owner can add a task to an active project, see it in every overlapping date view, edit its details, mark it In Progress, Blocked, Completed, or Planned again, and filter it by project. Pressing that project's name and then its Project Schedule child opens the same task under a project-locked All view, and adding work there needs no second project selection. A completed project's schedule remains visible without edit/progress controls. Invalid or reversed dates are rejected.
- Source: Interview turns 391, 394, 395, and 397
- Status: Confirmed and implemented

### DR-027
- Schedule tasks shall retain stable ID, project ID, title, ISO start/end work dates, Low/Normal/High/Urgent priority, Planned/In Progress/Blocked/Completed status, optional responsible person/location/notes, optional completion time, and created/updated times. (Source: Interview turns 391 and 394; status: Confirmed and implemented.)

### FR-084
- Statement: “Waste Dump Tracking shall count repeated trips without requiring the same driver and truck details to be re-entered each time.”
- Rationale: Repetitive data entry during continuous dumping is exhausting and can lead to missed trips, while separate drivers still need separate accountability.
- Actors: Owner/operator.
- Main behavior: For a selected active project, allow persistent dump counters to be created from one saved active driver and one saved active truck, with optional default material, dump location, and notes. Show each driver/truck combination as a separate card with its own active count for the current plant-local work date. Pressing +1 creates one standard, separately timestamped waste-dump record containing project, driver, truck, and default-detail snapshots.
- Alternate and exception behavior: The same project/driver/truck combination cannot be configured twice. A different driver or truck creates a separate counter. Cancel Last Tap marks the most recent matching active dump Cancelled with its audit time and reason; it does not delete it. Removing the counter configuration does not delete any dump history. The existing one-off dump workflow remains available for exceptional trips.
- Postconditions: Repeated trips are recorded with one tap, daily counter totals reconcile to active underlying waste-dump records, and daily/completed-project reporting continues to use those individual records.
- Priority: Must
- Acceptance criteria: After creating two counters for different driver/truck combinations, pressing the first counter three times and the second twice shows counts of three and two and creates five individual records. Cancelling the first counter’s last tap changes its count to two while retaining the cancelled record. Counts reset visually on the next work date while counter configurations remain.
- Source: Interview turns 392–394
- Status: Confirmed and implemented

### DR-028
- Waste counter presets shall retain stable ID, project ID, driver-profile ID, truck-profile ID, optional default material/location/notes, and created/updated times, with one unique project/driver/truck combination. Counter totals are derived from active waste-dump records for the plant-local work date rather than stored as an independent mutable number. (Source: Interview turns 392–394; status: Confirmed and implemented.)

### FR-085
- Statement: “The application shall provide project-centered, globally reachable navigation without losing the existing colored expandable design.”
- Rationale: Returning to Home for every action and scanning long feature lists slows field work, while the owner wants to retain the established visual identity.
- Actors: Owner/operator.
- Main behavior: Provide Home, Projects, central Create, Records, and More navigation. The orange Create control opens the frequent entry actions. Records and More organize related destinations beneath colored parent labels that expand into numbered child actions using the same interaction and motion pattern as Home.
- Alternate and exception behavior: Home retains Make Receipt, Needs Attention, Plant Overview, and its existing colored operational groups. Existing workflows and Back behavior remain available. Navigation does not alter confirmed records or require connectivity.
- Postconditions: Any frequent entry or record group is reachable without first returning to Home, and related functions remain visually grouped.
- Priority: Must
- Acceptance criteria: From any primary tab, Create opens every confirmed frequent entry; pressing Records or More displays colored parent labels; pressing a parent reveals only its related child labels; and all five navigation labels remain clear at supported mobile widths.
- Source: Interview turn 397
- Status: Confirmed and implemented

### FR-086
- Statement: “The application shall retain an active-project context and provide one command center for each project.”
- Rationale: Most construction activity belongs to one job, and repeated project selection creates fatigue and association mistakes.
- Actors: Owner/manager/foreman.
- Main behavior: Selecting an active project retains it locally and shows a compact context bar with Open, Change, and Clear controls. Applicable Receipt, Daily Report, Schedule, Waste, Quarry, Equipment Fill, and Quick Text workflows begin with that project selected. A project name opens its Command Center with project/customer/location/status/operating period, operational metrics, and expandable Planning and Today, Field Operations, Issues, Photos, All Activity Timeline, Activity by Record Type, and Records and Documents sections. All Activity Timeline starts closed and initially shows the latest 20 project records across all supported types in one newest-first timeline. Optional From and To dates may be used independently or together; date pickers and repository validation prevent a date before the effective project start or after its completed finish date/current date. Applying valid dates queries all matching project activity and shows up to the latest 500 results, while Clear restores the recent overview. Activity by Record Type is organized beneath separate closed-by-default Loads, Daily Reports, Quarry Purchases, Waste Dumps, Fuel Activity, Scheduled Work, Pavement Calculations, Walls, Project Issues, and Site Photos labels. Only types with matching project records appear; each opened type is newest-first and shows up to its latest 50 records so one high-volume type cannot hide another. Fuel activity identifies the filled equipment.
- Alternate and exception behavior: Cross-project screens remain available when context is clear. A completed project can be opened and reviewed but cannot accept schedule changes, new issues, or new direct photos until reactivated. Clearing context never changes records already saved.
- Postconditions: Project-owned workflows open from one consistent page and applicable new forms need no repeated project selection.
- Priority: Must
- Acceptance criteria: Selecting an active project survives navigation and app restart; opening applicable Create actions preselects it; Change and Clear work without modifying records; project metrics reconcile to stored records; and a completed project is visibly read-only. Both Activity parents and all child type labels begin closed. Opening All Activity Timeline shows the latest 20 mixed records; applying a From-only, To-only, or inclusive From/To range shows only records whose project-activity date falls in that period, rejects From after To, rejects dates before project start, and rejects dates after a completed finish/current date; Clear returns to the latest 20. Opening Loads shows only project loads, opening Waste Dumps shows only project waste dumps, opening Quarry Purchases shows only project quarry purchases, and every other available label behaves the same. Fuel rows name the filled equipment. More than 50 loads do not prevent a recent quarry, waste, fuel, schedule, pavement, wall, issue, or photo record from receiving its own label.
- Source: Interview turns 397 and 426–429
- Status: Confirmed and implemented through Turn 429; physical mobile organization/date-filter/fuel acceptance pending

### FR-087
- Statement: “The application shall provide offline Global Search, Needs Attention, and Draft Center tools.”
- Rationale: The owner must find records and unfinished or exceptional work without knowing which original screen contains it.
- Actors: Owner.
- Main behavior: Search across transaction/customer/project/driver/truck/item/supplier/report/Quick Text/payment/waste/schedule/issue identities and text, group results by type, and open the applicable record or section. Needs Attention shall count and route missing reports, blocked schedules, open project issues, unpriced loads, outstanding balances, incomplete waste records, pending synchronization, and saved drafts. Draft Center shall detect meaningful autosaved Receipt, Daily Report, Quarry, Fuel, and Quick Text drafts, permit Continue, and move them to recoverable Trash with Restore.
- Alternate and exception behavior: Search requires at least two characters and remains local/offline. Empty default forms are not presented as meaningful drafts. Moving a draft to Trash does not affect a confirmed record; Trash retains a bounded set of the latest recoverable entries.
- Postconditions: Cross-workflow discovery and unfinished-work recovery are available from Home and More.
- Priority: Must
- Acceptance criteria: Searching a transaction, plate, project, or issue returns the correct grouped result; attention totals reflect database state; each supported draft can be continued; and a trashed draft can be restored.
- Source: Interview turn 397
- Status: Confirmed and implemented

### FR-088
- Statement: “The owner shall be able to retain issues and direct site photos under a project.”
- Rationale: Construction blockers and visual evidence require project ownership and a simple follow-up lifecycle.
- Actors: Owner/manager/foreman.
- Main behavior: Within an active Project Command Center, create issues with required title, optional description/due date, and Low/Normal/High/Urgent priority; resolve and reopen them without deletion. Capture or choose persistent site photos with optional captions. Show both in their project sections and their separate Project Issues and Site Photos labels under Activity by Record Type.
- Alternate and exception behavior: Completed projects show retained issues/photos read-only until reactivated. Cancelling camera/library selection creates no record. Resolution retains issue history and timestamps.
- Postconditions: Project issues and photos remain locally available and enter the synchronization outbox.
- Priority: Must
- Acceptance criteria: An issue can be created, resolved, reopened, and found by global search; a photo can be captured or selected and appears under the correct project and its matching Activity label; upgrading version 17 creates both tables and advances to version 18 without altering prior records.
- Source: Interview turns 397 and 426
- Status: Confirmed and implemented

### DR-029
- Project issues shall retain stable ID, project ID, title, optional description, Low/Normal/High/Urgent priority, Open/Resolved status, optional due and resolution dates, and created/updated times. Project media shall retain stable ID, project ID, persistent local URI, optional caption, and creation time. (Source: Interview turn 397; status: Confirmed and implemented.)

### FR-089
- Statement: “Make Receipt shall show real progress, local validation, and a thumb-reachable primary action while preserving its colored four-stage design.”
- Rationale: Long-form scrolling and a static first-step indicator obscure completion and make correction tiring.
- Actors: Owner/operator.
- Main behavior: Derive completion of Destination, Load, and Price stages from current data; show completed stages in green, current stage in orange, and future stages in the established navy treatment. Display validation below its applicable section and keep a persistent footer with current step, next requirement, and Preview Documents action.
- Alternate and exception behavior: Autosave continues; optional price does not create a false required-field error; final confirmation remains a separate explicit warning and irreversible action.
- Postconditions: The owner can understand progress and reach Preview without returning to the bottom of the long form.
- Priority: Must
- Acceptance criteria: Stage state changes as required fields become complete, returned validation appears in the related colored section, and Preview Documents remains visible during entry without hiding the final fields.
- Source: Interview turn 397
- Status: Confirmed and implemented

### FR-090
- Statement: “The application shall calculate asphalt pavement quantity primarily from paved area and a target spread rate in kg/m².”
- Rationale: The owner's primary field-planning method is kg/m² and must produce the asphalt quantity needed directly.
- Actors: Owner/manager/foreman.
- Main behavior: Under a selected project, calculate the net paved area in m² from length × average width or a directly entered overriding net area. For each separately named asphalt layer/section, select 60, 70, 80, 90, 100, 110, 120, 140, 160, 180, 200, or 240 kg/m² from a dropdown, or choose Custom and enter another positive rate. Calculate theoretical kilograms as `net area (m²) × target kg/m²`, theoretical tonnes as `theoretical kilograms ÷ 1,000`, allowance kilograms as `theoretical kilograms × allowance % ÷ 100`, and planned kilograms/tonnes as theoretical plus allowance. Calculate finished compacted thickness as `kg/m² ÷ compacted density (t/m³)`. When the owner selects or enters a calibrated project/paver loose-to-compacted factor, calculate before-compaction loose thickness as `finished compacted thickness × factor`. Show every result clearly without combining distinct layers, and save/edit the calculation and both thickness values under its project.
- Alternate and exception behavior: Permit zero allowance and an omitted loose-thickness factor. Reject non-positive area or kg/m², negative allowance, and an entered loose factor outside 1.00–2.00. DROMEX shall not assume a universal loose factor; presets are planning choices and the project mix, paver setup, trial strip, approved specification, or field calibration controls. Optional thickness and compacted-density inputs may show an equivalent spread-rate cross-check using `thickness (mm) × density (t/m³) = kg/m²`; disagreement is informational and does not silently replace the owner's entered target. The first calculator does not recommend pavement structure or engineering layer thickness.
- Postconditions: The owner can retain a project-linked pavement quantity calculation whose theoretical and allowed quantities remain distinguishable.
- Priority: Must
- Acceptance criteria: For 3,500 m² at 120 kg/m², the calculator shows 420,000 kg and 420.000 t theoretical. With 5% allowance it separately shows 21,000 kg allowance and 441,000 kg / 441.000 t planned. At 2.4 t/m³, 90 kg/m² shows 37.5 mm finished compacted; selecting a project factor of 1.20 shows 45.0 mm before compaction. Without a factor, the loose result requests a factor rather than inventing one. Each layer retains and reports its own rate and quantities.
- Source: Interview turn 404
- Status: Confirmed and implemented in code through Turn 405; physical mobile UI acceptance pending

### FR-091
- Statement: “The Pavement Calculator shall provide the remaining project quantity, geometry, material, field-control, comparison, and export rules as organized optional tools.”
- Rationale: A construction quantity workflow needs more than one asphalt layer calculation, but each specialized tool should remain easy to find without making the main kg/m² workflow overwhelming.
- Actors: Owner/manager/foreman.
- Main behavior: Present closed-by-default colored labels for variable-width trapezoidal sections, triangle/circle additions and deductions; subbase, base, asphalt-base, binder, and wearing layers; compacted volume, mass cross-check, and granular loose-volume factors; reverse coverage, equivalent kg/m², average compacted thickness, and whole truck counts; prime applied-emulsion and tack residual/applied-emulsion quantities; milling area/volume/estimated mass; crossfall edge difference, longitudinal rise/fall, and sloped surface width; actual delivery progress and quantity variance. Summarize saved project calculations and export them to PDF and Excel.
- Alternate and exception behavior: Zero or missing optional inputs produce no engineering recommendation. Thicknesses, densities, loose factors, coat rates, residue percentage, milling assumptions, payloads, slopes, and actual quantities remain explicit editable inputs. The project engineer, approved drawings/specification, and tested mix/material values control construction.
- Postconditions: The owner can calculate and share the major pavement quantities while retaining each confirmed kg/m² layer/section under its project.
- Priority: Must
- Acceptance criteria: A 100 m section tapering from 6 m to 8 m calculates 700 m² before additions/deductions; 3,500 m² × 200 mm calculates 700 compacted m³ and a 1.20 loose factor calculates 840 loose m³; 420 t at 120 kg/m² covers 3,500 m²; 3,500 m² at 0.30 residual L/m² calculates 1,050 residual litres; 50 mm milling over 3,500 m² calculates 175 m³; 3.5 m at 2.5% crossfall calculates 87.5 mm; 441 t at 20 t payload requires 23 whole trucks; and saved project rows export to readable PDF and Excel files.
- Source: Interview turn 406
- Status: Confirmed and implemented in code; physical mobile UI and generated-file acceptance pending

### FR-PV-1
- Statement: “The Pavement Calculator shall let the paved area be built from several road sections.”
- Rationale: A road is often divided into sections of different widths, and one average width gives a poor area.
- Actors: Owner/manager/foreman.
- Main behavior: Under 1 · Paved area, beside Length × width and Direct net area, a Road sections option holds any number of sections. Each has an optional name, a length, a start width (Width 1) and an end width (Width 2). A section's area is length × (Width 1 + Width 2) ÷ 2 and the net area is the sum of all section areas. A section can be added, removed and duplicated; a new section starts with Width 1 equal to the previous section's Width 2. The area rule, an example and the straight-edge assumption are shown above the first section at all times. The total feeds every area-based result as a typed area does. A saved calculation keeps its sections and reopens in Road sections.
- Alternate and exception behavior: Length must be above zero and each width zero or more; an empty or invalid field is an error that names its section and is never counted as zero; at least one valid section and a total above zero are required. Assumption: the width changes in a straight line within each section; a bending road or an uneven change is split into more sections. Older saved calculations are read exactly as before.
- Postconditions: The saved calculation holds its sections and the total area; the PDF and Excel exports show them.
- Priority: Must
- Acceptance criteria: Section 1 (10 m, widths 4 and 4.4) gives 42.0 m², Section 2 (20 m, widths 4.4 and 6) gives 104.0 m², and the total is 146.0 m²; at 90 kg/m² and 5% allowance that is 13.140 t theoretical and 13.797 t planned.
- Source: Owner request, 2026-10-20 (DEC-518)
- Status: Confirmed; rules, saving, migration 66, the screens, the tool pages and the exports implemented with automated tests; physical review pending

### FR-092
- Statement: “Future camera road measurement shall be an assisted, reviewed input with a manual fallback.”
- Rationale: Phone AR can estimate scaled points, but automatic visual edge detection can mistake road boundaries and an ordinary unscaled photo cannot reliably supply absolute metres.
- Actors: Owner/foreman.
- Main behavior: On supported devices, use AR depth/plane raycasts while the operator marks or confirms left and right road edges. Display measured width, device-support state, and measurement confidence; allow retaking or manual correction; require explicit acceptance before copying the width into a calculation.
- Alternate and exception behavior: iOS scene depth requires supported LiDAR hardware; Android Depth requires a supported ARCore device and enabled Depth. Unsupported, low-confidence, obstructed, or poorly tracked scenes use manual measurement. Camera output never silently replaces saved geometry.
- Postconditions: Accepted camera measurements remain distinguishable from manually entered values and can be compared against physical reference measurements during acceptance.
- Priority: Should
- Acceptance criteria: Pending exact device models and an owner-approved maximum error against tape/survey measurements.
- Source: Interview turn 406
- Status: Feasibility and safe workflow defined; native implementation pending OQ-149

### FR-093
- Statement: “The application shall track planned and actual concrete, filling concrete, stone, and reinforcing-steel use for each project wall and wall section.”
- Rationale: The owner needs to know what was actually consumed in wall construction, including reinforcement sizes, rather than retaining only a geometric estimate.
- Actors: Owner/manager/foreman.
- Main behavior: Create a project-linked wall with a selected reinforced-concrete, mortared stacked-rock/rubble-masonry, or mass/cyclopean-concrete system. Retain separately dated material-use entries under the wall. Concrete entries identify structural concrete, filling/joint concrete or mortar, cyclopean matrix concrete, footing, or coping and record m³ plus optional mix/ticket/load reference. When concrete or mortar is mixed on site, retain its actual cement-bag count and configurable kilograms per bag, sand and gravel/coarse-aggregate quantity in m³ or tonnes, water in litres, and optional admixture in litres or kilograms; keep these ingredients associated with the applicable concrete/mortar purpose and optional saved mix name or batch count. Reinforcement entries record bar diameter in mm, quantity, length per bar or total length, optional grade/shape/mark, and calculated total length and weight using the selected approved unit-weight reference. Stone entries record m³ or tonnes and the applicable density/conversion. Summarize planned, actual, and remaining/variance quantities by material and reinforcement diameter without combining filling concrete with reinforced structural concrete.
- Alternate and exception behavior: Wall ingredients are consumption records only and do not create deliveries, issues, warehouse balances, low-stock warnings, or other raw-material inventory behavior. Allow manual entries and, if confirmed concrete loads are linkable, reuse them without duplicating their quantity. Corrections retain an audit trail. Missing optional price or supplier data does not block quantity tracking. Wall dimensions, reinforcement arrangement, material proportions, and structural adequacy remain approved drawing/engineer inputs; DROMEX performs quantity and usage arithmetic only.
- Postconditions: Opening a project wall shows cumulative actual concrete by purpose, stone use, and reinforcement totals by diameter, together with planned-versus-actual variance.
- Priority: Must
- Acceptance criteria: Cement, sand, gravel/aggregate, water, admixture, concrete, stone, and steel entries appear only in the applicable wall's consumption history and totals and do not change any stock balance. Ready-mix records require finished m³ and purpose; Site-mixed records accept one or more ingredient quantities and optional finished m³; rebar records require diameter, number of bars, and length per bar and show total metres and calculated kilograms separately by diameter; stone records require a quantity and m³ or tonnes. Reinforced-concrete, stacked-rock/rubble-masonry, and cyclopean-concrete walls can be saved under active projects as retaining, boundary/free-standing, or other walls.
- Source: Interview turn 413
- Status: Confirmed and implemented in code through Turn 416; controlled consumption-entry correction, optional volume calculation from wall dimensions, saved purposes, and Daily Report inclusion implemented under DEC-450 to DEC-456 (see "Wall Construction Volume Calculation, Purposes, Corrections, and Daily Report Update"); physical mobile acceptance remains pending

### FR-094
- Statement: “A versioned external acceptance backup shall contain representative linked records for the application's major implemented workflows.”
- Rationale: High record volume tests scrolling and reporting, but recently added workflows also require representative data to reveal grouping, calculation, relationship, export, and detail-screen problems.
- Actors: Owner/tester and developer.
- Main behavior: Generate an encrypted complete-backup file containing 4,000 linked outgoing loads across weighbridge and direct-quantity methods; categorized items including pipes/drainage; customers, projects, suppliers, personnel, equipment, daily reports, quarry purchases, waste trips/counters, fuel, payments, schedules, issues, photos, Quick Text, pavement calculations, walls, and wall consumption. Preserve project/customer/supplier/item/driver/truck/wall relationships and include differing statuses, payment states, quantities, units, dates, signatures, and representative media.
- Alternate and exception behavior: The acceptance dataset remains an external deliberately selected backup and never becomes an in-app production data generator. Restore fully replaces current phone data only after the established separately passworded safety-copy flow. Each revised dataset uses a new versioned filename and does not overwrite the preceding acceptance backup.
- Postconditions: The owner can restore one package and exercise the major screens with realistic linked history, then restore the safety copy to return to prior phone data.
- Priority: Must
- Acceptance criteria: The v3 package decrypts through the normal backup reader, reports database version 23, passes SQLite integrity and foreign-key checks, contains 4,000 loads, 96 pavement calculations, 45 walls, 180 wall-consumption entries, and direct-quantity pipe/block receipts, and restores on the target Android phone without losing the pre-restore safety copy.
- Source: Interview turn 423
- Status: Implemented and automatically validated; physical Android restore and walkthrough pending

### UI-017
- All Pavement Calculator outputs shall use a high-contrast red card or result band with white result text and a darker red boundary. (Source: Interview turn 407; status: Superseded by UI-019 in Turn 409 because the owner found red visually annoying.)

### UI-018
- Expandable parent labels shall display a literal `+` while closed and a literal `×` while open. The content reveal and accent-line animations remain, but the mark itself shall not depend on rotating `+`. The same state marks apply to specialized filter, report, Load History group, and Finance group disclosures. (Source: Interview turn 408; status: Confirmed and implemented application-wide.)

### UI-019
- Pavement Calculator results shall use a dedicated high-contrast deep-teal treatment with white values, pale-teal labels, and a darker teal border. Red remains reserved for errors, danger, and destructive warnings. The result treatment applies to net area, the main kg/m² and thickness outputs, advanced outputs, saved-record chips, and combined project totals. (Source: Interview turn 409; status: Confirmed and implemented in code; physical contrast acceptance pending; amended by DEC-519: result figures and one hero figure instead of filled cards.)

### UI-020
- The Pavement Calculator's `1 · Paved area` and `2 · Spread rate and thickness` input sections shall use the shared colored expandable-label interaction, start closed whenever the calculator opens, display `+` while closed and `×` while open, and preserve entered values when folded. The main calculated-result cards remain visible outside the folded sections. (Source: Interview turn 410; status: Confirmed and implemented in code; replaced by UI-021 / DEC-519.)

### UI-021
- The Asphalt Calculator shall be three pages with progress dots and Back / Next, like New Supplier Load: 1 Area, 2 Rate and thickness, and 3 Result with Save, each with its own coloured header band. More tools, each tool and Saved calculations are their own pages opened from the Result page. Fields use the Open form look with no cards and no stripes, and a fixed bottom bar shows the figures so far. (Source: Owner request, 2026-10-20; status: Confirmed; Phases B and C implemented (the three pages, the tool pages); physical review pending.)

## 20. Appendices

No appendices yet.

## Supplier Loads, Safety, and Report Privacy Update

- The Suppliers workflow shall record any externally supplied catalog item with a snapshotted active measurement unit.
- New supplier references shall use `SUP`; legacy `QP` references and all existing relationships shall remain unchanged.
- Pricing shall present Per Unit and As a Whole choices, keep the amount field labelled Price, permit Unpriced records, and apply whole price once per separately incremented delivery.
- VAT shall support included/excluded treatment and company, zero, or custom rate with an immutable transaction snapshot.
- Reasoned supplier-load correction shall retain field-level original/new audit history and recalculate payment balance; active payments prevent moving the record to another supplier or making it Unpriced.
- Load History shall separate Company Loads and Supplier Loads under one entry point.
- Daily Reports shall store per-present-worker PPE status and missing equipment details.
- Daily Report PDF shall offer No Prices by default and With Prices on explicit selection. Both shall label the configured company as Contractor.
- Daily Report PDF shall support an optional Ministry header, configured globally in Company Settings as a Ministry name and Ministry logo and enabled per report by a `Show Ministry Header` option that defaults OFF (DEC-389). When the option is OFF the PDF shall contain no ministry name or logo and the page-one header shall keep its existing unbranded layout with the report title in its current right-hand position. When it is ON the ministry name and logo shall appear on page one only and never on a later page, as the right-hand identity of the header row with the company name and logo on the left, the report title moving to a strip directly beneath that header row; if only one value is configured the configured part alone shall appear; if neither is configured the app shall warn, naming what is missing, and the PDF shall omit the ministry block entirely. The PDF shall use the ministry values configured at generation time, so changing the global configuration changes regenerated historical PDFs.
- The Ministry logo shall retain its own intrinsic colours as a logo-only exception to the shared orange/navy/cream document hierarchy, and shall introduce no additional application palette. The Ministry block is optional branding that identifies the authority the report is produced for and shall neither replace nor expand the `DAILY PROJECT REPORT` page title (DEC-262 as corrected).
- Daily Report PDF shall split optional Consultant Sign-off output across two placements (DEC-390). **The page-one half of this rule is superseded by DEC-399 and DEC-401**: the Consulting Agency header is now governed by its own independent per-report option and is composed in the institutional header block, not beneath the report title, and it no longer depends on Consultant Sign-off. The clause as originally confirmed read: when the sign-off is ON and a Consulting Agency Name is configured, that agency name alone shall appear on page one directly beneath the report title as an organisational header, never the consultant's personal name; the consultant's personal name and digital signature shall appear together at the end of page two, immediately before the Photo Evidence section. When the sign-off is OFF, neither placement shall render an agency name, a personal name, or a signature. Every behaviour confirmed by DEC-388 is retained: optional and off by default, optional signature, no data deletion when disabled, the explicit `Consultant sign-off incomplete` state naming what is missing, and no signature image while incomplete.
- Company Settings shall hold one optional global Consulting Agency Name (DEC-391), shared by every project and permitted to be empty. **Ownership of this value moves to the PDF Settings screen under DEC-397, and an Arabic name is added under DEC-398.** It shall never affect sign-off completeness: `consultantSignoffState` continues to depend only on the consultant's personal name and signature. ~~A PDF shall use the agency name configured at generation time, so changing it changes regenerated historical PDFs.~~ **This clause is superseded by DEC-417 and DEC-416**: the single global agency becomes a reusable, per-project list of saved agencies (the underlying `company_settings` columns are kept, unused, rather than dropped), and a Daily Report now captures the agency's English and Arabic names as a historical snapshot at the moment it is selected, so a later rename, deactivation, or project reassignment no longer changes a regenerated historical PDF. Ministry and Custom Header are unaffected and remain live-read exactly as this clause originally described.
- Existing non-ministry Daily Report PDFs shall remain visually unchanged apart from the corrected consultant placement above.
- Ministry, Consulting Agency, and Consultant output shall never imply approval, certification, or government endorsement. Permitted field labels are `Consultant name` and `Signature`; the agency name shall carry no verb; wording such as `Approved by` or `Certified by` is prohibited, consistent with the absence of any report approval workflow (DEC-032).
- Home shall display the Company & VAT logo with the packaged logo as fallback.

## Profile Editing, Past Work, and Driver PPE Update

- Fuel fills shall select Machine or Truck before selecting the specific saved profile, and shall snapshot both type and display identity.
- People & Equipment shall allow editing saved machines and trucks without rewriting historical transaction snapshots.
- Supplier delivery item selection shall include only active items explicitly enabled for Suppliers, grouped beneath their active catalog category; empty categories shall not appear.
- Supplier name and contact/tax/address/notes information shall be editable; current directory headings use the current name while confirmed transactions preserve their saved snapshot.
- Cancelled Supplier Loads shall be correctable and reactivatable on the same record with a required audit reason and no duplicate.
- Company loads, Supplier Loads, fuel movements, waste dumps/counters, and Daily Reports shall accept today or permitted past dates, reject future dates, and enforce linked project date boundaries.
- Daily Report PPE shall include selected truck drivers as well as workers, with role shown in PDF and Excel output.

## PDF Settings, Bilingual Document Headers, and Project Information Update

- A dedicated **PDF Settings** screen shall exist under the More tab's Setup group and shall own the Ministry name in English and Arabic, the Ministry logo, the Consulting Agency name in English and Arabic, and the Custom Header text in English and Arabic (DEC-397). Company & VAT shall keep company identity, company logo, contact details, Tax/VAT registration number, receipt footer message, VAT rate, and DEMO record visibility. No moved control shall appear on both screens.
- The Daily Report PDF shall support three independent optional institutional headers, Ministry, Consulting Agency, and Custom Header, each with global bilingual values and its own per-report option, and any combination of the three shall be permitted (DEC-398). A new report shall default all three options to Off, and switching an option off shall never delete that header's stored global values.
- The Consulting Agency header shall be independent of Consultant Sign-off in both directions (DEC-399). The migration adding `show_consulting_agency` shall **backfill** it to on for every existing report whose Consultant Sign-off is enabled, so reports that print an agency line today continue to print it when regenerated; every other existing report and every new report shall default to off.
- English header text shall render left-to-right on the left and Arabic shall render right-to-left on the right with `dir="rtl"` and `lang="ar"`, facing each other (DEC-400). When only one language is configured the layout shall stay balanced with no empty facing column. Arabic shall use a system font stack with no bundled font asset, shall be correctly shaped and ordered in the produced PDF, and long values in either language shall wrap without overlapping a logo, another header line, or the divider.
- Page one shall be composed as a logo row (company left, Ministry right when enabled), then the institutional header text block in the order Ministry, Consulting Agency, Custom Header, then a restrained divider, then the centred Daily Project Report title (DEC-401). Logos shall scale proportionally and shall never be stretched, cropped, or recoloured. Switching Ministry off shall remove the Ministry logo and name only and shall never remove the company logo.
- The Daily Report editor shall expose all three options in one collapsible `PDF Headers` section replacing the existing `Ministry Header` section, keeping the editor at twelve sections (DEC-402). Each control shall state which of its global English, Arabic, and logo values are configured and shall offer a direct Open PDF Settings action when configuration is missing.
- Consulting agencies shall be saved once and reused across projects, replacing the single global name and Arabic name pair (DEC-417). PDF Settings' existing section 02 shall become a manager offering add, edit, search, deactivate, and reactivate; an agency shall never be physically deleted. A newly created agency shall require a non-empty English name; an Arabic name is optional. Duplicate English names shall be rejected by the database on a normalized key (trimmed, internal whitespace collapsed, case-folded), computed and written only by the repository. Each project shall carry an optional, live-read consulting-agency assignment, editable from the existing Edit Project Information workflow, offering every active agency plus the project's own currently assigned agency even if it has since been deactivated, and no other inactive agency. A new Daily Report shall inherit its project's current agency once, as a historical snapshot (DEC-416), at creation; the report's `Show Consulting Agency` switch shall still default to Off regardless. The PDF Headers section shall offer a deliberate report-level override, including an explicit "No consulting agency" choice, and shall state whether the current value was inherited from the project or overridden for this report. A forward-only migration shall seed one agency from any existing global value, preserving an Arabic-only legacy value with an empty English name rather than inventing or copying text into it, and shall backfill existing projects and only those existing reports whose header was already on.
- Global header values and project descriptive information shall be read live at generation time, so regenerated historical PDFs reflect current configuration, while the per-report switches remain stored history and confirmed transaction records keep their snapshotted `project_name` (DEC-403).
- An **Edit Project Information** action shall be reachable from the Project Command Center and the Projects list and shall permit editing project name, location, and notes (DEC-404). It shall exclude customer reassignment, shall leave the protected start-date workflow unchanged, and shall never delete or reassign a record, change a transaction number, rewrite a stored snapshot, alter a payment or financial calculation, change an already-generated document, or break project relationships.
- The Project Financial Review supplier section shall present one visually separated block per supplier showing billed, paid, and outstanding in fixed aligned columns, each material with its delivered quantity, unit, and trip count, and record detail behind a collapsible disclosure (DEC-405). It shall remain presentation-only, preserve every existing calculation, exclusion, and read-only rule, and introduce no combined total, net figure, margin, or profit.

## Wall Construction Volume Calculation, Purposes, Corrections, and Daily Report Update

This section extends FR-093 and closes its pending "controlled consumption-entry correction" item. Physical device acceptance remains pending.

- A Wall Construction consumption record for **Stone** or **Ready Mix** shall offer an optional volume calculation using the same inputs and formula as section 1 "Wall and geometry": length × height × average of bottom and top thickness, less volume deductions in m³, with no allowance (DEC-455, superseding the covered-area approach of DEC-450 before release). Length, height, and both thicknesses shall be greater than zero and deductions zero or more, each with at most three decimals; NaN, infinity, and deductions equal to or above the gross volume shall be rejected. The record shall store the dimensions, deductions, gross volume, and net volume as a snapshot.
- A valid calculated net volume shall fill the consumed quantity (Stone in m³), which the user may still edit before saving; the saved quantity remains the recorded figure. A quantity without a calculation shall display **Entered directly**, never a zero volume, and the calculator shall not be offered for rebar or site-mixed records.
- The six built-in Concrete/Mortar purposes shall remain unchanged. **Add new purpose** shall save a reusable purpose, trimmed and with internal whitespace collapsed, rejecting empty labels, labels over 60 characters, and case-insensitive duplicates of any saved or built-in purpose, and shall select it immediately (DEC-451). A record shall snapshot the saved purpose label. Saved purposes shall not be renamed, merged, or deleted.
- Consumption History shall let the user open a record and choose **Correct This Record**, which prefills every current value and requires a correction reason (DEC-452). A correction shall keep the record's identity, creation time, wall, and project; refuse a no-change correction; append the timestamp, reason, and each changed field's previous and corrected values to the record's correction history; and never duplicate consumption. Totals, summaries, and Daily Report content shall reflect the corrected values.
- The Daily Report shall include a **Wall Construction** section in the editor, PDF, and Excel workbook containing only consumption records whose wall belongs to the report's project and whose used-on date equals the work date, grouped by wall (DEC-453). Like other linked sections, it shall be read at generation time, so corrections appear in later exports while files already exported are unchanged. The PDF shall show each consumed quantity beside its volume calculation (net and gross volume, deductions, and dimensions, or Entered directly, or Not applicable), purposes, notes, and the latest correction reason, keep headings with their tables, repeat table headings across pages, and print a single full-width empty row when no wall work exists. The workbook shall provide the same information with numeric columns left empty when not recorded.
- Database migration 37 shall add the saved-purpose table and nullable purpose and correction columns, migration 38 shall add the nullable volume-calculation columns, and migration 39 shall add the wall layer table, none modifying any existing record; backups shall carry all of this data unchanged (DEC-454, DEC-456, DEC-458).
- A wall shall carry an optional, ordered set of **layers and construction phases**, each with a name, phase order, bottom and top thickness, and optional note, whose thicknesses shall agree with the wall's own bottom and top thickness within 5 mm; a disagreement shall state the exact difference and prevent saving, and entered thicknesses shall never be adjusted automatically (DEC-457).
- A **technical wall diagram** shall be generated deterministically from the recorded geometry and layers whenever it is displayed or exported, as vector drawing on the phone and inline SVG in the Daily Report PDF, with no generated imagery, no stored bitmap, and no external resource (DEC-457). It shall show an elevation with dimensions, a cross-section with the layers in construction order, and a legend of marker, phase, name, and thicknesses; a wall without layers shall still produce a geometry-only figure. Layers shall be distinguishable without colour, thin layers shall stay visible with a stated exaggeration, user text shall be escaped, and the printed measurements shall always be the recorded values.
- The Daily Report PDF shall include the generated diagram inside each wall block, keeping the figure whole and allowing the wall block to move to the next page, and the workbook shall carry the same layer and geometry information as text (DEC-457).

### Wall base, curing, and wall-stage locking

- Every wall section created after this feature shall have a recorded **base**, and wall geometry, layers, and wall-material consumption shall stay unavailable until that base is recorded (DEC-459). **Curing itself shall never gate this: once a base exists, in any status (planned, constructed, curing, or cured), wall geometry, layers, and material consumption shall all be immediately available (DEC-463, superseding DEC-459's earlier cured-confirmation gate).** A wall that existed beforehand shall remain fully usable, shall be shown as "Base not recorded — legacy wall", and shall never be given an invented base or curing date.
- The base shall record its own geometry, material, purpose, quantity, unit, consumption date, and notes, measured independently of the wall. Its volume shall use the same shared formula as the wall, its net volume shall fill the consumed quantity in m³, and any different quantity shall be a deliberate manual override that leaves the calculated volume and geometry snapshot unchanged.
- The base lifecycle shall be planned, constructed, curing, cured, enforced in the domain and by database constraints, with each step carrying its own date and the dates running forwards. Curing shall never complete through elapsed time: confirming a cured base shall require a cured date and an explicit confirmation that the base was inspected and is ready for wall work, worded without "approved" or "certified".
- **Curing is tracked information, not a workflow gate (DEC-463).** A wall-work date may be recorded before, during, or after the curing period and shall never be refused for curing chronology; dates shall be recorded exactly as entered. Reverting a cured base back to curing shall always be allowed, including when wall work already exists above it. Correcting a base's construction, curing-start, or cured date shall never invalidate, block, or remove existing wall work, however that work is dated relative to the correction. Base corrections shall use the same reasoned model as wall consumption.
- While curing is not yet confirmed, the screen shall show a non-blocking, warning-styled (not error-styled) notice — "Base curing is not yet confirmed", with supporting copy explaining that wall planning and work may continue and that curing is confirmed separately — that never requires acknowledgement, never blocks navigation or saving, never clears entered values, and never uses "approved"/"certified"/engineering-endorsement wording (DEC-463).
- The Daily Report shall include base activity on the date it happened, show the stage the base had reached **by that work date** rather than its latest stage, and never show wall work or layers on an earlier base-only report. It shall never hide or suppress wall material recorded while curing was not yet confirmed, and shall print a concise note — "Base curing not confirmed on this work date" — whenever that is the case, without ever claiming the base was cured before its recorded cured date (DEC-463). The workbook shall carry the base geometry, volumes, quantity, override state, status, and lifecycle dates (DEC-459).
- Migration 40 shall add the base table and the legacy-wall flag without modifying any existing record, and backups shall carry base data unchanged (DEC-460).

### Composite foundation model (Stone core inside concrete)

- A base may optionally switch from its single recorded material to a **composite foundation**: an outer volume (the base's own geometry) that may hold a Stone core, with the concrete that fills the rest **estimated, not recorded as poured**, until Ready Mix is itself recorded (DEC-461). Switching to composite mode shall never change or remove the base's own single materialType/quantity recorded before this feature.
- The Stone core shall support two modes: **Simple** (a schematic block placed by a normalized position, the default, whose position never changes its recorded volume) and **Detailed** (a measured sub-geometry — length, height/depth, bottom and top thickness/width, longitudinal and vertical offsets — using the same trapezoid formula as the base itself, with an unbounded transverse offset stored only as a 2D-cross-section reference value, never as a third engineering coordinate). A detailed core shall be refused if it would extend outside the outer foundation's length, depth, or thickness.
- Stone and Ready Mix shall each be recorded as separate, dated, notable entries, each cancellable with a required reason and correctable in place with a required reason and a field-level before/after audit (the same reasoned-correction model as DEC-452). The active Stone total (excluding cancelled entries) shall never be allowed to exceed the foundation's net volume; recording or correcting an entry that would do so shall be refused with the exact numbers, and reducing the base's own geometry below the already-recorded active Stone total shall be refused the same way, never silently clamped.
- **Estimated concrete volume = net foundation volume − active Stone volume**, clamped at zero, recalculated from the current geometry and active records on every read, never persisted as a stale duplicate and never recorded as poured. Once Ready Mix is actually recorded, its active total shall be compared against the estimate as a plain positive ("over"), negative ("under"), or zero ("matches") variance, shown neutrally and never labelled waste.
- The composite foundation diagram shall always draw the Stone core inside the outer foundation boundary, never beside it as an adjacent wall-style layer. The outer boundary shall be an empty outline in single mode or before anything is recorded; filled and labelled "Estimated space — not yet poured" once Stone exists with no Ready Mix; and filled and labelled with the actual Ready Mix quantity only once Ready Mix is actually recorded. A simple-mode diagram shall carry the caption "Schematic placement — not to scale."
- Migration 41 shall add the composite foundation's columns and its `wall_base_composition_records` table without modifying any existing base's `materialType`/`quantity`, every existing base shall default to single mode, and backups shall carry the new columns and table unchanged as part of the whole-database file copy (DEC-462).

### Project → Construction Section → Foundation → Wall (DEC-464)

- A **Construction Section** shall be a named, project-scoped site segment with an optional location/description, creatable inline while recording a foundation. Its name shall be unique within its project after trimming surrounding whitespace, collapsing repeated internal whitespace, and comparing case-insensitively; the same name shall be allowed in a different project; renaming shall change display only, never a linked foundation's or wall's own identifiers; a section shall never be destructively deleted while it holds foundations or walls.
- A **Foundation** shall be creatable independently, before any wall exists for it, carrying its own project, Construction Section, geometry, material, composite composition, and curing lifecycle, using the same shared volume and lifecycle rules as the legacy per-wall base so the two can never calculate or transition differently.
- A wall shall link to its Foundation through a stable id, not a copied name. A Foundation in **any** curing status (planned, constructed, curing, or cured) shall be selectable for a new or existing wall, consistent with the non-blocking curing rule (DEC-463); a Foundation already carrying an active wall shall be refused for a second one, and linking across projects shall be refused, both with an explanation naming the conflict rather than a silent failure.
- The composite foundation model (DEC-461) shall be addressed directly by the Foundation's own id, independent of any wall link.
- The Wall Construction screen shall present a directory of Construction Sections grouped under the chosen project, each showing its Foundations and their status, with inline creation for both; a wall created before this feature (no Foundation, no base) shall remain shown and fully usable in its own unchanged area of the screen. Opening a Foundation shall present a five-stage guided workspace (Foundation, Curing, Wall, Layers and Materials, History and Reports) through a vertical or compact stepper; these stages shall be organizational only and shall never lock access to a later stage for curing reasons, consistent with DEC-463.
- The Simple-mode Stone core shall support direct touch dragging within its drawn cross-section, remaining fully contained inside the outer foundation boundary by construction, changing only its stored position and never its recorded volume; position shall be committed once per gesture, on release. The existing nudge buttons and Reset to Centre shall remain available as a keyboard-safe, non-drag alternative.
- The Daily Report PDF and workbook shall group Wall Construction output by Construction Section, then by Foundation, then by its linked wall or its own activity when no wall is linked yet, preserving every date-scoped honesty rule already required for curing status and material (DEC-463).
- Migration 42 shall add Construction Sections and independent Foundations without modifying, dropping, or renaming `wall_bases` or `wall_base_composition_records`, so migrations 37 through 41 remain exactly as they were and stay safe to replay against an already-current database; every existing wall/base pair shall be preserved and linked automatically, and a wall with no base (a legacy wall) shall remain exactly as it was, with nothing invented for it (DEC-465).

## People Roles, Custom Directories, Supervisor Sign-off, Supplier Load Grouping, and Project Totals Update

Feature branch `feature/android-people-directories-supervisors-totals`, database version 46, decisions
DEC-476 to DEC-481. Not released; no APK built. Physical acceptance pending.

### People roles (DEC-476)
- FR-PR-1: The system shall keep one People directory in which every person has exactly one current role: Worker, Driver or Operator.
- FR-PR-2: Changing a person's role shall edit the same record, keep its id and every other field, append the change to the person's role history, and require confirmation first.
- FR-PR-3: The system shall refuse a new or renamed person whose normalized name (trimmed, internal whitespace collapsed, case-folded) matches any saved person in any role, active or inactive; duplicates that existed before unification shall be kept, flagged, and never merged automatically.
- FR-PR-4: People shall be deactivated, never deleted.
- FR-PR-5: A Daily Report shall offer Workers, Drivers and Operators as separate lists, each built from active people of that role, and shall print Operators as their own People and equipment row and PPE role; the list a name is saved in is its historical role and shall not change when the person's role changes.
- FR-PR-6: Migration 46 shall move every existing worker into People with no loss and keep every existing driver reference valid.

### Driver / Operator on receipts (DEC-477)
- FR-RC-1: Make Receipt shall offer active Drivers and Operators, filterable by role, each shown with their role; Workers shall not be offered.
- FR-RC-2: Confirmation shall snapshot the person's current name and role; a receipt made before this update shall display as Driver without any value being written to it.
- FR-RC-3: A reasoned correction may reassign the person to another active Driver or Operator and shall record the change in the correction history; the person on a signed load shall not be changeable.
- FR-RC-4: The Delivery Authorization, Load History and business workbook shall show the role served.

### Custom directories (DEC-478)
- FR-CD-1: The Owner shall be able to create, rename, describe, reorder and archive directories, and add, edit, reorder and archive their entries (name, optional identifier, optional notes).
- FR-CD-2: Directory names shall be unique among directories and entry names within their directory by normalized key; empty and over-length names shall be refused.
- FR-CD-3: A Daily Report shall let the user select entries of each active directory, with an optional report note, and shall store a snapshot of the directory name, entry name, identifier and note.
- FR-CD-4: The PDF shall print each selected directory under its own heading and omit empty ones; the workbook shall contain a Custom Resources sheet.

### Supervisor sign-off (DEC-479)
- FR-SV-1: PDF Settings shall provide a Supervisors manager: name, optional job title, optional saved signature, archive.
- FR-SV-2: A saved signature shall be validated stroke data stored in the database; it shall never be stored as a file, logged, placed in the sync queue, or uploaded.
- FR-SV-3: A Daily Report shall let the user select zero or more supervisors in order, each by name only or with their saved signature, and shall keep its own copy of the name, title, choice and signature.
- FR-SV-4: The PDF shall end with a Supervisor Sign-off section whose blocks never split across pages, never distort a signature, and present a name-only sign-off as complete.

### Supplier Loads grouping (DEC-480)
- FR-SL-1: A Daily Report's Supplier Loads shall be grouped by item, then supplier, then load, using stable ids.
- FR-SL-2: The PDF shall show a supplier subtotal per unit and an item total per unit, and shall never total across units or items.
- FR-SL-3: Item headings shall repeat across page breaks; subtotal rows shall not split from their values; an all-unpriced subtotal shall read Unpriced.
- FR-SL-4: The workbook shall keep row-based Supplier Loads data with stable ids and add a Supplier Load Subtotals sheet.

### Project Totals (DEC-481)
- FR-PT-1: Each project shall have a Totals destination showing, separately, supplier deliveries, company deliveries, Daily Report recorded use (Used and Transported), fuel per fuel type, and wall and foundation materials per source.
- FR-PT-2: Totals shall be computed by grouped database queries; the screen shall perform no arithmetic.
- FR-PT-3: Quantities shall only be added within one unit; no unit shall be converted; delivered and used shall never be one number; construction sources shall never be added to each other or to Daily Report use.
- FR-PT-4: A difference shall appear only when the same item has delivered and used quantities in the same unit, and shall be labelled as not an inventory balance.
- FR-PT-5: A missing measure shall read Not recorded; each total shall name its item, unit, date range and whether it is delivered or used; a total shall open its contributing records.
- FR-PT-6: Filters shall cover an inclusive date range, item, supplier, unit and All / Delivered / Used; archived items and suppliers shall remain in historical totals.

### Status
Implemented with automated tests (98 files, 1,349+ tests green, typecheck clean). Not yet accepted on a physical device.

## Projects List, Project Totals and Project Screens Redesign

DEC-484. Presentation only: no calculation, schema, record, backup, sync, PDF or Excel behaviour changes. Physically accepted on Android build 22 (2026-09-24).

### Projects list
- FR-PL-1: A project card shall show only the project name, its status in words (Active or Completed), its location, its start date, and the date of its latest recorded work when one exists. A missing start date or location shall read *not recorded*; a missing last activity shall not be shown.
- FR-PL-2: Last activity shall be the latest effective date among Active loads, Active supplier loads, daily reports (work date), Active equipment fuel fills, Active waste dumps (work date), project issues and project photos. Schedule plans and wall or pavement edits shall never count. It shall be read-only and derived; nothing is stored.
- FR-PL-3: The card shall have one tap target that opens the Project Command Center and one Manage control whose sheet offers Edit information, Change start date and Mark completed / Reactivate project, preserving every existing rule of those actions.
- FR-PL-4: Loading, load failure with retry, empty and no-match states shall be explicit; long and Arabic names shall wrap without forced left alignment.

### Project Totals presentation
- FR-PT-7: Each item shall be its own card showing its whole-project Delivered and Used per unit in two separately labelled boxes; an absent measure reads *Not recorded* in its unit.
- FR-PT-8: `+` shall open and `×` close an item's sources, listing suppliers first and the company's own deliveries last, labelled as own loads and not a supplier. A source shall open a focused view of its delivered totals and contributing records, stating that use is not recorded per supplier.
- FR-PT-9: Date, item, supplier, unit and Delivered / Used filters shall sit behind one closed-by-default control that names the covered period and the number of active filters.

### Project Command Center and Project Financial Review
- FR-PS-1: Project Command Center actions shall be separate bordered cards with no coloured side stripe and no ordinal number.
- FR-PS-2: Project Financial Review's Customer Revenue, Supplier Payables and Project Costs, and each supplier, shall be separate `+` / `×` cards, closed by default, with the headline figure visible when closed. Billed, Paid, Outstanding and cost shall each have their own quiet box colour and a written label.

### Status
Implemented with automated tests and physically accepted on Android build 22 (2026-09-24).

## Payments & Balances Account Statement

DEC-482, DEC-483, DEC-485 and DEC-486. Migration 47. Physically accepted on Android build 22 (2026-09-24).

### Account payments
- FR-AP-1: The Owner shall record one real payment once for a customer or supplier account with amount, payment date, method (Cash, Cheque, Bank transfer, Other), optional reference and optional note. It records money exchanged outside the app and processes nothing.
- FR-AP-2: The Owner shall choose how it is applied: Overall balance (unallocated), Oldest unpaid records, or Select records with exact full or partial amounts; each choice shall be explained, and the oldest-first result and the resulting balance shall be previewed before confirmation.
- FR-AP-3: A record shall never receive more than it still owes, a payment shall never be allocated beyond its own amount, and the unallocated part shall stay visible and lower the account balance. Money beyond what the account owes shall be shown as credit, never as a negative balance, and customer and supplier money shall never be netted together.
- FR-AP-4: From an unpaid record the Owner shall be able to Mark paid in full or Record partial payment, see total, paid and remaining, and see every payment that affected the record, including which account payment each amount came from.
- FR-AP-5: A payment with an unallocated amount shall offer Apply unallocated payment: part or all of that amount applied oldest first or to selected records, without changing, cancelling or re-entering the payment (DEC-485).
- FR-AP-6: Cancelling a payment shall require a reason and shall cancel it and every amount it applied together, all kept in history; an amount applied from a larger payment shall not be cancelled on its own.
- FR-AP-7: Every save shall re-read the records' remaining balances and the payment's unallocated amount inside one transaction and save nothing if any check fails; every change shall append a `sync_outbox` audit entry.

### Open Balance cancellation
- FR-OB-1: An Open Balance shall be cancelled, never deleted, through an explicit action requiring a reason; its cancellation time and prior payment status shall be retained (DEC-483).
- FR-OB-2: Cancellation shall be refused while the balance has any active payment.
- FR-OB-3: A cancelled balance shall count toward no amount owed, Attention count, workbook billed total or dashboard balance, shall remain visible in the account's Cancelled balances and in the workbook with Record Status Cancelled, and shall not be restored by payment-status recalculation, backup restore or sync.

### Account statement layout (DEC-486)
- FR-PB-1: Payments & Balances shall list accounts with customer and supplier totals kept apart, search, an All / Customers / Suppliers switch and an *only accounts with a balance owed* filter; each account shows its balance, total paid and open record count.
- FR-PB-2: An account statement shall show the balance with Billed, Paid and Unallocated, one Add Payment action, and `+` / `×` sections for Open records, Payment history, Paid records, Cancelled balances and Account activity (a dated timeline built only from real records, payments, applications and cancellations).
- FR-PB-3: Opened from a dashboard period, the screen shall state the period and keep balances current rather than filtering them.
- FR-PB-4: Project Financial Review shall exclude unallocated payments, which belong to no project, and shall state why a project's Paid can be lower than the account's total Paid.

### Data
- DR-014a: An account payment shall retain party, amount in USD cents, payment date, method, optional reference and note, application mode, Active/Cancelled state, cancellation reason and time, and creation time. Its record allocations are payment entries (DR-014) linked by `account_payment_id`.
- DR-OB-1: An Open Balance shall retain status (Active or Cancelled), cancellation reason, cancellation time and the payment status before cancellation. Migration 47 sets every existing balance Active and links no existing payment.

### Known follow-up
- The Excel workbook's supplier Total Billed does not include supplier Open Balances. This predates DEC-482 and is left unchanged.

### Status
Implemented with automated tests and physically accepted on Android build 22 (2026-09-24).

## Company Totals, Invoices & Bills, Authorized Signers and Company Load Number Series

DEC-500. Migration 48. Implemented with automated tests; tested by the Owner in Expo Go on 2026-10-02; APK acceptance pending.

### Company and Project Totals
- FR-CT-1: Home shall offer a Totals destination showing company-wide totals: Material → Project → Supplier → original records. Project → Totals shall show Material → Supplier → original records for one project through the same views, so a document started from either is the same document.
- FR-CT-2: Delivered (Active Supplier Loads and Active, non-archived company loads) and Used (Daily Report material lines marked Used) shall be shown as separate, labelled measures; Transported stays its own measure. Units shall never be converted or added across; each unit has its own line.
- FR-CT-3: A company load shall appear under "Company loads — own deliveries", never as a supplier. A company load without a project shall appear under "No project — direct customer deliveries". Use is not recorded per supplier and shall never be shown under a supplier.
- FR-CT-4: Only projects, suppliers and materials with records shall appear. A missing measure shall read "Not recorded", never zero. "Delivered minus recorded use" appears only at project level where one unit has both, and is stated not to be an inventory balance.
- FR-CT-5: Recorded value shall add only priced records and state how many records are unpriced.
- FR-CT-6: Filters: inclusive date range, material/item, project, supplier, unit, Delivered / Used / All, company-load number series (including legacy loads), and document status (All / Not included / In draft / Included / Cancelled history). Use is hidden, with the reason stated, while a supplier, series or document-status filter applies.
- FR-CT-7: Each original record shall show its item, quantity and unit, project, supplier or customer, company-load number (or the legacy wording), date and time, transaction or Supplier Load number, supplier ticket, price only where recorded, correction count, cancellation, and its document status; tapping it opens the record's own screen.
- FR-CT-8: Company Load Totals shall group company loads by number series or by item, then by project, then the individual loads, with load counts and per-unit totals, cancelled loads listed apart and never counted, filters for dates, item, project, unit, series and status, and an A4 PDF with repeated table headings.

- FR-CT-9 (DEC-501): Company and Project Totals shall export a PDF of the filters and level on screen, Without prices (default) or With prices; on a records level the PDF is a Loads History listing every load with its totals, headed "Issued to" the supplier (or the single customer), with an optional Project column. It is not a billing document and never changes document status.
- FR-CT-10 (DEC-501): Totals lists shall show each item as its own card; Back from a record opened from Totals shall return to Totals.
- FR-CT-11 (DEC-502): The Project Totals PDF shall optionally include fuel for the Covering dates (per fuel type, per equipment, every fill; prices and cost only with prices), and every Totals PDF shall present each material, fuel and loads history as a separate numbered block with a contents list.
- FR-CT-12 (DEC-503): The Delivery Authorization (PDF, preview and Bluetooth slip, never the Receipt) shall print a Supplier signature under the driver's, taken from a saved active signer chosen as the default for new loads or set per load in Load History; each load shall keep its own unchangeable copy, and the strokes shall never leave the device.

### Invoices & Bills
- FR-IB-1: A document is one of: Customer statement (Internal), Invoice (Official), Supplier statement (Internal), Bill (Official). It is addressed to one customer or one supplier and is Draft, Issued or Cancelled; it is never deleted.
- FR-IB-2: A document may be started from Totals (current filtered results, the Covering date range, or records ticked one by one) or from a customer's or supplier's Invoices & Bills (a date range or records ticked one by one). A review screen shall list every candidate with its item, project, party, date and time, quantity and unit, recorded price, reference and status, allow unticking, show totals per unit, and explain missing prices before a draft is saved.
- FR-IB-3: Records already in an Issued document of the same kind shall be listed apart, naming that document, and cannot be added. A draft never blocks a record. Records outside a date-range selection shall be refused, never silently added.
- FR-IB-4: Issuing shall re-check every record inside one transaction, refuse cancelled or archived records and same-kind conflicts, freeze each record's snapshot, the issuer, recipient, terms, signer and company logo, and only then consume a number `{PREFIX}-{YYYY}-{NNN}` (year of issue). An Official document may use an overriding number, which must be unique.
- FR-IB-5: Cancelling an Issued document shall require a reason, keep it in history with its number, mark its PDF CANCELLED, and free its records. Discarding a draft is cancelling it and consumes no number.
- FR-IB-6: Every view — Home Totals, Project Totals, Company Load Totals, Invoices & Bills, Load History, Supplier Load details and the Daily Report editor — shall read inclusion status from the one link table; ordinary PDF and Excel exports shall never change it.
- FR-IB-7: Invoices & Bills shall be searchable and filterable by status, kind, date range, project, item, number or reference, and current payment status (including overdue).
- FR-IB-8: Payment status on a document shall be read live from Payments & Balances, labelled as current, and never printed.
- FR-IB-9: Business Document Settings shall hold legal and trading name, address, phone, email, website, tax/VAT and company registration numbers, bank and payment instructions, payment terms, footer note, and a prefix and next number per document kind; each draft may override issuer, recipient and terms. Billing contacts shall be saved per customer and supplier. Empty fields read "Not configured" and print nothing. Documents state USD because DROMEX records every amount in US dollars. DROMEX shall make no legal, tax or accounting compliance claim.
- FR-IB-10: The document PDF shall be A4, with the company logo and business identity on the left and the document title, number and dates on the right; parties; lines grouped by project with repeated headings; totals per unit; money totals from recorded prices only with an explanation of unpriced records; terms; the signer; and every record with its load number or legacy wording.

### Authorized signers
- FR-SG-1: Signers (printed name, job title, optional company or department, optional drawn signature, active or disabled) shall be managed from Business Document Settings and never deleted.
- FR-SG-2: Creation, edits, signature changes, disabling, enabling and each use on a document shall be kept in the signer's history.
- FR-SG-3: Issuing shall snapshot the signer as Name only or Name and signature; later changes to the signer shall never change an issued document. Signatures print without stretching. Drawing a signature shall not scroll the page.

### Company Load Number Series
- FR-LN-1: Every company load confirmed from build 26 shall receive one number `{PREFIX}-{NNNNN}` (five digits, no year, one lifetime count per series that never restarts and widens past 99999; DEC-504), generated in the confirmation transaction from its item's active series, or the default `LOAD` series. Numbers issued by builds 23 to 25 (`{PREFIX}-{YYYY}-{NNN}`) are unchanged, and a series' count continues after the number of loads it already issued.
- FR-LN-2: Series have a unique 2–5 letter prefix, a display name, a lifetime count, an active state and assigned items; several items may share one series; an item belongs to one series; the default series cannot be deactivated. A prefix that loads already carry is locked.
- FR-LN-3: A number shall never change after correction, cancellation, project or date change, restore or configuration change, and shall never be reused; every issued number is kept in an immutable history.
- FR-LN-4: Loads confirmed before this release keep no number and read "Legacy load — no generated load number". No number is backfilled.
- FR-LN-5: Make Company Load shall preview the number before confirmation and show it after; Load History, corrections, totals, original-record details, Daily Report PDFs and workbooks, the Completed Project report, the business analysis workbook and Company Load Totals shall show it, and Load History and corrections search it.
- FR-LN-6: The Bluetooth and PDF Receipt and Delivery Authorization shall print "Load No." in bold directly above "Transaction" (nothing is printed for a load without a number), and every Bluetooth document shall centre the company title, address, phone, email and Tax/VAT lines under the title by padding each line to the paper width (DEC-504).

### Data
- DR-487-1: `load_number_series`, `load_number_counters` (per prefix and year), `load_number_issues` (immutable by trigger), `catalog_items.load_number_series_id`, and `loads.load_number` / `load_number_series_id` / `load_number_series_name` (unique, unchangeable once set by trigger).
- DR-487-2: `business_documents`, `business_document_records` (document kind, status and issue date on each link; a partial unique index allows one Issued document per kind per record), `business_document_settings`, `business_document_counters`, `party_billing_contacts`, `document_signers`, `document_signer_events`.
- DR-487-3: All of it is inside the encrypted backup; the issued-document logo is a media-bearing column. Sync-queue entries never carry signature strokes.

### Deferred
- Credit notes and adjustments, discounts, multi-currency, fuel deliveries on supplier bills, a separate document logo, cloud synchronisation of documents, and outstanding or unlinked quantities.

### Status
Implemented with automated tests on `feature/android-totals-documents-load-series`. Tested by the Owner in Expo Go on 2026-10-02 and confirmed working. APK upgrade-install acceptance pending.

## Diesel Batches and Outside Station Fills (DEC-505)
- FR-DB-1: Until the Owner starts diesel batch tracking, deliveries, fills, readings and balances behave exactly as before. Starting tracking creates one Opening stock batch from a new dip reading or the calculated tank balance (labelled calculated); it is not started again.
- FR-DB-2: From then on every diesel delivery is a batch numbered `DSL-YYYY-NNNNN` (arrival-date year, five-digit count, never reused, kept on cancellation), carrying the supplier invoice number (the delivery's ticket field), supplier and price. Deliveries and fills dated before tracking started are "Before batches" and are never assigned.
- FR-DB-3: Fills are allocated first in, first out to batches, derived from the active records in date order: the oldest open batch first or the batch the user chose, splitting across batches, closing a batch at zero. The tank balance is the sum of the batches' remaining litres. Allocation is recalculated after any delivery, fill, reading, correction or cancellation, and a change to an earlier fill's batches is recorded and shown.
- FR-DB-4: A dip reading that differs from the batches is recorded as a visible adjustment on the oldest open batch, spilling to the next if needed; both figures are kept. A fill larger than all diesel is saved, never blocked, with the excess a shortfall and an Overfill Alert until a later delivery covers it or a dip reading resets the tank.
- FR-DB-5: A tank fill's price and cost come from its batch portions; a fill with any unpriced litres keeps no price or cost (never zero).
- FR-DB-6: An Outside station fill records a saved active station, equipment, destination (DEC-438), litres, fuel type, date, an optional receipt number and an optional price for cost history only. It never changes the tank or a batch, has no payment, and counts in equipment, project and Daily Report fuel. Stations are saved, searchable, and deactivated rather than deleted.
- FR-DB-7: Record Fill shall be five numbered steps (fuel source, batch or station, equipment, destination, quantity and date) followed by a "Before you save" panel that states the batch portions, the batch that closes, the tank after the fill and the cost (or that a station fill leaves the tank unchanged, or the Overfill Alert), computed from the same allocation that saving uses. Equipment and stations are chosen only from saved lists; a new station can be added inline.
- FR-DB-8: The Fuel screen shall open on Batches once tracking has started (and as before until then), showing the diesel in the tank and each open batch, the open batches oldest first with delivered, filled and remaining litres, then collapsed Closed batches, Outside station fills, Before batches history and Gasoline; filters for source, batch status, project, company site, station, dates and batch or invoice number, shown as removable chips. A batch page, a project Equipment Fuel view and every fill list use one card per day, newest first, with each fill's source written out. Home shows only one compact line: the diesel in the tank and the batch in use.
- FR-DB-9: The Diesel Batch Report PDF shall show the company from Company Settings (logo, name and contact details) in its header and running title, and shall be exportable from a batch page, the filtered batch list and a project's fuel view, for a batch, project, company site, station or inclusive date range, Without prices by default or With prices (recorded prices only, Unpriced never shown as $0). It opens with the applied filters and the four batch figures, lists fills by destination and day with day and destination totals, and ends with batch totals, the tank, totals by destination and dip adjustments. Gasoline is not part of the diesel report. The fuel workbook adds Fuel Type, Source, Station, Batch Number and Batch Portions to every fuel row, plus Diesel Batches (filtered by arrival date) and Fuel Stations sheets with stable identifiers.
- FR-DB-10: The Fuel Management History tab shall show a summary (delivered in, filled out, dip adjustments, diesel in tank) and one card per day, newest first, holding that day's deliveries, dip readings and fills grouped by destination, with litres in and out in the card header; cancelled records stay visible, struck through with their reason, and never count; every record opens when tapped. The Usage tab shall show fuel used by source with cost, totals by destination and by source, filters, and fills one card per day; tapping a project, company site or Unassigned shows only its fills and exports a Diesel Batch Report of just that destination.

## Quantity Targets per Project (DEC-522, named by DEC-523)
- Naming (DEC-523): on screen and in every export this feature is Quantity Targets and an item is a Target; "contract item", "contract quantity" and "over contract" below read as target, target quantity and over target.
- FR-CQ-1: A project shall hold contract items taken from the tender: a name, one unit, a contract quantity above zero, an optional contract price per unit, and one or more linked Catalog materials. One item may list several materials and one material may sit in several items of the same project. A removed material link is marked removed and kept; links that are never used are not removed automatically. A material that has loads counted in the item cannot be removed until those loads are moved or removed.
- FR-CQ-2: Used shall equal the Active company loads plus the supplier loads that the Owner linked to the item, in the item's own unit, plus the item's adjustments. Company loads use the billed quantity in the unit Project Totals uses (the direct unit, or the conversion's output unit); supplier loads use their quantity and unit. Used is read from the loads each time and never stored, so a correction or a cancellation shows at once.
- FR-CQ-3: Units shall never be converted. A linked load in another unit, or without a quantity, stays linked and is listed as Not counted with its reason, and is never added to Used. Both units shall be shown side by side wherever a load meets a contract item.
- FR-CQ-4: A load counts toward at most one contract item, chosen by the Owner. In Make Receipt and in step 2 of New Supplier Load, the only candidate (an item of the load's project that lists its material, not cancelled) is preselected and can be changed; with several the Owner picks one; with none the load saves as Not linked to a contract item. The choice is hidden until the project has contract items, a pick is asked only when several items fit, each item of a multi-item delivery note has its own choice, and a supplier truck counter +1 Trip keeps the item of the trip it copies (unlinked if that item was cancelled since). The link is saved in the load's own transaction; a choice that does not fit (another project, a material the item does not list, a cancelled item) saves nothing. The choice never slows or blocks either flow beyond that one pick. The printed receipt, its PDF and the Delivery Authorization stay exactly as they are: nothing about contract items is printed on them.
- FR-CQ-5: Loads recorded before this feature, or saved unlinked, can be linked later from the item page, only to an item of their own project that lists their material, with a reason kept in the history. A load can be moved to another item or removed from an item, each with a reason kept in the history of both items; the load itself is never changed or deleted.
- FR-CQ-6: When a correction moves a linked load to another project (or to no project), or changes its material to one the item does not list, the link shall be removed automatically and the item's history shall say "Project changed in correction" or "Material changed in correction". A quantity, date, driver, truck or price correction keeps the link.
- FR-CQ-7: Each item shall show Allowed, Used, Remaining and percent used (one decimal), and, with a contract price, the value used and remaining. Warnings appear at 90% and at 100% of the contract quantity, judged on the true ratio, never on the rounded percent. A warning never blocks a load; going over 100% is allowed and shown as Over contract with the quantity over.
- FR-CQ-8: Finish marks an item Complete with a day (today or a past day). The leftover (the quantity not used, never below zero) is recorded as a saving, and with a contract price as money (leftover × price). An item still in progress shows its remaining saving only as an estimate. A load dated after Finish still counts as used and the item shows a visible flag. A finished item can be reopened with a reason.
- FR-CQ-9 (honesty rule): The app shall always show the true quantity used. The work status (Complete) and the quantity used (for example 80.0% of contract) are separate figures, both shown on the item page and in every report. No screen or export may show a used quantity or percent different from the loads plus the visible adjustments.
- FR-CQ-10: An adjustment is its own line, plus or minus, with a required reason, date and time; it never changes or deletes a load, cannot take Used below zero, and is reversed only by a new adjustment with its own reason. Every item shows the quantity from loads, the adjustments and the resulting Used separately.
- FR-CQ-11: Everything about an item can be corrected as a new audited change, never an overwrite or a deletion: name, quantity, unit, price and materials (a reason is required once loads or adjustments count), reopening (reason) and cancelling a mistaken item (reason; it stays listed and leaves the totals). The history and the adjustments are append-only in the database.
- FR-CQ-12: The item page shall list its loads counted grouped by day, newest first, each day with its number of loads and its counted total (closed with + / open with ×), filterable All / Company / Supplier. Each load shows its number, time, Company or Supplier, material, quantity and unit, truck and driver, and the customer or the supplier and ticket; a Not counted load shows why; cancelled loads are listed apart. Tapping a load shows its details with Edit load (the existing reasoned correction), Move to another contract item, Remove from this contract item and Open the full load.
- FR-CQ-13: The project shall show a summary: overall percent used (weighted by contract value when every item has a price, otherwise the average of the items), items complete, the saving of finished items, an estimated saving of items in progress, and the savings and overruns ranked largest first. The Project Command Center shows a Contract Quantities card, closed by default.
- FR-CQ-14: The Contract Quantities report (PDF and Excel) shall carry the chosen header company's logo, name and contact details like the other PDFs, with the same export options: Header company (Plant Company or Project Company, remembered for the project), Customize header for this PDF only, and Without prices or With prices. With prices (internal) shows per item the materials and unit, contract quantity, from loads, adjustments, used, remaining, percent used, status, leftover and saving (estimates marked), the project summary, savings and overruns ranked, and the Not counted loads. Without prices (client-safe) leaves out prices, values and savings only; its quantities and percentages are identical. Tables use a line between every column and heavier lines between the Contract, Use, Balance and Saving groups. The PDF is A4 landscape with Page x of y and a running title, and ends after its last table with no Notes list (DEC-538); the workbook has Report Info, Contract Items, Not Counted and Data Dictionary sheets with numeric columns.
- FR-CQ-15: Data: migration 67 adds `contract_items`, `contract_item_materials`, `contract_item_adjustments` and `contract_item_history` (the last two append-only by trigger) and a nullable `contract_item_id` on `loads` and `quarry_purchases`; every existing load stays NULL (not linked). The four tables are in the backup counts; a backup copies the whole database, so they back up and restore with it. Every change writes a `sync_outbox` entry in the same transaction. Tender-file import is out of scope.
- FR-CQ-16 (DEC-537): The Daily Report shall show, in a Quantity Targets section after Loads Delivered, each target that received a load or adjustment on the work date with Used today, Total used and % complete as of the end of that date, and a whole-project percent across all live targets. Later loads are ignored, so an issued report keeps its percent. The section is on screen always; the PDF and Excel include it, and its whole-project row, only while their stored switches (default on) are on. Wall Construction has the same stored include switch (default on) for the PDF and Excel. No migration; honesty rule FR-CQ-9 applies to every figure.
- FR-CQ-17 (DEC-539): The Project Totals PDF shall offer a Quantity Targets choice (Leave out by default). When on, each material block shows, for each target that lists the material in the project, the target quantity, the quantity counted toward it and the % complete, as of the To date or now, in the target's own unit. A material without a target is unchanged. The figures are the target's own and equal those on the Quantity Targets page (FR-CQ-9).
- FR-CQ-18 (DEC-540): The Completed Project Report shall print, in Section 01 after Delivered materials, a Quantity targets table (quantity, total used, remaining or over, % complete, status) for every live target, and a Whole project row, each controlled by the Daily Report's saved switches (default on). The figures equal those on the Quantity Targets page (FR-CQ-9), in each target's own unit. A project with no targets, or with the switch off, is unchanged.
- FR-CQ-19 (DEC-556, Phase 1: data and rules): A target shall have a tracking mode stored on it: Automatic (FR-CQ-2, unchanged and the default for every existing target), Linked manual or Manual. For the two manual modes Used shall equal the sum of the target's site entries plus its adjustments; linked loads are never counted, and a Linked manual target shall also expose what its linked loads delivered in each material's own unit, never added to Used. A site entry shall be a dated amount in the target's unit with an optional note, append-only; a negative entry needs a reason and cannot take Used below zero; its date is today or a past day and not before the project began; it counts on its own date. Percent, warnings and value shall be computed identically for every mode, and nothing shall block an entry. Data: migration 69 adds `tracking_mode` and `entries_segment` to `contract_items` and the append-only `contract_item_site_entries` (in the backup counts); each entry writes a `sync_outbox` entry (`contractSiteEntry`) in its own transaction. Mode switching (Phase 3): Automatic to a manual mode saves the quantity counted from loads as an opening entry so used never resets to zero; a manual mode back to Automatic needs the Owner's confirmation, the site entries then stop counting but are never deleted (they stay in their own segment); the two manual modes share their entries; earlier dates keep reading the way the target was tracked then. Every report that prints a target (Daily Report, Company Daily Report, Project Totals PDF, Completed Project Report and their Excel sheets where they have one) shows the AUTOMATIC, LINKED MANUAL or MANUAL badge beside the target name, read for the date of the report; the figures are unchanged (Phase 4).
- FR-CQ-20 (DEC-559): A Linked manual target shall list the records of its linked loads, grouped by day with each record's own amount and unit, with day and overall totals per unit and the same open, Edit, Move, Remove and Link older loads actions and reason rules as an Automatic target. These records shall not change Used and shall not be presented as errors or as counted.
- FR-MR-01 (DEC-524): Make Receipt shall be four steps, one at a time, in the New Supplier Load look: Who and where, What left, Price (optional), Review and sign, with the TOTAL / Cancel-or-Back / Next bar. Next shall stop only for the checks of the current step; step 4 shall list every detail of the load with Change on each line, show the supplier and driver signatures and notes, offer Preview documents, and confirm with the existing irreversible warning.
- FR-MR-02 (DEC-524): The driver signature pad on Make Receipt shall be larger than before, and the strokes shall be fitted into the printed signature box without stretching before saving. Fields, validation, autosave, load number, VAT, Quantity Targets, printed documents and stored data are unchanged (no migration).
- FR-SL-COR-01 (DEC-525): The Supplier Load correction shall be a list of the load where each line opens its own small sheet; a changed line shall show the old value crossed out beside the new one; Review shall list the changes and ask for the required reason before saving through the existing audited correction. Cancel this load shall be its own screen with a required reason and confirmation, and shall not be offered for a cancelled load.
- FR-SL-COR-02 (DEC-525): A Supplier Load's date shall be correctable with a required reason and an audit entry holding the old and new date, under the same date rules as a new load. The load number and the time of day shall not change. A date change shall be refused while the load is in an active Stock batch.
- FR-UC-01 (DEC-526): Units & Conversions shall show Units and Conversions as two tabs with counts, one list at a time, with one-line rows (a conversion shown as its rule), search above 8 items, collapsed Inactive rows with Reactivate, and one fixed Add button that follows the tab. Remove shall be in each edit form with the existing confirmation and outcome (delete when unused, otherwise move to Inactive). All fields, uniqueness checks and calculations are unchanged.
- FR-UC-02 (DEC-526): The Add / Edit conversion form shall read as the rule: the rule shown large and updated as it is typed, From and To each with an Amount and a Unit and "equals" between them, the Conversion name, and Decimal places as buttons 0 to 6. A unit shall be chosen from a list that opens inside the form (with search above 8 units), never from a second pop-up. Saving and validation are unchanged.
- FR-BB-MIX-01 (DEC-527): The Bitumen Batch Report and the batch page shall show the total tons of asphalt mix behind the loads counted in the batch (Mix column total and Est. used note on the report; Asphalt mix made line and Est. used note on the page), with the number of loads. Cancelled, reversed and unknown-weight loads are excluded; tons are never added to kilograms.
