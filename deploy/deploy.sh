#!/usr/bin/env bash
# Puts the newest origin/main live on the server. Runs as the raycolors user:
#   GitHub Actions starts it over SSH after the tests pass (the key can run nothing else).
#   By hand on the server:  sudo -u raycolors bash /opt/raycolors/deploy.sh
#   Database copy only:     sudo -u raycolors bash /opt/raycolors/deploy.sh backup
#   From cron, without GitHub Actions: deploy.sh auto  (quiet unless there is new code; a version
#   that failed is not tried again)
# The new version is built beside the running one, so a failed build changes nothing.
# If it does not answer after the restart, the version before it is put back.
set -Eeuo pipefail

APP=${APP:-/opt/raycolors}
PG_DUMP=${PG_DUMP:-/usr/lib/postgresql/18/bin/pg_dump}
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
# A server whose own Node is older has Node 24 here (see setup-vps.sh).
NODE_HOME=${NODE_HOME:-/opt/node24}
[[ -x $NODE_HOME/bin/node ]] && export PATH="$NODE_HOME/bin:$PATH"

setting() { sed -n "s/^$1=//p" "$APP/.env" | head -1; }

backup() {
  mkdir -p "$APP/backups"
  local file="$APP/backups/raycolors-$(date +%F-%H%M%S).dump"
  "$PG_DUMP" -Fc -d "$(setting DATABASE_URL_OWNER)" -f "$file"
  find "$APP/backups" -name 'raycolors-*.dump' -mtime +14 -delete
  echo "Database copied to $file"
}

restart() { sudo /usr/bin/systemctl restart raycolors; }

healthy() {
  local port; port=$(setting PORT)
  for _ in $(seq 1 60); do
    curl -fsS -o /dev/null --max-time 5 "http://127.0.0.1:${port:-3000}/api/health" 2>/dev/null && return 0
    sleep 2
  done
  return 1
}

switch_to() { ln -sfn "$1" "$APP/current.new" && mv -Tf "$APP/current.new" "$APP/current"; }

main() {
  if [[ ${1:-} == backup ]]; then backup; return; fi

  exec 9>"$APP/.deploy.lock"
  if [[ ${1:-} == auto ]]; then
    flock -n 9 || return 0
  else
    flock -w 900 9 || { echo "Another deploy is still running"; return 1; }
  fi

  git -C "$APP/repo" fetch --quiet --prune origin main
  local sha release previous
  sha=$(git -C "$APP/repo" rev-parse --short=12 origin/main)
  release="$APP/releases/$sha"
  previous=""
  if [[ -L $APP/current ]]; then previous=$(readlink -f "$APP/current"); fi
  if [[ ${1:-} == auto ]] && { [[ "$previous" == "$release" ]] || [[ $sha == "$(cat "$APP/.failed" 2>/dev/null)" ]]; }; then return 0; fi
  if [[ "$previous" == "$release" ]]; then echo "$sha is already live"; return 0; fi

  echo "Building $sha"
  rm -rf "$release"
  mkdir -p "$release"
  git -C "$APP/repo" archive origin/main | tar -x -C "$release"
  ln -s "$APP/.env" "$release/.env"
  if ! (cd "$release" && corepack pnpm install --frozen-lockfile && npm run build); then
    rm -rf "$release"
    echo "$sha" > "$APP/.failed"
    echo "Build failed. The running version is unchanged."
    return 1
  fi
  # Nothing to copy on the very first deploy: the database is still empty.
  if [[ -n "$previous" ]]; then backup; fi

  switch_to "$release"
  restart
  if ! healthy; then
    echo "$sha" > "$APP/.failed"
    echo "$sha did not answer. See on the server: journalctl -u raycolors -n 80"
    if [[ -n "$previous" ]]; then
      switch_to "$previous"
      restart
      healthy && echo "Put back the version before it"
      rm -rf "$release"
    fi
    return 1
  fi

  # The newest three versions are kept.
  rm -f "$APP/.failed"
  ls -1dt "$APP"/releases/*/ | tail -n +4 | xargs -r rm -rf
  install -m 755 "$release/deploy/deploy.sh" "$APP/deploy.sh"
  echo "$sha is live"
}

main "$@"; exit
