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

Read from: `item_stock` (total, reserved, free, in transit), `stock_position`, `in_transit_stock`,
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
| QC | what is in Quarantine | tests behind `qc_decide()`, which already releases to RM or returns to the supplier (`qc`) |
| Dispatch | free finished goods | reservations and `dispatch` movements |
| Purchase | free and reserved stock, last landed rate | nothing directly; its orders are received through goods inward |
| Costing | `work_order_usage` (net kg and cost per kg) | nothing |

`packages/db/tests/modules.test.ts` has a small working Production and Dispatch stand-in. Start a new
module by copying the pattern there.

## Order of work

1. **Store**: built, with sign-in, except WhatsApp or email alerts.
2. **Work orders**: built (module code `production`), following Ray Colors' Excel sheet. It extends `work_orders`,
   owns the `closure` document through `record_work_order_output()`, and shows `work_order_register`, one row per lot
   with the sheet's columns. Issuing and returning stay with the store. Still to come: lot recipes and material requests.
3. **QC**: takes over release from the simple version in Store.
4. **Dispatch**, then **Purchase** and **Costing**.

Before any of it is used outside this computer it needs a server with HTTPS, its own passwords, and backups.
