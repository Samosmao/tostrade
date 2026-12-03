#!/usr/bin/env bash
# ==============================================================================
# GOLDVISION AI — MANDATORY READ-ONLY VPS PREFLIGHT SCRIPT (SECTION 22)
# Strictly read-only inspection of juk-vps before any deployment action.
# ==============================================================================
set -euo pipefail

echo "=== 1. OS & Kernel ==="
lsb_release -a 2>/dev/null || cat /etc/os-release
uname -a

echo "=== 2. CPU, Memory & Swap ==="
nproc
free -h
uptime

echo "=== 3. Disk Availability ==="
df -h / /opt /var

echo "=== 4. Node.js & npm Versions ==="
node -v || echo "Node not in default PATH"
npm -v || echo "npm not in default PATH"

echo "=== 5. Listening TCP Ports ==="
ss -tulpn || netstat -tulpn

echo "=== 6. Active Nginx Virtual Hosts ==="
ls -la /etc/nginx/sites-enabled/ 2>/dev/null || true

echo "=== 7. Running Systemd & PM2 Services ==="
systemctl list-units --type=service --state=running --no-pager | head -n 45
pm2 list 2>/dev/null || true

echo "=== 8. Existing /opt Directories ==="
ls -la /opt
