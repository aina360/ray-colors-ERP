# Each Excel tab, and the ERP screen that replaces it

One photo for each tab of Ray Colors' Excel that the Store module replaces. Each photo shows the screen that replaces the tab, as seen by the person who fills it in.

The photos use the sample data (`npm run db:demo`), not Ray Colors' real data. To take them again after a screen changes, start the app (`npm run dev`) and run:

```
node tests/e2e/excel-photos.mjs
```

The explanation of each step is in [store-explained.md](store-explained.md). This page is the picture book to go with it.

| # | Excel tab | ERP screen | Filled in by |
|---|---|---|---|
| 1 | RM In/Out, "Inward" | Store → Goods inward | RM Store Incharge |
| 2 | (new step, not in Excel) | Store → Quality | QC Head |
| 3 | Work Orders | Work orders | Production Head |
| 4 | RM In/Out, "Outward" | Work orders → ⋯ → Issue material | RM Store Incharge |
| 5 | RM Stock | Store → Stock (RM), Store → Reports | Anyone can look |
| 6 | Production Entry | Work orders → ⋯ → Production and material back | FG, Washing, Off Batch incharges |
| 7 | WorkOrder Print | The job card | Production Head |
| 8 | Finished Goods | Store → Stock (FG) | Anyone can look |
| 9 | Finished Goods out, Dispatch | Stock → ⋯ → Move or send out | FG Incharge |
| 10 | Unit Transfers | Store → Transfers, and the challan | FG Incharge sends, Dispatch receives |
| 11 | Washing Stock | Store → Stock (Washing), Setup → Washing categories | Washing & Reusable Incharge |
| 12 | Rejected Material | Store → Customer returns | Off Batch / Rejection Incharge |
| 13 | DashBoard | Home | Anyone can look |

---

## 1. RM In/Out, "Inward" → Goods inward

**In Excel:** a row on RM In/Out for each material that arrives.
**In the ERP:** the RM Store Incharge receives the goods. Each line gets its own lot number (P00001…) and goes into **Quarantine** until QC checks it.

The list of receipts: received, cleared, held and rejected for each one.

![Goods inward list](excel-photos/01-goods-inward.png)

The **Receive goods** form: supplier, PO, then one line per material with batch, kg, rate, bags and bay.

![Receive goods form](excel-photos/02-goods-inward-form.png)

## 2. (new) Quality

**In Excel:** there is no step like this. Raw material is used as soon as it is written down.
**In the ERP:** the QC Head **clears**, **holds** or **rejects** each lot. Only cleared material moves to RM and can be used. Rejected material goes back to the supplier.

![Quality](excel-photos/03-quality.png)

## 3. Work Orders → Work orders

**In Excel:** the Work Orders tab, one row per lot.
**In the ERP:** the same sheet, one row per lot. The Production Head creates the order, and the lot number comes next in order automatically.

![Work orders](excel-photos/04-work-orders.png)

## 4. RM In/Out, "Outward" → Issue material

**In Excel:** an "Outward" row on RM In/Out.
**In the ERP:** the RM Store Incharge issues material **against a work order**, choosing the lot and bay it comes from. Stock cannot go below zero.

![Issue material](excel-photos/05-issue-material-form.png)

## 5. RM Stock → Stock (RM) and Reports

**In Excel:** RM Stock is a summary tab built from formulas.
**In the ERP:** nobody types it. It is worked out from every receipt and issue: kg, bags, bay, age and cost for each lot.

![RM stock](excel-photos/06-rm-stock.png)

**Reports** adds what the sheet could not show: what needs attention, items below minimum level, stock in transit, value, and age.

![Reports](excel-photos/07-reports.png)

## 6. Production Entry → Production and material back

**In Excel:** Production Entry, with columns for final production, washing, waste/scrap and "material to be used in next batch".
**In the ERP:** each incharge records only their own pool (FG, Washing, Scrap, Reusable…), into a bay, under the work order's lot number.

![Production and material back](excel-photos/08-production-form.png)

## 7. WorkOrder Print → the job card

**In Excel:** the WorkOrder Print tab.
**In the ERP:** select a lot number to open its job card. It shows the order, the material issued, what came back, and the difference in kg, % and ₹. **Print** gives a clean page.

![Job card](excel-photos/09-job-card.png)

## 8. Finished Goods → Stock (FG)

**In Excel:** the Finished Goods summary tab.
**In the ERP:** worked out from production and issues, like RM Stock: total, reserved and free for each item, and where each lot sits.

![FG stock](excel-photos/10-fg-stock.png)

## 9. Finished Goods out, Dispatch → Move or send out

**In Excel:** a row when finished goods leave.
**In the ERP:** from a lot's **⋯** menu, choose where it goes (another bay, Off Batch, Dispatch, Trial / R&D…). A dispatch needs an invoice or DC number, and a trial needs a trial number.

![Move or send out](excel-photos/11-send-out-form.png)

## 10. Unit Transfers → Transfers and the challan

**In Excel:** the Unit Transfers tab.
**In the ERP:** the FG Incharge sends the goods and a challan number is made. The material is **in transit**, in no godown, until Dispatch at the other godown **receives** it. Any shortfall is written down.

![Transfers](excel-photos/12-transfers.png)

The challan, ready to print:

![Challan](excel-photos/13-challan.png)

## 11. Washing Stock → Stock (Washing) and Washing categories

**In Excel:** the Washing Stock tab.
**In the ERP:** the Washing pool, with each lot tagged by colour.

![Washing stock](excel-photos/14-washing-stock.png)

The colours themselves are set up once in **Setup → Washing categories**:

![Washing categories](excel-photos/15-washing-categories.png)

## 12. Rejected Material → Customer returns

**In Excel:** the Rejected Material tab.
**In the ERP:** material a customer sends back goes into **Rejection** under its original lot number, at that lot's cost, with a reason and a return number.

![Customer returns](excel-photos/16-customer-returns.png)

## 13. DashBoard → Home

**In Excel:** the DashBoard tab.
**In the ERP:** Home shows the totals, value by kind, moving and non-moving stock, open work orders, and what is **waiting for you** to do. It is always up to date.

![Home](excel-photos/17-home.png)
