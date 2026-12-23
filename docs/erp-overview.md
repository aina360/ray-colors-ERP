# The Ray Colors ERP, explained from the top

This page is the map. Read it first; the other pages go deeper:
`store-explained.md` (Store), `sales-explained.md` (Sales), `screens-explained.md` (every screen),
`terms-explained.md` (words), `decisions.md` (what we assumed), `test-plan.md` (how it is tested).

## 1. In one paragraph

One web app, one database, one sign-in per person. Material comes in through **Store**, is made into
finished goods through **Work orders**, is tested by the **Lab**, and goes out to customers through **Sales**.
**Setup** holds the lists they all depend on. Store is the only thing that changes stock; the other modules ask it to.

## 2. How it is built

```
  20 people, each with their own sign-in
                 |
                 v
  +--------------------------------------------------------------+
  |  WEB APP: one menu, the same for everyone                    |
  |  Home | Store | Work orders | Lab | Sales | Sales Process    |
  |  Activities | Masters | Integrations | HR | Setup            |
  |  (not built: Purchase, Costing)                              |
  +--------------------------------------------------------------+
                 |
                 v
  API: checks who you are, then asks the database
                 |
                 v
  +--------------------------------------------------------------+
  |  DATABASE (PostgreSQL): the rules live here                  |
  |  Store: lots, bays, movements   | Work orders: lots, output  |
  |  Sales: orders, dispatches      | Shared lists: items, godowns|
  +--------------------------------------------------------------+
```

Why the rules are in the database and not in the screens: closing a work order must consume material, make
finished goods and release reservations **together or not at all**, and only the database can promise that.
Every rule below (no negative stock, only allowed routes, a reason for every change) is checked there, so a
wrong entry is refused whatever screen it came from.

## 3. The flow of material

```
 Supplier -> Goods inward -> Quarantine -> QC clears -> RM stock
                                                          |
                                      Work order: reserve, issue
                                                          |
                                      Production: output into FG (same lot number)
                                                          |
   Plan dispatch (reserves FG) -> Load (FG leaves Store) -> Invoice -> Gate -> Customer
                                                                         |
                          Customer return -> Rejection (under the lot it was sold with)
```

Stock lives in **nine pools**: Quarantine, RM, Chips, FG, Washing, Reusable, Off batch, Rejection, Scrap.
Two more places are not pools: **Transit** (on the road between units) and **Away** (job work and
returnables). Stock in both still counts as yours.

## 4. What has been built, in order

| # | What | State |
|---|---|---|
| 1 | **Store**: 13 screens, sign-in, RAY theme, traceability, audits, corrections | Done |
| 2 | **Work orders**: from Ray Colors' Excel work order sheet | Done |
| 3 | **Setup**: items, godowns and bays, people, positions | Done |
| 4 | **Out and back** (inside Store): job work and returnables, ITC-04 | Done |
| 5 | **Sales, first part**: parties, orders, dispatch from plan to gate | Done |
| 6 | **New entry** menu, so Management and everyone can enter what they are allowed to; invoice and gate rules; change of unit; alerts | Done |
| 7 | **Layout**: dark side menu, white top bar, Home dashboard with charts | Done |
| 8 | Deploy on one port: `render.yaml`, Dockerfile, VPS guide | Done |
| 9 | **Lab, first part**: QC requests, allocation, operator's tests, final readings, report, and the links to Store and Sales (`lab-design.md`) | Done |
| 10 | **HR & Payroll, first part**: attendance, advances, the salary run, approval and payment (`payroll-design.md`) | Done |
| 11 | **CRM**: leads, deals, quotes, contacts, associates and follow-ups, moved from Zoho CRM, and the **supplier list** (`crm-design.md`) | Done |
| 12 | Lab, parts 2 to 7; the rest of Purchase; Costing; Sales: samples, courier, reports | Not built |

## 5. The four changes made last

1. **Challans are unit to unit.** Checked, and it already was: a challan is made only when you send a transfer,
   and the database refuses a transfer from a unit to itself. The bay is only where the receiving unit puts
   the material. A move between two bays of one unit makes no challan. The form now says "To unit and bay"
   with a hint.
2. **Free stock.** Free stock is the kg in the godowns less what work orders have reserved.
   Home's first card now shows it (with the all-stock figure and the reserved kg in its line). The Reserve and
   Issue pop-ups show: in the godowns, held for work orders, free to use, and free after this entry.
3. **Side menu like your reference.** Logo and name header, a "Search modules" box, an icon tile and chevron on
   each module, the open module outlined with its pages under a thin line, count badges, and a round button
   that folds the whole menu away.
4. **Top bar like your reference.** Back button, a wide search box (Ctrl+K jumps to it), a dark **Add** button
   (it opens the New entry list), a tick-list icon with what waits for you, a **bell with sample
   notifications**, and your name and role. The bell's content is made up to show the look; nothing in it
   comes from the database yet.

## 6. When you click a module

| Module | Screens | What you get |
|---|---|---|
| **Home** | one page | Four figures, charts, "Waiting for you" (your own next jobs), latest movements |
| **Store** | Stock, Goods inward, Customer returns, Quality, Transfers, Out and back, Corrections, Audits, Trace, Godowns, Movements, Reports, Opening balance | Everything about stock |
| **Work orders** | one page | The work order sheet. Row menu: change, adjust, reserve, issue, record production, job card |
| **Sales** | Sales orders, Dispatches, Gate, Parties; Leads, Contacts, Accounts, Deals | Orders and each dispatch, plan to gate. Who may buy and what they need, for Sales and Management only |
| **Sales Process** | Quotes | Prices given and their revisions. Sales and Management only |
| **Activities** | Tasks, Meetings, Calls | What is to be done and all that was said. Sales and Management only |
| **Masters** | Products, Vendors, Associates, Associates contact person | What is sold, who material is bought from, and who brings business |
| **Integrations** | SalesInbox | Emails, once a mailbox is connected |
| **Setup** | Items, Godowns, Washing categories, Job workers, People, Positions | The lists, and who may do what |

A module with one screen is a plain link. One with several folds open under it in the side menu.

## 7. How Store attaches to Sales

They are two modules but they meet at five points, all through the same contract:

1. **Free finished goods.** Sales orders shows, for each product, how much FG is free in Store.
2. **Plan dispatch** asks Store to **reserve** that FG. It does not move, but free stock falls, so no one
   else can promise it.
3. **Load** (done by whoever keeps FG) is the moment the goods **leave Store**: Store posts a `dispatch`
   movement carrying the DSP number, the lot's kg fall, and the reservation is used up. Sales shows dispatched
   and balance worked out from the loads. Nobody types them.
4. **Store's own Move screen no longer offers Dispatch.** A route setting closes it, so nobody can send goods
   out and skip Sales.
5. **Undoing.** Reversing a loading in Store is allowed before the invoice (stock returns, the dispatch is
   cancelled, the order's balance goes up). After the invoice it is refused: the goods come back as a
   customer return.

The chain behind it: Work orders put finished goods into FG under the lot number, so a sale can be traced back
through the lot to the raw material and its supplier batch.

## 8. People and departments

**Everyone sees the same menu and the same screens**, except the customer screens (leads, accounts, quotes, activities, associates) and HR & Payroll, which only their own people see.
Otherwise what differs is which buttons appear and what is waiting on Home.

| Sign-in | Position | Keeps | Does |
|---|---|---|---|
| `management` | Management | any | Everything. Approves second-level corrections and the opening balance, gives sign-ins, decides QC |
| `prod.head` | Production Head | head: any pool | Creates, changes and adjusts work orders |
| `rm.head` | RM Store Head | Quarantine, RM, Chips | Receives, issues, approves corrections |
| `fg.head` | FG Store Head | FG | Loads dispatches, approves corrections |
| `qc.head` | QC Head | none | Clears, holds or rejects material in Quarantine |
| `tech.head` | Technical Head | none | Store QC, corrects readings, releases on deviation, clears material; counts audit rounds |
| `lab.incharge` | Lab Incharge | none | Runs the lab: allocates, sets the order, gives final readings, locks, releases on deviation |
| `lab.operator` | Lab Operator | none | Only the tests given to them |
| `production` | Production | none | Asks for Production QC and retests, sees locked reports |
| `purchase` | Purchase | none | Asks for QC of samples, sees the result |
| `rm.incharge` | RM Store Incharge | Quarantine, RM, Chips | Goods inward, issue, transfers |
| `wr.incharge` | Washing and Reusable | Washing, Reusable | Records what comes back from production |
| `obr.incharge` | Off Batch / Rejection | Off batch, Rejection, Scrap | Records those, receives customer returns |
| `fg.incharge` | FG Stock Incharge | FG | Records finished goods |
| `dispatch` | Dispatch Incharge | FG | Loads vehicles, enters invoice no., changes unit, clears the gate at a unit with no guard |
| `sales.head` | Sales Head | none | Parties, orders, plans, adjusts and closes orders, invoice no. |
| `sales` | Sales | none | Parties, orders, plans, invoice no. |
| `accounts` | Accounts | none | Enters the invoice no., marks salaries paid |
| `hr.office` | HR | none | Employees, attendance, advances; submits salaries |
| `security` | Security | none | Lets vehicles out at the gate |
| `kd.office` | KD Office | none | The lab's tests, QC parameters and allocation. No technical decision |

Rules that cut across: an incharge enters stock only for the pools they keep; a head may enter for any pool;
**whoever raises a correction cannot approve it**; the person who counts an audit cannot keep that stock.

## 9. What is not finished, said plainly

- HR & Payroll has its first part only (`payroll-design.md`): no loans, leave requests, letters, gratuity, PF or ESI
  files yet, and TDS is typed in.
- Purchase is not built: only its vendors, in Masters. Nor is Costing, and no mailbox is connected to SalesInbox. Of the Lab, part 1 of 7 is built: no photos, correction trials, product standards,
  sample development, outside testing, calibration or KPIs yet (`lab-design.md`, section 6).
- Sales has no prices on purpose (the invoice is made in Ray Colors' accounting software; only its number is
  entered here), and no samples, courier entries or sales reports yet.
- The notifications bell is sample data.
- Every assumption we made where Ray Colors' documents were silent is in `decisions.md`; several still need
  their answer (for example whether incharges should see costs).
- Sign-in lasts 12 hours unused; a shared computer needs people to sign out.
