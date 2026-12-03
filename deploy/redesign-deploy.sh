#!/usr/bin/env bash
# Zero-downtime deploy of ~/goldvision-redesign.
#
# Two copies of the app run behind nginx:
#   main    /opt/goldvision-ai    port 3045  goldvision-ai.service          (serves traffic, runs the scanner)
#   standby /opt/goldvision-ai-b  port 3046  goldvision-ai-standby.service  (nginx "backup": used only while main is down)
# Deploy order: build standby -> restart standby -> stop main (nginx fails over) -> build main -> start main.
# Nothing is ever built underneath the copy that is serving, so visitors never see a 502.
#
# Run as ubuntu:  bash ~/goldvision-redesign/deploy/redesign-deploy.sh
# The first run also creates the standby service and switches nginx to the two-server upstream.
set -euo pipefail

SRC=/home/ubuntu/goldvision-redesign
MAIN=/opt/goldvision-ai
STANDBY=/opt/goldvision-ai-b
BK=/var/backups/goldvision-ai
NODE_BIN=/opt/goldvision-node24/bin
ENV_FILE=/etc/goldvision-ai/goldvision-ai.env
NGX=$(readlink -f /etc/nginx/sites-enabled/goldvision-ai.conf)
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
AS_GV=(sudo -u goldvision env "PATH=$NODE_BIN:/usr/bin:/bin" HOME=/tmp NEXT_TELEMETRY_DISABLED=1)

wait_health() { # port
  for _ in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:$1/api/health" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "Port $1 did not become healthy in 60s. Stopping here; the other copy keeps serving."; return 1
}

sync_source() { # dir
  sudo mkdir -p "$1"
  sudo rsync -a --delete \
    --exclude node_modules --exclude .next --exclude .git \
    --exclude '.env*' --exclude '*.env' --exclude 'deploy/vps/' \
    "$SRC/" "$1/"
  # The standby needs the same build-time env file as main.
  if [ "$1" != "$MAIN" ]; then sudo bash -c "cp -a $MAIN/.env* '$1'/ 2>/dev/null || true"; fi
  sudo chown -R goldvision:goldvision "$1"
  sudo chmod -R go-w "$1"
}

build_in() { # dir
  ( cd "$1" && "${AS_GV[@]}" npm ci --no-audit --no-fund && "${AS_GV[@]}" npx prisma generate && "${AS_GV[@]}" npm run build )
}

echo "==> 1/7 backups ($STAMP)"
sudo mkdir -p "$BK" && sudo chmod 700 "$BK"
# Prisma URLs carry ?schema=public, which pg_dump rejects; strip the query string.
sudo bash -c "set -a; . $ENV_FILE; pg_dump \"\${DATABASE_URL%%\\?*}\" -Fc --no-owner --no-acl -f '$BK/db-$STAMP.dump'"
sudo test -s "$BK/db-$STAMP.dump" || { echo 'DB backup is empty, stopping.'; exit 1; }
sudo tar czf "$BK/app-$STAMP.tgz" -C /opt --exclude=goldvision-ai/node_modules --exclude=goldvision-ai/.next goldvision-ai
echo "    db:  $BK/db-$STAMP.dump"
echo "    app: $BK/app-$STAMP.tgz"

echo "==> 2/7 build the standby copy (main keeps serving)"
sync_source "$STANDBY"
( cd "$STANDBY" && "${AS_GV[@]}" npm ci --no-audit --no-fund && "${AS_GV[@]}" npx prisma generate )
# Migrations are additive, so the old code on main keeps working against the migrated database.
sudo bash -c "set -a; . $ENV_FILE; cd '$STANDBY'; sudo -u goldvision env PATH=$NODE_BIN:/usr/bin:/bin HOME=/tmp DATABASE_URL=\"\$DATABASE_URL\" npx prisma migrate deploy"
( cd "$STANDBY" && "${AS_GV[@]}" npm run build )

echo "==> 3/7 services"
if [ ! -f /etc/systemd/system/goldvision-ai-standby.service ]; then
  echo "    first run: creating goldvision-ai-standby.service"
  sudo tee /etc/systemd/system/goldvision-ai-standby.service >/dev/null <<'UNIT'
[Unit]
Description=GoldVision AI standby copy (serves only while the main copy restarts)
After=network.target postgresql.service

[Service]
Type=simple
User=goldvision
Group=goldvision
WorkingDirectory=/opt/goldvision-ai-b
EnvironmentFile=/etc/goldvision-ai/goldvision-ai.env
Environment=NODE_ENV=production
Environment=HOSTNAME=127.0.0.1
Environment=PORT=3046
# The scanner here runs only when the main copy does not answer its health check.
Environment=GV_SCANNER_STANDBY_OF=http://127.0.0.1:3045
ExecStart=/opt/goldvision-node24/bin/node /opt/goldvision-ai-b/node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3046
Restart=on-failure
RestartSec=5
TimeoutStopSec=10
MemoryMax=512M
CPUQuota=60%
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=/opt/goldvision-ai-b/.next /var/backups/goldvision-ai
StandardOutput=journal
StandardError=journal
SyslogIdentifier=goldvision-ai-standby

[Install]
WantedBy=multi-user.target
UNIT
fi
# The server keeps streaming connections open and ignores SIGTERM for 90s; ten seconds is plenty.
sudo mkdir -p /etc/systemd/system/goldvision-ai.service.d
printf '[Service]\nTimeoutStopSec=10\n' | sudo tee /etc/systemd/system/goldvision-ai.service.d/95-stop-timeout.conf >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable goldvision-ai-standby >/dev/null 2>&1 || true

echo "==> 4/7 restart standby on the new version"
sudo systemctl restart goldvision-ai-standby
wait_health 3046

if ! sudo grep -q 'goldvision_app' "$NGX"; then
  echo "    first run: nginx now uses main (3045) with standby (3046) as backup"
  sudo cp -a "$NGX" "$BK/nginx-goldvision-$STAMP.conf"
  sudo sed -i '1i upstream goldvision_app {\n    server 127.0.0.1:3045 max_fails=1 fail_timeout=5s;\n    server 127.0.0.1:3046 backup;\n}\n' "$NGX"
  sudo sed -i 's#proxy_pass http://127.0.0.1:3045;#proxy_pass http://goldvision_app;\n        proxy_next_upstream error timeout http_502 http_503;#' "$NGX"
  if sudo nginx -t; then
    sudo systemctl reload nginx
  else
    echo "    nginx rejected the change; restoring the previous file. Deploy continues the old way for this run."
    sudo cp -a "$BK/nginx-goldvision-$STAMP.conf" "$NGX"
    sudo nginx -t
  fi
fi

echo "==> 5/7 stop main (nginx sends visitors to the standby)"
sudo systemctl stop goldvision-ai

echo "==> 6/7 build main, then start it"
sync_source "$MAIN"
build_in "$MAIN"
sudo systemctl start goldvision-ai
wait_health 3045

echo "==> 7/7 checks"
curl -fsS -o /dev/null -w "main    health %{http_code}\n" http://127.0.0.1:3045/api/health
curl -fsS -o /dev/null -w "standby health %{http_code}\n" http://127.0.0.1:3046/api/health
curl -s -o /dev/null -w "public  login  %{http_code}\n" https://tostrade.annoymous.com/login
echo "Done with no downtime."
echo "Rollback: sudo systemctl stop goldvision-ai && sudo tar xzf $BK/app-$STAMP.tgz -C /opt && (cd $MAIN && sudo -u goldvision env PATH=$NODE_BIN:/usr/bin:/bin HOME=/tmp npm ci && sudo -u goldvision env PATH=$NODE_BIN:/usr/bin:/bin HOME=/tmp npm run build) && sudo systemctl start goldvision-ai"
