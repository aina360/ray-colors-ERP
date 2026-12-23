# Decisions and open questions

What the build assumes where *Store Module Build Guide v2* is silent or disagrees with itself.
"Provisional" means it works this way today but needs an answer from Ray Colors.

## A. Where the guide disagrees with itself

| # | Conflict | What is built | Cost to change later |
|---|---|---|---|
| A1 | A lot belongs to **exactly one pool** (2.1), but QC clears **part** of a lot (3.4), so 4,000 kg is in RM while 1,000 kg is still in Quarantine | The cleared part becomes a child lot in RM with the same lot number, cost, origin date and supplier batch, linked to its parent | High |
| A2 | Approver is "never the raiser" (3.5), but "a head raising it himself needs no second approval" (6.2) | A head's own spot correction posts at once, marked `raised_by_head`. All other self-approval is refused. Audit corrections always need a head, then Management | Low |
| A3 | "His **own** head approves" (6.2) against "**any** head may approve" (5) | Any head, as one check on `positions.is_head` | Low |
| A4 | "Every round covers all nine pools" and "the counter is never the custodian" (6.8) | Both enforced. So the RM and FG Store Heads can never be given a round; Production, QC, Technical Heads and Management can | Low |
| A5 | `material_issues.reservation_id` is single, but one issue can use a pinned and an item-level reservation | A `reservation_consumptions` table links them | Low |
| A6 | A reservation belongs to a work order (3.5), but Dispatch must reserve finished goods too (17) | A reservation is held by any document: a type and a reference | Low |

## B. Provisional answers

| # | Question (guide section 16 number) | What is built |
|---|---|---|
| B1 | Work orders in Phase 1 (Q1) | Minimal table: number, lot number, product, planned kg, target date, status |
| B2 | When a production lot number is given out | When the work order is created. Everything that comes out of it carries that number. A cancelled work order keeps its number |
| B3 | Purchased lot numbers (Q10) | Own series: `P00001`, `P00002` … |
| B4 | Late landed cost (Q2) | Cost is write-once. No adjustment mechanism yet |
| B5 | Non-moving flag (Q4) | Only issue, sale, dispatch or sample counts. Transfers and bay changes do not |
| B6 | Issues during an audit count (Q5) | Snapshot is kept; net movement up to the moment the count is **entered** is added. Counts should be entered promptly |
| B7 | Which lot takes an audit shortfall (Q6) | The person raising the correction chooses |
| B8 | Transit shortage (Q7) | Needs a note, posts as its own movement, shows on the transfer line. **No approval is required yet**, and it is not in the difference register |
| B9 | Receiving more than was sent | Refused. Receive the sent quantity and raise a correction, so extra stock has a head's approval |
| B10 | Management approval limit (Q11) | Every audit correction. Spot corrections of any size need one head only |
| B11 | Who may reverse a movement | Heads only |
| B12 | Who may enter for which pool | An incharge only for their position's pools; heads for any. The pool list in `seeds/01_masters.sql` is **our guess** |
| B13 | Reserving more than is in stock | Allowed; free stock goes negative |
| B14 | Moving between bays of one godown | One step, no challan |
| B15 | Who decides for QC | Only positions marked `can_release_qc`: the QC Head, the Technical Head, the Lab Incharge and Management. Store heads cannot clear material. Management can be switched off in Setup, Positions. *(Management was added on 19 Dec so that it can enter everything itself.)* |
| B16 | Who loads the opening balance | Any head prepares the draft. Management approves, but not lines they entered themselves, so a second Management user may be needed. Then it is locked for good |
| B17 | Opening lots without a number | Own series: `OB00001`, `OB00002` … A 5-digit old lot number cannot be above the "last lot number used" |
| B18 | Material return | Into the same lot it was issued from, at its old cost and age, never more than is still out. Only while the work order is open. It does not bring back a used-up reservation |
| B19 | Audit counters and the book figure | Hidden on the count list until the count is entered. This is on the screen only; the API still returns it |
| B20 | Issue from several places | All of it posts or none of it does |
| B21 | Who gives out sign-ins | Management, in Setup. They see a temporary password once; the person must choose their own (10 characters or more) at the first sign-in. Nobody can reset their own this way |
| B22 | Wrong passwords | After 5 wrong tries in a row the account pauses for 15 minutes. A new temporary password lifts it |
| B23 | How long a sign-in lasts | 12 hours without use, 7 days at most. Changing a password signs out every other device. Switching a person off signs them out at once |
| B24 | Who sees costs | Everyone who can sign in sees cost per kg and stock value. **Ask Ray Colors whether incharges should** |

## B2. The work order sheet (from Ray Colors' Excel)

We had a picture of the sheet's column headings, not the file, so how each figure is worked out is our reading. **Ask Ray Colors for the Excel file itself**, with its formulas, and check each row below.

| Column | How the ERP works it out |
|---|---|
| Lot number | The work order's lot number, given out when the order is made. The WO number is kept beside it |
| Timestamp | When the order was made, and by whom |
| Quantity required, required by date, special production and packing instructions, remarks | Typed in when the order is made. A head can change them later; every change is kept with its reason |
| Rework quantity from finished goods | The FG planned for rework into this lot. It is shown as typed. What was actually issued from FG is in Total FG issued. It does not change pending production |
| Completed till date | Everything recorded as produced into FG under this lot |
| Pending production | Quantity required − completed |
| Quantity adjustment to complete WO | A head's figure, with a reason: a few kg short accepted (plus) or more wanted (minus) |
| Final pending | Pending production − adjustment |
| The link column | Opens the lot's job card, which can be printed |
| Status | Not started, In production, Late (past the required date), Ready to close (final pending is 0 or less), Closed, Cancelled |
| Total RM / FG / washing issued, total rejected used | What was issued from that pool, less what came back. Chips, reusable and off batch issued count in Total |
| Washing given, scrap added, reusable given | Recorded as coming back from production into that pool. Chips and off batch count in their Total |
| Difference (material issued vs submitted back) | Total issued − completed − total given back |
| # | We read it as the difference as a percentage of what was issued. **Ask** |
| Amount | We read it as the value of the difference, at the average cost of what was issued. **Ask** |

What comes out of production goes into stock under the order's lot number, at the average cost of what had been issued to it when it was recorded. Washing, scrap and reusable are recorded under the product's own item. Each keeper records what reaches their own pool; a head can record any. An entry can be reversed from Store's Movements screen until the order is closed.

## C. Gaps the guide does not mention

- **Logo.** We use the RAY Masterbatches & Compounds logo Ray Colors sent, and its purple, magenta and red. It came as a small picture (250 px wide), so it looks soft on sharp screens. **Ask for the logo as an SVG or a large PNG.** The older grey Ray Colors logo is not used.
- **One sign-in on a shared computer.** People must sign out when they leave it; otherwise the next entry is in their name.
- **QC samples.** Testing uses up material, but Quarantine and RM have no route to Sample. Today a QC sample of incoming material cannot be recorded.
- **Returns of Chips, Washing, Reusable and others.** Unprocessed material can return only to RM.
- **Packing materials.** `PACKING` is an item type, always in kg, but none of the nine pools is for it.
- **Scrapping RM and purchase returns** need no approval in the guide, although Management "approves anything financial".
- **Lot numbers run out at 99,999.** The database refuses to go past it.
- **A challan has no GSTIN, HSN code or value.** We need the legal entity details (Q13) and a decision on e-way bills (Q9).
- **Changes to masters** (renaming an item, changing a position) are not logged. Only stock movements are.
- **Node 20** (guide section 7) reached end of life in April 2026. We use Node 22 or later.

## D. Limits worth knowing

- The database trusts `app.user_id`, which the API sets. Anyone holding the `rc_app` password can claim to be any user, so that password must be guarded like an admin password.
- `rc_owner` is for migrations only. It cannot delete rows through normal SQL, but as schema owner it could remove the guards.
- The view `stock_mismatches` lists any balance that does not equal its own movements. It must always be empty. Anything in it shows at the top of Reports.

## E. From Ray Colors' own sheet (Ray Operations)

What their sheet does that the guide did not ask for, and how we read it (docs/excel-store-comparison.md). **Confirm each.**

| Question | Our answer for now |
|---|---|
| Which stock counts against the minimum level? | Free stock (less reservations) in the pool the item is used from: RM and packing in RM, chips in Chips, finished goods in FG. Quarantine is shown but does not count |
| What lot number does a customer return get? | The lot it was sold under, as in their Rejected Material sheet. It keeps that lot's cost. A lot from before the ERP needs its cost typed in |
| Who receives a customer return? | Whoever keeps Rejection (the Off Batch / Rejection Incharge), or any head |
| Does a trial or R&D run need a work order? | No. It goes out to "Trial / R&D" with its reference, from any usable pool, by whoever keeps that pool |
| Which movements need a reference? | Dispatch, sample and trial: the invoice, DC or trial number. A scrap or off-batch sale may go without, as the guide's rule 8 has it |
| Washing categories | Their sheet sorts washing by colour. The demo adds White, Yellow, Brown, Violet and Blue beside the guide's four; Ray Colors adds the rest on Setup |
| Job work and returnables (from their dispatch design) | Store sends them out and takes them back: Store → Out and back. While away they stay in stock as "Out to come back". Quarantine material cannot go out |
| What comes back from job work | The same lot, at the same cost. If the process changes the material into a new item, tell us: that needs a new lot and is not built |
| Process loss and material that never comes back | Loss is entered on receipt with a note. A head closes an outward to write off what is still out, with the reason |
| ITC-04 | Built from the job work entries: sent, received, process loss, written off, with the job worker's GSTIN, state, HSN and value. Value is kg × the lot's cost unless typed. Confirm the CA wants this layout |
| Units | The demo godowns are named Unit 1, Unit 2 and Unit 3, as in their sheet. Bays A, B and C are still only in the demo |
| New positions | Sales Head, Sales, Accounts, KD Office and Security are added, with no pools. They do nothing in Store; the Sales module will give them their work |
| Must the bag count match the standard pack? | Not checked today: 1,000 kg of a 25 kg pack is accepted in 39 or 41 bags, because bags may not all weigh the same. Only impossible packing (more loose kg than the total) is refused. Ask Ray Colors whether a count that cannot fit the standard pack should be refused or only warned (found while testing, G4) |

## F. Sales, first part (from their dispatch design)

Started with these defaults while the client's answers are awaited. **Confirm each.**

| Question | Our answer for now |
|---|---|
| Replace their Ray Dispatch app, or run alongside? | Alongside, until they choose to switch. Nothing is copied from it |
| Is there a "Supabase ERP"? | Not known. Nothing here depends on it. The "Ray Lab app" is a separate Google Sheets app planned for the same lab; section G replaces it |
| Prices on sales orders? | None. The invoice is made in their accounting software; only its number and the e-way bill no. are entered |
| How many products on one order? | One, as one row of their Sales Orders tab. Two products are two orders |
| How does Security sign in? | Username and password like everyone. Security may let out a vehicle at any unit |
| Who clears the gate at a unit with no guard? | Their notes: Unit 1 and 2 have a guard, Unit 3 is cleared by Dispatch. Setup, Godowns has "Who clears the gate" for each unit. Where it says no guard, the Dispatch Incharge can let a vehicle out too |
| Transfers: by unit or by bay? | By unit. One challan goes from one unit to another (never to the same unit). The bay is only where the receiving unit puts each line; the form says so |
| Reserved stock | A reservation is a claim by a work order on an item. It does not move stock, but it is taken off the free stock: free = in the godowns − reserved. Home's first card, the Stock screen, and the Reserve and Issue pop-ups all show it |
| Who enters the invoice number? | Their notes: Dispatch, Accounts or Sales. Management too. Security and Store cannot |
| Two products on one invoice? | Allowed, on the same party, the same vehicle and the same invoice date. Anything else with a used number is refused |
| Who changes the unit a dispatch goes from? | Dispatch or Sales, until it is loaded. Every change is kept with its reason |
| When does Sales show an alert? | Their notes: 2 hours after the dispatch is planned (or loaded) with no invoice, and 12 hours after the invoice with no departure |
| Who loads? | Whoever keeps FG (Dispatch Incharge, FG Incharge) or a head. Lots must come from the unit the dispatch was planned from |
| More or less than planned on the truck? | Less is fine; the rest of the claim is let go. More only up to the order's balance |
| Who changes or closes an order? | The Sales Head (and Management). An order closes on its own when everything has gone |
| A mistake after the invoice? | The loading can no longer be reversed in Store. The goods come back as a customer return |
| Dispatch from Store's Move screen | Removed. Every customer dispatch now goes through Sales, so it always has an order, a vehicle and an invoice |

## G. Lab, first part (from the Ray Lab conversation)

The whole design is in lab-design.md. **Confirm each.**

| Question | Our answer for now |
|---|---|
| A separate Google Sheets app, or part of the ERP? | Part of the ERP, so a lot, a product and a person are entered once. If the sheet app is already in use, its data must be brought over |
| May a failed result be altered to release a lot? | **Built differently from what was asked.** A wrongly typed reading is corrected, and the report says Revision 1. Material outside its limits is released on deviation: the report keeps the measured value and says so. A certificate never shows a value nobody measured |
| Is a lot stopped from loading until Final QC has passed? | Yes, every batch that was sent, if the product has QC parameters. Without parameters nothing changes |
| Is received material stopped in Quarantine until the Lab has passed it? | Yes, if the item has QC parameters. Hold and reject are always possible |
| Who clears it into RM after that? | Still a person, on Store → Quality: the Lab's pass allows it but moves nothing |
| Who sees readings before the report is locked? | Lab Incharge, Technical Head, QC Head, Management and KD Office. The operator sees their own. Everyone else after the lock |
| Which reports are printed? | Final QC and Purchase QC that passed or were released. Never a failed one |
| Who corrects a locked reading or releases on deviation? | Lab Incharge and Technical Head (and Management). Not KD Office, not the QC Head |

## H. HR & Payroll, first part (from the HRMP conversation)

The whole design is in payroll-design.md. **Confirm each.**

| Question | Our answer for now |
|---|---|
| A separate Apps Script sheet app, or part of the ERP? | Part of the ERP, with its own sign-in for HR. Salaries are hidden from everyone but Management, HR and Accounts |
| Show minimum wage and lower the days to match? | **Not built.** Pay is on actual attendance. Management alone is told who is below the minimum wage |
| Who pays? | The Accounts sign-in marks each person paid. It sees a salary only after approval |
| What are PF and ESI worked out on? | Each person's Basic + DA, never less than half of their pay |
| Who changes pay? | Management only. HR can set it when adding a new person |
| May Management approve what they entered themselves? | Yes |

## I. Leads, quotes, activities and masters (moved from Zoho CRM)

The whole design is in crm-design.md. **Confirm each.**

| Question | Our answer for now |
|---|---|
| The Zoho account also holds Darteno and Ray Nano. Bring them too? | Yes, everything (asked for on 23 December 2026). Only Management sees it, and it is read, not changed, because the people of those businesses do not work in this ERP |
| Who sees leads, deals and customer contacts? | Management, Sales Head and Sales |
| Pack size of the 328 products from Zoho? | 25 kg each. Zoho has none. Change it on Setup → Items where it differs |
| Zoho's January sales order | A note on its deal, not an open order |
| Accounts that look like the same customer twice | Kept apart, as in Zoho. Ray Colors says which are one |
| Where are they in the menu? | As in Zoho: Sales, Sales Process, Activities, Masters, Integrations. Deals is in Sales |
| Who changes suppliers? | Purchase and the RM Store Head |
| Numbers of new quotes? | QT-00001 onwards. A revision keeps the number and adds R1, R2 |
| Does a won quote become a sales order by itself? | Not yet. Sales books the order |
