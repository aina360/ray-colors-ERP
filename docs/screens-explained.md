# Every screen in the sidebar, and the Excel it replaces

Two parts. **Part 1** is the full layout: how data gets in and where it goes, first in Ray Colors' Excel
today, then in the ERP. **Part 2** takes each page of the sidebar in turn: what it shows, where its data
comes from, who fills it in, and which Excel tab it replaces.

---

# Part 1. The full layout

## 1.1 How the Excel works today

Ray Colors' file is one Google Sheet, "Ray Operations", with about 24 tabs. Data gets in like this:

```
 A person on the floor
        │  fills a Google Form on a phone (one form per kind of entry)
        ▼
 A "response" tab ── one new row per form: Timestamp + what was typed
        │  (RM In/Out, Production Entry, Finished Goods out, Unit Transfers,
        │   Washing Stock, Rejected Material, Dispatch, Work Orders ...)
        │
        │  formulas (SUMIF and similar) add the rows up
        ▼
 Summary tabs ── RM Stock, Finished Goods
        │  more formulas
        ▼
 DashBoard ── stock amount, moving / non-moving, pending orders, monthly totals
```

The tabs that take entries, and where each one's rows go next:

| Tab (filled by a form) | What is typed in | Who types it* | Where the rows go next |
|---|---|---|---|
| **RM In/Out** | Material, Inward invoice + qty, or Outward lot number + qty | Store person for raw material | **RM Stock** adds inward and subtracts outward |
| **Work Orders** | Product, quantity, date, instructions; gets a lot number | Production | **Production Entry**, **WorkOrder Print**, DashBoard pending orders |
| **Production Entry** | Lot, product, final production, next-batch material, washing, scrap | Production / shop floor | **Finished Goods** (inward from production), **Washing Stock**, DashBoard |
| **Finished Goods out** | Lot, product, out for reuse, out for scrap, mismatch | FG store person | **Finished Goods** subtracts it |
| **Unit Transfers** | Product, from unit, to unit, qty, DC number, entry made by | Whoever sends it (the tab has an "Entry made by" column) | **Finished Goods** moves it between Unit 1/2 and Unit 3 |
| **Washing Stock** | Lot, qty, colour remark | Washing person | Its own total |
| **Rejected Material** | Product, lot, party, qty back, reason, reuse instructions, used in lot | Whoever receives the return | **Finished Goods** "balance rejection" |
| **Dispatch** | Sales order, lot, invoice, party, qty, price, freight, entry by | Dispatch / sales (the tab has an "Entry by" column) | **Finished Goods** subtracts it; Sales tabs |

\*The sheet itself records the person only on Unit Transfers and Dispatch. For the other tabs, the "who"
is our best reading of the job and must be **confirmed with Ray Colors**.

**What goes wrong with this:**
- A form accepts any number, so a typo goes straight into stock.
- Anyone with the form link can enter anything.
- If an issue is entered before its receipt, or a receipt is missed, stock shows negative. Some items do.
- A row can be edited or deleted later, and nobody can tell.
- Nothing is approved, and nothing checks that what was sent arrived.

## 1.2 How the ERP works

```
 A person signs in with their own username  (Incharge → Head → Management)
        │  opens a screen and fills its form
        ▼
 The database checks, before anything is saved:
   • may this person's position touch this pool?
   • is there enough stock? (never below zero)
   • are the numbers possible? is the reference there?
        │  refused → a message on the form, nothing saved
        │  accepted ↓
        ▼
 One MOVEMENT is written: item, lot, kg, from place, to place, who, when, reason
        │
        ▼
 Every screen reads from the same movements:
   Stock, Home, Reports, Trace, the work order sheet, Movements
```

There is **no summary tab to keep up to date**. Stock is always the sum of the movements, worked out the
moment you open a screen. A movement is never edited or deleted. A mistake is reversed by an opposite
movement, and both stay on record.

### The three levels

| Level | Who | What they do |
|---|---|---|
| **Incharge** | RM Store, Washing & Reusable, Off Batch / Rejection, FG Stock, Dispatch | Enter what reaches the pools (boxes) they look after, and nothing else |
| **Head** | Technical, Production, QC, RM Store, FG Store | Approve corrections, make work orders, add items, decide QC |
| **Management** | Management | Final approval on audits and the opening balance; people and positions |

---

# Part 2. Page by page

The sidebar has these groups:

```
Home
Store
  Every day   Stock · Goods inward · Customer returns · Quality · Transfers
  Control     Corrections · Audits
  Look up     Trace · Godowns · Movements · Reports
  Once only   Opening balance
Work orders
Setup         Items · Godowns · Washing categories · People · Positions
```

A small yellow number beside a page means something there is waiting for you.

### How to read each page below

- **Shows:** what is on the page.
- **Data comes from:** which entries feed it.
- **Who fills it:** who can enter something here. Anyone signed in can look.
- **Excel today:** the tab it replaces.

---

## Home

- **Shows:**
  - four totals: all stock, value at cost, in transit, non-moving;
  - three charts: stock value by kind, moving and non-moving, open work orders by status;
  - **Waiting for you**: your own to-do list;
  - stock by pool, age of stock, and the latest movements.
- **Data comes from:** every movement, worked out when you open it. Waiting for you comes from corrections,
  QC, transfers, audits and minimum levels that need **your** action.
- **Who fills it:** nobody. It is only a view. Click any figure to open the page behind it.
- **Excel today:** **DashBoard**.

## Store: Every day

### Stock  (your screenshot)
- **Shows:**
  - **Tiles at the top**, one per pool (Quarantine, RM, Chips, Washing, Reusable, Off Batch, Rejection, FG,
    Scrap). Click one to see only that pool.
  - **By item:** for each item, Total kg, **Reserved** (held for a work order; click to see which), **Free**
    (total minus reserved, the stock that can really be used), and **In transit**.
  - **Where it is:** one row for each place a lot sits. You see the item, lot number, supplier batch,
    godown / bay, kg, bags (and loose kg), age in days, cost per kg, and badges such as **Non-moving** or
    **Below minimum**.
- **Data comes from:** all movements: received, cleared by QC, issued, produced, transferred, corrected.
- **Who fills it:** you do not type on this page. You start actions from it:
  - **Issue**: issue this lot to an open work order. Offered to whoever keeps that pool, or a head.
  - **⋯ → Move or send out**: to another bay, a trial (needs the trial number), dispatch or sample (needs
    the invoice or DC number), back to the supplier, scrap, and so on.
  - **⋯ → Send to another godown**: starts a transfer.
  - **⋯ → Physical stock differs**: raises a correction (see Corrections).
  - **⋯ → Tag this lot**: washing colour, for heads.
- **Excel today:** **RM Stock** and **Finished Goods**, plus **Washing Stock** for the Washing pool.

### Goods inward
- **Shows:** every receipt: GRN number, date, supplier, PO, who received it, item, lot number, supplier
  batch, rate, kg.
- **Data comes from:** the **Receive goods** form on this page.
- **Who fills it:** the **RM Store Incharge** (or the RM Store Head).
- **What happens when saved:**
  - A GRN number is made.
  - **Each line gets its own lot number** (P00001, P00002…).
  - The material goes into **Quarantine**, not RM. It is not usable until QC clears it.
- **Excel today:** **RM In/Out**, the Inward columns. The ERP adds the supplier batch, rate, bags and bay.

### Customer returns
- **Shows:** every return: CR number, date, party, product, the lot it went out with, kg, reason, reuse
  instructions, and **Used in lot** once a work order takes it.
- **Data comes from:** the **Receive a return** form on this page.
- **Who fills it:** the **Off Batch / Rejection Incharge** (or a head).
- **What happens when saved:** the kg goes into **Rejection**, **under the same lot number** and at that lot's
  cost. A lot from before the ERP needs its cost typed in.
- **Excel today:** **Rejected Material**.

### Quality
- **Shows:**
  - **In Quarantine:** what waits for QC, with its lot, batch, GRN and supplier.
  - **Decisions:** the last 100 decisions.
- **Data comes from:** Goods inward (what arrived), then the QC decisions made here.
- **Who fills it:** only the **QC Head** (a position marked "Decides for QC").
  - **Clear**: part or all of the lot moves to RM, keeping its lot number, batch and cost.
  - **Hold**: it stays in Quarantine, with the reason.
  - **Reject**: it goes back to the supplier. It does **not** go into Rejection.
- **Excel today:** none. This is a new step: their sheet has no QC for raw material. Their QC tabs test
  finished goods, which is for the QC module later.

### Transfers
- **Shows:** each transfer with its challan (DC) number, vehicle, from and to godown, kg sent and received,
  the shortfall if any, and a **Challan** link to print.
- **Data comes from:** **Send to another godown** (from Stock, or New transfer here), then **Receive**.
- **Who fills it:**
  - **Sends:** whoever keeps that pool (for FG, the FG Stock Incharge).
  - **Receives:** someone who keeps the pool at the other godown (for FG, the Dispatch Incharge or FG keeper).
- **What happens:**
  - While on the truck, the material is **in transit**, in neither godown.
  - On receipt, any shortfall is posted with its note.
  - If it is not received within 24 hours, an alert is raised.
- **Excel today:** **Unit Transfers**, which has no receive step, so a loss on the way is never noticed.

## Store: Control

### Corrections
- **Shows:** every correction: number, item, lot, book kg against the kg actually there, the difference,
  what was found, who raised it, and its status (waiting, approved, rejected).
- **Data comes from:**
  - **Physical stock differs** on the Stock page, when someone finds the real stock is not what the book says;
  - or an audit gap (see Audits).
- **Who fills it:**
  - **Raised by:** whoever keeps that pool.
  - **Approved or rejected by:** a **head**, and never by the person who raised it.
  - **Audit corrections:** need a head **and then Management**.
- **What happens:** the stock changes **only after approval**, through a correction movement.
- **Excel today:** the "Mismatch" columns in Finished Goods and Finished Goods out. There, anyone just types the new figure.

### Audits
- **Shows:** audit rounds and the items picked for each, with counted kg, gap, tolerance and whether each
  is settled.
- **Data comes from:** Management starts a round, and the system picks 5–15% of the items with stock at random.
- **Who fills it:**
  - **Starts the round:** Management.
  - **Counts:** the chosen head, who is never someone who keeps that stock and is not shown the book figure.
  - **A gap over the tolerance** (0.25%, at most 5 kg) is explained with a correction (head, then Management).
  - **Clears the round:** Management.
- **Excel today:** none.

## Store: Look up (nobody types here)

### Trace
- **Shows:** type a lot number or supplier batch to see:
  - what went into it, back to the supplier batches;
  - where it went (work orders, dispatches, returns);
  - every movement of that lot.
- **Data comes from:** the movements and the work order issues.
- **Excel today:** none. In Excel it would mean searching several tabs by hand.

### Godowns
- **Shows:** one building at a time, bay by bay, and what sits in each bay.
- **Data comes from:** stock locations.
- **Excel today:** none. The sheet only knows Unit 1, 2 and 3.

### Movements
- **Shows:** the last 200 movements: when, item, lot, from, to, kg, reason, who.
- **Data comes from:** every entry on every page.
- **Who can act:** a **head** can **Reverse** a movement: an exact opposite is posted and both stay. There
  is no Edit or Delete.
- **Excel today:** the response rows in each tab, which can be edited or deleted.

### Reports
- **Shows:**
  - **Needs attention:** late transfers, corrections waiting, and stock that does not agree with its movements.
  - **Minimum levels:** free stock against the minimum; Reorder.
  - **In transit.**
  - **Stock value** at cost, per pool and godown.
  - **Age of stock**, and non-moving.
  - **Differences:** found and lost kg, by item and by who raised them.
  - **Reserved material used elsewhere.**
- **Data comes from:** the movements, the item minimum levels, corrections and reservations.
- **Excel today:** RM Stock and Finished Goods (min level, status, stock amount, moving / non-moving) and the DashBoard.

## Store: Once only

### Opening balance
- **Shows:** the stock that was there on the first day, as a draft until approved.
- **Who fills it:**
  - **Adds lines** (by hand or pasted from a spreadsheet): the store team or Management.
  - **Approves and locks it**, once only: Management.
  - **Sets the last lot number** used on paper, so new work orders carry on from it: Management.
- **Excel today:** the "Opening stock" columns of RM Stock and Finished Goods. On go-live day these must be
  **counted**, not copied, because some sheet figures are negative.

## Work orders

- **Shows:** the work order sheet, one row per lot, with the same columns as their Excel. Scroll right for:
  - quantity required, completed till date, pending, adjustment, final pending;
  - RM / FG / washing / rejection issued, total issued;
  - washing given, scrap added, reusable given;
  - the **difference** in kg, %, and ₹;
  - the status: Not started, In production, Late, Ready to close, Closed.

  Below the sheet: **Issued material** (with a Return button) and what came out.
- **Data comes from** the row menu (⋯) and these forms:

| Action | Who | What happens | Excel tab today |
|---|---|---|---|
| **New work order** | Production Head | Gets the next lot number | **Work Orders** |
| **Reserve material** | Production Head | Holds raw material for the lot; nothing moves | none |
| **Issue material** | Whoever keeps that pool (RM Incharge for RM, Washing Incharge for washing, and so on) | Stock leaves its pool and is charged to the lot | **RM In/Out** Outward, **Finished Goods out** |
| **Production and material back** | Each keeper, for their own pool: FG Incharge for FG, Washing Incharge for washing, Off Batch Incharge for scrap | It goes into that pool **under the lot number** | **Production Entry** |
| **Return** (Issued material) | RM keeper | Unused material goes back to RM | none |
| **Adjust quantity to complete** | Production Head | Accepts a few kg short or over, with a reason | none |
| **Change details** | Production Head | Changes the order, with a reason | Editing the row |
| **Close**, **Cancel** | Production Head | Ends the lot; nothing more can be entered | none |
| **Job card** (link on the row) | anyone | Printable sheet with signatures | **WorkOrder Print** |

- **The sheet works these out itself:**
  - Pending = required − completed
  - Final pending = pending − adjustment
  - Difference = issued − completed − everything given back
  - Difference % = difference ÷ issued × 100

## Setup (the master lists, filled in once)

| Page | Shows | Who fills it | Excel today |
|---|---|---|---|
| **Items** | Code, name, type (RM, Chips, Packing, FG), standard pack (kg per bag), minimum level, reorder qty, in use | A **head** adds or changes. The standard pack cannot change later | Material and Product Code lists; the Min level and Reorder qty columns |
| **Godowns** | Godowns and the bays inside them | A **head**. A godown that still holds stock cannot be switched off | "Unit 1 / Unit 2 / Unit 3" |
| **Washing categories** | The colours washing is sorted by | A **head** | The colour Remark in Washing Stock |
| **People** | Who can sign in, their position, last sign-in | **Management** only. A new person gets a temporary password, shown once | none: anyone with the form link can enter |
| **Positions** | For each position: which pools it keeps, whether it is a head, whether it decides for QC | **Management** only | none |

---

## Not built yet (the sidebar will grow)

| Module | Excel tabs it will take over |
|---|---|
| Sales / Dispatch | Sales Orders, SO Price Tracker, Dispatch (today only the invoice number is kept when FG is dispatched) |
| QC | Productwise QC Specification, QC Reports, QC Report Print |
| Production planning | Production Planning |
| Purchase, Costing | Raw Material Price, Price, Product Recipe |
| Not looked at yet | Review Sheet, All Okay WO |

Each new module will read and write the same stock, so nothing is entered twice.
