# Test roadmap: Ray Colors ERP (Store and Work orders)

A step-by-step plan for testing the ERP by hand on localhost with dummy data, the way a tester would before
handing it to Ray Colors. Work through the phases in order: each one assumes the one before it passed.

**Baseline (12 Dec 2026):** the automated tests pass: 104 of 104 database and API tests
(`npm run test:acceptance`, 128 tests) and 49 of 49 browser steps (`npm run test:e2e`).

---

## Phase 0. Set up (10 minutes)

| Step | Do | Expect |
|---|---|---|
| 0.1 | `npm run db:start` | The database starts on port 5433 |
| 0.2 | `npm run dev` | The app is at http://localhost:3000, the API on port 4000 |
| 0.3 | `npm run db:demo` | "Sample data loaded". **This wipes everything and signs everyone out.** Run it again whenever you want a clean start |
| 0.4 | Open http://localhost:3000 in Chrome or Edge | The sign-in page |

Keep a notepad open for bugs (template at the end).

### Logins

Every demo user has the **same password**: the `DEMO_PASSWORD` line in the project's `.env` file. To see it,
open `.env` in Notepad, or run `Select-String -Path .env -Pattern "DEMO_PASSWORD"` in the project folder.

| Level | Username | Position | Keeps (pools) | Can approve |
|---|---|---|---|---|
| Management | `management` | Management | none | Everything; last level for audit corrections and the opening balance |
| Head | `tech.head` | Technical Head | none | Corrections (first level); counts audits |
| Head | `prod.head` | Production Head | none | Work orders; corrections (first level) |
| Head | `qc.head` | QC Head | none | Clear, hold or reject in Quarantine |
| Head | `rm.head` | RM Store Head | Quarantine, RM, Chips | Corrections (first level); item master |
| Head | `fg.head` | FG Store Head | FG | Corrections (first level) |
| Incharge | `rm.incharge` | RM Store Incharge | Quarantine, RM, Chips | Nothing |
| Incharge | `wr.incharge` | Washing & Reusable Incharge | Washing, Reusable | Nothing |
| Incharge | `obr.incharge` | Off Batch / Rejection Incharge | Off Batch, Rejection, Scrap | Nothing |
| Incharge | `fg.incharge` | FG Stock Incharge | FG | Nothing |
| Incharge | `dispatch` | Dispatch Incharge | FG | Nothing |

**Tip:** to test two people at once, use a normal window for one and an InPrivate/Incognito window for the
other. Two tabs of the same window share one sign-in.

### What the demo data starts with

- Lots D-101 to D-107 (opening stock), P00001 to P00003 (purchased), and three open work orders.
- One transfer in transit (CH-00001), one correction waiting (COR-00001), one audit round open, and an
  opening balance draft with 2 lines.
- Carbon Black is below its minimum level, so it shows on Home.

---

## Phase 1. Smoke test (15 minutes)

Does every screen open without an error? Sign in as `management`.

| ID | Do | Expect |
|---|---|---|
| S1 | Open Home | Four totals, three charts, Waiting for you, Stock by pool, Age of stock, Latest movements |
| S2 | Click every menu item under Store, then Work orders, then each Setup screen | Each opens with data, no red error box, no blank page |
| S3 | Type `audit` in the search box in the top bar | Audits shows as a result; Enter opens it |
| S4 | Type `D-104` in the search box in the top bar, press Enter | Trace opens for lot D-104 |
| S5 | Refresh the page (F5) on any screen | You stay signed in and on the same screen |
| S6 | The name at the bottom left → Sign out | Back to the sign-in page; Back in the browser does not show data |

**Stop here and report if anything in Phase 1 fails.**

---

## Phase 2. Sign-in and security

| ID | Do | Expect |
|---|---|---|
| A1 | Sign in with a wrong password | "Wrong username or password…" and no way in |
| A2 | Sign in with a username that does not exist | The same message (it must not say which part was wrong) |
| A3 | Give a wrong password 5 times for one user | Sign-in pauses for 15 minutes for that user. Then run `npm run db:demo` to clear it |
| A4 | Sign in, then open http://localhost:3000/sign-in?next=https://google.com and sign in | You land on a page of this app, never on another website |
| A5 | Sign out, then open http://localhost:3000/store/stock directly | Sent to sign-in; after signing in you land on Stock |
| A6 | Tab 1 signed in as `rm.incharge`. In tab 2 of the same window sign out and sign in as `qc.head`. Go back to tab 1 | Tab 1 reloads as `qc.head`. Nothing is entered under the wrong name |
| A7 | Account menu → Change password: wrong current password | Refused |
| A8 | Change password: new one under 10 characters | "Use at least 10 characters…" |
| A9 | As `management`: Setup → People → add a person and give them a sign-in | A temporary password is shown **once** |
| A10 | Sign in as that new person | You must choose your own password before seeing anything |
| A11 | Click **Forgot?** on the sign-in page | A note to ask Management |

---

## Phase 3. Who may do what (roles)

The most important phase: every rule is enforced by the database, not only hidden on screen.

| ID | Sign in as | Try | Expect |
|---|---|---|---|
| R1 | `rm.incharge` | Quality | No Clear, Hold or Reject buttons |
| R2 | `qc.head` | Quality → Clear part of a lot | Allowed |
| R3 | `rm.incharge` | Work orders | No New work order; the row menu has no Adjust, Change, Close or Cancel |
| R4 | `prod.head` | New work order | Allowed |
| R5 | `fg.incharge` | Stock → RM pool | Can see it, but has no actions on RM lots |
| R6 | `rm.incharge` | Raise a correction, then open Corrections | Cannot approve their own correction |
| R7 | `rm.head` | Approve that correction | Allowed |
| R8 | any incharge | Setup → Items → New item | Not offered, or refused |
| R9 | `rm.head` | Setup → Positions → change a position | Refused: only Management may change positions or people |
| R10 | `management` | Setup → Positions | Allowed |
| R11 | `wr.incharge` | Record production of FG on a work order | Refused: they keep Washing and Reusable only |
| R12 | `tech.head` | Count an audit they were assigned | Allowed; the book figure is not shown while counting |
| R13 | `obr.incharge` | Customer returns → Receive a return | Allowed (they keep Rejection) |
| R14 | `fg.incharge` | Customer returns → Receive a return | Refused |

---

## Phase 4. Store, screen by screen

Each case lists what to type and what must happen. Check **Movements** after every entry: it shows who
did it and when.

### 4.1 Goods inward (`rm.incharge`)

| ID | Do | Expect |
|---|---|---|
| G1 | Receive goods: supplier, PO, 1 line (item, batch, 1000 kg, rate 145, 40 bags, a bay) | A GRN number; the line gets a new lot P0000n; it sits in **Quarantine**, not RM |
| G2 | Same with 2 lines | Each line gets its own lot number |
| G3 | Kg 0, a negative kg, or letters in kg | Refused with a clear message |
| G4 | Loose kg 1200 on a 1000 kg line | Refused: impossible packing. (Bag counts themselves are not checked against the standard pack; see the findings at the end) |
| G5 | Leave the rate empty | Refused: every lot needs a cost |

### 4.2 Quality (`qc.head`)

| ID | Do | Expect |
|---|---|---|
| Q1 | Clear 800 of 1000 kg | 800 moves to RM with the same lot number, batch and cost; 200 stays |
| Q2 | Reject 50 kg with a reason | 50 kg goes back to the supplier; 150 left |
| Q3 | Hold the rest with a reason | Stays in Quarantine; the reason shows |
| Q4 | Clear more than is in Quarantine | Refused |
| Q5 | Check: received = cleared + rejected + still held | 1000 = 800 + 50 + 150 |

### 4.3 Stock (`rm.incharge`, `fg.incharge`)

| ID | Do | Expect |
|---|---|---|
| ST1 | Click each pool tile | Lots, bays, kg, reserved, free, age |
| ST2 | Move or send out → move 10 kg to another bay | Total kg unchanged; the bay changes |
| ST3 | Send out more than the lot has | Refused; stock never goes below zero |
| ST4 | Send to Trial / R&D without a reference | Refused: "Enter the trial or R&D reference" |
| ST5 | Look for Dispatch in Move or send out, then send a Sample without an invoice or DC number | No Dispatch choice (it is done in Sales); the sample is refused |
| ST6 | Physical stock differs: enter the real kg and a finding | A correction is raised; stock does **not** change yet |

### 4.4 Transfers (`fg.incharge` sends, `dispatch` receives)

| ID | Do | Expect |
|---|---|---|
| T1 | Send 500 kg FG to Godown 2 with a vehicle number | A challan (DC) number; 500 kg shows **in transit**, in no godown |
| T2 | Print the challan | All the details on one printable page |
| T3 | Receive 498 kg with a note | 498 kg lands in Godown 2; a 2 kg shortfall is posted with the note |
| T4 | Receive more than was sent | Refused |
| T5 | Receive the same challan twice | Refused the second time |

### 4.5 Corrections (raiser, then `rm.head`, then `management` for audits)

| ID | Do | Expect |
|---|---|---|
| C1 | `rm.incharge` raises one: D-104 is 235 kg, not 240 | Waiting; stock still 240 |
| C2 | `rm.head` approves | Stock 235, through a correction movement |
| C3 | Raise one, then reject it with a reason | Nothing changes; the reason is kept |
| C4 | Raise a second correction on the same spot while one waits | Refused |
| C5 | Correction from an audit | Needs a head, **then** Management |

### 4.6 Audits (`management` starts, `tech.head` counts)

| ID | Do | Expect |
|---|---|---|
| AU1 | New round: 10%, counted by Demo Technical Head | About 10% of items with stock picked at random |
| AU2 | Share of items 3% or 20% | Refused: it must be 5–15% |
| AU3 | Count every item exactly | All match |
| AU4 | Count one item 3 kg out (on a count of 6,000 kg) | Within the tolerance (0.25%, at most 5 kg), so it passes |
| AU5 | Count one item 30 kg short | Mismatch; it must be explained with a correction |
| AU6 | Clear the round before everything is settled | Refused |
| AU7 | Clear after it is settled | Closed for good |

### 4.7 Customer returns (`obr.incharge`)

| ID | Do | Expect |
|---|---|---|
| CR1 | 25 kg back of a lot you know (for example 00001), with a reason | CR number; in Rejection **under the same lot number**, at that lot's cost |
| CR2 | A lot number from before the ERP, with no cost | Refused: enter the cost per kg |
| CR3 | Same with a cost | Accepted |
| CR4 | Reverse a return (Movements → reverse) | Stock goes back down; the return shows as reversed |

### 4.8 Look up (`management`)

| ID | Do | Expect |
|---|---|---|
| L1 | Trace a finished lot | What went into it, back to the supplier batches, and where it went |
| L2 | Trace a supplier batch | Every lot it went into |
| L3 | Reports | Needs attention, minimum levels, in transit, value, age, differences |
| L4 | Movements → try to edit or delete one | Not possible; only reverse, with a reason |
| L5 | Reverse a movement | An opposite movement appears; the original stays |

### 4.9 Opening balance (`management`, once only)

| ID | Do | Expect |
|---|---|---|
| O1 | Upload or add lines, then approve | The stock appears; the balance is locked |
| O2 | Try to change it after approval | Refused |
| O3 | Set the last lot number used before the ERP (at least the highest lot in the opening balance) | New work orders carry on from the next number; a number below a lot already in the draft is refused |

---

## Phase 5. Work orders (the client's work order sheet)

| ID | Sign in as | Do | Expect |
|---|---|---|---|
| W1 | `prod.head` | New work order: FG-WHT, 1000 kg, date in 7 days, instructions | Next lot number, status Not started |
| W2 | `prod.head` | Reserve 600 kg Titanium Dioxide | Shows as Reserved in Stock; nothing moves |
| W3 | `rm.incharge` | Issue 900 kg from a bay that holds 700 | Refused, nothing posted |
| W4 | `rm.incharge` | Issue 600 + 350 + 50 kg from three lots | Total RM issued 1,000; the reservation is used |
| W6 | `fg.incharge` | Production: FG 960 kg into a bay | Completed till date 960 |
| W7 | `wr.incharge` | Washing 20 kg | Washing given 20 |
| W8 | `obr.incharge` | Scrap 12 kg | Scrap added 12 |
| W9 | `prod.head` | Read the row | Difference = 1000 − 960 − 20 − 12 = **8 kg = 0.80%** |
| W10 | `prod.head` | Adjust +40 with a reason | Final pending 0, **Ready to close** |
| W11 | `prod.head` | Open and print the job card | Instructions, issues, outputs, difference, changes, signatures |
| W12 | `prod.head` | Close | Closed; issuing or recording against it is refused |
| W5 | `rm.incharge` | On another open order: return 10 kg of an issue | Its total issued goes down by 10; the 10 kg is back in RM |
| W13 | `prod.head` | Cancel a different order that has a reservation | Cancelled; the reservation is released |
| W14 | `prod.head` | An order past its date with pending kg | Shows **Late** (red) on the sheet and in the Home chart |

---

## Phase 6. Calculations to check by hand

Work these out on a calculator and compare with the screen.

| What | Formula | Where |
|---|---|---|
| Pending production | Quantity required − Completed | Work orders |
| Final pending | Pending − Adjustment | Work orders |
| Difference kg | Issued − Completed − Washing − Scrap − Reusable − other given back | Work orders |
| Difference % | Difference ÷ Issued × 100 | Work orders |
| FG cost per kg | Average cost of everything issued to the lot | Stock, FG lot |
| Transfer variance | Sent − Received | Transfers |
| Audit tolerance | 0.25% of the count, never more than 5 kg | Audits |
| Free stock | Total − Reserved (Quarantine never counts) | Stock |
| Reorder | Free in the home pool < Minimum level | Reports, Home |
| Value at cost | Sum of kg × cost per kg of every lot | Home, Reports |
| Home totals | Equal the sum of the pools in Stock by pool | Home |

---

## Phase 7. Screens and devices

| ID | Do | Expect |
|---|---|---|
| U1 | Make the window narrow, or open on a phone on the same Wi-Fi | The menu becomes a ☰ button; tables turn into cards |
| U2 | Scroll the left menu, then scroll the page | Each scrolls on its own; no scrollbars drawn |
| U3 | Use only the keyboard (Tab, Enter, Esc) to make a goods inward entry | Every field and button can be reached; Esc closes forms |
| U4 | Zoom the browser to 150% | Nothing overlaps or is cut off |
| U5 | Print a job card and a challan (Ctrl+P) | No menu or buttons on the paper |
| U6 | Check in Chrome and Edge | Same behaviour |

---

## Phase 8. Data that must always add up

After all the testing above, sign in as `management`:

1. **Home** must not show "Stock does not agree with its movements". If it does, that is a critical bug.
2. Reports → Needs attention: no balance mismatch line.
3. Every number in Stock by pool equals the matching Stock screen total.
4. Run `npm run test:acceptance` and `npm run test:e2e`. Both must still pass. (They reset the demo data; run
   `npm run db:demo` afterwards.)

---

## Who can enter what

`npm run test:entries` (about 3 minutes, three browsers at once) signs in as all 21 people. For each it opens **New entry**, checks the list is exactly what that person may enter (Management 29, a Lab Operator none), and opens every form. Management then saves one entry of every kind alone, and Sales is tested against the Excel columns. It resets the demo data first.

`npm run test:lab` (about a minute and a half) follows the Lab on the screens: goods received, tested and cleared; a failed
batch, its retest and the printed report; a correction; the queue; and the operator's screen on a phone.

`npm run test:hr` (about a minute) follows a month's salary: employees added and pasted, an advance, attendance,
submit, return, a correction with its reason, approval, payment, payslips, and someone who may not look.

## Running it automatically

`npm run test:plan` runs every case above that a machine can check, under the same IDs, and writes a report with a
screenshot of each to `tests/e2e/plan-report/index.html`. Add `-- --show --slow` to watch it in a browser window.
Where a screen hides a button, it also tries the action through the API, to show the database refuses it too.
U3, the printed paper, Chrome, and the two automated suites are left for a person. It loads fresh demo data first.

## Findings from the first run (12 Dec 2026)

| ID | Finding | Status |
|---|---|---|
| A8 | After one refused try, the change-password and sign-in forms kept the old message element, so a second refusal could look unchanged | Fixed: the message is cleared before each try |
| G4 | Bag counts are not checked against the standard pack: 1,000 kg of a 25 kg pack is accepted in 39 or 41 bags | Not a bug in the code; a question for Ray Colors (decisions.md, section E) |
| O3 | The last lot number cannot be set below a lot already in the opening balance draft | Works as intended |

## Reporting a bug

Copy this for each problem:

```
ID:            BUG-001
Found in:      (test ID, e.g. W9)
Signed in as:  (username)
Steps:         1. … 2. … 3. …
Expected:      (what this plan says should happen)
Actual:        (what happened, with the exact message)
Screenshot:    (attach)
Severity:      Critical (wrong stock or money, or anyone can do anything)
               High (a main task cannot be done)
               Medium (works, but wrong or confusing)
               Low (looks or wording)
```

## Sign-off

Hand to Ray Colors only when all of these hold:

- [ ] Phases 1–3 pass with no Critical or High bugs open
- [ ] Phases 4–6 pass, or each failure is logged and agreed with Ray Colors
- [ ] Phase 8 is clean
- [ ] Both automated test suites pass
- [ ] `DEMO_PASSWORD` changed, or the demo users switched off, before real data goes in
