#!/usr/bin/env bash
# ==============================================================================
# GOLDVISION AI — ISOLATED ROLLBACK SCRIPT (tostrade.annoymous.com)
# Removes ONLY GoldVision AI's own Nginx virtual host (and optionally stops
# goldvision-ai.service) without touching any existing NEXSALE, Payment Gateway,
# database, or PM2 services on juk-vps.
# ==============================================================================
set -euo pipefail

echo "[Rollback 1/3] Removing GoldVision AI Nginx virtual host (tostrade.annoymous.com) if enabled..."
if [ -L /etc/nginx/sites-enabled/goldvision-ai.conf ] || [ -f /etc/nginx/sites-enabled/goldvision-ai.conf ]; then
  sudo rm -f /etc/nginx/sites-enabled/goldvision-ai.conf
  sudo rm -f /etc/nginx/sites-available/goldvision-ai.conf
  sudo nginx -t
  sudo systemctl reload nginx
  echo "  -> Removed goldvision-ai.conf and reloaded Nginx cleanly."
else
  echo "  -> No goldvision-ai.conf symlink present in /etc/nginx/sites-enabled/."
fi

if [ "${1:-}" = "--stop-service" ]; then
  echo "[Rollback 2/3] Stopping isolated goldvision-ai.service..."
  if systemctl list-unit-files | grep -q "^goldvision-ai.service"; then
    sudo systemctl stop goldvision-ai.service || true
    sudo systemctl disable goldvision-ai.service || true
  fi
else
  echo "[Rollback 2/3] Keeping internal goldvision-ai.service running on 127.0.0.1:3045 (pass --stop-service to stop)."
fi

echo "[Rollback 3/3] Verifying existing NEXSALE, Payment Gateway, and Nginx services remain healthy..."
for svc in nginx.service micronexsale.service micronexsale-staging.service nexsale-old.service postgresql@16-main.service mongod.service redis-server.service; do
  printf "  %-30s : %s\n" "$svc" "$(systemctl is-active "$svc")"
done

echo "[Rollback] Complete."
