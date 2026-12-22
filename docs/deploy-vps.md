# The ERP on a Hostinger VPS, updated by pushing to GitHub

```
You push to main ─► GitHub Actions tests it ─► tells the VPS ─► VPS builds it, restarts, checks it answers
Browser ──https──► erp.<your domain> ──► Nginx ──► ERP on 127.0.0.1:3000 ──► PostgreSQL (same VPS)
```

- A push whose tests fail is **not** deployed.
- A version that does not build, or does not answer after the restart, is dropped and the previous one stays.
- The database is copied before every update and every night, and kept 14 days.

**It needs a Hostinger VPS** (Ubuntu 24.04, 2 CPU and 4 GB RAM or more). Hostinger's web hosting plans
(Premium, Business, Cloud) cannot run it: the ERP needs PostgreSQL.

## 1. Point the subdomain at the VPS

hPanel → **Domains** → your domain → **DNS records** → add, and change nothing else:

| Type | Name | Points to |
|---|---|---|
| A | `erp` | the VPS IPv4 address (hPanel → VPS → Overview) |

If the domain belongs to the client, they add this one record in their own account.

## 2. Set up the server (once)

From this project folder on your computer:

```powershell
scp deploy/setup-vps.sh root@<VPS IP>:/root/
```

```powershell
ssh root@<VPS IP>
```

Then, on the server:

```bash
bash /root/setup-vps.sh erp.<your domain> <your email>
```

It installs what is missing (PostgreSQL 18, Nginx, the certificate tool), takes a free port, makes the database with random
passwords, puts the ERP live with HTTPS, and stops to ask you two things:

1. To add a **deploy key** on GitHub (repository → Settings → Deploy keys), with write access **off**.
2. Whether to load **sample data**. For a trial say `y` and type a new password. For real use say `n`.

A server that already runs other sites is fine: their services are not upgraded or restarted, and if the
server's Node is older than 24 the ERP gets its own copy in `/opt/node24`. The script stops only if
something other than Nginx serves ports 80/443.

## 3. Switch on automatic deploys (once)

There are two ways. The setup asks which.

| | GitHub Actions (answer `n`) | The server checks itself (answer `y`) |
|---|---|---|
| Tests before going live | yes | **no**: only that it builds and starts |
| Needs | GitHub billing in order | nothing more |
| Goes live | after the tests, a few minutes | within 2 minutes, plus the build |

With the second way there is nothing to do on GitHub. Its log is `/opt/raycolors/deploy.log`. To change to
Actions later: `rm /etc/cron.d/raycolors-pull`, then run the setup again.

**For GitHub Actions:**


At the end the script prints four values. On GitHub: repository → **Settings** → **Secrets and variables**
→ **Actions**.

| Tab | Name | Value |
|---|---|---|
| Secrets | `VPS_SSH_KEY` | the whole key, including the BEGIN and END lines |
| Secrets | `VPS_KNOWN_HOSTS` | the one line printed |
| Secrets | `VPS_HOST` | the subdomain |
| Variables | `DEPLOY_ENABLED` | `true` |

That key can run the deploy script and nothing else. Do not send it to anyone or paste it in a chat.

Then: repository → **Actions** → **Test and deploy** → **Run workflow**. Both jobs should turn green.

## 4. Every change after that

```powershell
git add -A
```

```powershell
git commit -m "What changed"
```

```powershell
git push
```

Watch it under **Actions**. It takes a few minutes. The site is away for a few seconds during the restart.

## Real use

Without sample data, give Management the first sign-in (on the server). It prints a temporary password once:

```bash
cd /opt/raycolors/current && sudo -u raycolors env PATH=/opt/node24/bin:$PATH npm run db:sign-in -- <username> "<Full name>"
```

To go from a trial to real use, which **erases the trial data**:

```bash
systemctl stop raycolors
sudo -u postgres psql -c "DROP DATABASE raycolors;" -c "CREATE DATABASE raycolors OWNER raycolors_admin;"
sed -i '/^LOAD_DEMO_DATA=\|^DEMO_PASSWORD=/d' /opt/raycolors/.env
systemctl start raycolors
```

## Backups

The copies are in `/opt/raycolors/backups`. Copy them off the VPS regularly, and turn on the VPS snapshots in
hPanel. To put one back: `pg_restore --clean --if-exists -d <database> <file>`.

A rollback puts back the **code**, not the database: tables added by the failed version stay.

## When something goes wrong

| What you see | Do this on the server |
|---|---|
| "502 Bad Gateway" | `journalctl -u raycolors -n 80` |
| Actions says "did not answer" | the same log; the previous version is still running |
| Actions cannot connect (deploy job) | check the three secrets; `ufw status` must allow SSH |
| Sign-in returns to the sign-in page | the site is on http: run the `certbot` line the setup printed |
| Build "Killed" | not enough memory: add swap, or a bigger VPS |
| Run a deploy by hand | `sudo -u raycolors bash /opt/raycolors/deploy.sh` |
