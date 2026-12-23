# Ray Colors ERP

Built by Aina Tech Services, module by module. **Store** came first, then **Work orders**, which follows the
work order sheet Ray Colors kept in Excel.
How modules fit together: [docs/modules.md](docs/modules.md).

**Status:** every phase of the Store guide has its rules, tests and screens, except WhatsApp and email alerts.
Work orders has the Excel sheet's columns, a printable job card, and recording of production and of washing, scrap and
reusable given back
(alerts show in the app for now). People sign in with their own username and password. It runs on this computer with
made-up data; nothing is set up for a real server yet.
Assumptions and open questions are in [docs/decisions.md](docs/decisions.md).

## Run it

Needs Node 22+ and PostgreSQL 16+ installed. The project runs its own PostgreSQL on port 5433,
in `.pgdata`, and does not touch any other server on the machine.

```
copy .env.example .env
corepack pnpm install
npm run db:start
npm run db:demo
npm run dev
```

Then open http://127.0.0.1:3000 and sign in. `npm run db:demo` wipes the local database, loads fresh sample data and
prints the sample usernames, one for each position. They all use `DEMO_PASSWORD` from `.env`.

A real database has no people in it. This makes the first one, in Management, and prints a temporary password.
Everyone else is then added in Setup, People:

```
npm run db:sign-in -- <username> "<name>"
```

`npm run test:acceptance` runs the database and sign-in tests.

`npm run db:stop` stops the project database. Tests build a fresh `raycolors_test` database every
time and never touch `raycolors`.

## Where things are

| Path | What |
|---|---|
| `apps/web` | Next.js screens, port 3000. One folder per module in `modules` |
| `apps/api` | Express API, port 4000. One folder per module in `src/modules` |
| `packages/db/migrations` | Tables, rules and functions, in order. Forward-only: add a new file, never edit an applied one |
| `packages/db/seeds` | Positions and washing categories |
| `packages/db/tests/acceptance.test.ts` | The 16 acceptance tests from the build guide |
| `packages/db/tests/rules.test.ts` | Attempts to get around the rules over a direct connection |
| `packages/db/tests/entry.test.ts` | Opening balance, goods inward, QC, returns, traceability and reports |
| `packages/db/tests/sign-in.test.ts`, `api.test.ts` | Passwords, sessions, and what the API refuses |
| `packages/db/tests/work-orders.test.ts` | The work order sheet's figures, worked out from real entries |
| `packages/db/tests/store-gaps.test.ts` | Reorder levels, customer returns, trials, references on dispatch, washing colours |
| `tests/e2e/day-at-ray.mjs` | End to end in a real browser: one working day, 49 steps, with a screenshot report (`npm run test:e2e`) |
| `packages/db/tests/lab.test.ts`, `tests/e2e/lab.mjs` | The Lab: who may do what, when a reading may be seen, and what a report lets Store and Sales do (`npm run test:lab`) |
| `packages/db/tests/payroll.test.ts`, `tests/e2e/hr.mjs` | HR & Payroll: the salary sums, who may see them, and HR → Management → Accounts (`npm run test:hr`) |
| `tests/e2e/entries.mjs` | Who can enter what: all 21 sign-ins use **New entry**; Management saves one of everything; Sales against the Excel columns (`npm run test:entries`) |
| `packages/db/tests/crm.test.ts` | The CRM: who sees it, leads to customers, deals, quotes, associates, follow-ups, and the import from Zoho (`docs/crm-design.md`) |
| `tests/e2e/all.mjs` | Every browser suite, two at a time, each on a database of its own, so your data in `raycolors` stays (`npm run test:browser`, after `npm run build`) |
| `docs/test-plan.md` | The test roadmap: every login, phase by phase test cases with expected results, calculations to check, a bug template, and the findings. `npm run test:plan` runs it in a browser |
| `docs/deploy-vps.md` | Putting the ERP on a Hostinger VPS, updated by pushing to GitHub (`deploy/`, `.github/workflows/deploy.yml`) |
| `docs/terms-explained.md` | Every page and every column on it (bays, counted, book, gap, allowed, reserved, free…), who enters, and the Excel it matches |
| `docs/deploy-render.md` | Putting the ERP online on Render: one service on one port, the steps and commands, plans, and what to do if it fails |
| `docs/screens-explained.md` | Every sidebar page: what it shows, where its data comes from, who fills it, and the Excel tab it replaces; plus how data flows in the Excel today |
| `docs/excel-photos.md` | A photo of the ERP screen that replaces each Excel tab, tab by tab (retake with `node tests/e2e/excel-photos.mjs`) |
| `docs/sales-explained.md` | The Sales module for a newcomer: who does what from order to gate, the screens, and six tests |
| `docs/store-explained.md` | The Store module for a newcomer: the pools, the flow, which Excel tab each screen replaces, and one test per tab |
| `docs/presentation-guide.md` | The start-to-end script for showing the ERP to Ray Colors: who signs in, what to click, what they see, and how each figure is worked out |
| `docs/demo-walkthrough.md` | How to present the ERP to Ray Colors, and where each box of the data map shows |
| `docs/excel-store-comparison.md` | Ray Colors' own sheet against the Store module: what matches, and the gaps that were built |
| `packages/db/tests/modules.test.ts` | Proof that other modules can plug into the store |
| `packages/db/bootstrap/roles.sql` | Database roles, run once per server |

## Rules for anyone adding to this

- Every API address except the health check and sign-in needs a session. The database takes the person from that session, never from what the browser sends.
- Screens leave out actions a position may not take (`useMe()`), but the refusal that counts is the one in the database.
- Only `_apply_movement()` changes a balance. Everything else goes through it.
- Functions starting with `_` are private to the store. Functions starting with `store_` are for other modules.
- A new table must call `_protect_table()`; a test fails if it does not.
- New stock routes go in `pool_routes`. A route that is not listed is refused.
- Weights are strings in JavaScript, never `number`.
