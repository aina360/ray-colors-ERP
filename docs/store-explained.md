# The Store module, explained from Ray Colors' own Excel

For someone new to the software. It explains how Store works using the tabs of Ray Colors' Google Sheet
("Ray Operations"), then gives one test per tab: who signs in, which screen, what to type, what to check.

---

## 1. The one idea

**Today (Excel):** people fill Google Forms, each form adds a row to a tab, and summary tabs (RM Stock,
Finished Goods) add the rows up with formulas. Nothing stops a wrong row, so stock can even go negative.

**In the ERP:** stock sits in **boxes called pools**. Every time material moves from one box to another,
the ERP writes down a **movement**: what, how many kg, from where, to where, who, and when. The stock in
a box is simply everything that came in minus everything that went out. So:

- stock can never go below zero, because the ERP refuses a movement that would do that;
- nothing is ever edited or deleted. A mistake is undone with an opposite movement, and both stay on record;
- each person can only move material in the boxes their job looks after.

---

## 2. The boxes (pools) and the tab each one replaces

| Pool in the ERP | What is in it | Their Excel tab today |
|---|---|---|
| **Quarantine** | Raw material just received, waiting for QC | None. This is a new step: their sheet has no QC for raw material |
| **RM** | Raw material cleared by QC, ready to use | **RM Stock** |
| **Chips** | Chips (an in-between product) | Part of RM Stock |
| **FG** | Finished goods | **Finished Goods** |
| **Washing** | Washing material, tagged by colour | **Washing Stock** |
| **Reusable** | Material kept to use in the next batch | "Material to be used in next batch" in **Production Entry** |
| **Off Batch** | Product that came out off-spec | Part of Finished Goods |
| **Rejection** | Product a customer sent back | **Rejected Material** |
| **Scrap** | Waste | "Waste/Scrap" in **Production Entry** |

Outside the boxes are the **suppliers**, the **customers**, **production** (material issued to a work
order), **trial / R&D**, and **in transit** (on a truck between units).

---

## 3. How material flows, start to end

```
Supplier
   │  Goods inward (RM In/Out, "Inward")
   ▼
QUARANTINE ──QC rejects──► back to the Supplier
   │  QC clears
   ▼
  RM ────────────────► Trial / R&D (needs a trial number)
   │  Issue to a work order (RM In/Out, "Outward Lot Number")
   ▼
PRODUCTION  (the work order, under its lot number)
   │  Production Entry: what came out
   ├──► FG          (Final production)
   ├──► WASHING     (Washing)
   ├──► REUSABLE    (Material to be used in next batch)
   ├──► OFF BATCH
   └──► SCRAP       (Waste/Scrap)

  FG ──Send to another godown──► IN TRANSIT ──Receive──► FG in the other unit   (Unit Transfers)
  FG ──Dispatch (needs invoice or DC no.)──► Customer                           (Dispatch)
  FG ──Issue back to a work order──► PRODUCTION                                 (Finished Goods out)

Customer ──sends material back──► REJECTION                                     (Rejected Material)
REJECTION, WASHING, REUSABLE, OFF BATCH ──Issue──► PRODUCTION  (reused in the next batch)
SCRAP ──Sale──► out
```

### Where Rejection comes from, and where it goes

This often confuses people, so it is worth saying plainly:

- **Raw material that fails QC does not go into Rejection.** QC rejects it straight back to the supplier.
- **Rejection holds only what customers send back.** It is entered on Store → **Customer returns**. It
  keeps the **lot number it was sold under**, and that lot's cost, exactly like the Rejected Material tab
  (Lot No., Party Name, Quantity received back, Reason, Reuse/Reprocess instructions).
- From Rejection it can be **issued into a new work order** (the tab's "Used in lot" and "Quantity used"
  fill in by themselves), **sold**, sent as a **sample** or for a **trial**, or turned into **scrap**.

---

## 4. Which Excel tabs to focus on

### Store: test these

| Excel tab | ERP screen | Who enters it |
|---|---|---|
| **RM In/Out**, "Inward" columns | Store → **Goods inward** | RM Store Incharge |
| (new step) | Store → **Quality** | QC Head |
| **RM In/Out**, "Outward" columns | Work orders → row menu → **Issue material** | RM Store Incharge |
| **RM Stock** | Store → **Stock** (RM tile), Store → **Reports** (minimum levels, value, age) | Anyone can look |
| **Production Entry** | Work orders → row menu → **Production and material back** | FG, Washing and Off Batch incharges, each for their own box |
| **Finished Goods out** | Work orders → **Issue material** (taking FG), or Stock → **Move or send out** | FG Incharge |
| **Finished Goods** | Store → **Stock** (FG tile) | Anyone can look |
| **Unit Transfers** | Stock → **Send to another godown**, then Store → **Transfers** → Receive | FG Incharge sends, Dispatch receives |
| **Washing Stock** | Store → **Stock** (Washing tile); colours in Setup → **Washing categories** | Washing & Reusable Incharge |
| **Rejected Material** | Store → **Customer returns** | Off Batch / Rejection Incharge |
| **Work Orders**, **WorkOrder Print** | **Work orders**, and the **job card** to print | Production Head |
| **DashBoard** | **Home**: totals, value by kind, moving / non-moving, open work orders | Anyone can look |

### Not Store: skip these for now

| Excel tab | Where it will go |
|---|---|
| Sales Orders, SO Price Tracker | Sales module (later) |
| Dispatch | Now in the Sales module (docs/sales-explained.md): order, plan, load, invoice, gate. Price, freight and commission are not built |
| Production Planning | Production planning module (later) |
| Productwise QC Specification, QC Reports, QC Report Print | QC module (later). Store only has the clear, hold or reject decision |
| Review Sheet, All Okay WO | Not looked at yet. They are not part of Store |

---

## 5. Before you test

1. Start everything, in this order:
   ```
   npm run db:start
   npm run dev
   npm run db:demo
   ```
2. Open http://localhost:3000.
3. Everyone's password is the `DEMO_PASSWORD` line in the `.env` file (open it in Notepad).
4. **Use the demo items** (Titanium Dioxide, Phthalo Blue, White Masterbatch W-70 and so on), not Ray Colors'
   real product codes, which are not in the ERP yet. Use numbers shaped like a real Excel row.
5. To switch person: the name at the bottom left → **Sign out**, then sign in as the next one.
6. Keep the Excel tab open next to the ERP. For each test, look at the tab's columns and find the same
   fields on the ERP screen.

---

## 6. Test it tab by tab (the whole flow, in order)

Each test follows the material one step further. Do them in this order.

### Test 1. RM In/Out, "Inward" → Goods inward
- **Sign in as:** `rm.incharge`
- **Go to:** Store → Goods inward → **Receive goods**
- **Type:** Supplier `Test Supplier`, PO `PO-TEST-1`; line: Item `Phthalo Blue`, Supplier batch `TB-01`,
  Kg `1000`, Landed rate `850`, Bags `40`, Put in `Unit 1 / Bay C` → **Receive**
- **Check:** a GRN number appears, and the line gets a lot number such as **P00004**.
  Store → Stock → **Quarantine** tile shows 1,000 kg of it. The RM tile does **not** yet.
- **Compare with Excel:** the tab's Inward Invoice Number and Inward Quantity. The ERP also keeps the
  supplier's batch, the rate (for the stock value) and the bay.

### Test 2. (new) Quality
- **Sign in as:** `qc.head`
- **Go to:** Store → Quality → on your lot → **Clear** `800` kg, note `Passes`
- **Then:** **Reject** `50` kg (why: `Lumps`), then **Hold** the rest (why: `Retest`)
- **Check:** Stock → RM shows 800 kg of the same lot number; Quarantine shows 150 kg.
  1,000 = 800 + 50 + 150.

### Test 3. Work Orders → a new work order
- **Sign in as:** `prod.head`
- **Go to:** Work orders → **New work order**: Product `FG-WHT`, Quantity `1000`, a date next week,
  instructions → **Save**
- **Check:** a new row with the next **lot number** and status **Not started**. This lot number is the
  same as the Excel "Lot Number" used in RM In/Out, Production Entry and Washing Stock.

### Test 4. RM In/Out, "Outward" → Issue material
- **Sign in as:** `rm.incharge`
- **Go to:** Work orders → your row → **⋯** → **Issue material**
- **Type:** Material `Titanium Dioxide`, 600 kg from lot D-101; then `LDPE Carrier Resin`, 350 kg from D-105;
  then `Phthalo Blue`, 50 kg from your lot → **Issue**
- **Check:** the row shows **Total RM issued 1,000**. Stock → RM shows those lots 600, 350 and 50 kg lower.
- **Also try:** issuing more than a bay holds. It must be **refused**. (In Excel, this is how negative stock appears.)

### Test 5. Production Entry → Production and material back
Each person enters only what goes into their own box:

| Sign in as | Enter on your row → ⋯ → Production and material back | Excel column |
|---|---|---|
| `fg.incharge` | What `FG`, Kg `960`, Put in `Unit 3 / Bay A` | Final production |
| `wr.incharge` | What `WASHING`, Kg `20`, Put in `Unit 3 / Bay B` | Washing |
| `obr.incharge` | What `SCRAP`, Kg `12`, Put in `Unit 3 / Bay C` | Waste/Scrap |

- **Check** (sign in as `prod.head`, Work orders, scroll the row right):
  - Completed **960**
  - Pending 1,000 − 960 = **40**
  - Difference 1,000 − 960 − 20 − 12 = **8 kg, 0.80%**
- The FG stock now has **960 kg under the work order's lot number**.

### Test 6. Work Orders: finish the lot, and WorkOrder Print
- **Sign in as:** `prod.head`
- **⋯ → Adjust quantity to complete:** `40`, reason `Customer accepts 960`. The status becomes **Ready to close**.
- Open the **job card** (link on the row). It is the printable work order: instructions, everything issued,
  everything that came out, the difference, and signature lines.
- **⋯ → Close**, with a reason.

### Test 7. Finished Goods
- **Sign in as:** anyone. Go to Store → Stock → **FG** tile.
- **Check:** your lot with 960 kg, in Unit 3. This replaces the Finished Goods summary tab, without
  formulas: the number is the sum of the movements.

### Test 8. Unit Transfers → Send and Receive
- **Sign in as:** `fg.incharge`. Stock → FG → your lot → ⋯ → **Send to another godown**:
  To `Unit 2 / Bay A`, Kg `500`, Vehicle `GJ-05-AB-1234` → **Send**
- **Check:** a **challan (DC) number**, and 500 kg **in transit**. That 500 kg is in neither godown until it
  is received.
- **Sign in as:** `dispatch`. Store → Transfers → **Receive**: Kg `498`, Note `One bag torn`
- **Check:** 498 kg lands in Godown 2, and the **2 kg shortfall** is recorded with the note.
  Excel has no receive step, so a loss on the way goes unnoticed there.

### Test 9. Washing Stock
- **Sign in as:** `management`. Store → Stock → **Washing** tile: the 20 kg from Test 5, under the lot number.
- **Setup → Washing categories:** the colours (White, Yellow, Brown and so on), like the Remark column of
  the Washing Stock tab. A head can add a colour.
- **Reuse it:** sign in as `wr.incharge` (who keeps Washing), open work order → ⋯ → Issue material, pick the washing material. It leaves Washing
  and shows on that order.

### Test 10. Rejected Material → Customer returns
- **Sign in as:** `obr.incharge`
- **Go to:** Store → Customer returns → **Receive a return**
- **Type** (the same columns as the Excel tab):
  - Party `Test Polymers`
  - Product `White Masterbatch W-70`
  - Lot number it went out with: your lot from Test 3
  - Kg received back `25`
  - Put in `Unit 3 / Bay C`
  - Reason `Shade off`
  - Reuse or reprocess instructions `Use 5% in next white batch`
- **Check:**
  - The return gets a number (CR-…).
  - Stock → **Rejection** shows 25 kg **under the same lot number**, at that lot's cost.
  - Later, when a work order uses it, the return's "Used in lot" fills in, like the tab's Used in lot and Quantity used columns.
- **Also try:** a lot number from before the ERP (`OLD-1`) without a cost. It is **refused** and asks for the cost.

### Test 11. RM Stock → minimum level and reorder
- **Sign in as:** `rm.head`. Setup → Items → Phthalo Blue → **Change**: Minimum level `5000`, Reorder `2000`.
- **Check:** Store → Reports → **Minimum levels** shows Phthalo Blue as **Reorder**. Home shows it too.
  These are the Min level, Status and Reorder qty columns of the RM Stock tab.

### Test 11b. (new) Job work and returnables → Out and back
This comes from Ray Colors' own dispatch design, not from a Store tab. Their Excel has nowhere to keep
material that leaves and is expected back.
- **Sign in as:** `rm.incharge`. Store → **Out and back** → **Job work**.
  Job worker `Demo Pulverisers`, Process `Pulverising`, HSN `3206`, From godown `Unit 1`, then 100 kg
  against a Zinc Stearate or Phthalo Blue lot → **Send**.
- **Check:**
  - The bay has 100 kg less, but Stock still counts it: Reports → **Stock value** has a row "Out to come back".
  - Trace that lot: it says where the 100 kg is and with whom.
- **Then:** the same row → **Receive**: Kg back `97`, Put in `Unit 1 / Bay C`, Their challan `JW-501`,
  Process loss `3`, Note `Fines lost` → **Receive**. The 97 kg is back **in the same lot**.
- **Check:** Reports → **ITC-04 job work register** lists Sent 100, Received 97 and Process loss 3, with the job
  worker's GSTIN and state. **Download CSV** gives the accountant the same rows.
- **Also try:**
  - **Returnable**: Going to `Test Lab`, Why `Sent for testing`, Back by tomorrow. After that date it shows as
    late on Home and in Reports → **Out to come back**.
  - `rm.head` → **Close** an outward that will not come back: what is still out is written off, with the reason.
  - `rm.incharge` cannot Close; and cannot send from a pool they do not keep.
  - A new job worker is added in Setup → **Job workers** (a head only).

### Test 12. DashBoard → Home
- **Sign in as:** `management`, open **Home**.
- **Check:**
  - **Stock value by kind**: raw material, finished goods, washing, rejection and scrap, as in the Stock Amount chart.
  - **Moving and non-moving**, as in Stock Amount Analysis.
  - **Open work orders** by status, as in Pending Work Order Status.
- Click any figure to open the screen behind it.

### Test 13. The things Excel cannot do
| Try | What must happen |
|---|---|
| `rm.incharge` tries to Clear on Quality | No button: only QC can release material |
| `rm.incharge` raises "Physical stock differs" on a lot, then looks at Corrections | They cannot approve their own. `rm.head` approves it, and only then does the stock change |
| Trace (top-left search) your work order lot | It shows every raw material lot and supplier batch that went into it |
| Store → Movements | Every entry with who and when. No Edit or Delete, only Reverse |
| Send material to Trial / R&D with no trial number | Refused |

---

## 7. If something looks wrong

Write down: which test, who was signed in, what you typed, what you expected, and what happened, with a
screenshot. [test-plan.md](test-plan.md) has the full list of checks and a bug template.

To start again from clean data at any time: `npm run db:demo`.
