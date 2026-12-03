#!/usr/bin/env bash
# Recover the super admin login (forgotten email or password).
#   bash ~/goldvision-redesign/deploy/admin-recover.sh
# Needs sudo, like a deploy. It shows the super admin email(s), then asks what to change.
# The new password is typed without echo and never appears in the shell history, logs or process list.
set -euo pipefail

SRC=/home/ubuntu/goldvision-redesign
APP=/opt/goldvision-ai
NODE_BIN=/opt/goldvision-node24/bin
ENV_FILE=/etc/goldvision-ai/goldvision-ai.env

# Put the helper next to the app's own node_modules (Prisma client and the Argon2 library live there).
sudo install -o goldvision -g goldvision -m 0640 "$SRC/scripts/admin-recover.mjs" "$APP/scripts/admin-recover.mjs"
# The database address is read from the service's own env file, exactly as the deploy does.
sudo bash -c "set -a; . '$ENV_FILE'; cd '$APP'; exec sudo -u goldvision env PATH=$NODE_BIN:/usr/bin:/bin HOME=/tmp DATABASE_URL=\"\$DATABASE_URL\" node scripts/admin-recover.mjs"
