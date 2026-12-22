#!/usr/bin/env bash
# One-time setup of the ERP on an Ubuntu VPS, as root:
#   bash setup-vps.sh erp.example.com you@example.com
# Safe to run again: it keeps the settings file, keys and database it already made.
# Other sites on the server are left alone: a free port is picked, and if the server's own Node is older
# than 24, the ERP gets its own copy in /opt/node24 and the server's Node stays as it is.
set -Eeuo pipefail

DOMAIN=${1:?Give the subdomain, for example erp.example.com}
EMAIL=${2:?Give an email address for certificate expiry notices}
PORT=${PORT:-}
NODE_HOME=/opt/node24
REPO=${REPO:-git@github.com:aina360/ray-colors-ERP.git}
APP=/opt/raycolors

say() { printf '\n== %s\n' "$*"; }
stop() { echo "STOPPED: $*" >&2; exit 1; }
as_app() { sudo -u raycolors -H "$@"; }
random() { openssl rand -hex 24; }

[[ $EUID -eq 0 ]] || stop "run this as root"
command -v apt-get >/dev/null || stop "this script is for Ubuntu or Debian"
cd /   # the raycolors user cannot read root's home folder

say "Checking what is already on this server"
LISTENING=$(ss -ltn)
if [[ -f $APP/.env ]]; then PORT=$(sed -n 's/^PORT=//p' "$APP/.env" | head -1); fi
if [[ -z $PORT ]]; then
  for p in 3000 3100 3101 3102 3103; do
    if ! grep -q ":$p " <<<"$LISTENING"; then PORT=$p; break; fi
  done
  [[ -n $PORT ]] || stop "no free port found. Run again as: PORT=<free port> bash $0 $DOMAIN $EMAIL"
elif ! systemctl is-active --quiet raycolors && grep -q ":$PORT " <<<"$LISTENING"; then
  stop "port $PORT is taken. Change PORT in $APP/.env"
fi
echo "The ERP will use port $PORT"
if ss -ltnp | grep -E ':(80|443) ' | grep -v nginx >/dev/null; then
  stop "something other than Nginx serves ports 80/443 here (a hosting panel or Docker). See docs/deploy-vps.md"
fi

say "Installing what is missing: PostgreSQL 18, Nginx, Certbot and Git"
# Services already running for other sites are not upgraded or restarted.
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
PACKAGES=(curl ca-certificates git openssl sudo postgresql-common)
command -v nginx >/dev/null || PACKAGES+=(nginx)
if ! command -v certbot >/dev/null; then
  PACKAGES+=(certbot python3-certbot-nginx)
elif dpkg -s certbot >/dev/null 2>&1; then
  PACKAGES+=(python3-certbot-nginx)
fi
apt-get update -q
apt-get install -yq --no-upgrade "${PACKAGES[@]}"
/usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
apt-get install -yq --no-upgrade postgresql-18

say "Node 24"
if command -v node >/dev/null && [[ $(node -p 'process.versions.node.split(".")[0]') -ge 24 ]]; then
  NODE_BIN=$(command -v node)
else
  if [[ ! -x $NODE_HOME/bin/node ]]; then
    DOWNLOAD=$(mktemp -d)
    curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt -o "$DOWNLOAD/sums"
    FILE=$(awk '$2 ~ /^node-v24\..*-linux-x64\.tar\.xz$/ { print $2 }' "$DOWNLOAD/sums")
    curl -fsSL "https://nodejs.org/dist/latest-v24.x/$FILE" -o "$DOWNLOAD/$FILE"
    (cd "$DOWNLOAD" && grep " $FILE\$" sums | sha256sum -c --quiet) || stop "the Node download does not match its checksum"
    mkdir -p "$NODE_HOME"
    tar -xJf "$DOWNLOAD/$FILE" -C "$NODE_HOME" --strip-components=1
    rm -rf "$DOWNLOAD"
  fi
  NODE_BIN=$NODE_HOME/bin/node
fi
echo "Using Node $("$NODE_BIN" -v) from $NODE_BIN"
pgport() { pg_lsclusters -h | awk '$1 == 18 && $2 == "main" { print $3 }'; }
# Where another PostgreSQL version already has a database, installing 18 does not make one. It gets its own port.
[[ -n $(pgport) ]] || pg_createcluster --encoding=UTF8 --locale=C.UTF-8 --start 18 main
PGPORT=$(pgport)
[[ -n $PGPORT ]] || stop "no PostgreSQL 18 'main' cluster found (pg_lsclusters)"

say "The user the ERP runs as"
id raycolors >/dev/null 2>&1 || useradd --system --create-home --home-dir "$APP" --shell /bin/bash raycolors
usermod --shell /bin/bash raycolors
install -d -o raycolors -g raycolors -m 750 "$APP" "$APP/releases" "$APP/backups"
install -d -o raycolors -g raycolors -m 700 "$APP/.ssh"

say "Read-only access to the code"
[[ -f $APP/.ssh/id_ed25519 ]] || as_app ssh-keygen -q -t ed25519 -N "" -C raycolors-vps -f "$APP/.ssh/id_ed25519"
export_known() { ssh-keyscan -t ed25519 github.com 2>/dev/null >> "$APP/.ssh/known_hosts"; }
grep -q '^github.com ' "$APP/.ssh/known_hosts" 2>/dev/null || export_known
chown raycolors:raycolors "$APP/.ssh/known_hosts"
until as_app git ls-remote "$REPO" HEAD >/dev/null 2>&1; do
  echo "On GitHub: the repository > Settings > Deploy keys > Add deploy key. Leave write access OFF. Paste:"
  cat "$APP/.ssh/id_ed25519.pub"
  read -rp "Press Enter once it is added " _
done
[[ -d $APP/repo/.git ]] || as_app git clone --quiet "$REPO" "$APP/repo"
as_app git -C "$APP/repo" fetch --quiet origin main
as_app git -C "$APP/repo" cat-file -e origin/main:deploy/deploy.sh 2>/dev/null \
  || stop "GitHub's main does not have deploy/deploy.sh yet. Commit and push first, then run this again"
as_app git -C "$APP/repo" show origin/main:deploy/deploy.sh > "$APP/deploy.sh"
chown raycolors:raycolors "$APP/deploy.sh"
chmod 755 "$APP/deploy.sh"

say "Database and settings"
if [[ ! -f $APP/.env ]]; then
  ADMIN_PW=$(random)
  sudo -u postgres psql -p "$PGPORT" -v ON_ERROR_STOP=1 -q <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'raycolors_admin') THEN
    CREATE ROLE raycolors_admin LOGIN CREATEROLE;
  END IF;
END \$\$;
ALTER ROLE raycolors_admin PASSWORD '$ADMIN_PW';
SQL
  sudo -u postgres psql -p "$PGPORT" -tAc "SELECT 1 FROM pg_database WHERE datname = 'raycolors'" | grep -q 1 \
    || sudo -u postgres createdb -p "$PGPORT" -O raycolors_admin raycolors
  OWNER_PW=$(random)
  DEMO_LINES=""
  read -rp "Load sample people and stock, for a trial? [y/N] " DEMO
  if [[ $DEMO == [yY]* ]]; then
    while :; do
      read -rsp "Password for every sample sign-in (10+ letters, digits, - or _): " DEMO_PW; echo
      [[ $DEMO_PW =~ ^[A-Za-z0-9_-]{10,}$ ]] && break
    done
    DEMO_LINES=$'LOAD_DEMO_DATA=true\nDEMO_PASSWORD='"$DEMO_PW"
  fi
  (umask 077; cat > "$APP/.env" <<ENV
HOST=127.0.0.1
PORT=$PORT
DATABASE_URL=postgres://raycolors_admin:$ADMIN_PW@localhost:$PGPORT/raycolors
RC_OWNER_PASSWORD=$OWNER_PW
RC_APP_PASSWORD=$(random)
RC_REPORT_PASSWORD=$(random)
DATABASE_URL_OWNER=postgres://rc_owner:$OWNER_PW@localhost:$PGPORT/raycolors
$DEMO_LINES
ENV
  )
  chown raycolors:raycolors "$APP/.env"
fi

say "Service, permissions and nightly backup"
cat > /etc/systemd/system/raycolors.service <<UNIT
[Unit]
Description=Ray Colors ERP
After=network.target postgresql.service
Wants=postgresql.service

[Service]
User=raycolors
WorkingDirectory=$APP/current
ExecStart=$NODE_BIN scripts/start.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --quiet raycolors
echo "raycolors ALL=(root) NOPASSWD: /usr/bin/systemctl restart raycolors" > /etc/sudoers.d/raycolors
chmod 440 /etc/sudoers.d/raycolors
visudo -cqf /etc/sudoers.d/raycolors
echo "30 1 * * * raycolors bash $APP/deploy.sh backup >/dev/null" > /etc/cron.d/raycolors

# The other way to update: the server looks for new code itself. It needs no GitHub Actions, but runs no tests first.
if [[ ! -f /etc/cron.d/raycolors-pull ]]; then
  read -rp "Should the server check GitHub every 2 minutes, instead of using GitHub Actions? [y/N] " PULL
  if [[ $PULL == [yY]* ]]; then
    echo "*/2 * * * * raycolors bash $APP/deploy.sh auto >> $APP/deploy.log 2>&1" > /etc/cron.d/raycolors-pull
  fi
fi

say "First deploy (building takes a few minutes)"
as_app bash "$APP/deploy.sh"

say "Nginx and HTTPS"
if [[ ! -f /etc/nginx/sites-available/raycolors ]]; then
  cat > /etc/nginx/sites-available/raycolors <<NGINX
server {
    listen 80;
    server_name $DOMAIN;
    client_max_body_size 5m;
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 120s;
    }
}
NGINX
fi
ln -sfn /etc/nginx/sites-available/raycolors /etc/nginx/sites-enabled/raycolors
nginx -t
systemctl reload nginx
# The firewall is only added to when it is already on: switching it on could cut off other services.
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow 'Nginx Full'; fi
if certbot --nginx -d "$DOMAIN" --redirect -m "$EMAIL" --agree-tos --non-interactive; then
  echo "HTTPS is on: https://$DOMAIN"
else
  echo "No certificate yet. Check that $DOMAIN points to this server, then run:"
  echo "  certbot --nginx -d $DOMAIN --redirect -m $EMAIL --agree-tos"
fi

say "Access for GitHub Actions"
if [[ -f /etc/cron.d/raycolors-pull ]]; then
  echo "Not needed: the server checks GitHub itself. Leave DEPLOY_ENABLED unset on GitHub."
elif ! grep -q github-actions "$APP/.ssh/authorized_keys" 2>/dev/null; then
  TMP=$(mktemp -d)
  ssh-keygen -q -t ed25519 -N "" -C github-actions -f "$TMP/key"
  # This key can do one thing only: run the deploy script.
  echo "command=\"bash $APP/deploy.sh\",restrict $(cat "$TMP/key.pub")" >> "$APP/.ssh/authorized_keys"
  chown raycolors:raycolors "$APP/.ssh/authorized_keys"
  chmod 600 "$APP/.ssh/authorized_keys"
  echo "Add these on GitHub: repository > Settings > Secrets and variables > Actions."
  echo; echo "--- secret VPS_SSH_KEY (all of it; shown once, do not share it) ---"; cat "$TMP/key"
  echo; echo "--- secret VPS_KNOWN_HOSTS ---"; echo "$DOMAIN $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
  echo; echo "--- secret VPS_HOST ---"; echo "$DOMAIN"
  echo; echo "--- variable (not a secret) DEPLOY_ENABLED ---"; echo "true"
  rm -rf "$TMP"
else
  echo "Already set up. To make a new key, delete the github-actions line in $APP/.ssh/authorized_keys and run again."
fi
echo
echo "Done. Without sample data, give Management the first sign-in:"
echo "  cd $APP/current && sudo -u raycolors env PATH=$(dirname "$NODE_BIN"):\$PATH npm run db:sign-in -- <username> \"<Full name>\""
