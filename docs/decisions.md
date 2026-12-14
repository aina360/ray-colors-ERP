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
| B15 | Who decides for QC | Only positions marked `can_release_qc`, at first the QC Head. Store heads and Management cannot clear material |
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
| Must the bag count match the standard pack? | Not checked today: 1,000 kg of a 25 kg pack is accepted in 39 or 41 bags, because bags may not all weigh the same. Only impossible packing (more loose kg than the total) is refused. Ask Ray Colors whether a count that cannot fit the standard pack should be refused or only warned (found while testing, G4) |
