# Putting the ERP on Render

The whole ERP runs as **one service on one port**: the screens and the API are served together by
`scripts/start.mjs`, and only the PostgreSQL database is separate. Render builds it from the
`Dockerfile` and sets it up from `render.yaml`.

## What happens on Render

```
GitHub repo ──push──► Render builds the Dockerfile (installs, builds the screens)
                         │
                         ▼
                 Web service "ray-colors-erp"  ── one https address, one port
                   1. makes the ERP's database logins (first start only)
                   2. brings the tables up to date
                   3. adds master data and the demo data (first start only)
                   4. serves the screens and /api
                         │
                         ▼
                 PostgreSQL "ray-colors-db"
```

Every later push to GitHub deploys again. The data stays; only new database changes are applied.

## One time: get the code to GitHub

In PowerShell, in the project folder:

```powershell
git add -A
```

```powershell
git commit -m "Run screens and API on one port; add Render deployment"
```

```powershell
git push origin main
```

`.env` is never pushed: it is in `.gitignore`. Keep the GitHub repository **private**.

## One time: create it on Render

1. Sign in at https://dashboard.render.com and connect your GitHub account.
2. Click **New** → **Blueprint**, and pick the repository `aina360/ray-colors`.
3. Render reads `render.yaml` and shows two things to create: **ray-colors-erp** (web service) and
   **ray-colors-db** (PostgreSQL). Both are in the **Singapore** region, the closest to India.
4. It asks for **DEMO_PASSWORD**. Type a new, strong password (at least 10 characters). It is the
   password of every demo user online. Do not reuse the one in your local `.env`.
5. Click **Apply**. The first build takes about 5–10 minutes.
6. When the web service says **Live**, open its address, for example `https://ray-colors-erp.onrender.com`.
   Sign in as `management` with the DEMO_PASSWORD you typed.

The three database passwords (RC_OWNER_PASSWORD, RC_APP_PASSWORD, RC_REPORT_PASSWORD) are made by
Render and never need to be typed or seen.

## Plans

`render.yaml` starts on the **free** plans so you can try it at no cost. They have limits:

| Free plan | Limit |
|---|---|
| Web service | Sleeps after 15 minutes without visitors. The next visit waits about a minute |
| PostgreSQL | **Deleted 30 days after it is made**, with all its data |

Before showing it to the client, change both to a paid plan in the Render dashboard (the web
service's and the database's **Settings → Instance type**), or change `plan:` in `render.yaml`.

## Every later change

```powershell
git push origin main
```

Render builds and deploys it by itself. Watch it under the web service's **Events**.

## Starting the demo data again

Rows can never be deleted, so fresh demo data means a fresh database: in Render, delete
**ray-colors-db**, then sync the Blueprint again (**Blueprints → ray-colors → Manual sync**). A new
database is made and the demo data is loaded on the next start.

## If something goes wrong

Open the web service's **Logs**.

| Log says | Meaning | What to do |
|---|---|---|
| `The database user may not create the login rc_owner` | Render's database user is not allowed to make logins | Tell the developer. Option: create rc_owner, rc_app and rc_report by hand in Render's psql shell |
| `DEMO_PASSWORD is not set` | It was left empty | Web service → **Environment** → add DEMO_PASSWORD → Save |
| `Migration failed` | A database change could not be applied | Send the log to the developer |
| Health check failed | The app did not start | Read the lines above it in the log |

## Running the production version on this computer

```powershell
npm run build
```

```powershell
npm start
```

Without DATABASE_URL it uses the local database from `.env`, at http://localhost:3000. Stop
`npm run dev` first, since both use port 3000, or set another port with `$env:PORT=3100`.
