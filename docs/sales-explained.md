# The Sales module, explained

This is the first part of Sales, built from Ray Colors' own dispatch design (their "Ray Dispatch" app and
its **Sales Orders** tab). It covers the order and each dispatch from plan to gate. Samples, misc outwards,
courier entries and sales reports come next.

## 1. The one idea

An order is booked once. Each truck that goes against it is a **dispatch**, and every dispatch passes
through four people, in this order:

```
 Sales            Dispatch             Accounts            Security
 plans it   →     loads it       →     invoices it   →     lets it out
 (FG reserved)    (FG leaves Store)    (invoice no.)       (gate pass no.)
```

- Nobody can skip a step: no invoice before loading, no gate before the invoice.
- The stock leaves Store **only when Dispatch loads it**. Store's own "Move or send out" no longer offers
  Dispatch.
- Planning **reserves** the finished goods, so nobody else uses them.
- What was dispatched against an order, and its balance, are worked out from the loads. Nobody types them.

## 2. Who does what

| Person (demo sign-in) | Does |
|---|---|
| Sales (`sales`), Sales Head (`sales.head`) | Add parties, book orders, plan and cancel dispatches |
| Sales Head only | Change an order's quantity ("Adjustment by Sales"), close an order that will not go in full |
| Dispatch Incharge (`dispatch`), FG Incharge, any head | Load: pick the lots and enter the vehicle |
| Accounts (`accounts`), Dispatch, Sales | Enter the invoice no. and e-way bill no. (their notes: all three can) |
| Dispatch, Sales | Change the unit a dispatch goes from, until it is loaded |
| Security (`security`) | Check the vehicle number and bags, and let it out. At a unit with no guard (Unit 3), the Dispatch Incharge does this |
| Management | Anything |

KD Office (`kd.office`) can look at everything but changes nothing yet.

## 3. The screens

| Screen | Shows | Their sheet |
|---|---|---|
| **Sales orders** | Each order: ordered, dispatched till date, balance, planned, dispatch-by date (late ones marked), and free FG for that product | Sales Orders tab |
| **Dispatches** | Each dispatch and its stage: To load, To invoice, At the gate, Gone | Ray Dispatch's planning and loading |
| **Gate** | For Security: invoiced vehicles that may leave, and what left today | Their gate register |
| **Parties** | Customers, with GSTIN, state, city and contact | Party list |
| **Gate pass** (print) | Dispatch, invoice, party, vehicle, driver, lots, bags and kg, three signature lines | Their gate pass |

**Home** shows each person their own next job: Dispatch sees "Load DSP-…", Accounts sees "Invoice DSP-…",
Security sees "Let out GJ-…", and Sales sees orders past their date.

## 4. Test it, start to end

Before you start: `npm run db:start`, `npm run dev`, `npm run db:demo`, then open http://localhost:3000.
The password for every demo sign-in is the `DEMO_PASSWORD` line in `.env`.

The demo already has three orders: one dispatch gone, one waiting for the invoice, one to load, and one
order late.

### Test 1. Book an order
- **Sign in as:** `sales`. Sales → **Parties** → **New party**: a name, GSTIN `24FFFFF5555F1Z2`, State `Gujarat`.
- Sales → **Sales orders** → **New order**: that party, White Masterbatch W-70, `400` kg, a PO no.
- **Check:** a new SO-… with Ordered 400, Dispatched –, Balance 400.

### Test 2. Plan a dispatch
- Same order → **Plan dispatch**: From unit `Unit 3`, Kg `300`, Goes on today.
- **Check:** Planned shows 300. Store → **Stock** → FG shows 300 kg more **reserved** for White Masterbatch.
- **Also try:** planning more than is left on the order. It is refused.

### Test 3. Load it
- **Sign in as:** `dispatch`. Home shows **Load DSP-…**. Sales → **Dispatches** → **Load**.
- Enter the vehicle no., then 300 kg against a lot at Unit 3 → **Loaded**.
- **Check:**
  - That lot in Store has 300 kg less.
  - The order shows 300 dispatched, balance 100.
  - Store → **Movements** has the dispatch, with the DSP number.
- **Also try:** loading a lot from Unit 1, or another product. Both are refused.

### Test 4. Invoice it
- **Sign in as:** `accounts`. Home shows **Invoice DSP-…**. Dispatches → **Invoice**: Invoice no. `INV-T-1`.
- **Check:** the stage becomes **At the gate**, and the **Gate pass** link appears. Print it.
- **Also try:** the same invoice no. on a dispatch for another party or another vehicle. It is refused. On a second dispatch for the same party, vehicle and date it is accepted: one invoice, two products.
- Dispatch and Sales see an **Invoice** button too.

### Test 5. Let it out
- **Sign in as:** `security`. Sales → **Gate**. The vehicle is under **May leave** → **Let out**.
- Type a wrong vehicle number first. It is **refused**. Then the right one (spaces and dashes do not matter).
- **Check:** it moves to **Left today** with a GP-… number. The gate pass now says when and who.

### Test 6. The things that must not happen
| Try | What must happen |
|---|---|
| `sales` looks for a Load button | None: only whoever keeps FG loads |
| `accounts` tries to invoice a dispatch that is only planned | No Invoice button until it is loaded |
| Store → Stock → FG lot → Move or send out | No "Dispatch" choice: customer dispatch is done in Sales |
| `sales.head` takes 500 kg off an order with 390 dispatched | Refused: an order cannot be less than what went |
| Management reverses a loading in Store → Movements **after** the invoice | Refused: invoiced goods come back as a customer return |
| Management reverses a loading **before** the invoice | The stock comes back, the dispatch is cancelled and the order's balance goes up again |

## 5. Decided for now (confirm with Ray Colors)

These are in `docs/decisions.md` section F.

- It runs **alongside** their Ray Dispatch app until they choose to switch.
- **No prices** on orders. The invoice is made in their accounting software; only its number is entered here.
- **One product per order**, as one row of their Sales Orders tab.
- **Security signs in** with a username and password like everyone else, and can let out vehicles at any unit. At a unit set to "No guard" in Setup, Godowns, the Dispatch Incharge can as well.
- **Management** can do every step itself, so it never has to ask someone else for an entry.
- **Alerts** (their notes): 2 hours after planning with no invoice, 12 hours after the invoice with no departure.

## 6. Tested against their sheets

`npm run test:entries` enters, with made-up names, what their **Sales Orders** and **Dispatch** tabs hold: one party, two orders on one PO, a part dispatch of 200 of 500 kg, a change of unit, one invoice on two products, an adjustment by Sales of -50 kg (balance 500 − 50 − 200 = 250), an order two days past its date shown late, then the rest sent, and both orders closing by themselves. It then checks Store's lots are 450 and 300 kg lighter. Every column of the sheets is on screen except price, freight and commission, which are kept out on purpose (no prices in the ERP).
