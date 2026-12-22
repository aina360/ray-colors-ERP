# Presenting the Ray Colors ERP: start to end

A script for showing the Store and Work order modules to Ray Colors on localhost, with dummy data.
It follows one working day: a raw material arrives, QC checks it, it is made into a finished lot, the lot
is moved, counted and traced. Every figure below is what you will see on screen.

## Before the meeting (10 minutes)

1. Start the database: `npm run db:start`
2. Start the app: `npm run dev`, then open http://localhost:3000
3. Load clean dummy data: `npm run db:demo` (this also signs everyone out)
4. Optional, to rehearse: `npm run test:e2e -- --show --slow` plays the whole day by itself in a browser
   window, with a purple box at the top right saying which step is running and what should happen. It
   takes about 15 minutes, then writes a report with a screenshot of every step at
   `tests/e2e/report/index.html`. Run `npm run db:demo` again afterwards so you start clean.

Everyone signs in with the same demo password, `DEMO_PASSWORD` in `.env`. Usernames:

| Person | Username | Keeps (pools) | Can approve |
|---|---|---|---|
| Management | `management` | none | Everything, last level |
| Technical Head | `tech.head` | none | Corrections (first level); counts audits |
| Production Head | `prod.head` | none | Work orders; corrections (first level) |
| QC Head | `qc.head` | none | Clear, hold or reject material in Quarantine |
| RM Store Head | `rm.head` | Quarantine, RM, Chips | Corrections (first level) |
| FG Store Head | `fg.head` | FG | Corrections (first level) |
| RM Store Incharge | `rm.incharge` | Quarantine, RM, Chips | Nothing |
| Washing & Reusable Incharge | `wr.incharge` | Washing, Reusable | Nothing |
| Off Batch / Rejection Incharge | `obr.incharge` | Off Batch, Rejection, Scrap | Nothing |
| FG Stock Incharge | `fg.incharge` | FG | Nothing |
| Dispatch Incharge | `dispatch` | FG | Nothing |

**The one idea to get across first:** there are three levels, Incharge → Head → Management. An incharge
enters what reaches the pools they keep. A head approves. Management gives the final approval on audits and
the opening stock. The database itself checks this, so no screen can get around it.

To switch person: the name at the bottom left → Sign out, then sign in as the next one.

---

## Part 1. Sign in and masters

**Say:** "Every person has their own sign-in. What they may do comes from their position, not from the person."

| # | Sign in as | Do | What the client sees |
|---|---|---|---|
| 1 | anyone | Type a wrong password | "Wrong username or password. After 5 wrong tries, sign-in pauses for 15 minutes." |
| 2 | `management` | Sign in | **Home**: today's tasks and alerts, and the stock in each pool |
| 3 | `management` | Setup → **Items** | Item code, name, type, standard pack (kg per bag), minimum level, reorder quantity. kg is the only unit |
| 4 | `management` | Setup → **Positions** | Which pools each position keeps, whether it is a head, whether it decides for QC |
| 5 | `rm.head` | Setup → Items → **New item**: code `RM-ZNST`, name `Zinc Stearate`, type Raw material, pack `25` | Zinc Stearate is added. Its standard pack can never change later, because bag counts depend on it |

## Part 2. Goods inward

**Say:** "Everything received goes into Quarantine first. It is not usable stock until QC clears it."

| # | Sign in as | Do | What the client sees |
|---|---|---|---|
| 6 | `rm.incharge` | Store → **Goods inward** → Receive goods. Supplier `Demo Chemicals Pvt Ltd`, PO `PO-2412-18`. Line: Zinc Stearate, batch `ZS-2412-07`, 1000 kg, rate 145, 40 bags, put in Unit 1 / Bay C | A receipt (GRN) is made. The line gets its own lot number, **P00004** (P = purchased) |
| 7 | `rm.incharge` | Store → **Stock** → tile Quarantine | 1,000 kg of lot P00004 in Quarantine, not in RM |
| 8 | `rm.incharge` | Store → **Quality** | No Clear button: an incharge cannot release material. Only QC can |

## Part 3. Quality

**Say:** "QC can clear part of a lot. The cleared part keeps the same lot number, cost and supplier batch."

| # | Sign in as | Do | What the client sees |
|---|---|---|---|
| 9 | `qc.head` | Quality → row P00004 → **Clear** 800 kg, note "Moisture 0.2%, passes" | 800 kg moves to RM. 200 kg stays in Quarantine |
| 10 | `qc.head` | **Reject** 50 kg, why "Lumps in two bags" | 50 kg goes back to the supplier. 150 kg left |
| 11 | `qc.head` | **Hold**, why "Retest moisture on Monday" | The 150 kg stays in Quarantine with the reason |
| 12 | `qc.head` | Stock → tile RM | Lot P00004 in RM: 800 kg, batch ZS-2412-07, ₹145/kg |

**Calculation:** received 1,000 = cleared 800 + rejected 50 + held 150.

## Part 4. Work order (their Excel work order sheet)

**Say:** "This is their work order sheet, the same columns. The lot number is given when the order is made,
and everything made under it carries that number."

| # | Sign in as | Do | What the client sees |
|---|---|---|---|
| 13 | `prod.head` | **Work orders** → New work order. Product `FG-WHT` (White Masterbatch W-70), quantity 1000, required in 7 days, production instruction "Add zinc stearate as the dispersing aid", packing "25 kg HDPE bags, lot number on every bag" | A new row, lot **00004**, status Not started |
| 14 | `prod.head` | Row menu (⋯) → **Reserve material**: Titanium Dioxide, 600 kg | 600 kg is held for this lot. No stock moves; Stock shows it as Reserved, so nobody else uses it by mistake |
| 15 | `rm.incharge` | Work orders | No New work order button, and no Adjust, Change, Close or Cancel: those are the head's |
| 16 | `rm.incharge` | Row menu → **Issue material**: Phthalo Blue, 900 kg from a bay that holds 700 | **Refused.** Nothing is posted. Stock can never go below zero |
| 17 | `rm.incharge` | Issue material: Titanium Dioxide 600 kg (D-101), LDPE 350 kg (D-105), Zinc Stearate 50 kg (P00004) | The sheet shows **Total RM issued 1,000**. The reservation is used up |

## Part 5. Production and material back

**Say:** "Each keeper records only what reaches their own pool."

| # | Sign in as | Do | What the client sees |
|---|---|---|---|
| 18 | `fg.incharge` | Row menu → **Production and material back**: FG 960 kg into Unit 3 / Bay A | Completed till date 960. The 960 kg is in FG under lot 00004 |
| 19 | `wr.incharge` | Same: Washing 20 kg into Bay B | Washing given 20 |
| 20 | `obr.incharge` | Same: Scrap 12 kg into Bay C | Scrap added 12 |
| 21 | `prod.head` | Work orders: scroll the row to the right | **Difference 8 kg, 0.80%**, and its value in ₹ |

**Calculation (the sheet works these out):**

- Pending production = required 1,000 − completed 960 = **40 kg**
- Given back = washing 20 + scrap 12 = **32 kg**
- Difference = issued 1,000 − completed 960 − given back 32 = **8 kg**
- Difference % = 8 ÷ 1,000 issued × 100 = **0.80%**
- Difference value = 8 kg × the average cost per kg of everything issued to the lot
- The finished goods are valued at the average cost of the material issued to the lot

## Part 6. Settle the lot

| # | Sign in as | Do | What the client sees |
|---|---|---|---|
| 22 | `prod.head` | Row menu → **Adjust quantity to complete**: +40, reason "Customer accepts 960 kg" | Final pending = 40 − 40 = **0**. Status **Ready to close** |
| 23 | `prod.head` | Open the **job card** (link in the row) | Instructions, everything issued and given back, the difference, every change with its reason, and signature lines. Ready to print |
| 24 | `prod.head` | Row menu → **Close**, reason "Order complete" | Status Closed. Nothing more can be issued or recorded against it |

## Part 7. Transfer between godowns (their Unit Transfers sheet)

**Say:** "Until it is received, material is in transit, in no godown. A shortfall is recorded, not hidden.
Their sheet has no receive step today."

| # | Sign in as | Do | What the client sees |
|---|---|---|---|
| 25 | `fg.incharge` | Stock → tile FG → lot 00004 → ⋯ → **Send to another godown**: Unit 2 / Bay A, 500 kg, vehicle GJ-05-AB-1234 | A challan (DC) number. 500 kg shows "in transit" |
| 26 | `dispatch` | Store → **Transfers** → Receive: 498 kg, note "One bag torn, 2 kg lost" | 498 kg lands in Godown 2. The 2 kg shortfall is posted with the note |

**Calculation:** variance = sent 500 − received 498 = **2 kg short**. A transfer not received within
24 hours shows as an alert.

## Part 8. Correction

**Say:** "Stock only changes through a movement. A difference found on the floor is raised, and whoever
raised it cannot approve it."

| # | Sign in as | Do | What the client sees |
|---|---|---|---|
| 27 | `rm.incharge` | Stock → RM → lot D-104 (Phthalo Blue, 240 kg) → ⋯ → **Physical stock differs**: actually 235, "Recount found 5 kg short" | A correction is raised. Stock is still 240 |
| 28 | `rm.incharge` | Store → **Corrections** | No Approve button for the person who raised it |
| 29 | `rm.head` | Corrections → **Approve** | Stock becomes **235 kg** through a correction movement, with who and when |

## Part 9. From the client's own sheet (Ray Operations)

**Say:** "These come straight from your own sheet: minimum levels, customer returns, and trials."

| # | Sign in as | Do | What the client sees |
|---|---|---|---|
| 30 | `rm.head` | Setup → Items → RM-ZNST → Change: minimum 2000, reorder 1000. Then Store → **Reports** | Zinc Stearate: 750 kg free, below the minimum of 2,000 → **Reorder 1,000 kg**. Also on Home and as "Below minimum" on Stock |
| 31 | `obr.incharge` | Store → **Customer returns** → Receive a return: party Demo Polymers, White Masterbatch W-70, lot 00004, 25 kg, Unit 3 / Bay C, reason "Shade slightly off at party side", instructions "Use up to 5% in the next white batch" | Return CR-00002. The 25 kg is in Rejection **under lot 00004**, at that lot's cost. "Used in lot" fills in when a work order uses it |
| 32 | `rm.incharge` | Stock → RM → lot P00004 → ⋯ → **Move or send out** → Trial / R&D, 3 kg, no reference → then add reference `RD-2612-01` | First **refused** ("Enter the trial or R&D reference"), then sent. Zinc Stearate 750 → 747 kg |

**Calculation:** Zinc Stearate free in RM = cleared 800 − issued 50 = **750 kg**, which is below 2,000, so
it shows Reorder. Material still in Quarantine (150 kg) is shown beside it but not counted, because it
cannot be used yet.

## Part 10. Audit

**Say:** "Management starts a random count. The counter is never someone who keeps that stock. A gap over
the tolerance must be explained."

| # | Sign in as | Do | What the client sees |
|---|---|---|---|
| 33 | `management` | Store → **Audits** → New round: 10%, counted by Demo Technical Head | 10% of items with stock are picked at random (always 5–15%) |
| 34 | `tech.head` | Audits → **Count** each item (the book figure is not shown to the counter). Count one of them 30 kg short | That one shows as a **mismatch**; the rest match |
| 35 | `tech.head` | **Explain** the gap with a correction: "Spilled during handling, not recorded" | A correction for −30 kg, waiting for a head |
| 36 | `fg.head`, then `management` | Corrections → **Approve**, then Management approves | Posted only after **both** approve: head first, then Management |
| 37 | `management` | Audits → **Clear round** | The round is closed for good |

**Calculation:** tolerance = 0.25% of the counted kg, never more than 5 kg. For example a count of 6,000 kg
allows 0.25% × 6,000 = 15 kg, capped at 5 kg. A gap of 30 kg is over it, so it must be explained.

## Part 11. Look up

| # | Sign in as | Do | What the client sees |
|---|---|---|---|
| 38 | `management` | **Trace a lot or batch** (top left): 00004 | Everything that went into lot 00004, back to supplier batch ZS-2412-07 of Zinc Stearate, and where the lot went |
| 39 | `management` | Store → **Reports** | Needs attention, minimum levels, in transit, stock value, age of stock, differences |
| 40 | `management` | Store → **Movements** | Every movement of the day with who and when. Nothing can be edited or deleted; a mistake is reversed by an opposite movement |
| 41 | `management` | **Home** | The stock adds up: every place equals the sum of its movements, and nothing is below zero |

---

## Questions they may ask

- **Can someone fix a wrong entry?** Yes, by reversing it (an opposite movement, with a reason). The original
  stays on record, so nothing disappears.
- **Can stock go negative, as in our sheet?** No. The database refuses any movement that would take a place
  below zero.
- **Where are Sales orders, price and freight?** Sales orders and dispatch are in the Sales module: Sales
  plans, Dispatch loads, Accounts invoices, Security lets the vehicle out (docs/sales-explained.md). Price and
  freight are not built yet.
- **Do Technical, Production and Sales report to each other?** Today every head sits at the same level
  under Management. If Technical must approve a formula before Production starts, we build that next.
- **Can we bring in our current stock?** Yes. Store → Opening balance takes a spreadsheet; Management approves
  it once and locks it. The last lot number they used is set there too, so numbering carries on.

## What to ask them

The open questions are in [decisions.md](decisions.md), especially section E (from their own sheet):

- Are Unit 1, Unit 2 and Unit 3 the godowns? Do they want bays inside each?
- Should raw material go through QC (Quarantine) before use? Their sheet has no QC step for it.
- Which stock should count against the minimum level?
- Should a returned lot keep its original lot number?
- Who should get alerts, and by WhatsApp or email?
