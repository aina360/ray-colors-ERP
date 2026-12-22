# Ray Colors' sheet against the Store module

Read on 12 Dec 2026 from the client's Google Sheet "Ray Operations" (24 tabs). Only the structure is
recorded here: tab names, column headings and how they work. No figures, parties or prices were copied.

## How they work today

- Every daily tab is fed by a **Google Form**: each row is a timestamp plus what was entered. Nothing
  stops a wrong entry, and stock is worked out by formulas in summary tabs (RM Stock, Finished Goods).
- Places are **Unit 1, Unit 2 and Unit 3** (dispatch often says "Unit 1/2"). There are no bays.
- The **lot number** is the work order's 5-digit lot. Material is issued against it, production is
  recorded against it, washing and rejection point back to it.
- Several items show **negative stock** in the summary tabs, which happens when an issue is entered
  before the receipt, or a receipt is missed.

## Tab by tab

| Their tab | Columns | In the ERP | Fit |
|---|---|---|---|
| RM In/Out | Timestamp, Material, Outward Lot Number, Outward Quantity, Inward Invoice Number, Inward Quantity | Goods inward (supplier, invoice/PO, batch, rate, bags, place) and Issue against a work order | Covered, and more. Their lots like "MOR EXP RD 25-22" are trials, not work orders: see gap 3 |
| RM Stock | Material, Opening stock, Inward, Outward, Stock as on date, Min level, Status (Sufficient/Reorder), Reorder qty, Stock amount, Status (Moving/Non-moving) | Stock screen, value report, non-moving after 8 months | Missing min level and reorder: gap 1 |
| Finished Goods | Code, Details, Opening, Inward from production, Outward for rework, Outward for scrap, Mismatch, Balance rejection, Transfer to/from Unit 3, Dispatch from Unit 3, Stock Unit 3, Dispatch from Unit 1/2, Stock as on date, Total, Pending SO, Pending WO, Balance after effect, To be used / Used in next batch, Stock amount, Min level, Reorder qty, Status, Moving | FG pool per godown, transfers, work order output, reusable pool, corrections for mismatch | Pending SO and dispatch need Sales: gap 4. Min level: gap 1 |
| Finished Goods out | Timestamp, Lot Number, Product Code, Out for reuse from FG, Out for scrap, Mismatch, Out for reuse from old batch, Total out | Issue FG into a work order (the sheet's "FG issued" column), scrap and corrections | Covered |
| Production Entry | Timestamp, Lot Number, Product Code, Final production, Material to be used in next batch, Washing, Waste/Scrap, Remarks, Additional capacity utilisation | Work order: record production, washing, scrap, reusable | Covered. "Additional capacity utilisation" (e.g. 2 pass) has no field: gap 6 |
| Unit Transfers | Timestamp, Product Code, From, To, Quantity, DC Number, Entry made by | Transfer with challan (DC) number, vehicle, and a receive step that records any shortfall | Covered, and more: they have no receive step today |
| Washing Stock | Timestamp, Lot Number, Quantity, Remark (colour: green, white, yellow, orange, gold, violet, blue, brown, pearl silver, middle chrome) | Washing pool, tagged with one of 4 categories (Greens, Silver, Black, Additive) | 4 categories are too few: gap 5 |
| Rejected Material | Timestamp, Material Code, Lot No., Party Name, Quantity received back, Reason, Reuse/Reprocess instructions, Used in lot, Quantity used, Amount | Rejection pool and "rejection used" on the work order exist, but no screen to receive a customer return | gap 2 |
| Dispatch | Timestamp, Sales Order, Lot, Product, Invoice No, Party, Description, Quantity, Price, Freight, Commission, From Unit, Entry by, Month | Not built | gap 4 |
| Sales Orders, SO Price Tracker, Price, Raw Material Price, Product Recipe, QC tabs, Production Planning | Not part of Store | Later modules (Sales/Dispatch, Costing, QC, Technical) | Out of Store scope |

## Gaps for the Store module, and what was done

| # | Gap | Done |
|---|---|---|
| 1 | Minimum level and reorder quantity per item, with a Reorder alert | **Built.** Set on Setup → Items. Free stock in the pool the item is used from (RM, Chips or FG) is compared with the minimum; Quarantine is shown beside it but does not count. Shown on Store → Reports (Minimum levels, Needs attention), on Home for heads and RM/FG keepers, and as "Below minimum" on Store → Stock |
| 2 | Customer returns | **Built.** Store → Customer returns: party, product, lot it went out with, kg, reason, reuse instructions. It goes into Rejection under that lot number, at that lot's cost, and Trace links it back. "Used in lot" and "quantity used" fill in when a work order takes it |
| 3 | Issue without a work order, for trials and R&D | **Built.** Store → Stock → Move or send out → Trial / R&D, from any usable pool. The trial reference is required. It counts as movement for non-moving stock |
| 4 | Dispatch out of FG | **Partly.** Dispatch and samples now require the invoice or DC number. Sales orders, party, price, freight and commission wait for the Sales / Dispatch module |
| 5 | Washing categories by colour | **Built.** Setup → Washing categories: a head adds a colour or switches one off; lots keep their tag |
| 6 | Extra pass / capacity note on production | The note on Record production takes it today; a separate field can come with Production planning |

Checked by `packages/db/tests/store-gaps.test.ts` (10 tests) and part 9 of the browser test (`npm run test:e2e`, 49 steps).

## What to settle with Ray Colors

- Godowns = Unit 1, Unit 2, Unit 3? Do they want bays inside each unit, or one place per unit?
- RM goes to Quarantine for QC in the ERP. Their sheet has no QC step for raw material: confirm.
- The opening balance must be counted, not copied, because some summary figures are negative.
- The last lot number they used, so the ERP carries on from it.
