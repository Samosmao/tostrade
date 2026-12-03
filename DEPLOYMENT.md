# GoldVision AI — Production Database, Security & Deployment Runbook (Phase 5)

## 1. Secure Environment Variable Requirements

GoldVision AI requires the following server-side environment variables in production. Never expose these variables with a `NEXT_PUBLIC_` prefix.

| Variable | Required | Description & Generation Command |
| :--- | :---: | :--- |
| `NODE_ENV` | Yes | Must be `production` in deployed environments. |
| `DATABASE_URL` | Yes | PostgreSQL connection string using a dedicated least-privilege role: `postgresql://goldvision_prod:<STRONG_PASSWORD>@127.0.0.1:5432/goldvision_ai?schema=public` |
| `APP_ENCRYPTION_KEY` | Yes | Master secret (minimum 32 bytes / 64 hex chars) used via HKDF-SHA256 to derive AES-256-GCM keys for `ProviderSecret` and `User.mfaSecretEncrypted`. Generate with: `openssl rand -hex 32` |
| `APP_ENCRYPTION_KEY_PREVIOUS` | Optional | Previous master encryption key populated only during a zero-downtime key rotation window (`POST /api/super-admin/security` `ROTATE_ENCRYPTION_KEYS`). Clear after rotation completes. |
| `AUTH_SECRET` | Yes | High-entropy secret (minimum 32 bytes) for HMAC token hashing and session signing. Generate with: `openssl rand -hex 32` |
| `SUPER_ADMIN_BOOTSTRAP_SECRET` | First-Run Only | One-time secret token required by `POST /api/auth/bootstrap` to provision the initial `SUPER_ADMIN` account when zero `SUPER_ADMIN` records exist. Remove after bootstrap completes. |
| `ALLOW_DEMO_FALLBACK` | Optional | `true` (default: allows explicitly badged `DEMO / SIMULATED FEED` when live API keys are unconfigured) or `false` (strict live-only mode returning `DATA UNAVAILABLE`). |
| `GROQ_MODEL` | Optional | Default Groq model identifier (default: `llama-3.3-70b-versatile`). Configurable at runtime via `/super-admin/ai-settings`. |
| `TWELVE_DATA_API_KEY` | Optional | Fallback environment key if not yet stored in the PostgreSQL AES-256-GCM Vault (`/super-admin/api-keys`). |
| `GROQ_API_KEY` | Optional | Fallback environment key if not yet stored in the PostgreSQL AES-256-GCM Vault (`/super-admin/api-keys`). |

---

## 2. Database Production Readiness (`PostgreSQL 16/17` + Prisma)

### 2.1 Dedicated PostgreSQL Role & Database Provisioning
Never use the `postgres` superuser or share database roles with `NEXSALE` or `Payment Gateway`. Execute the following SQL as `postgres` to create an isolated database and least-privilege role:

```sql
-- 1. Create a dedicated login role with strong password and no superuser/createdb privileges
CREATE ROLE goldvision_prod WITH
  LOGIN
  NOSUPERUSER
  NOCREATEDB
  NOCREATEROLE
  NOINHERIT
  NOREPLICATION
  CONNECTION LIMIT 25
  PASSWORD 'REPLACE_WITH_32_BYTE_RANDOM_PASSWORD';

-- 2. Create the dedicated GoldVision AI database owned by goldvision_prod
CREATE DATABASE goldvision_ai
  OWNER goldvision_prod
  ENCODING 'UTF8'
  LC_COLLATE 'en_US.UTF-8'
  LC_CTYPE 'en_US.UTF-8'
  TEMPLATE template0;

-- 3. Lock down public schema access and grant explicit privileges to goldvision_prod
\c goldvision_ai
REVOKE ALL ON DATABASE goldvision_ai FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE goldvision_ai TO goldvision_prod;
GRANT ALL ON SCHEMA public TO goldvision_prod;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO goldvision_prod;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO goldvision_prod;
```

### 2.2 Database Backup Procedure (`pg_dump`)
Run a compressed custom-format backup (`-Fc`) prior to every schema migration and on an automated daily schedule:

```bash
# Manual pre-migration backup
mkdir -p /var/backups/goldvision-ai
chmod 700 /var/backups/goldvision-ai

PGPASSWORD="$GOLDVISION_DB_PASSWORD" pg_dump \
  -h 127.0.0.1 -p 5432 \
  -U goldvision_prod \
  -d goldvision_ai \
  -Fc --no-acl --no-owner \
  -f "/var/backups/goldvision-ai/goldvision_ai_$(date -u +%Y%m%dT%H%M%SZ).dump"

# Verify backup archive integrity
pg_restore --list "/var/backups/goldvision-ai/goldvision_ai_$(date -u +%Y%m%d)*.dump" | head -n 25
```

**Automated Daily Cron (`/etc/cron.d/goldvision-db-backup`)**:
```cron
15 2 * * * goldvision PGPASSWORD="..." pg_dump -h 127.0.0.1 -p 5432 -U goldvision_prod -d goldvision_ai -Fc -f /var/backups/goldvision-ai/goldvision_ai_$(date +\%Y\%m\%d).dump && find /var/backups/goldvision-ai -name "*.dump" -mtime +14 -delete
```

### 2.3 Migration Deployment & One-Time Bootstrap Procedure
Prisma migrations (`prisma/migrations/20261106170605_phase4_super_admin_init/migration.sql`) have been verified against an empty PostgreSQL database. Never run `prisma migrate dev` or `prisma db push` in production.

```bash
# 1. Verify database connectivity and apply pending migrations deterministically
npx prisma migrate deploy

# 2. Generate Prisma Client if building from source
npx prisma generate

# 3. Start the production server and run the one-time Super Admin bootstrap
curl -X POST http://127.0.0.1:3045/api/auth/bootstrap \
  -H "Content-Type: application/json" \
  -H "Origin: http://127.0.0.1:3045" \
  -d '{
    "bootstrapSecret": "<SUPER_ADMIN_BOOTSTRAP_SECRET>",
    "fullName": "Institutional Super Admin",
    "email": "admin@yourdomain.com",
    "password": "<STRONG_16_CHAR_PASSWORD>"
  }'
```
*Note*: Once `POST /api/auth/bootstrap` succeeds, `SystemSetting.bootstrapCompleted` is atomically set to `true` and a `SUPER_ADMIN` record exists. All subsequent bootstrap calls permanently return `HTTP 403`. Remove `SUPER_ADMIN_BOOTSTRAP_SECRET` from `.env` after bootstrap.

### 2.4 Database Recovery Procedure (`pg_restore`)
If a migration or operational incident requires restoring from a backup snapshot:

```bash
# 1. Stop the GoldVision AI application service to close active connections
sudo systemctl stop goldvision-ai.service

# 2. Restore cleanly into the goldvision_ai database
PGPASSWORD="$GOLDVISION_DB_PASSWORD" pg_restore \
  -h 127.0.0.1 -p 5432 \
  -U goldvision_prod \
  -d goldvision_ai \
  --clean --if-exists --no-owner --no-acl --single-transaction \
  "/var/backups/goldvision-ai/goldvision_ai_<TIMESTAMP>.dump"

# 3. Verify migration table and restart service
npx prisma migrate status
sudo systemctl start goldvision-ai.service
curl -fsS http://127.0.0.1:3045/api/health
```

### 2.5 Master Encryption Key Rotation Procedure (`APP_ENCRYPTION_KEY`)
To rotate `APP_ENCRYPTION_KEY` without losing access to encrypted API keys (`ProviderSecret`) or TOTP secrets (`User.mfaSecretEncrypted`):
1. Set `APP_ENCRYPTION_KEY_PREVIOUS` to the current `APP_ENCRYPTION_KEY`.
2. Set `APP_ENCRYPTION_KEY` to a newly generated 64-character hex secret (`openssl rand -hex 32`) and reload the app.
3. Sign in as `SUPER_ADMIN`, navigate to `/super-admin/security`, and trigger **Rotate Vault Encryption Keys** (`POST /api/super-admin/security` with `{"action": "ROTATE_ENCRYPTION_KEYS"}`).
4. The server atomically decrypts all `ProviderSecret` and `User.mfaSecretEncrypted` ciphertexts using `(NEW, PREVIOUS)`, re-encrypts them with fresh IVs under `NEW`, verifies decryption using `NEW` alone inside a single database transaction, and writes an `ENCRYPTION_KEYS_ROTATED` audit log.
5. Remove `APP_ENCRYPTION_KEY_PREVIOUS` from the environment.

---

## 3. Infrastructure Comparison: Render vs. JUK VPS (`213.35.105.85`)

| Criterion | Option A: Render Managed Web + PostgreSQL | Option B: JUK Ubuntu VPS (`213.35.105.85`) |
| :--- | :--- | :--- |
| **Live Infrastructure Evidence** | Blueprint `render.yaml` verified locally | Read-only SSH preflight completed: `2 vCPU` (Neoverse-N1), `11 GiB RAM` (`8.2 GiB` available), `70 GB` free disk (`52%` used), load `0.08` |
| **Database Hosting** | Render Managed PostgreSQL ($7/mo after 90-day free trial) or external Neon/Supabase | Existing `PostgreSQL 16.15` (`16/main`) online on `127.0.0.1:5432` — zero network hop latency, supports isolated `goldvision_ai` DB & `goldvision_prod` role |
| **Workload Isolation & Blast Radius** | 100% isolated container; zero shared state with `NEXSALE` or `payment-gateway` | Shares kernel with `NEXSALE` services and `payment-gateway` (port `3000`); isolated via dedicated Linux user (`goldvision`), systemd `MemoryMax=512M` / `CPUQuota=60%`, and free loopback port `127.0.0.1:3045` |
| **Security Posture** | Managed TLS, automated DDoS mitigation, secret env injection | Loopback-only PostgreSQL (`127.0.0.1:5432`), systemd sandboxing (`ProtectSystem=strict`, `NoNewPrivileges=true`), dedicated Nginx vhost with TLS |
| **Operating Cost** | ~$14/month (Render Starter Web $7/mo + Managed Postgres $7/mo) for 24/7 no-sleep | **$0 incremental monthly cost** (uses existing `8.2 GiB` available RAM and `70 GB` free disk on `juk-vps`) |
| **Reliability & Cold Starts** | Render Free sleeps after 15m; Render Starter has 0ms cold start | 66+ days continuous uptime observed; 0ms cold start and sub-millisecond local PostgreSQL queries |
