# Putting the ERP on the Hostinger VPS, at erp.raymasterbatch.com

The whole ERP runs as one Node program on the VPS, with PostgreSQL on the same machine. Nginx sits in front,
serves it on the domain with HTTPS, and passes requests to the program.

```
Browser ──https──► erp.raymasterbatch.com ──► Nginx (port 443, HTTPS certificate)
                                                 │
                                                 ▼
                                    ERP program on 127.0.0.1:3000  (screens and /api)
                                                 │
                                                 ▼
                                    PostgreSQL 18 on the same VPS (not open to the internet)
```

## Ray Colors' setup

- **raymasterbatch.com** and its website stay on the client's Hostinger **web hosting** plan. That plan cannot run
  the ERP (it has no PostgreSQL and cannot keep a program running), so nothing is installed there.
- **The ERP runs on Aina Tech's VPS.**
- The only change in the client's account is **one DNS record**: `erp` → the VPS IP (Phase 1). The client can
  add it themselves, or give Aina Tech access through hPanel → Access manager.

**If the VPS already runs other sites:** skip installing what is already there (Node, Nginx, Certbot), and
check that port 3000 is free with `ss -ltnp | grep 3000`. If it is taken, use another port (for example 3100)
in both the service file (Phase 5) and the Nginx file (Phase 6). Phase 6 only adds a new site; existing sites
are not touched.

**Use a subdomain, not the main domain.** raymasterbatch.com is Ray Colors' public website. The ERP goes on
`erp.raymasterbatch.com`, so the website and email are not touched.

Commands below are typed on the VPS over SSH, unless the step says otherwise. Replace everything in
`<angle brackets>`. Every password here is one you make up: keep them in a password manager, never in chat or
in GitHub.

---

## Phase 0. What you need first

| Need | Notes |
|---|---|
| The VPS | Ubuntu 24.04 is assumed. At least **2 CPU and 4 GB RAM** (Hostinger KVM 2 or bigger), because building the screens needs memory |
| Root SSH access | The VPS IP address and root password or SSH key, from hPanel → VPS |
| Where the domain's DNS is managed | Hostinger hPanel, or another registrar (GoDaddy, etc.). The step is the same; only the screen differs |
| GitHub access to `aina360/ray-colors` | The repository is private, so the VPS gets a read-only "deploy key" (Phase 4) |

If the VPS already runs other sites, tell the developer before starting: ports 80/443 and Nginx may already
be in use, and Phase 6 then adds a new site instead of a fresh setup.

---

## Phase 1. Point the subdomain at the VPS (do this first: it takes time to spread)

1. Find the VPS IP: hPanel → **VPS** → your server → **Overview** → IPv4 address.
2. Open the DNS settings of raymasterbatch.com:
   - **Domain at Hostinger:** hPanel → **Domains** → raymasterbatch.com → **DNS / Nameservers** → **DNS records**.
   - **Domain elsewhere:** that registrar's DNS page.
3. **Add** a record. Do not change or delete any existing record (the website and email depend on them):

   | Type | Name | Points to | TTL |
   |---|---|---|---|
   | A | `erp` | `<VPS IPv4 address>` | 3600 (or default) |

4. Check it from your computer after 5–30 minutes:
   ```powershell
   nslookup erp.raymasterbatch.com
   ```
   It must show the VPS IP before Phase 7.

---

## Phase 2. Secure the server

```bash
ssh root@<VPS IP>

apt update && apt upgrade -y
timedatectl set-timezone Asia/Kolkata

# A normal user for the ERP to run as (it never runs as root)
adduser --system --group --home /opt/raycolors raycolors

# Firewall: only SSH for now (web is opened in Phase 6). PostgreSQL stays closed to the internet.
ufw allow OpenSSH
ufw enable
```

Also turn on Hostinger's **automatic backups / snapshots** for the VPS in hPanel.

---

## Phase 3. Install Node 24, PostgreSQL 18, Nginx and Git

```bash
# Node.js 24
curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt install -y nodejs git
corepack enable
node -v        # must start with v24

# PostgreSQL 18 from the PostgreSQL project's own repository
apt install -y postgresql-common
/usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
apt install -y postgresql-18
pg_lsclusters  # 18 main ... online

# Nginx and the HTTPS certificate tool
apt install -y nginx certbot python3-certbot-nginx
```

### Make the database

The ERP makes its own three logins (rc_owner, rc_app, rc_report) the first time it starts. It only needs one
admin login that is allowed to create logins:

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE raycolors_admin WITH LOGIN CREATEROLE PASSWORD '<ADMIN_DB_PASSWORD>';
CREATE DATABASE raycolors OWNER raycolors_admin;
SQL
```

PostgreSQL listens only on the VPS itself (the default), so nobody outside can reach it.

---

## Phase 4. Get the code onto the VPS

The repository is private. Give the VPS a read-only key:

```bash
sudo -u raycolors mkdir -p -m 700 /opt/raycolors/.ssh
sudo -u raycolors ssh-keygen -t ed25519 -N "" -f /opt/raycolors/.ssh/id_ed25519
cat /opt/raycolors/.ssh/id_ed25519.pub
```

On GitHub: **aina360/ray-colors** → **Settings** → **Deploy keys** → **Add deploy key** → paste that line,
title `hostinger-vps`, leave **Allow write access** off → **Add key**.

```bash
sudo -u raycolors git clone git@github.com:aina360/ray-colors.git /opt/raycolors/app
```

The first time, it asks whether to trust github.com: type `yes`.

---

## Phase 5. Settings, build, and first start

### The settings file

```bash
sudo -u raycolors nano /opt/raycolors/app/.env
```

```ini
# Admin login from Phase 3. "localhost" keeps the connection on the VPS.
DATABASE_URL=postgres://raycolors_admin:<ADMIN_DB_PASSWORD>@localhost:5432/raycolors

# The ERP's own three logins: three different long random passwords
RC_OWNER_PASSWORD=<random 1>
RC_APP_PASSWORD=<random 2>
RC_REPORT_PASSWORD=<random 3>

# Only for the command that gives Management a first password (Phase 8)
DATABASE_URL_OWNER=postgres://rc_owner:<random 1>@localhost:5432/raycolors

# Trial with demo people and stock: true, and a demo password (10+ characters).
# Real use: delete both lines (see Phase 8).
LOAD_DEMO_DATA=true
DEMO_PASSWORD=<new demo password, not the one in .env.example>
```

To make a random password on the VPS: `openssl rand -hex 16`

```bash
chmod 600 /opt/raycolors/app/.env
```

### Build

```bash
cd /opt/raycolors/app
sudo -u raycolors COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm install --frozen-lockfile
sudo -u raycolors npm run build
```

### Run it as a service, so it starts on boot and restarts if it stops

```bash
nano /etc/systemd/system/raycolors.service
```

```ini
[Unit]
Description=Ray Colors ERP
After=network.target postgresql.service
Requires=postgresql.service

[Service]
User=raycolors
WorkingDirectory=/opt/raycolors/app
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=HOST=127.0.0.1
ExecStart=/usr/bin/node scripts/start.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload
systemctl enable --now raycolors
journalctl -u raycolors -n 50 --no-pager
```

The log should show the tables being created, "Master data added", the demo data line, and finally
`Ray Colors ERP on http://127.0.0.1:3000`. Check it on the VPS:

```bash
curl http://127.0.0.1:3000/api/health      # {"ok":true,"mismatches":0}
```

---

## Phase 6. Nginx: put it on the domain

```bash
nano /etc/nginx/sites-available/raycolors
```

```nginx
server {
    listen 80;
    server_name erp.raymasterbatch.com;

    client_max_body_size 5m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 120s;
    }
}
```

```bash
ln -s /etc/nginx/sites-available/raycolors /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
ufw allow 'Nginx Full'
```

---

## Phase 7. HTTPS certificate (free, renews itself)

Only once `nslookup erp.raymasterbatch.com` shows the VPS IP:

```bash
certbot --nginx -d erp.raymasterbatch.com --redirect -m <an email for expiry notices> --agree-tos
certbot renew --dry-run
```

HTTPS is required: the ERP's sign-in cookie only works over HTTPS on a live server.

Open **https://erp.raymasterbatch.com**: the sign-in page with the padlock. Sign in as `management` with the
DEMO_PASSWORD from Phase 5 (demo trial).

---

## Phase 8. From trial to real use (go-live)

The demo people and stock are for trying it out. For real use, start a clean database:

```bash
systemctl stop raycolors
sudo -u postgres psql -c "DROP DATABASE raycolors;" -c "CREATE DATABASE raycolors OWNER raycolors_admin;"
sudo -u raycolors nano /opt/raycolors/app/.env      # delete LOAD_DEMO_DATA and DEMO_PASSWORD
systemctl start raycolors

# Give Management the first sign-in. It prints a temporary password, shown once, changed at first sign-in.
cd /opt/raycolors/app
sudo -u raycolors npm run db:sign-in -- <username> "<Full name>"
```

Then Management, on the website:
1. **Setup**: godowns (Unit 1, 2, 3), items, washing colours, people and positions.
2. **Store → Opening balance**: the counted stock of day one, the last paper lot number, then **Approve**.

---

## Phase 9. Backups

A copy of the database every night, kept for 14 days:

```bash
mkdir -p /var/backups/raycolors && chown postgres /var/backups/raycolors
crontab -u postgres -e
```

```cron
30 1 * * * pg_dump -Fc raycolors > /var/backups/raycolors/raycolors-$(date +\%F).dump && find /var/backups/raycolors -name '*.dump' -mtime +14 -delete
```

Copy these files off the VPS regularly (another server, or Google Drive), so a lost VPS does not lose the
data. Restore test, now and then:
`pg_restore -d <empty test database> /var/backups/raycolors/raycolors-<date>.dump`.

---

## Phase 10. Updating to a new version

When new code is on GitHub (`main`):

```bash
cd /opt/raycolors/app
sudo -u raycolors git pull
sudo -u raycolors COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm install --frozen-lockfile
sudo -u raycolors npm run build
systemctl restart raycolors
journalctl -u raycolors -n 30 --no-pager
```

New tables or changes are applied by the program itself when it starts. Take a backup before a big update.

---

## When something goes wrong

| What you see | Look at | Usual cause |
|---|---|---|
| Browser: "502 Bad Gateway" | `journalctl -u raycolors -n 50` | The program stopped. The last log lines say why |
| Log: `... is not set` | `.env` | That line is missing or misspelt |
| Log: `password authentication failed` | `.env` | DATABASE_URL password differs from Phase 3 |
| Log: `may not create the login` | Phase 3 | The admin role was made without `CREATEROLE` |
| Sign-in keeps returning to the sign-in page | Phase 7 | The site is on http, not https |
| Build stops with "Killed" | VPS size | Not enough RAM. Add swap (`fallocate -l 2G /swapfile`…) or a bigger plan |
| Certbot fails | `nslookup erp.raymasterbatch.com` | DNS does not point to the VPS yet |

Useful commands: `systemctl status raycolors`, `systemctl restart raycolors`, `journalctl -u raycolors -f`
(live log), `nginx -t`, `systemctl reload nginx`.

## After the move

Once the VPS works, delete the Render services and database (ray-colors-erp, ray-colors-db, and the old
ray-colors) so there is only one copy of the ERP. The free Render database is deleted after 30 days anyway.
