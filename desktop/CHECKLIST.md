# DROMEX laptop vs phone: checklist

Written at the end of the last phase. The phone side comes from reading every screen of the phone app (68 screens, about 376 buttons). The laptop side comes from using the real laptop program with test records.

Key: **Works** = used on the laptop and the result was right. **Same code** = the screen is the phone's own code and I opened it, but did not press every button on it. **Differs** = works, but not identically. **Not tested** = I could not try it here.

## Screens and actions

| Phone area | Laptop |
|---|---|
| Bottom bar, project bar, Create sheet | Works |
| Home, groups, dashboard, Company Daily Report card | Works |
| Records and More hubs, Search, Needs Attention | Works (search for "AGG" found loads, suppliers, customers) |
| Draft Center (continue, trash, restore) | Works, including unfinished fuel forms |
| Make Receipt, confirm, Bluetooth/LAN print, PDF, QR, 58 and 80 mm | Works. Printing goes to a COM port or LAN printer (see below) |
| Load History, cancel load, signatures, re-print | Works |
| Correct Confirmed Loads (price correction with reason, history kept) | Works |
| Suppliers: add load, +1 trip counters, cancel, reactivate, PDF, statements | Works |
| Projects: create, edit, complete, reactivate, Command Center | Works |
| Project issues, site photos, Financial Review | Works. Photos come from a file window (see Differs) |
| Quantity Targets: add, link older loads, adjust, finish, PDF, Excel | Works. Linking and adjusting need a reason, as on the phone |
| Daily Reports (workers, PPE, photos, Arabic, PDF, Excel) | Works |
| Company Daily Report, attendance | Works |
| Schedule (add, edit, status) | Works |
| Asphalt Pavement Calculator, PDF, Excel | Works |
| Walls and foundations: section, foundation, lifts, stone phase, concrete, diagram | Works. Mouse dragging of the stone works after a fix made in this phase |
| Foundation curing, link or create wall, history, wall layers | Same code |
| Waste dumps and history PDF | Works |
| Fuel: delivery, truck fill, outside station fill, gauge, price, sites, stations, PDFs | Works |
| Fuel batches, close/reopen, edit batch | Same code |
| Bitumen: delivery, fill, asphalt rules, batch PDF | Works |
| Stock: batch, use, usage rules, report PDF and Excel | Works |
| Customers, create, deliveries PDF | Works |
| Payments & Balances: partial payment, cancel payment, opening balance | Works |
| Invoices & Bills: draft, issue, PDF, cancel with reason | Works |
| Company Totals, Load Totals, Project Totals, PDFs | Works |
| Reports Center: all six Excel workbooks | Works |
| People & equipment, custom directories, groups | Works (add and edit tried); moving entries into a group is the phone's code |
| Item catalog, Units & Conversions, Load number series | Works (new item, unit and series saved) |
| Company & VAT, logo, signers, PDF Settings, Quick Text | Works |
| Appearance (own picture) | Works |
| Backup & Restore | Works. A phone backup opens on the laptop, and a laptop backup opens on a phone with build 55 or newer. The warning with both dates and record counts shows before a restore replaces newer records |
| Receipt printer screen | Differs: Windows pairs the printer, the app then uses its COM port, or a LAN address |
| Account | Signing in only, to the one server the program was built for; off in a build without a server |

## Differs, with the replacement

- **Camera.** "Take photo" opens the Windows file window instead. Replacement: pick a photo file.
- **Share sheet.** There is no WhatsApp or email sending. Replacement: a Save As window; send the saved file yourself.
- **Back button.** There is none on a laptop. Replacement: the on-screen Back button, and Esc closes a pop-up.
- **Fonts and wrapping.** The laptop's letters are slightly wider, so some lines wrap differently, and A4 reports may show footer page numbers.
- **Dates** follow the laptop's Windows settings.
- **Signature pad** says "your finger"; you draw with the mouse. I did not change the wording without your OK.
- **Daily report PDF:** the heading "Site notes and follow-up" can land alone at the bottom of a page.

## Not tested

- Quick Text "System Print" (opens the Windows print window; the code is connected, but I did not send anything to a real printer).
- A real print on your printer. A stand-in printer showed correct output, including the QR code. I still need your printer model or a photo of its self-test slip.
- Dragging a signature or diagram on a touch screen.
- Restoring a laptop backup on a real phone with build 55. Before that, the phone-side opening was proved with the app's own code only.

## Fixed in this phase

- Foundation and lift diagrams: dragging used to highlight text, and the lettering was a different typeface so captions overlapped. Both fixed, with a test.

## Before going online (not built)

Needed first: separate logins, permissions (including who may cancel or correct), a change history, encrypted connections, server backups with a tested restore, and a way to block a device.

How phone and laptop avoid lost entries and duplicate receipt numbers: every record gets its own unique ID created on the device, so two devices can never overwrite each other. Receipt numbers come from a number range reserved for each device, so numbers never repeat even with no internet. Changes are queued on the device and sent when it reconnects.
