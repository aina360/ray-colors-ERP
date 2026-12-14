# Every page and every word on it

For each page: what it does, who enters on it, which Excel tab it matches, and what each column or word means.

## Words used on every page

| Word | Meaning |
|---|---|
| **Pool** | The kind of stock, like a box it sits in: Quarantine, RM, Chips, FG, Washing, Reusable, Off Batch, Rejection, Scrap |
| **Godown** | A building. In Ray Colors' sheet these are **Unit 1, Unit 2, Unit 3**. The demo calls them Demo Godown 1, 2, 3 |
| **Bay** | A spot inside a godown (a rack, row or corner) such as Bay A. **Their sheet has no bays**; they came from the Store guide. If Ray Colors does not want them, each godown gets just one |
| **Place** | Godown + bay, e.g. "Demo Godown 1 / Bay C" |
| **Lot** | One batch of material, with its own number. Bought material gets P00001, P00002…; made material gets the work order's lot, e.g. 00004. Demo stock from "before the ERP" has D-101 and so on |
| **Supplier batch** | The batch number printed on the supplier's bag. Kept so a complaint can be traced back to the supplier |
| **Kg** | Weight. The ERP always works in kg |
| **Bags / loose kg** | Full bags, plus kg in an opened bag. "10 bags, 15 loose" = 10 bags of which one is opened with 15 kg in it |
| **Cost per kg** | What 1 kg cost: the landed rate for bought material, the worked-out cost for made material |
| **Movement** | One entry that moves kg from one place or pool to another. Every page that saves something creates a movement |
| **Incharge / Head / Management** | The three levels. An incharge enters for their own pools; a head approves; Management approves the biggest things |

---

## 1. Stock

**What it does:** shows all stock right now: how much, in which pool, in which godown and bay, and how much can be used.
**Who enters:** nobody types here; the buttons start actions. Each keeper acts on their own pools.
**Excel:** **RM Stock** and **Finished Goods**: the "Stock as on date" columns.

**Tiles at the top:** one per pool with its total kg. Click one to see only that pool.

**"By item" table**

| Column | Meaning |
|---|---|
| **Item** | The material or product |
| **Total** | All kg of it in the godowns |
| **Reserved** | Kg held for a work order. Click it to see which one. Nobody else should use it |
| **Free** | Total − Reserved: what can really be used |
| **In transit** | Kg on a truck between godowns (see Transfers). Not counted in any godown |

**"Where it is" table**: one row for each place a lot sits

| Column | Meaning |
|---|---|
| **Item and lot** | Item name, lot number and supplier batch |
| **Place** | Godown / bay |
| **Kg, Bags** | How much is there |
| **Age** | Days since it was received or made. Moving it does not make it younger |
| **Cost per kg** | Its cost |
| **Non-moving** (badge) | Not issued, sold or dispatched for 8 months |
| **Below minimum** (badge) | Free stock under the minimum set in Setup → Items |

**Buttons on a row**

| Button | What it does |
|---|---|
| **Issue** | Sends this lot to a work order (production) |
| **⋯ → Move or send out** | To another bay, dispatch, sample, trial / R&D, back to supplier, scrap. Dispatch, sample and trial need an invoice, DC or trial no. |
| **⋯ → Send to another godown** | Starts a transfer |
| **⋯ → Physical stock differs** | The real stock is not what the screen says: raises a correction |
| **⋯ → Tag this lot** | Washing colour or product (heads) |

---

## 2. Goods inward

**What it does:** records material arriving from a supplier.
**Who enters:** **RM Store Incharge** (or RM Store Head).
**Excel:** **RM In/Out**, the Inward columns (Inward Invoice Number, Inward Quantity).

**The form, Receive goods**

| Field | Meaning |
|---|---|
| **Supplier, PO number, Date received** | Who sent it, against which order, when |
| **Item** | What arrived |
| **Supplier batch no.** | From the supplier's bag |
| **Kg** | Weight received |
| **Landed rate per kg** | Price per kg including freight and duty. Gives the stock its value |
| **Bags, Loose kg** | How it is packed |
| **Put in** | Godown / bay where it is kept |

Each line gets its own **lot number** and goes into **Quarantine**: in the godown, but not usable until QC decides.

**The list**

| Column | Meaning |
|---|---|
| **Receipt** | GRN number and date |
| **Material, Batch** | Item, lot and supplier batch |
| **Received** | Kg that came in |
| **Cleared / Held / Rejected** | What QC has done with it so far |
| **Rate** | Landed rate per kg |

---

## 3. Customer returns

**What it does:** records material a customer sends back.
**Who enters:** **Off Batch / Rejection Incharge** (or a head).
**Excel:** **Rejected Material**, the same columns.

| Field / column | Meaning | Excel column |
|---|---|---|
| **Party** | The customer | Party Name |
| **Product** | What came back | Material Code |
| **Lot number it went out with** | The lot it was sold under. The return keeps this lot | Lot No. |
| **Kg received back / Kg back** | How much came back | Quantity received back |
| **Reason for rejection** | Why they sent it | Reason |
| **Reuse or reprocess instructions** | What to do with it | Reuse/Reprocess instructions |
| **Cost per kg** | Needed only for a lot from before the ERP | Amount |
| **Put in** | Godown / bay | (none) |
| **Used** | Kg already taken into a work order | Quantity used |
| **Used in lot** | Which work order took it | Used in lot |

It goes into the **Rejection** pool. "Used" and "Used in lot" fill in by themselves when a work order takes it.

---

## 4. Quality

**What it does:** decides what happens to material in Quarantine.
**Who enters:** **only the QC Head**, or anyone whose position has "Decides for QC" ticked in Setup → Positions. In the demo this is username `qc.head`. Nobody else even sees the buttons.
**Excel:** **none**. Their sheet has no QC for raw material. Their QC tabs test finished goods, which is for the QC module later.

**In Quarantine table**

| Column | Meaning |
|---|---|
| **Material** | Item, lot, supplier batch |
| **From** | GRN and supplier |
| **Place** | Where it physically sits |
| **Waiting** | How long since it arrived |
| **On hold because** | The reason, if QC put it on hold |

**The three decisions**

| Button | Result |
|---|---|
| **Clear** | The kg moves to **RM**, ready to use. Same lot, batch and cost. Part can be cleared, and the rest stays |
| **Hold** | Stays in Quarantine, with a reason (e.g. retest) |
| **Reject** | Goes back to the **supplier**. It does not go into Rejection; that pool is only for customer returns |

**Decisions table:** the last 100: when, material, decision (Cleared, On hold, Rejected), note. A mistake is undone by reversing it on Movements.

---

## 5. Transfers

**What it does:** moves stock from one godown to another (e.g. Unit 1 → Unit 3) in two steps, send then receive.
**Who enters:** the **keeper of that pool sends** (for FG, the FG Stock Incharge); a keeper at the **other godown receives** (for FG, the Dispatch Incharge).
**Excel:** **Unit Transfers** (From, To, Quantity, DC Number, Entry made by). Their sheet has only the send part.

| Column | Meaning |
|---|---|
| **Challan** | Delivery challan (DC) number, made by the system. **Challan** link prints it |
| **Material** | Item and lot |
| **From and to** | The two godowns |
| **Sent** | Kg loaded on the truck |
| **Received** | Kg that arrived, entered by the receiver |
| **Short** | Sent − Received. If less arrived, a note is required (e.g. "one bag torn") |
| **Status** | **In transit** until received, then Received |

While **in transit** the material is in neither godown. A transfer not received in 24 hours shows on Reports → Needs attention.

---

## 6. Corrections

**What it does:** fixes stock when the real kg differs from what the screen says, with an approval.
**Who enters:** the **keeper raises** it (Stock → ⋯ → Physical stock differs, or from an audit). A **head approves or rejects**, never the same person who raised it. A correction from an audit needs a **head and then Management**.
**Excel:** the **Mismatch** columns in Finished Goods and Finished Goods out. There, anyone just types a number.

| Column | Meaning |
|---|---|
| **Correction** | Its number |
| **Material** | Item, lot, place |
| **Book** | What the ERP says is there |
| **Actual** | What the person found (kg actually there) |
| **Difference** | Actual − Book. Minus = lost, plus = found extra |
| **Found by** | Who raised it, and what they found |
| **Status** | Waiting for a head → (Waiting for Management) → Approved, or Rejected / Withdrawn |

The stock changes **only when it is approved**.

---

## 7. Audits  (your screenshot)

**What it does:** a surprise count. Someone who does **not** keep the stock counts a random sample, without seeing the book figure, so the count is honest.
**Who enters:** **Management** starts the round and clears it; the chosen **head** counts. The counter cannot be anyone who keeps that stock, or whoever counted last time.
**Excel:** **none**.

**Rounds table**

| Column | Meaning |
|---|---|
| **Round** | Round number (AUD-00001) and when it started |
| **Counted by** | The person who must count (here Demo QC Head) |
| **Items** | How many item-and-place lines were picked (5–15% of items, at random) |
| **Counted** | How many of them have been counted so far |
| **Settled** | How many are finished: they match, or their gap has been corrected |
| **Status** | Open, then Cleared |
| **Clear round** | Closes the round. Greyed out until **every item is settled**. Cannot be reopened |

**Count list**: one line per item in one godown and pool

| Column | Meaning |
|---|---|
| **Godown** | Which building to count in |
| **Item** | What to count, and its pool (Quarantine, RM, Washing…) |
| **Bays** | Which bays to look in. "Bay B, Bay C" = the item sits in both; count both together |
| **Counted** | Kg the counter found. Entered as bags + kg in the opened bag, or the total weighed |
| **Book** | Kg the ERP says should be there. **Hidden until the count is saved** |
| **Gap** | Counted − Book. Minus = short, plus = extra |
| **Allowed** | Tolerance: 0.25% of the counted kg, but never more than 5 kg. Small weighing differences inside this are fine |
| **Result** | **Not counted yet**; **Matches** (gap inside allowed); **Short** or **Extra** (gap bigger than allowed); **Corrected** (a correction was raised) |

**Example:** Book 1,000 kg, Counted 997 kg → Gap −3 kg. Allowed = 0.25% of 997 = 2.49 kg. 3 is more than 2.49, so **Short**. The counter clicks **Raise correction**, says what went wrong, then a head and Management approve it. The line is then Corrected and settled.

---

## 8. Trace

**What it does:** type a lot number or supplier batch and see its whole history.
**Who enters:** nobody; look-up only.
**Excel:** none. In Excel this means searching many tabs by hand.

| Section | Columns | Meaning |
|---|---|---|
| **What went into it** (backwards) | Material, Used in, Kg used, Supplier | Every raw material and supplier batch that went into this lot, through each work order |
| **Where it went** (forwards) | Material, Made by, In stock, Where, Went out | Every lot it ended up in, what is still in stock, and what has left (dispatch, sample…) |
| **Movements** | When, Material, From, To, Kg, Left in godowns, Reason, By | Every movement of this lot |

Use it when a customer complains: one search shows the supplier batches behind the product.

---

## 9. Godowns

**What it does:** one building at a time, bay by bay: what is sitting where.
**Who enters:** nobody. Godowns and bays are added in Setup → Godowns.
**Excel:** none. Their sheet only knows the unit.
**Columns:** Item, Pool, Kg, Bags, Age, grouped by bay. The screen a counter walks around with.

---

## 10. Movements

**What it does:** the record of every entry ever made.
**Who enters:** nobody types here. A **head** can **Reverse** a movement: the exact opposite is posted, and both stay on record.
**Excel:** the rows of each tab. Those can be edited or deleted; these cannot.

| Column | Meaning |
|---|---|
| **When** | Date and time |
| **Material** | Item and lot |
| **From, To** | Pool and place it left, and where it went |
| **Kg** | How much |
| **Reason** | Why: goods inward, QC, issue, transfer, correction… with the document number |
| **By** | The person signed in who made the entry |

---

## 11. Reports

**What it does:** the summaries.
**Who enters:** nobody. The minimum levels are set in Setup → Items.
**Excel:** the summary columns of **RM Stock** and **Finished Goods**, and the **DashBoard**.

| Report | Columns | Meaning | Excel |
|---|---|---|---|
| **Needs attention** | What, Reference, Since | Transfers not received in time, corrections waiting, stock that does not add up | none |
| **Minimum levels** | Item, Free, Minimum, Reorder qty, Waiting for QC, Status | Free stock against the minimum. **Reorder** when below. "Waiting for QC" is shown but does not count | Min level, Status, Reorder qty |
| **In transit** | Challan, Material, From, On the way for | What is on a truck and for how long | none |
| **Stock value** | Pool, Place, Value | Kg × cost per kg, in ₹ | Stock amount |
| **Age of stock** | Item, Pool, Up to 30 days … Over 240, Non-moving | Kg by how old it is | Moving / Non-moving |
| **Difference register** | Item, Pool, Godown, Raised by, Corrections, Found, Lost | Total kg found and lost through approved corrections, and by whom | Mismatch |
| **Reserved material used for something else** | Item, Used for, Was reserved for, Times, Reasons, Last | When reserved stock was taken for another job, with the reason given | none |

---

## 12. Opening balance

**What it does:** enters the stock that is physically there on the first day of the ERP. Used once.
**Who enters:** the store team or Management adds lines; **Management approves and locks** it. After that it cannot change.
**Excel:** the **Opening stock** columns of RM Stock and Finished Goods. On go-live these must be **counted**, not copied, because some sheet figures are negative.

| Column | Meaning |
|---|---|
| **Item, Pool, Place** | What, which box, which godown / bay |
| **Kg, Bags** | How much |
| **Cost per kg** | Its value |
| **Origin date** | When it was received or made, so age and non-moving work from day one |
| **Entered by** | Who added the line |

**Last lot number used:** the last work order lot number on paper. The first ERP work order gets the next one.

---

## 13. Work orders

**What it does:** one row per production lot: what was ordered, what was issued to it, what came out, and the difference.
**Who enters:**
- **Production Head** creates, reserves, adjusts and closes.
- **Each keeper** issues and records what came back for their own pool:

  | What | Who |
  |---|---|
  | RM | RM Incharge |
  | FG | FG Incharge |
  | Washing and Reusable | Washing & Reusable Incharge |
  | Scrap and Off Batch | Off Batch / Rejection Incharge |

**Excel:**
- **Work Orders**: the order itself;
- **RM In/Out** Outward and **Finished Goods out**: material issued;
- **Production Entry**: what came out;
- **WorkOrder Print**: the job card.

**The sheet's columns** (scroll right)

| Group | Column | Meaning |
|---|---|---|
| **Order** | Lot, Timestamp, Product | The lot number, when it was made, what to make |
| | **Quantity required** | Kg ordered |
| | **Rework qty from finished goods** | FG to be reworked into this lot |
| | Required by date | Target date. Past it and not done = **Late** |
| **Production** | **Completed till date** | Kg of FG produced so far |
| | **Pending production** | Required − Completed |
| | **Qty adjustment to complete** | Kg the head accepts as not needed (e.g. customer takes 960 of 1,000) |
| | **Final pending** | Pending − Adjustment. At 0, the order is Ready to close |
| | **Job card** | Printable sheet with signatures |
| | **Status** | Not started → In production → (Late) → Ready to close → Closed, or Cancelled |
| **Material issued** | Total RM / FG / washing issued, Total rejected used, **Total** | Kg sent into this lot, by pool |
| **Material given back** | Washing given, Scrap added, Reusable given, Chips, Off Batch | Kg that came out other than FG |
| **Difference** | **Material issued vs submitted back** | Total issued − Completed − everything given back. The kg that cannot be accounted for |
| | **%** | Difference ÷ Total issued × 100 |
| | **Amount** | The difference in ₹ |

**Below the sheet**

| Table | Columns | Meaning |
|---|---|---|
| **Production and material given back** | When, What, Kg, Put in, Who | Each output entry |
| **Issued material** | For lot, Material, Issued, Returned, Used | Each issue. **Return** sends unused material back to RM; Used = Issued − Returned |

**Example:**

| | Kg |
|---|---|
| Issued | 1,000 |
| Completed (FG) | 960 |
| Washing given | 20 |
| Scrap added | 12 |
| **Difference** | 1,000 − 960 − 20 − 12 = **8 kg (0.80%)** |

Pending is 40 kg. With an adjustment of 40, final pending is 0, so the order is **Ready to close**.
