#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/opt/goldvision-ai"
STANDBY_DIR="/opt/goldvision-ai-b"
NODE_BIN="/opt/goldvision-node24/bin"
MAIN_HEALTH="http://127.0.0.1:3045/api/health"
STANDBY_HEALTH="http://127.0.0.1:3046/api/health"

wait_health() {
  local url="$1"
  local label="$2"
  for i in $(seq 1 30); do
    local code
    code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 2 "$url" || echo "000")
    if [ "$code" = "200" ]; then
      echo "[deploy] $label healthy (HTTP 200) after ${i}s"
      return 0
    fi
    sleep 1
  done
  echo "[deploy] ERROR: $label did not return HTTP 200 within 30s"
  return 1
}

echo "[deploy] === Starting Zero-Downtime Rolling Deploy ==="
wait_health "$STANDBY_HEALTH" "standby (:3046)" || echo "[deploy] WARNING: standby not healthy before deploy; continuing carefully"

PREV_SHA=$(sudo -n -u goldvision git -C "$APP_DIR" rev-parse HEAD)
PREV_LOCK_HASH=$(sha256sum "$APP_DIR/package-lock.json" | awk '{print $1}')
echo "[deploy] Previous commit: $PREV_SHA"

# Pull latest main cleanly
sudo -n -u goldvision git -C "$APP_DIR" fetch origin main
sudo -n -u goldvision git -C "$APP_DIR" reset --hard origin/main
NEW_SHA=$(sudo -n -u goldvision git -C "$APP_DIR" rev-parse HEAD)
NEW_LOCK_HASH=$(sha256sum "$APP_DIR/package-lock.json" | awk '{print $1}')
echo "[deploy] Target commit:   $NEW_SHA"

rollback() {
  echo "[deploy] !!! ROLLING BACK to $PREV_SHA !!!"
  sudo -n -u goldvision git -C "$APP_DIR" reset --hard "$PREV_SHA"
  sudo -n -u goldvision env PATH="$NODE_BIN:/usr/local/bin:/usr/bin:/bin" bash -c "cd $APP_DIR && npx prisma generate && npm run build"
  sudo -n systemctl restart goldvision-ai.service
  wait_health "$MAIN_HEALTH" "main rollback (:3045)" || true
  exit 1
}

# Install dependencies only if package-lock.json changed
if [ "$PREV_LOCK_HASH" != "$NEW_LOCK_HASH" ]; then
  echo "[deploy] package-lock.json changed -> running npm ci"
  sudo -n -u goldvision env PATH="$NODE_BIN:/usr/local/bin:/usr/bin:/bin" bash -c "cd $APP_DIR && npm ci" || rollback
fi

# Generate Prisma client & build Next.js production bundle
echo "[deploy] Building production bundle..."
sudo -n -u goldvision env PATH="$NODE_BIN:/usr/local/bin:/usr/bin:/bin" bash -c "cd $APP_DIR && npx prisma generate && npm run build" || rollback

# Restart main service while standby (:3046) serves traffic -> ZERO DOWNTIME
echo "[deploy] Restarting main service (goldvision-ai.service)..."
sudo -n systemctl restart goldvision-ai.service
wait_health "$MAIN_HEALTH" "main (:3045)" || rollback

# Sync standby directory from main and restart standby so both copies run identical code
if [ -d "$STANDBY_DIR" ]; then
  echo "[deploy] Syncing standby copy ($STANDBY_DIR)..."
  sudo -n -u goldvision rsync -a --delete \
    --exclude '.git' \
    --exclude '.data' \
    --exclude '.backups' \
    --exclude '.env' \
    "$APP_DIR/" "$STANDBY_DIR/"
  sudo -n systemctl restart goldvision-ai-standby.service
  wait_health "$STANDBY_HEALTH" "standby (:3046)"
fi

echo "[deploy] === Zero-Downtime Deploy Complete ($NEW_SHA) ==="
