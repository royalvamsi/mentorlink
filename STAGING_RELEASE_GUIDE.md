# MentorLink — Staging Release Guide

**Target Branch:** `phase-2/hardening` (Release Candidate `fdcadcd`)  
**Scope:** Frozen at Phase 5.1 Release Candidate (`148/148` automated unit+integration tests + 4-role cookie-only Chrome E2E + sustained load benchmarks).  
**Important Rule:** Do **not** execute migrations or smoke tests against any existing production MongoDB Atlas database. Provision a dedicated isolated **Staging** environment first.

---

## 1. Pre-Push Release Candidate Verification Summary

Verified against the local `phase-2/hardening` repository state:
- **Working Tree & Secrets Safety:** Clean working tree on `phase-2/hardening`; `git ls-files` confirms zero `.env` files, `uploads/` binaries, database dumps, or private keys are tracked.
- **Lockfiles Synchronized:** `backend/package-lock.json` (`326` packages via `npm ci`, `0` audit vulnerabilities) and `frontend/package-lock.json` (`150` packages via `npm ci`, `0` audit vulnerabilities) match `package.json`.
- **Diff vs `main`:** `187` files changed (`+22,065 / -3,625`) implementing Phases 1–5.1 hardening across auth cookies/CSRF, ACID booking/mentorship transactions, Socket.IO reliability, S3/SMTP real adapters, blocking/privacy/deletion holds, migrations, CI, and UI/UX completeness.
- **Code-vs-Docs Verification:** Confirmed CLI flags (`--confirm-smoke`, `--confirm-db=<dbName>`), frontend env variable (`VITE_API_URL` only — used by both REST & Socket.IO), Render blueprint (`render.yaml`), and `COOKIE_ONLY_AUTH=true` startup enforcement align with source code.

---

## 2. Git & Remote GitHub Actions CI Preparation

Do **not** push or merge into `main` until you approve staging rollout. When ready to push `phase-2/hardening` to remote `origin` and trigger [ci.yml](file:///d:/Projects/MentorLink/.github/workflows/ci.yml):

```bash
# 1. Confirm branch and unpushed commits
git status
git log -n 6 --oneline

# 2. Push feature/hardening branch (triggers CI push workflow on 'phase-2/hardening')
git push -u origin phase-2/hardening
```

### What `.github/workflows/ci.yml` Executes Remotely
1. **`backend` Job (Node 22 + MongoDB 8.0 Community Server):** `npm ci`, `npx tsc --noEmit`, `npm run lint` (`eslint src`), `npm test` (`82` unit + `46` isolated replica-set integration/security/migration tests), `npm run build`, and `npm audit --omit=dev --audit-level=high`.
2. **`frontend` Job (Node 22):** `npm ci`, `npx tsc -b --noEmit`, `npm run lint` (`oxlint`), `npm test` (`20` Vitest tests), `npm run build` (`vite build`), and `npm audit --omit=dev --audit-level=high`.
3. **`browser-e2e` Job (`needs: [backend, frontend]`, Node 22 + MongoDB 8.0 + Chromium):** Builds both workspaces cleanly (`npm ci && npm run build`) and runs `npm run test:e2e:browser` (`e2e_browser_4role.ts`) in strict `COOKIE_ONLY_AUTH=true` mode across `JUNIOR`, `SENIOR`, `ALUMNI`, and `ADMIN`.

---

## 3. Staging Infrastructure Setup (Mandatory vs Optional)

| Service | Necessity | Recommended Staging Setup | Tier & Limitations (No Paid Assumption) |
| :--- | :--- | :--- | :--- |
| **MongoDB Atlas (Staging Cluster)** | **Mandatory** | Dedicated project/cluster named e.g. `mentorlink-staging`, database `mentorlink_staging`. Network Access configured + least-privilege DB user (`readWrite` on `mentorlink_staging`). | **M0 Free Tier** provides a 3-node Replica Set supporting ACID transactions cleanly for staging. *Limitation:* M0 has **no Continuous Cloud Backup / PITR** and lower connection limits (upgrading to M10+ is required before public production backups). |
| **Render Web Service (Backend API & Socket.IO)** | **Mandatory** | Create Web Service from [render.yaml](file:///d:/Projects/MentorLink/render.yaml), `rootDir: backend`, `buildCommand: npm ci && npm run build`, `startCommand: npm start`, `healthCheckPath: /api/health/ready`, `NODE_VERSION=22`. Single instance (`1` replica only). | **Free Tier (`$0`)** spins down after 15 minutes idle -> disconnects Socket.IO clients, pauses the 30s notification outbox poller, and loses in-memory caches on sleep. Use **Starter Plan (`$7/mo`)** for always-on staging WebSockets & outbox continuity (or accept cold starts during intermittent free-tier tests). |
| **Vercel (Frontend SPA)** | **Mandatory** | Import repo, set Root Directory to `frontend`, Build Command `npm run build`, Output Directory `dist`. Uses [vercel.json](file:///d:/Projects/MentorLink/frontend/vercel.json) SPA rewrites & security headers. | **Hobby Free Tier** works fully for SPA hosting & TLS. |
| **Cloudflare R2 (Private Object Storage)** | **Mandatory** | Create private bucket `mentorlink-staging-files` (Block Public Access ON, **no** public `.r2.dev` subdomain). Generate R2 S3 API token with `Object Read & Write` scoped to this bucket. Enable Bucket Versioning in R2 settings. | **Free Tier (10 GB/mo)** with zero egress fees works cleanly. Bucket CORS policy should allow `GET`/`HEAD` only from `CLIENT_ORIGIN` if using signed URLs (`STORAGE_REDIRECT_SIGNED_URLS=true`). |
| **Resend (Transactional Email)** | **Mandatory** | Create API key (`RESEND_API_KEY`) or institutional SMTP (`SMTP_*`). Verify sender domain via DNS (`SPF`, `DKIM`, `DMARC`) or use Resend onboarding/test mode for operator inbox testing. | **Free Tier (100 emails/day, 3,000/mo)**. *Limitation:* Without a verified custom sending domain in Resend, deliveries are restricted solely to your own Resend account email address (other student test addresses fail cleanly). |
| **Custom Domain & DNS** | **Strongly Recommended (Mandatory for Cross-Browser Cookies)** | Attach shared parent apex domain subdomains: e.g. `staging.yourdomain.edu` -> Vercel `CNAME`, and `staging-api.yourdomain.edu` -> Render `CNAME`. Wait for Let's Encrypt TLS provisioning on both. | **Critical Limitation:** Because Phase 5.1 uses `COOKIE_ONLY_AUTH=true` with zero `localStorage` fallback, browsers (especially Safari ITP / Privacy browsers) often block third-party `SameSite=None` cookies between `*.vercel.app` and `*.onrender.com`. Use custom subdomains (`COOKIE_DOMAIN=.yourdomain.edu`, `COOKIE_SAME_SITE=lax`) to validate real production cookie behavior! |
| **External Uptime Monitor** | **Optional (Recommended)** | BetterStack / UptimeRobot HTTP GET monitor polling `https://<staging-api>/api/health/ready` every 1–5 min expecting HTTP `200`. | Free tier sufficient for staging. Note: Do **not** point Render health checks or uptime monitors at `/api/health` alone—use `/api/health/ready` to monitor active DB connectivity. |

### DNS & HTTPS / Secure WebSocket Notes
1. Configure DNS `CNAME` records:
   - `staging` -> `cname.vercel-dns.com`
   - `staging-api` -> `<your-render-service>.onrender.com`
2. Ensure **HTTPS Everywhere**: Vercel and Render terminate TLS automatically and upgrade `wss://` WebSocket frames over port `443` when proxy hops are trusted (`TRUST_PROXY=1`).

---

## 4. Staging Environment Variable Templates

Never commit these values. Configure them exclusively in Render / Vercel dashboards and temporary local operator `.env` when running Atlas staging migrations.

### Backend Staging Template (`Render -> Environment`)
```env
NODE_ENV=production
NODE_VERSION=22
PORT=5000

# Reverse proxy trust & API docs (keep false in staging/prod)
TRUST_PROXY=1
ENABLE_API_DOCS=false

# Database (Atlas Staging Replica Set URI — NEVER production DB!)
MONGO_URI=mongodb+srv://<STAGING_DB_USER>:<STAGING_DB_PASSWORD>@<STAGING_CLUSTER>.mongodb.net/mentorlink_staging?retryWrites=true&w=majority

# Auth Secrets & Strict Cookie-Only Mode
JWT_SECRET=<GENERATE_64_CHAR_RANDOM_SECRET_UNIQUE_TO_STAGING>
JWT_EXPIRES_IN=7d
COOKIE_ONLY_AUTH=true
# Option A (Recommended with custom apex domain): lax + .yourdomain.edu
COOKIE_SAME_SITE=lax
COOKIE_DOMAIN=.yourdomain.edu
# Option B (Fallback ONLY if temporarily testing *.vercel.app -> *.onrender.com without custom domain):
# COOKIE_SAME_SITE=none
# COOKIE_DOMAIN=

# Exact allowed HTTPS origins (wildcard * fails production startup)
CLIENT_ORIGIN=https://staging.yourdomain.edu

# Async Native Bcrypt concurrency pool tuning
UV_THREADPOOL_SIZE=8

# Transactional Email (Resend OR SMTP — required when NODE_ENV=production)
EMAIL_FROM=MentorLink Staging <noreply@yourdomain.edu>
RESEND_API_KEY=<STAGING_RESEND_API_KEY>
# SMTP_HOST=
# SMTP_PORT=587
# SMTP_SECURE=false
# SMTP_USER=
# SMTP_PASS=

# Private S3-Compatible Storage (Cloudflare R2 Staging Bucket — required when NODE_ENV=production)
STORAGE_BUCKET=mentorlink-staging-files
STORAGE_REGION=auto
STORAGE_ENDPOINT=https://<CLOUDFLARE_ACCOUNT_ID>.r2.cloudflarestorage.com
STORAGE_FORCE_PATH_STYLE=false
AWS_ACCESS_KEY_ID=<STAGING_R2_ACCESS_KEY_ID>
AWS_SECRET_ACCESS_KEY=<STAGING_R2_SECRET_ACCESS_KEY>
STORAGE_REDIRECT_SIGNED_URLS=false

# Malware Scanning & Unscanned Upload Guard (MUST stay false until AV scanner verified)
MALWARE_SCANNER_VERIFIED=false
ALLOW_UNSCANNED_PUBLIC_UPLOADS=false
```

### Frontend Staging Template (`Vercel -> Environment Variables`)
```env
# Public HTTPS origin of Render staging backend (used for both REST & Socket.IO; no trailing slash)
VITE_API_URL=https://staging-api.yourdomain.edu
```

### Security & Startup Validation Verification Summary
- **`loadEnv()` (`backend/src/config/env.ts`):** Rejects startup in `NODE_ENV=production` if `JWT_SECRET` is `< 32` chars or matches placeholders, if `CLIENT_ORIGIN` contains `*` or invalid URLs, or if `COOKIE_ONLY_AUTH=false` is configured.
- **`validateProductionIntegrations()` (`backend/src/server.ts`):** Refuses startup if neither email (`RESEND_API_KEY`/`SMTP_HOST`) nor private object storage (`STORAGE_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`) is configured.
- **`connectDB()` (`backend/src/config/db.ts`):** Disables Mongoose `autoIndex` in production and refuses startup unless MongoDB supports multi-document ACID transactions (Replica Set / sharded cluster).
- **CSRF & Socket Cookie Scope:** Double-submit cookie `ml_csrf` (`httpOnly: false`, same `domain`/`sameSite`/`secure` as `HttpOnly ml_session`) enables Axios `X-CSRF-Token` validation against Origin/Referer while keeping JWTs unreachable from `document.cookie` and `localStorage`.

---

## 5. Staging Database Preparation & Execution Order

Run all staging database scripts from `backend/` using `--env-file=.env.staging`. Never copy staging credentials into `backend/.env` and never pass secrets on CLI command lines (`--password=` is explicitly rejected by `bootstrapAdmin.ts`).

### PowerShell (Windows Operator Terminal)

```powershell
cd backend

# 1. Read-only dry runs & index audit (autoIndex: false, autoCreate: false — 0 collections/writes)
npm run check:indexes -- --env-file=.env.staging
npm run init:indexes -- --env-file=.env.staging
npx tsx src/scripts/migrations/001_backfill_user_status_and_token_version.ts --env-file=.env.staging
npx tsx src/scripts/migrations/002_booking_partial_unique_index.ts --env-file=.env.staging
npx tsx src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts --env-file=.env.staging

# 2. Take a baseline pre-migration backup (Atlas Snapshot on M10+ or credential-safe mongodump via --config on M0)
# Write `uri: "<MONGO_URI_FROM_ENV_STAGING>"` to a user-ACL-restricted temp YAML, run:
# mongodump --config=<restrictedTempConfig.yaml> --db=mentorlink_staging --archive=.\staging-pre-migration.archive.gz --gzip
# Delete the temp YAML immediately after `mongodump`. Store archives outside Git with restricted ACLs/encryption (post-bootstrap dumps contain ADMIN bcrypt hashes).
# Restore into an EMPTY target DB using namespace mapping WITHOUT appending a DB name to the URI (avoid silent 0-doc restores):
# mongorestore --config=<restrictedTargetConfig.yaml> --archive=.\staging-pre-migration.archive.gz --gzip --nsInclude="mentorlink_staging.*" --nsFrom="mentorlink_staging.*" --nsTo="mentorlink_restore_verify.*"

# 3. Initialize all 19 core collections & 79 declared schema indexes additively on fresh staging DB
npm run init:indexes -- --env-file=.env.staging --apply --confirm-db=mentorlink_staging

# 4. Apply migrations sequentially with explicit database name confirmation
npx tsx src/scripts/migrations/001_backfill_user_status_and_token_version.ts --env-file=.env.staging --apply --confirm-db=mentorlink_staging
npx tsx src/scripts/migrations/002_booking_partial_unique_index.ts --env-file=.env.staging --apply --confirm-db=mentorlink_staging
npx tsx src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts --env-file=.env.staging --apply --confirm-db=mentorlink_staging

# 5. Re-verify all 19 models and 79 declared indexes (must exit 0)
npm run check:indexes -- --env-file=.env.staging

# 6. Securely bootstrap the initial Staging ADMIN account (hidden prompt — never pass --password on CLI)
npm run bootstrap:admin -- --env-file=.env.staging --confirm-db=mentorlink_staging --name="Staging Admin" --email="admin-staging@yourdomain.edu"
```

> **Non-interactive / CI stdin option:** You can also pass the password safely via `$env:BOOTSTRAP_ADMIN_PASSWORD` (populated in PowerShell via `[Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host -AsSecureString "Admin Password")))` and cleared right after with `Remove-Item Env:BOOTSTRAP_ADMIN_PASSWORD`) or pipe via `--password-stdin`.

---

## 6. Controlled External Integration & Smoke Verification

### Step A: Automated CLI Smoke Check (`smokeProviders.ts`)
Run `smokeProviders.ts` from a configured Staging shell (where `NODE_ENV=production` plus SMTP/Resend and R2 storage environment variables are active). Confirmed exact command & flag from [smokeProviders.ts](file:///d:/Projects/MentorLink/backend/src/scripts/smokeProviders.ts):
```bash
cd backend
npm run smoke:providers -- --confirm-smoke --email-to=<your-operator-email>
```
**What it verifies:**
1. Connects to `MONGO_URI` (`autoIndex: false`) and executes MongoDB `{ ping: 1 }`.
2. Sends one controlled real email via active production adapter (`resend` or `smtp`) to `--email-to` and prints `messageId`.
3. Reports active storage adapter name (`s3` expected). *Note: `smokeProviders.ts` does NOT upload or download objects against R2 directly—test S3/R2 object upload/download via Step B below.*

### Step B: Manual Functional Staging Verification Matrix
Run using two real test accounts (`staging-junior@...`, `staging-mentor@...`) + `Staging Admin` in two isolated browser windows (e.g., normal + Incognito):
1. **Cookie-Only Auth & CSRF Guard:** Log in -> open DevTools **Application -> Cookies** -> verify `ml_session` has `HttpOnly`, `Secure`, `SameSite` flags and **Local Storage** has **zero** `ml_token`. Test CSRF via `curl` sending `POST /api/auth/deletion-request` with cookie only and no `X-CSRF-Token` -> expect `403 CSRF_VALIDATION_FAILED`.
2. **Real Password Reset Email:** Submit `/forgot-password` for test account -> verify real reset email arrives via Resend/SMTP (check spam score/SPF/DKIM) -> open link -> reset password (`>= 8` chars) -> verify old browser session immediately invalidates (`401`).
3. **Private Object Storage & Scan-Gate Block (`MALWARE_SCANNER_VERIFIED=false`):**
   - Attempt upload to Public Library (`/files`) -> expect **`403`** blocking unscanned public library writes.
   - Establish mentorship -> upload valid `.txt`/`.pdf` inside `/chat` -> verify object key appears inside Cloudflare R2 private bucket dashboard (`0` public URLs).
   - Attempt download while `scanStatus === 'PENDING_SCAN'` -> expect **`403`** (`"File cannot be downloaded until security scanning verifies it as clean"`) — confirming unscanned files remain blocked until an AV scanner marks them `CLEAN`.
4. **Secure WebSocket (`wss://`) & Reconnect Catchup:** Open `/chat` -> verify DevTools Network `WS` frame `101 Switching Protocols` over `wss://` with cookie -> exchange real-time messages -> briefly toggle browser Offline -> Online -> send missed message from peer -> verify auto-reconnect (`SocketContext`) recovers rooms and syncs missed message.
5. **Session Revocation & Deletion Retention Hold:** Suspend test user or click `Approve Retention Hold` inside Admin `Deletion Requests` -> verify suspended browser evicts to `/login` cleanly and `AuditLog` records `DELETION_REQUEST_APPROVED` without deleting historical DB records.
6. **Backup & Restore Drill (Atlas -> Isolated Replica Set):** Export encrypted staging/test snapshot via `--config` (`mongodump ... --archive=*.archive.gz --gzip`) outside Git, compute archive SHA-256 + sanitized manifest, restore into an **empty** isolated replica-set DB using `--nsInclude`/`--nsFrom`/`--nsTo` (without `/<db>` in URI), verify BSON checksums + `npm run check:indexes`, and note that restoring Atlas `8.0.x` onto local `8.3.x` emits a cross-version warning (verify `8.0.x` parity or Atlas M10+ native restore before public launch).

---

## 7. Deployment Sequence & Rollback Procedures

### Recommended Rollout Order
1. Provision MongoDB Atlas (`mentorlink_staging`), Cloudflare R2 staging bucket, Resend domain/API key, and DNS records.
2. Run `init:indexes --apply --confirm-db=mentorlink_staging` + Migrations `001`–`003` + `check:indexes` (19 models / 79 indexes) + `bootstrap:admin` using `--env-file=.env.staging`.
3. Deploy **Backend** on Render -> confirm Render build & `/api/health/ready` returns HTTP `200` with `"database": "connected"`.
4. Deploy **Frontend** on Vercel pointing `VITE_API_URL` to Staging API URL.
5. Execute `smoke:providers -- --confirm-smoke --email-to=...` and Section 6 verification checks.

### Rollback Procedures
- **Backend / Frontend App Rollback:** In Render / Vercel dashboard, click **Rollback / Redeploy** on the previous verified deployment commit. `server.ts` handles `SIGTERM` gracefully (clears outbox timer, drains HTTP/Socket connections up to 10s, closes Mongoose).
- **Database Migration Rollback:**
  - `init:indexes` & Migrations `001` / `003` named indexes can be dropped cleanly (`dropIndex`) if needed; `participantKey` backfills are backward-compatible.
  - **Migration `002` Critical Constraint:** Do **not** blindly recreate the legacy unconditional `availabilityId_1` index once `CANCELLED` + rebooked bookings share an `availabilityId` (it fails with `E11000`). Restore from pre-migration backup snapshot if rolling back `002`.

---

## 8. Estimated Staging Infrastructure Requirements
- **Minimum Monthly Cost Staging (`$0` Free Tier Option):** Atlas M0 (`$0`), Vercel Hobby (`$0`), Cloudflare R2 Free Tier (`$0`), Resend Free Tier (`$0`), Render Free Tier (`$0` — caveat: sleeps after 15m idle causing WebSocket cold-start interruptions).
- **Always-On Staging / Pilot (`~$7/mo` + backup cost if M10+):** Upgrade Render backend to **Starter (`$7/mo`)** for persistent WebSockets + uninterrupted 30s outbox polling; upgrade Atlas to **M10+** before opening public student pilot for Automated Continuous Cloud Backups (`RPO <= 1h`).

---

## 9. Remaining Blockers Before Public Production Launch
1. Live **Production** MongoDB Atlas M10+ cluster with Continuous Backups + successful restore drill.
2. Verified custom domain DNS (`SPF`, `DKIM`, `DMARC`) and `smoke:providers` verification on Production Resend/SMTP + R2 bucket.
3. Malware-scanning integration (`MALWARE_SCANNER_VERIFIED=true` via ClamAV/cloud AV) **or** formal institutional decision keeping public library uploads & unscanned file downloads disabled (`403`).
4. First-party production subdomains (`app.<domain>` + `api.<domain>`, `COOKIE_DOMAIN=.<domain>`, `COOKIE_SAME_SITE=lax`).
5. Legal counsel approval of `/legal` (Privacy Policy, Terms of Use, Community Guidelines) & retention purge SLA.
6. Single-instance boundary accepted for initial pilot (scaling to `> 1` backend node requires Redis adapter/lock/cache first).

---

## 10. Staging Acceptance Checklist

- [x] `git push -u origin phase-2/hardening` completed cleanly and CI (`backend`, `frontend`, `browser-e2e`) passed remotely on GitHub Actions at commit `a9c2b68` (`push` #9 [`48945315249`](https://github.com/royalvamsi/mentorlink/actions/runs/48945315249) and `pull_request` #10 [`48945320674`](https://github.com/royalvamsi/mentorlink/actions/runs/48945320674)).
- [ ] All 20 GitHub JavaScript CodeQL alerts exported/reviewed in GitHub Security (unauthenticated API returned `401 Unauthorized`; remediate any confirmed critical/high alerts prior to public staging deploy).
- [x] Staging MongoDB Atlas replica set (`mentorlink_staging`) provisioned and `init:indexes` + Migrations `001`, `002`, `003` dry-run + `--apply --confirm-db=mentorlink_staging` completed via `--env-file=.env.staging`.
- [x] `npm run check:indexes -- --env-file=.env.staging` passed (`0` missing collections, `0` missing keys across `19` models / `79` declared indexes, `0` mismatched options).
- [x] `npm run bootstrap:admin -- --env-file=.env.staging --confirm-db=mentorlink_staging` created the initial Staging `ADMIN` cleanly via hidden password prompt (`20` collections, `99` total indexes, `3` documents).
- [x] Pre-migration & post-bootstrap `mentorlink_staging` compressed backups + B5 isolated `mentorlink_tx_verify` local replica-set restore drill (`21/21` collections, `100/100` indexes, `144/144` docs, BSON SHA-256 verified against `8.3.8`; cross-version `8.0.40 -> 8.3.8` caveat documented; `mentorlink_staging` restore drill & local `8.0.x` parity still untested).
- [ ] Render Staging Backend deployed (`NODE_ENV=production`, `COOKIE_ONLY_AUTH=true`, `MALWARE_SCANNER_VERIFIED=false`) and `GET /api/health/ready` returns `200 OK`.
- [ ] Vercel Staging Frontend deployed (`VITE_API_URL` configured) on matching apex subdomain (`COOKIE_DOMAIN` active).
- [ ] `npm run smoke:providers -- --confirm-smoke --email-to=<operator>` succeeded for DB ping + real email delivery.
- [ ] Password reset real email, R2 private upload + `PENDING_SCAN` 403 block, `HttpOnly` cookie session + CSRF rejection, `wss://` Socket.IO chat/reconnect, Admin deletion retention hold, and same-version `8.0.x` backup restore drill verified cleanly in staging.
