# Presenting the ERP to Ray Colors

How to show the Store and Work orders modules on localhost, and the end-to-end test that proves they work.

## Before the meeting

1. Start the database and the app, each in its own terminal:

   ```powershell
   npm run db:start
   ```

   ```powershell
   npm run dev
   ```

2. Run the end-to-end test. It loads fresh sample data, then works through a whole day in a real browser, as the real
   people (Store, QC, Production, Management), and checks every figure:

   ```powershell
   npm run test:e2e
   ```

   It ends with `41 of 41 steps passed` and writes `tests/e2e/report/index.html`: every step, who did it, what should
   happen, and a screenshot. You can show it as is, or print it to PDF from the browser.

3. To let the client watch the test run in a browser window:

   ```powershell
   npm run test:e2e -- --show --slow
   ```

4. Reset the sample data before demonstrating by hand. This signs everyone out:

   ```powershell
   npm run db:demo
   ```

Every sample account uses the password in `DEMO_PASSWORD` in `.env.example`. Usernames: `management`, `rm.head`,
`rm.incharge`, `qc.head`, `prod.head`, `fg.head`, `fg.incharge`, `wr.incharge`, `obr.incharge`, `dispatch`, `tech.head`.

## The data map, box by box

Every record and field on the "Store Module data map" is in the database. This is where each one shows in the app.

| Data map box | Where it shows | Test steps |
|---|---|---|
| **1. Masters**: Godown, Sub-location, Washing category, Item, Lot number counter, Position, User | Setup → Items, Godowns, People, Positions. The last lot number is set once on Store → Opening balance. Washing categories on Setup → Washing categories, picked when tagging a Washing lot (Store → Stock → row menu). Minimum level and reorder quantity on Setup → Items | 3–5, 30 |
| **2. Stock core**: Stock lot, Stock location, Movement, the nine pools | Store → Stock (the nine pool tiles, then each place a lot sits), Store → Movements, Store → Trace | 7, 12, 38–41 |
| **3. Daily transactions**: Goods inward and its lines | Store → Goods inward, then Store → Quality | 6–12 |
| Material issue | Work orders → row menu → Issue material (also the Issue button on Store → Stock). A trial or R&D run without a work order: Store → Stock → row menu → Move or send out → Trial / R&D | 16–17, 32 |
| Customer return (from their Rejected Material sheet) | Store → Customer returns | 31 |
| Transfer and its lines | Store → Stock → row menu → Send to another godown; Store → Transfers to receive | 25–26 |
| **4. Controls**: Correction | Store → Stock → row menu → Physical stock differs; Store → Corrections | 27–29 |
| Audit round and audit items | Store → Audits | 33–37 |
| RM reservation | Work orders → row menu → Reserve material; shown as Reserved on Store → Stock | 14, 17 |

The rules printed on the map are enforced by the database, so no screen can get around them:

- Only a movement changes a quantity. Nothing is edited or deleted; a mistake is reversed by an opposite movement.
- Quantities are in kg with 3 decimals and never go below 0. There is one stock row per lot, godown and bay.
- A lot's cost and origin date are set once. A lot that has not moved for 8 months is flagged non-moving.
- The lot number counter gives 5-digit numbers with no gaps and no duplicates, even when two people save at the same moment.
- Goods inward lands in Quarantine. QC can clear part of a lot into RM, hold it, or reject it back to the supplier.
- A transfer is in transit until received; a shortfall on arrival is posted as a variance. A transfer not received after 24 hours shows on Reports and Home.
- Whoever raises a correction cannot approve it. Audit corrections need a head, then Management.
- An audit samples 5–15% of items. Tolerance is 0.25% of the count, at most 5 kg. The counter cannot keep the stock being counted.
- Free stock below an item's minimum level raises a Reorder alert. Material in Quarantine does not count until QC clears it.
- A dispatch, sample or trial needs its invoice, DC or trial number.

Where the build goes beyond the map:

- **Lot numbers.** Purchased lots get their own series (`P00001`) and opening stock without a number gets `OB00001`, so production lot numbers stay unbroken.
- **Tags.** A lot can carry several washing-category or product tags.
- **Reservations.** Dispatch can reserve finished goods too, not only work orders reserving RM.
- **Movement pools.** "From" and "to" can also be a place outside the store, such as Production, a supplier or a customer.

Not built yet:

- **Material requests.** The issue's `request_line` waits for the material request screen. Today material is issued straight against the work order.
- **Alerts by WhatsApp or email.** For now, alerts show on Home and Reports.
- **Dispatch against a sales order.** Finished goods leave stock from Store → Stock → Move or send out → Dispatch, with the invoice number. Sales orders, party, price, freight and commission (their Sales Orders and Dispatch sheets) belong to the Sales / Dispatch module.

## The story to tell

The test follows one day. Showing it by hand takes about 20 minutes. Sign in as the person named in each part.

1. **Sign in and masters** (`management`, then `rm.head`). A wrong password is refused. Show Items and Positions:
   what someone may do comes from their position, not from the person. The RM Store Head adds a new raw material,
   Zinc Stearate, in 25 kg bags.
2. **Goods inward** (`rm.incharge`). Receive 1,000 kg of Zinc Stearate, batch ZS-2412-07, 40 bags. It gets a lot
   number and lands in **Quarantine**, not RM. The RM Incharge cannot clear it: only QC can.
3. **Quality** (`qc.head`). Clear 800 kg into RM, reject 50 kg back to the supplier, hold the last 150 kg. The cleared
   part keeps the same lot number, cost and supplier batch.
4. **Work order** (`prod.head`). Open Work orders: one row per lot, the same columns as their Excel sheet. Make a work
   order for 1,000 kg of White Masterbatch with its instructions; it gets the next lot number. Reserve 600 kg of
   Titanium Dioxide for it. Then, as `rm.incharge`, show that an incharge has fewer actions, that asking for more than
   a place holds is refused, and issue 1,000 kg from three lots.
5. **Production and material back** (`fg.incharge`, `wr.incharge`, `obr.incharge`). Each keeper records what reached
   their pool: 960 kg finished goods, 20 kg washing, 12 kg scrap. Scroll the sheet right: the difference is
   1,000 − 960 − 32 = **8 kg, 0.80%**, with its value.
6. **Settle the lot** (`prod.head`). Accept 40 kg short with a reason: final pending becomes 0, status Ready to close.
   Open and print the job card, then close the lot.
7. **Transfer** (`fg.incharge`, then `dispatch`). Send 500 kg to Godown 2: it shows as in transit, in no godown.
   Receive 498 kg with a note: the 2 kg shortfall is posted, not hidden.
8. **Correction** (`rm.incharge`, then `rm.head`). The RM Incharge finds 5 kg less on the floor and raises a
   correction. Stock does not change, and they cannot approve it themselves. The RM Store Head approves it.
9. **From the client's own sheet** (`rm.head`, `obr.incharge`, `rm.incharge`). The RM Store Head sets a
   minimum of 2,000 kg on Zinc Stearate: with 750 kg free, Reports shows **Reorder** (as on their RM Stock sheet).
   A customer sends back 25 kg of the new white lot: it goes into Rejection under the same lot number (their Rejected
   Material sheet). Sending 3 kg for a trial is refused until the trial reference is given.
10. **Audit** (`management`, `tech.head`, `fg.head`). Management starts a 10% round for the Technical Head, who
   counts without seeing the book figure. One item is 30 kg short; it is explained with a correction, approved by a
   head, then by Management, and the round is cleared.
11. **Look up** (`management`). Trace the finished lot back to the supplier's batch of Zinc Stearate. Show Reports
    (value, age, differences, alerts), Movements (nothing can be edited), and Home.

## Questions to put to Ray Colors

The open questions are in [decisions.md](decisions.md). The most useful to settle in the meeting:

- The Excel work order sheet itself, with its formulas, to confirm the "#", "Amount" and "Rework" columns.
- Whether incharges should see costs and stock value.
- Who should get alerts, and whether by WhatsApp or email.
- The logo as an SVG or a large PNG.
