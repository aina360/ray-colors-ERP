# Ray Colors ERP — Complete Guide (Hinglish)

> Yeh document **Ray Colors ERP** (built by Aina Tech Services) ka complete overview hai — bilkul basic se lekar poore architecture, database rules, har module ke data flow (kis module se data kahan jaata hai), user roles, aur project chalane ke steps tak.



## 1. Basic: Yeh Software Kya Hai Aur Kyun Bana?

**Ray Colors ERP** ek factory aur operations management web software hai jo Ray Colors ke puraane **Excel / Google Sheets** setup (*"Ray Operations"*, *"Ray Dispatch"*, *"Ray Lab"*) ko ek single, secure aur rule-based system mein badalta hai.

### Puraane Excel Mein Kya Problem Thi?
1. Google Forms se rows add hoti thi aur summary tabs (`RM Stock`, `Finished Goods`) `SUMIF` formulas se total nikalte the.
2. Koi bhi galat number type kar deta tha — stock **negative** bhi chala jaata tha.
3. Rows ko baad mein edit ya delete kiya ja sakta tha aur pata nahi chalta tha kisne badla.
4. Raw material QC, approvals, audit counts, aur godown transfer receive hone ka koi pakka record nahi tha.

### Is ERP Ka Basic Idea Kya Hai?
- **One App, One Database, One Sign-in:** Har employee apne username-password se sign in karta hai.
- **No Formulas, Only Movements:** Stock kisi sheet ke total se nahi banta. Har baar jab maal aata hai, move hota hai, issue hota hai, ya dispatch hota hai, database ek **Movement** record likhta hai (`kya`, `kitna kg`, `kahan se`, `kahan ko`, `kisne`, `kab`, `kyun`).
- **Delete/Edit Band Hai:** Koi bhi record delete ya silently edit nahi ho sakta (`_protect_table()` trigger rokta hai). Agar galti ho jaaye, toh **Reversal** (ulta movement) post hota hai — taaki purani entry aur sudhaar dono record mein rahein.
- **Saare Rules Database Mein Hain:** Negative stock, bina permission pool chhoona, ya bina Lab pass kiye maal dispatch karna — yeh sab **PostgreSQL database** khud rokta hai, chahe request kisi bhi screen se aaye.

---                                  

## 2. Tech Stack & Folder Structure

Yeh ek **pnpm workspace monorepo** hai (`pnpm-workspace.yaml`):

| Layer | Technology | Port (Dev) | Folder | Kaam |
|---|---|---|---|---|
| **Frontend (Screens)** | Next.js `16.5.1`, React `19.3.1`, Tailwind CSS `4.3.5` | `3000` | `apps/web` | Saari screens, forms, tables, printable slips (Job Card, Challan, Gate Pass, Lab Report) |
| **Backend (API)** | Express `5.3.0`, Zod `4.6.7`, `pg` | `4000` | `apps/api` | Session cookie check, input validation, aur DB functions call karna |
| **Database** | PostgreSQL `16+`, `dbmate` migrations | `5433` (local `.pgdata`) | `packages/db` | Saari tables, triggers, views, aur business logic functions |
| **Docs & Tests** | Vitest + Playwright E2E scripts |

   
      
         
            
             — | `docs/`, `tests/e2e/` | Guides, acceptance/rules/module tests, aur browser E2E tests |

### Important Files & Folders
- `apps/web/app/(app)/` — Next.js App Router pages (`/`, `/store/...`, `/production/...`, `/lab/...`, `/sales/...`, `/setup/...`).
- `apps/web/modules/` — Har module ke UI components (`home.tsx`, `registry.ts`, `store/`, `production/`, `lab/`, `sales/`, `setup/`).
- `apps/web/shared/` — Common UI shell (`shell.tsx`), API helper (`lib.ts`), New Entry menu (`new-entry.tsx`), charts (`charts.tsx`), notifications (`notifications.tsx`).
- `apps/api/src/app.ts` & `apps/api/src/auth.ts` — Express setup, `/api/health`, `/api/auth/*`, aur `/api/:module/:list` + `/api/:module/:action` generic router.
- `apps/api/src/modules/` — Har module ki API definitions (`core.ts`, `store/`, `production/`, `lab/`, `sales/`).
- `packages/db/migrations/` — `01` se `18` tak ordered SQL migrations (forward-only; kabhi purani migration edit nahi hoti).
- `packages/db/seeds/01_masters.sql` — 20 default positions aur initial washing categories.
- `packages/db/bootstrap/roles.sql` — 3 DB roles: `rc_owner` (migrations), `rc_app` (API — sirf SELECT + EXECUTE), `rc_report` (read-only).
- `scripts/dev.mjs` — Local DB start karke API + Web dono saath chalata hai.
- `scripts/start.mjs` — Production mein DB prepare karke Next.js aur Express API dono ko **ek hi port** (`PORT`, default `3000`) par chalata hai.

---

## 3. Data Kaise Travel Karta Hai? (Technical Request Flow)

Jab koi user browser mein button dabata hai (for example, material issue ya dispatch load):

```text
Browser (apps/web)
   │  fetch("/api/store/issue-materials", POST JSON)
   │  (weights hamesha STRING mein jaate hain, e.g. "250.500", kabhi JS float number nahi)
   ▼
Next.js Rewrite (apps/web/next.config.ts)
   │  /api/* ko http://127.0.0.1:4000/api/* par forward karta hai
   ▼
Express API (apps/api/src/app.ts + auth.ts)
   │  1. Cookie (`rc_session` / `__Host-rc_session`) ka SHA-256 hash DB mein check hota hai (`session_person()`)
   │  2. Check hota hai user ne temporary password badla hai ya nahi (`passwordIsOwn`)
   │  3. Zod schema inputs validate karta hai (`apps/api/src/module.ts`)
   │  4. Transaction start hota hai aur `SET LOCAL app.user_id` set hota hai (`asPerson()`)
   ▼
PostgreSQL Database Function (packages/db/migrations/)
   │  1. DB `app.user_id` se user ki position aur permissions verify karta hai
   │  2. Business rules check hote hain (stock >= 0, allowed route, Lab QC passed, no self-approval)
   │  3. Agar sab sahi hai -> `_apply_movement()` stock update + movement insert karta hai
   │  4. Agar kuch galat hai -> `RC001`..`RC008` error code throw hota hai -> API 400/403/409 message dikhati hai
   ▼
Read-only Views / Lists (`GET /api/:module/:list`)
   │  Har screen (`Stock`, `Home`, `Reports`, `Work orders`, `Sales`) live SQL views padhti hai
```

> **Important Rule:** Browser se kabhi bhi `user_id` accept nahi kiya jaata. Database hamesha session se aaye `app.user_id` par hi bharosa karta hai.

---

## 4. Stock Ka Core System: Pools, Places, Lots & Movements

### 4.1 Stock Ke 9 Pools (`places` table, `is_pool = true`)
Factory ke andar material in 9 boxes (pools) mein rehta hai:

| # | Pool Code | Naam | Kya Rakha Jaata Hai? |
|---|---|---|---|
| 1 | `QUARANTINE` | Quarantine | Supplier se naya aaya RM/material jo abhi QC clear hone ka wait kar raha hai |
| 2 | `RM` | RM | QC cleared raw material / packing — production ke liye ready |
| 3 | `CHIPS` | Chips | Intermediate chips material |
| 4 | `WASHING` | Washing | Production se nikla washing material (colour category tag ke saath) |
| 5 | `REUSABLE` | Reusable | Material jo agle batch mein dobara use hoga |
| 6 | `OFF_BATCH` | Off Batch | Production se aaya out-of-spec maal |
| 7 | `REJECTION` | Rejection | **Sirf customer se wapas aaya maal** (sale wale original lot number ke saath) |
| 8 | `FG` | FG | Finished Goods — customers ko bhejne ke liye ready maal |
| 9 | `SCRAP` | Scrap | Waste / bhangar |

*(Note: Raw material jo incoming QC mein fail hota hai woh `REJECTION` mein nahi jaata, seedha `SUPPLIER` ko reject hota hai.)*

### 4.2 Non-Pool Places (`is_pool = false`)
Material godowns ke bahar ya raste mein ho toh in places par record hota hai:
- `SUPPLIER`, `PRODUCTION`, `CUSTOMER`, `DISPATCH`, `SALE`, `SAMPLE`, `OPENING`, `ADJUSTMENT`
- `TRANSIT` (**In transit**): Ek godown se dusre godown ke raste mein (truck par) — aapka stock hai par abhi kisi godown mein nahi.
- `AWAY` (**Out to come back**): Job work ya returnable (drums/testing) ke liye bahar gaya maal — stock value aur trace mein count hota hai jab tak wapas na aaye.

### 4.3 Lot Numbering (`lot_counters` & `stock_lots`)
- **Purchased Lot (Goods Inward):** `P00001`, `P00002`...
- **Production Lot (Work Order):** Work order create hote hi next sequential lot number milta hai (paper ke `last_lot_no` ke aage se, max `99,999`). Production se jo bhi output nikle (`FG`, `WASHING`, `SCRAP`, etc.), sab par **wahi work order lot number** lagta hai.
- **Opening Balance (bina lot no. ke):** `OB00001`, `OB00002`...

### 4.4 The Single Writer Rule (`_apply_movement`)
Poore software mein **sirf `_apply_movement()`** function `stock_locations.qty_kg` ko badal sakta hai:
- Har movement `pool_routes` table mein check hota hai. Jo route listed nahi hai, woh `RC002` se block ho jaata hai.
- Kisi module ko agar koi document control karna ho (jaise `dispatch` ya `closure` ya `outward`), toh `pool_routes.via` set kar diya jaata hai taaki Store ke direct "Move" screen se koi usko bypass na kar sake.
- `stock_mismatches` view check karta hai ki har location ka balance uske saare movements ke sum se match karta hai ya nahi (yeh hamesha `0` hona chahiye; `/api/health` bhi yahi check karta hai).

---

## 5. End-to-End Material & Data Flow (Kis Module Se Data Kahan Jaata Hai!)

Poore ERP mein 5 active modules (`Setup`, `Store`, `Work orders / Production`, `Lab`, `Sales`) aur ek dashboard (`Home`) hain. Inka data aapas mein **Database Contract (`store_*` functions) aur Triggers** ke zariye juda hai:

```text
                      ┌─────────────────────────────────────────┐
                      │         SETUP (`core` module)           │
                      │ Items · Godowns & Bays · People · Roles │
                      │ Washing Categories · Job Workers        │
                      └────────────────────┬────────────────────┘
                                           │ (Saare modules yeh master lists padhte hain)
                                           ▼
Supplier ──(Goods Inward)──► STORE: QUARANTINE ──[Auto Trigger]──► LAB (Purchase QC)
                                  │                                      │
                                  │◄─────────(Lab Pass / Release)────────┘
                                  │
                            STORE: QUALITY (QC Head Clear / Hold / Reject)
                             │          │
                   (Reject)  ▼          ▼ (Clear)
                         Supplier    STORE: RM
                                        │
        ┌───────────────────────────────┴────────────────────────────────┐
        │                                                                │
        ▼                                                                ▼
WORK ORDERS (`production`)                                      STORE: OUT & BACK
 1. Reserve RM (`store_reserve`) ─► Free stock kam hota hai      Job Work / Returnable
 2. Issue RM/Washing/FG/Rejection ─► PRODUCTION (`issue`)         (`AWAY`) ──► ITC-04 Report
 3. Record Output (`closure`) ────► STORE: FG, WASHING, REUSABLE,        │
    (same lot no. + avg issue cost)  CHIPS, OFF_BATCH, SCRAP     ◄──(Same lot wapas)
        │
        ▼ (Production QC Request)
       LAB (Tests ─► Operator ─► Final Readings ─► Lock Report)
        │
        │  [Trigger: Agar product ke Lab QC parameters hain,
        │   toh bina Final QC Pass/Release ke Load nahi hoga!]
        ▼
SALES (`sales` module)
 1. Party + Sales Order (`SO-`)  [Store se Free FG dikhta hai]
 2. Plan Dispatch (`DSP-`) ─────► Store mein FG Reserve hota hai (`store_reserve`)
 3. Load Vehicle (`load_dispatch`) ► Lab QC check ─► FG Store se nikalta hai (`dispatch`)
 4. Invoice (`INV-`) ───────────► Invoice no. lagne ke baad Loading reverse nahi ho sakti
 5. Gate (`GP-`) ───────────────► Security / Dispatch gaadi verify karke bahar bhejta hai
        │
        ▼
    Customer ──(Agar maal wapas aaye)──► STORE: CUSTOMER RETURNS (Original lot no.) ──► REJECTION
```

---

## 6. Har Module Ki Poori Detail (Screens, Actions, Data Source & Target)

### 6.1 Setup (`core` module)
**Files:** `apps/api/src/modules/core.ts`, `apps/web/modules/setup/index.tsx`  
**Kaam:** Poore ERP ka master data yahin banta hai. Koi bhi row delete nahi hoti, sirf `is_active = false` hoti hai.

| Screen | Kya Save Hota Hai | Kaun Bhar Sakta Hai | Kahan Use Hota Hai? |
|---|---|---|---|
| **Items** | Code, Name, Type (`RM`, `CHIP`, `PACKING`, `FG`), `standard_pack_kg` (baad mein change nahi hota), `min_level_kg`, `reorder_kg` | Koi bhi **Head** | Store Stock, Goods Inward, Work Orders, Lab Specs, Sales Orders, Reorder Reports |
| **Godowns** | Units/Godowns, unke Bays (`sub_locations`), aur `has_guard` (kya unit par security guard hai?) | Koi bhi **Head** (stock wali godown off nahi hoti) | Store locations, Transfers, Sales Gate clearance rule |
| **Washing categories** | Washing sort karne ke colours (`GREENS`, `SILVER`, etc.) | Koi bhi **Head** | Store Stock par lot tag karne ke liye |
| **Job workers** | Name, GSTIN (15-char), State, Address | Koi bhi **Head** | Store → Out and back (Job Work) aur ITC-04 CSV register |
| **People** | Employees ki list + `give-sign-in` (temporary password generate karna) | Sirf **Management** | Login aur har action par audit trail (`user_id`) |
| **Positions** | Har position ke `pools_handled` aur `can_release_qc` permission | Sirf **Management** | Poore ERP ki authorization |

---

### 6.2 Store (`store` module)
**Files:** `apps/api/src/modules/store/actions.ts`, `lists.ts`, `apps/web/modules/store/`  
**Kaam:** Stock ka akela malik. Baaki modules stock badalne ke liye Store ke `store_*` contract functions call karte hain (`packages/db/migrations/20261211000008_module_contract.sql`).

1. **Every day screens:**
   - **Stock (`/store/stock`):** 9 pool tiles, item-wise `Total`, `Reserved`, `Free` (`total - reserved`), `In transit`, aur location-wise lots, bags/loose kg, age, non-moving/below-min badges. Yahin se *Issue to WO*, *Move/Send out* (Trial/R&D, Sample, Sale, Scrap, Relocation), *Send to another godown*, *Physical stock differs*, aur *Tag lot* shuru hote hain. *(Note: `Dispatch` option yahan se hata diya gaya hai taaki har customer dispatch Sales module se hi ho.)*
   - **Goods inward (`/store/goods-inward`):** `receive_goods()` — Supplier, PO, date, items, supplier batch, landed rate, bags, bay. Har line ko naya `P...` lot milta hai aur maal **`QUARANTINE`** mein jaata hai. Agar item par `lab_specs` hain toh **Lab mein auto QC request** ban jaati hai.
   - **Quality (`/store/quality`):** `qc_decide()` — `QUARANTINE` mein pade lots par **Clear** (moves to `RM`), **Hold**, ya **Reject** (back to `SUPPLIER`). Agar Lab request hai toh **Lab Pass/Release** ke bina Clear button block rehta hai.
   - **Customer returns (`/store/customer-returns`):** `receive_customer_return()` — Party, item, **original lot number** (jis par bika tha), kg, reason, reuse instructions. Maal **`REJECTION`** pool mein usi lot aur uske cost par aata hai (ERP se pehle ke lot par cost type karna padta hai). Jab koi Work Order ise issue karta hai toh `Used in lot` apne aap bhar jaata hai.
   - **Transfers (`/store/transfers`):** `send_transfer()` ek godown se dusre godown (same unit transfer refused) bhejta hai → **Challan (`CH-`)** banta hai aur maal `TRANSIT` mein chala jaata hai (`/store/challan/[id]` printable). Receiving unit par `receive_transfer()` hota hai; agar kam maal aaya toh shortfall reason ke saath record hota hai.
   - **Out and back (`/store/out-and-back`):** `send_outward()` (`OUT-`) — **Job work** (job worker + HSN + value) ya **Returnable** (drums/testing). Maal `AWAY` mein jaata hai. Wapas aane par `receive_outward()` usi lot mein wapas laata hai (process loss alag note hota hai). Head `close_outward()` se bacha hua write-off kar sakta hai. Yeh data **ITC-04 Register** banata hai.

2. **Control screens:**
   - **Corrections (`/store/corrections`):** `raise_correction()` — Book vs Physical mismatch. Rule: **Jisne raise kiya woh approve nahi kar sakta (`RC004`)**. Spot correction ko koi Head approve karta hai (agar Head khud raise kare toh seedha post hota hai). Audit correction ko **Head + Management** dono ki approval chahiye.
   - **Audits (`/store/audits`):** Management `create_audit_round()` se random `5–15%` items chunta hai aur aise **Head** ko assign karta hai jo us pool ka custodian nahi hai. Counter ko count enter karne se pehle screen par book figure chhupa rehta hai. Tolerance (`0.25%` ya max `5 kg`) se zyada gap ho toh correction raise karke resolve karna padta hai, phir Management round clear karta hai.

3. **Look up & Once only:**
   - **Trace (`/store/trace`):** Lot number ya supplier batch daalne par `trace_back()`, `trace_forward()`, aur `lot_ledger()` dikhata hai — kis RM/supplier batch se bana, kis WO/dispatch/return mein gaya.
   - **Godowns (`/store/godowns`):** Har unit ke har bay mein kya rakha hai.
   - **Movements (`/store/movements`):** Last 200 movements. Sirf Heads **`reverse_movement()`** kar sakte hain (agar maal aage move na hua ho, ya invoiced dispatch na ho).
   - **Reports (`/store/reports`):** Needs attention (`store_alerts`), Minimum levels & Reorder, In transit, Out to come back, **ITC-04 Register (CSV download)**, Stock valuation at cost (`agrees` check ke saath), Ageing & Non-moving, Differences register, aur Reservation overrides.
   - **Opening balance (`/store/opening-balance`):** Go-live ke din ek baar use hota hai (`add_opening_lines`, `set_last_lot_no`, `approve_opening_balance` by Management — jisne line enter ki woh khud approve nahi kar sakta).

---

### 6.3 Work Orders / Production (`production` module)
**Files:** `apps/api/src/modules/production/index.ts`, `apps/web/modules/production/`  
**Kaam:** Ray Colors ki Excel *"Work Orders"* aur *"Production Entry"* sheet ko replace karta hai.

- **New / Update / Adjust Work Order:** Production Head (ya koi Head) `create_work_order()` banata hai → naya `WO-` aur `lot_no` milta hai. `update_work_order()` aur `adjust_work_order()` har change ki history `work_order_changes` mein reason ke saath rakhte hain.
- **Reserve & Issue:** Work order ke row menu (`⋯`) se RM/FG/Washing/Rejection **Reserve** (`reserve`) aur **Issue** (`issue_materials`) kar sakte hain. Unused RM `return_material()` se wapas `RM` mein aata hai.
- **Record Output (`record_work_order_output()`):** Har pool ka keeper apna output enter karta hai (`FG` ke liye FG Incharge, `WASHING` ke liye Washing Incharge, `SCRAP`/`OFF_BATCH` ke liye OBR Incharge, ya koi Head). Output usi work order ke **lot number** par aur issued material ke average cost par Store mein `closure` movement se aata hai.
- **Auto Calculations (`work_order_register` view):**
  - `Pending = Quantity required − Completed`
  - `Final pending = Pending − Adjustment`
  - `Difference = Total issued − Completed − Total given back` (kg, %, aur ₹ mein)
- **Printable Job Card (`/production/card/[id]`):** Work order instructions, saare issues, outputs, difference aur signature lines print ke liye.

---

### 6.4 Lab (`lab` module — Part 1 Built)
**Files:** `apps/api/src/modules/lab/index.ts`, `apps/web/modules/lab/`  
**Kaam:** Raw material aur finished goods ki QC testing, operator queue, readings aur QC certificates.

- **Setup (Tests & QC Parameters):**
  - **Tests (`/lab/tests`):** Har test (machine + test minutes + clean minutes + allowed operators) aur uska type (`number` ya `judged`).
  - **QC parameters (`/lab/qc-parameters`):** Har item ke limits (`target ± tolerance`, `range`, `max`, `min`, `report`, ya `judged`) + `filler_free` declaration.
  - *Switch-on rule:* Sirf jin items par QC parameters set hain, wahi Lab pass ke bina Store/Sales mein rukte hain.
- **Request Lifecycle (`/lab/requests`):**
  1. **Received:** Purchase QC (Goods inward se **auto-trigger** ya Purchase se manual), Production QC (lot pick karne par), ya Store QC.
  2. **Allocated:** Lab Incharge / KD Office har test ko allowed operator ko assign aur sequence karte hain (`Queue` screen par arrows se order set hota hai).
  3. **Testing (`/lab/my-tests`):** Operator **Start** dabata hai aur apna test **Done** karta hai.
  4. **Review & Lock:** Lab Incharge final readings enter karta hai (limits se auto Pass/Fail check hota hai) aur report **Lock** karta hai.
- **Reading Privacy (`lab_tests_for_me()`):** Jab tak report lock nahi hoti, readings sirf Lab Incharge, Tech Head, QC Head, KD Office, Management (aur operator ko apna test) dikhti hain. Baaki logon (Production/Purchase/Sales) ko lock ke baad hi dikhti hain.
- **Fail Hone Par 3 Alag Raste (Audit-Safe Design):**
  - Typing galti → **Correct reading** (reason ke saath, report par *"Revision 1"* likha aata hai, purani value record mein rehti hai).
  - Maal sudhara gaya → **Retest** (nayi request purani se link hoti hai).
  - Limits ke bahar bhi bhejna hai → **Release on deviation** (Lab Incharge / Tech Head / Management reason ke saath release karte hain; certificate par actual measured value aur *"Accepted on deviation"* dikhta hai — koi fake number print nahi hota).
- **Printable QC Report (`/lab/report/[id]`):** Sirf `passed` ya `released` Purchase/Final QC reports print hoti hain, failed nahi.

---

### 6.5 Sales (`sales` module — Part 1 Built)
**Files:** `apps/api/src/modules/sales/index.ts`, `apps/web/modules/sales/`  
**Kaam:** Party booking se lekar gate pass tak poora dispatch flow. *(Prices software mein nahi rakhe gaye hain — invoice accounting software mein banta hai aur yahan sirf Invoice No. & E-Way Bill No. dalta hai.)*

1. **Parties (`/sales/parties`):** Customers ki list (GSTIN, state, city, contact).
2. **Sales Orders (`/sales/sales-orders`):** `create_sales_order()` (`SO-`). Har order ek product ka hota hai. Yahin par Store se live **`free_fg_kg`** dikhta hai. Sales Head `adjust_sales_order()` ya `close_sales_order()` kar sakta hai. Jab poora maal dispatch ho jaaye toh order khud close ho jaata hai.
3. **Dispatches (`/sales/dispatches`):** Har truck ek dispatch (`DSP-`) hai jo 4 stages se guzarta hai:
   - **Stage 1 — `planned` (Sales / Sales Head):** `plan_dispatch()` — Unit, kg aur date chunte hi Store mein `FG` **reserve** ho jaata hai. Loading se pehle Sales ya Dispatch `change_dispatch_unit()` kar sakte hain.
   - **Stage 2 — `loaded` (Dispatch / FG Incharge / Head):** `load_dispatch()` — Planned unit ki `FG` lots chunte hain aur vehicle/driver/LR details bharte hain. **Lab Final QC trigger** check hone ke baad `FG` stock Store se nikalta hai (`dispatch` movement) aur order ka dispatched/balance apne aap update hota hai.
   - **Stage 3 — `invoiced` (Accounts / Dispatch / Sales):** `invoice_dispatch()` — Invoice number, date, E-Way Bill. Ek invoice par multiple products/dispatches allow hain agar party, vehicle aur date same ho. Invoice lagne ke baad Store se loading **reverse nahi ho sakti**.
   - **Stage 4 — `gone` (Security / Unit without guard par Dispatch):** `let_out_dispatch()` — Gate (`/sales/gate`) par vehicle number match hone par Gate Pass (`GP-`) generate hota hai (`/sales/gate-pass/[id]` printable).
- **Sales Alerts:** Planned/loaded hone ke 2 ghante baad tak invoice na ho, ya invoice ke 12 ghante baad tak gate se na nikle, ya order `dispatch_by` date paar kar jaaye toh alerts dikhte hain.

---

### 6.6 Home Dashboard (`apps/web/modules/home.tsx`)
- **4 KPI Cards:** Free stock (with all stock & reserved context), Value at cost, In transit, Non-moving %.
- **Charts:** Stock value donut by kind, Daily movement area chart (14 days), Moving vs Non-moving bar chart, Open work orders by status, Open sales orders progress, Stock by pool.
- **Waiting for you:** Signed-in person ke role ke hisaab se pending tasks (e.g. `Load DSP-00003`, `Invoice DSP-...`, `Let out GJ-...`, `Allocate QC-...`, `Decide on ...`, `Approve COR-...`, `Receive CH-...`, `Count audit...`).
- *(Note: Top bar ka Notifications bell abhi demo/sample data dikhata hai — `apps/web/shared/notifications.tsx`.)*

---

## 7. Users, Positions & Permissions (20 Roles)

Database seed (`packages/db/seeds/01_masters.sql`) aur demo (`packages/db/scripts/demo-data.mjs`) mein yeh 20 positions hain:

| Demo Username | Position | Pools Handled (`pools_handled`) | Head / Mgmt / QC | Main Kaam |
|---|---|---|---|---|
| `management` | Management | Any (head+mgmt) | Head + Mgmt + QC | Sab kuch: final audit & opening approval, users/positions banana, sabhi entries |
| `prod.head` | Production Head | Any (head) | Head | Work orders banana, change/adjust/close karna, material reserve |
| `rm.head` | RM Store Head | `QUARANTINE, RM, CHIPS` | Head | RM inward/issue/transfer, spot corrections approve karna |
| `fg.head` | FG Store Head | `FG` | Head | FG issue/output/load, spot corrections approve karna |
| `qc.head` | QC Head | — | Head + QC | Store → Quality par Clear/Hold/Reject, Lab decisions |
| `tech.head` | Technical Head | — | Head + QC | Store QC, Lab readings correct/release on deviation, audit count |
| `lab.incharge` | Lab Incharge | — | QC | Lab allocation, sequence, final readings, lock, correct, release on deviation |
| `lab.operator` | Lab Operator | — | — | Sirf apne assigned lab tests Start/Done karna |
| `production` | Production | — | — | Production QC aur retest mangna, locked reports dekhna |
| `purchase` | Purchase | — | — | Pre-shipment sample QC mangna, locked reports dekhna |
| `rm.incharge` | RM Store Incharge | `QUARANTINE, RM, CHIPS` | — | Goods inward, RM issue/return, transfers, out-and-back |
| `wr.incharge` | Washing & Reusable Incharge | `WASHING, REUSABLE` | — | Production se aaya washing/reusable record aur issue |
| `obr.incharge` | Off Batch / Rejection Incharge | `OFF_BATCH, REJECTION, SCRAP` | — | Customer returns, off-batch/scrap output aur reuse issue |
| `fg.incharge` | FG Stock Incharge | `FG` | — | FG production output record karna, unit transfers bhejna |
| `dispatch` | Dispatch Incharge | `FG` | — | Vehicles load karna, invoice no., unit change, no-guard unit par gate clear |
| `sales.head` | Sales Head | — | — | Parties, orders, adjust/close order, plan/cancel dispatch, invoice |
| `sales` | Sales | — | — | Parties, orders, plan/cancel dispatch, invoice |
| `accounts` | Accounts | — | — | Loaded dispatches par invoice no. & e-way bill enter karna |
| `security` | Security | — | — | Gate par invoiced vehicles check karke bahar bhejna |
| `kd.office` | KD Office | — | — | Lab tests, QC parameters, aur allocation (technical decisions nahi) |

### Security & Session Rules (`apps/api/src/auth.ts`)
- Cookies `httpOnly: true`, `sameSite: "strict"` (`__Host-rc_session` production mein).
- Pehli baar temporary password se sign in karne par naya password (minimum 10 characters) set karna compulsory hai.
- 5 baar galat password daalne par account **15 minutes** ke liye pause ho jaata hai.
- Session **12 hours** idle rehne par (ya max **7 days** mein) expire ho jaata hai. Password badalne par baaki devices se sign out ho jaata hai.

---

## 8. Project Kaise Chalayein? (Local Setup & Commands)

### Prerequisites
- **Node.js** `24+` (ya `22+`)
- **pnpm** (`corepack pnpm`)
- **PostgreSQL** `16+` (binaries machine par installed honi chahiye; project apna alag cluster port `5433` par `.pgdata/` mein chalata hai, kisi aur DB ko touch nahi karta)

### Step-by-Step Local Run
```powershell
copy .env.example .env
corepack pnpm install
npm run db:start
npm run db:demo
npm run dev
```
- Browser mein kholein: `http://127.0.0.1:3000`
- `npm run db:demo` fresh demo data daalta hai aur saare 20 sample usernames print karta hai. Sabka demo password `.env` file ke `DEMO_PASSWORD` (`masterbatch-trial-26`) mein hota hai.
- Agar web port `3000` busy ho toh: `npm run dev -- --port 3100`

### Real (Production / Fresh) Database Setup
```powershell
npm run db:migrate
npm run db:seed
npm run db:sign-in -- <username> "<Full Name>"
```
`db:sign-in` pehla Management user banata hai aur temporary password print karta hai. Baaki saare employees Setup → People se add kiye jaate hain.

### Useful Commands (`package.json`)
- `npm run db:stop` — Project ka local PostgreSQL stop karne ke liye.
- `npm run typecheck` — `packages/db`, `apps/api`, aur `apps/web` teeno ka TypeScript check.
- `npm run test:acceptance` — Vitest se saare database tests (`raycolors_test` naam ke alag test DB par chalte hain).
- `npm run test:e2e` — 49-step full working day browser E2E test (`tests/e2e/day-at-ray.mjs`).
- `npm run test:lab` — Lab module ka browser E2E test.
- `npm run test:entries` — Saare 20 logins ke New Entry aur Sales Excel verification test.
- `npm run test:plan` — Test plan roadmap browser suite.
- `npm run build` aur `npm start` — Production build aur single-port server start (`scripts/start.mjs`).

### Deployment Guides
- **Render (single service):** `render.yaml`, `Dockerfile`, aur `docs/deploy-render.md`
- **Hostinger VPS (Ubuntu + Nginx + HTTPS):** `docs/deploy-vps.md`

---

## 9. Abhi Kya Ban Gaya Hai Aur Kya Baaki Hai?

| Area | Status | Notes |
|---|---|---|
| **Store + Sign-in + Audits + Out & Back** | Done | WhatsApp/email alerts abhi app ke andar hi hain |
| **Work orders (`production`)** | Done | Excel columns, job card, production & material back; lot recipes / material requests aage aayenge |
| **Sales (Part 1)** | Done | Parties, orders, dispatch plan → load → invoice → gate pass. Samples, misc outwards, courier & sales reports baaki hain (prices intentional nahi hain) |
| **Lab (Part 1)** | Done | Tests, QC parameters, requests, allocation, operator queue, readings, lock, correct/retest/release, report print, Store & Sales triggers. Parts 2–7 (photos, correction trials, product recipes/standards, sample dev, outside testing, calibration, KPIs) baaki hain |
| **Purchase & Costing** | Not built | Sidebar mein placeholder hain (`apps/web/modules/registry.ts`); Store ke views (`item_stock`, `work_order_usage`) inke liye ready hain |
| **Notifications Bell** | Sample UI | Top bar ki bell abhi dummy data dikhati hai (`apps/web/shared/notifications.tsx`) |

---

## 10. Baaki Detailed English Docs (`docs/`)

Agar kisi module ya decision ke baare mein aur deep padhna ho toh yeh files dekhein:
- `docs/erp-overview.md` — Top-level map
- `docs/modules.md` — Module contract (`store_*` functions, `on_reverse`, `via`)
- `docs/store-explained.md` — Store module + Excel tab mapping + step-by-step tests
- `docs/sales-explained.md` — Sales module flow + 6 tests
- `docs/lab-design.md` — Lab design aur 7 parts ka roadmap
- `docs/screens-explained.md` — Har sidebar screen aur Excel comparison
- `docs/decisions.md` — Saare design assumptions aur open client questions
- `docs/terms-explained.md` — Har column aur term ka matlab
