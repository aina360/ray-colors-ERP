# Building the ERP module by module

One app, one database, one folder per module. Store is the first, and the others are built on it.

A module is never a separate system. Closing a work order has to consume material, create finished
goods and release reservations **together or not at all**, and only one database can promise that.

## What a module is made of

| Part | Where | Example |
|---|---|---|
| Tables and rules | a new file in `packages/db/migrations` | `work_orders`, `close_work_order()` |
| API | `apps/api/src/modules/<code>/`, listed in `modules/index.ts` | `/api/production/close` |
| Screens | `apps/web/modules/<code>/` and a page in `apps/web/app/(app)/<code>/[[...at]]/` | `/production` |
| Side menu | an `href` and the list of `screens` in `apps/web/modules/registry.ts` | name, icon, group, and the count of what waits |
| Home page | add its tasks to `tasksFor()` in `apps/web/modules/home.tsx` | "Approve COR-00001" |
| Tests | `packages/db/tests/<code>.test.ts` | |

A screen names the lists it needs in its module's `index.tsx`, and they load when it opens. Forms, tables, phone layout
and saving come from `apps/web/shared`. A module can also give the API `daily` SQL to run once a day.

## Who owns what

| Owner | Tables |
|---|---|
| Shared by all | `app_users`, `positions`, `items`, `godowns`, `sub_locations`, `places`, `pool_routes`, `doc_types` |
| Store | lots, locations, movements, transfers, reservations, material issues, customer returns, corrections, audits, reorder levels |
| Work orders (`production`) | `work_orders` (Store made the first version; this module extended it), `work_order_changes` |

**A module writes only its own tables.** It may read anyone's views. To change stock it calls the
contract below. A test fails if any function other than the store's own writes a balance or a movement.

## The store contract

These are database functions, called from another module's own function in the same transaction.
The app cannot call them directly. `app.user_id` must be set, as it always is for an API request.

| Function | Use it to |
|---|---|
| `store_create_lot(pool, item, origin, cost, origin_date, supplier_batch, work_order)` | Make a lot for new material |
| `store_move_in(lot, from_place, bay, kg, bags, loose, reason, doc_type, doc_ref)` | Bring material into a bay |
| `store_move_out(location, to_place, to_bay, kg, bags, loose, reason, doc_type, doc_ref, holder_type, holder_ref, override_reason)` | Send material to another pool or out. Naming the holder uses up its reservation and protects everyone else's |
| `store_reserve(holder_type, holder_ref, to_place, item, pool, kg, lot, location, needed_by)` | Claim stock for any document |
| `store_release(holder_type, holder_ref, reason)` | Let go of what a document still holds |

Read from: `item_stock` (total, reserved, free, in transit, away), `stock_position`, `in_transit_stock`,
`outward_balances` (job work and returnables still away), `itc04_register`,
`open_reservations`, `movements`, `work_order_usage` (what each issue really used: issued less returned,
with reversed entries left out), and the functions `trace_back`, `trace_forward` and `lot_ledger`.

Every call obeys the same rules as the store screens: no negative stock, allowed routes only, a
reason always, and the caller's position must be allowed to handle the pool.

### Owning a document type

When a movement is reversed, the module whose document it belongs to must know. In its migration:

```sql
UPDATE doc_types   SET on_reverse = '_dispatch_on_reverse' WHERE code = 'dispatch';
UPDATE pool_routes SET via = 'the dispatch module'         WHERE doc_type = 'dispatch';
```

- `on_reverse` names a function `(movement_id bigint, reason text)`. The store calls it first. It
  corrects the module's own records, or raises an error to refuse (for example, already invoiced).
- `via` closes the direct route, so nobody can dispatch from the Store screen and skip the module.

A new kind of document is a new row in `doc_types`, plus its routes in `pool_routes`.

## What each module will use

| Module | Takes from Store | Gives to Store |
|---|---|---|
| Work orders | free stock, cost of each issue | reservations; closure output into FG, Chips, Washing, Reusable, Off Batch, Scrap (`closure`) |
| Lab (built, first part) | the lots of work orders, and what is received into Quarantine | no stock. `qc_decide()` refuses to clear, and `load_dispatch()` to load, a lot the Lab has not passed. Only for items with QC parameters |
| Sales (built, first part) | free finished goods | reservations for each planned dispatch, and the `dispatch` movement when it is loaded (`load_dispatch`) |
| CRM (built; shown as Sales, Sales Process, Activities, Masters) | nothing: its customers are Sales' `parties` | nothing. Private like HR: read through `crm_*_for_me()` |
| Purchase (suppliers built) | free and reserved stock, last landed rate | nothing directly; its orders are received through goods inward |
| Costing | `work_order_usage` (net kg and cost per kg) | nothing |
| HR & Payroll (built, first part) | nothing: only people and their positions | nothing. Its tables are private and read through functions that check who is asking |
| Sales, next | `outward_balances` for material at a party | will take over `sample`; job work and returnables stay in Store (`outward`) |

**Out and back.** Store owns the `outward` document: `send_outward`, `receive_outward` and `close_outward`.
Material away sits in the place `AWAY` ("Out to come back"), like `TRANSIT`: in no godown, still counted in
`item_stock.away_kg`, value and trace. It comes back into the same lot at the same cost.

`packages/db/tests/modules.test.ts` has a small working Production and Dispatch stand-in. Start a new
module by copying the pattern there.

## Order of work

1. **Store**: built, with sign-in, except WhatsApp or email alerts.
2. **Work orders**: built (module code `production`), following Ray Colors' Excel sheet. It extends `work_orders`,
   owns the `closure` document through `record_work_order_output()`, and shows `work_order_register`, one row per lot
   with the sheet's columns. Issuing and returning stay with the store. Still to come: lot recipes and material requests.
3. **Sales**: first part built (module code `sales`, docs/sales-explained.md): parties, sales orders and each dispatch from
   plan to gate. It owns the `dispatch` document: `pool_routes.via` is set, so Store's Move screen no longer offers Dispatch,
   and `_dispatch_on_reverse` refuses to undo a loading once it is invoiced. Still to come: samples and misc outwards with
   their approvals, courier entries, sales reports.
4. **Lab**: first part built (module code `lab`, docs/lab-design.md). It is joined by three triggers, so Store and Sales do not
   know about it: on `goods_inward_lines` (raises the request), `qc_decisions` and `dispatch_lines` (refuse until passed).
   `lab_lot_status` says where a lot stands with Final QC. Readings are read only through `lab_tests_for_me()`, which hides
   them until the report is locked; a list that depends on who is asking has `personal: true`. Parts 2 to 7 are still to come.
5. **HR & Payroll**: first part built (module code `hr`, docs/payroll-design.md): companies, employees, attendance,
   advances, the salary run, approval, payment and payslips. Loans, leave, letters and gratuity are still to come.
6. **CRM**: built (module code `crm`, docs/crm-design.md), with the data of Zoho CRM.
7. **Purchase**: only its suppliers so far (API code `purchase`, shown in Masters as Vendors). Then **Costing**.

Before any of it is used outside this computer it needs a server with HTTPS, its own passwords, and backups.
