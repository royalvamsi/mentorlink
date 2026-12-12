# MentorLink Operations & Disaster Recovery Runbook

This runbook covers day-2 operations, health monitoring, failure recovery, and disaster response for the MentorLink pilot deployment.

---

## 1. Health & Telemetry Endpoints

### Public Probes
- `GET /api/health` — Lightweight liveness probe (process alive, timestamp). Safe for load balancer pings; returns no sensitive internals.
- `GET /api/health/ready` — Readiness probe verifying active MongoDB connection (`mongoose.connection.readyState === 1`). Returns HTTP `503` if MongoDB is disconnected.

### Authenticated Admin Telemetry (`ADMIN` role required)
- `GET /api/admin/metrics` — In-process snapshot of HTTP request counts, 4xx/5xx error counts, recent latency window, active Socket.IO connection counts, email delivery failure count, storage failure count, and outbox summary.
- `GET /api/admin/notifications/outbox` — Inspects `PENDING`, `PROCESSING`, and `FAILED` outbox records (without exposing user secrets).
- `POST /api/admin/notifications/replay` — Safely resets permanently failed outbox records back to `PENDING` for controlled re-delivery.

> **Limitation:** Do not confuse `GET /api/health` passing with external provider health. Configure uptime monitoring (e.g., BetterStack / UptimeRobot) on `GET /api/health/ready` AND schedule periodic checks of `/api/admin/metrics`.

---

## 2. Incident Triage Procedures

### A. Failed Notification Outbox Entries
1. **Detection:** Elevated `failed` count in `GET /api/admin/notifications/outbox` or structured error logs prefixed `[Outbox]`.
2. **Triage:** Inspect the `lastError` summary on failed outbox entries via the admin outbox endpoint. Verify MongoDB connectivity and target user validity.
3. **Recovery:** After fixing the underlying fault, trigger controlled replay via `POST /api/admin/notifications/replay` (or inspect per-entry IDs) and confirm entries transition to `SENT`.

### B. Email / Object Storage Integration Failures
- Production refuses to fall back to simulated email or local disk storage.
- Failures increment telemetry counters and log structured errors with `requestId` correlation IDs.
- **Email outage recovery:** Verify `RESEND_API_KEY` / `SMTP_*` status on provider dashboard. Password reset requests fail explicitly (`502`/`503`) rather than returning fake success; notify affected users to retry once service recovers.
- **Storage outage recovery:** Verify Cloudflare R2 / AWS S3 credentials and bucket permissions. Orphaned DB/storage records from aborted uploads trigger cleanup hooks; inspect logs for `[Storage] Cleanup failed` warnings if manual bucket pruning is needed.

### C. File Upload Quarantine Policy (`MALWARE_SCANNER_VERIFIED`)
- While `MALWARE_SCANNER_VERIFIED=false` (pilot default unless ClamAV/external scanner is integrated):
  - Magic-byte signature checks (`backend/src/utils/fileValidator.ts`) enforce strict file-type matching (`pdf`, `png`, `jpg`, `docx`, etc.) and reject spoofed MIME extensions.
  - Public library uploads remain **blocked** unless explicitly overridden with `ALLOW_UNSCANNED_PUBLIC_UPLOADS=true` (not recommended for public pilot).
  - Any file flagged `scanStatus: 'QUARANTINED'` is blocked (`403`) from download endpoints.
- **Suspicious file report:** Suspend the uploader via `/admin` (logs an `AuditLog` entry and revokes JWT cache), verify `SharedFile` record status, and delete the object from private R2/S3 storage.

### D. Account Compromise or Emergency Suspension
1. Log in as `ADMIN` and suspend the compromised account (or increment `tokenVersion` directly in MongoDB during an outage).
2. Suspension immediately invalidates the active 30s local auth cache and disconnects active Socket.IO sockets (`userId` room revocation).
3. Protect against admin lockout: MentorLink prevents suspending or demoting the last active `ADMIN` account atomically.

---

## 3. Backup & Disaster Recovery Plan

### Pilot Recovery Objectives (Proposed Targets)
- **Atlas M0 (Current Staging / Dev Tier):** Automated cloud snapshots are **not** included on M0; recovery relies on operator-triggered `mongodump` archives (manual RPO determined by operator backup cadence).
- **Atlas M10+ (Production Pilot Target RPO):** **<= 24 hours** (automated daily MongoDB Atlas Cloud Backup snapshots) or **<= 1 hour** with Atlas Continuous Cloud Backup enabled.
- **RTO (Recovery Time Objective):** **<= 2 hours** for restoring backend + database from snapshot to healthy `/api/health/ready`.

> **Important:** Automated backups are **NOT enabled automatically** by code — the operator MUST verify that MongoDB Atlas Cloud Backups (M10+ before production pilot) and R2/S3 Bucket Versioning are turned on in the respective dashboards before opening the pilot.

### Backup & Recovery Proven Limitations & Rules (Phase B5/B7)
1. **Credential-Safe `mongodump` Execution (Windows PowerShell):** Never pass `MONGO_URI` directly as a CLI argument (exposes credentials in process lists/shell history). Write `uri: "..."` into a temporary file locked with restricted user-only NTFS ACLs (`icacls ... /inheritance:r /grant:r "$($env:USERNAME):(R)"`), pass `--config=<tempFile>`, compress with `--archive=<path>.archive.gz --gzip`, compute SHA-256, and delete the temporary config in a `finally` block.
2. **Namespace Mapping & URI Trap on `mongorestore`:** When restoring into a different database name (e.g., `mentorlink_tx_verify` -> `mentorlink_restore_verify`), **omit** the `/<dbName>` suffix from `--uri` and specify `--nsInclude="<sourceDb>.*" --nsFrom="<sourceDb>.*" --nsTo="<targetDb>.*"`. Passing a `/<targetDb>` path in `--uri` without `--nsFrom`/`--nsTo` silently restores **0 documents** even though `mongorestore` exits `0`. Never run `--drop` against a live database.
3. **Cross-Version MongoDB Warning:** Atlas M0 runs MongoDB `8.0.x` (`8.0.40` verified). Restoring onto a local `8.3.8` replica set succeeds for BSON data/indexes (`21/21` collections, `100/100` indexes, `144/144` synthetic docs, exact BSON SHA-256 match) but emits a cross-version `unsupported`/mismatch warning. Local `8.0.x` binary testing was unavailable (`8.3.8` only installed); verify same-major `8.0.x` restore or native Atlas snapshot restore before public launch.
4. **Backup Security, Privacy & Retention:** Post-bootstrap staging and production archives contain real `ADMIN` / user authentication records (emails, bcrypt password hashes, audit logs). Store backups strictly outside Git repositories under encrypted disk/vault storage (e.g., BitLocker/EFS + restricted NTFS ACLs), emit sanitized `.manifest.json` files (counts, index specs, SHA-256 only — zero PII/hashes), and purge temporary restore drills immediately after verification.

### Backup & Recovery Scenarios

| Scenario | Recovery Procedure |
| --- | --- |
| **1. MongoDB Atlas accidental data deletion / corruption** | 1. Enable maintenance mode / pause Render web service.<br>2. Restore from latest clean Atlas Snapshot into a **staging restoration cluster** first to inspect data.<br>3. Verify `--env-file` target DB matches restored cluster.<br>4. Run `npm run check:indexes -- --env-file=...` (expects 19 models / 79 indexes) and `npm start`. |
| **2. Failed Schema/Index Migration** | 1. Stop new backend deploys.<br>2. Review the dry-run backup dump created prior to `--apply`.<br>3. Follow exact rollback restrictions in [DATABASE_MIGRATION_GUIDE.md](./DATABASE_MIGRATION_GUIDE.md) — never drop unique booking/conversation indexes while writes are active.<br>4. Restore snapshot if duplicate records caused partial backfill inconsistency. |
| **3. S3 / R2 Object Deletion** | Restore object version via S3/R2 Bucket Versioning. Re-verify `SharedFile.storageKey` alignment against bucket keys. |
| **4. Secret / Credential Compromise (`JWT_SECRET`, DB password, S3 key)** | 1. Immediately rotate the compromised credential at the provider.<br>2. Update Render/Railway environment variables.<br>3. Note: Rotating `JWT_SECRET` invalidates **all** active sessions globally, forcing safe re-login.<br>4. Audit `AuditLog` collection for unauthorized administrative actions during the exposure window. |
| **5. Failed Deployment Rollback** | Roll back Render service and Vercel deployment to previous known-good release SHA; verify `/api/health/ready` returns HTTP `200`. |

---

## 4. Isolated Backup/Recovery Verification Checklist (Pre-Pilot)
Before onboarding real students:
1. Take an on-demand Atlas backup snapshot (or credential-safe `mongodump --config=<aclFile> --archive=<out>.archive.gz --gzip`).
2. Restore that snapshot into an **empty, isolated** local/staging database/project using explicit `--nsFrom`/`--nsTo` remapping (never `--drop` onto live DBs; confirm same-version `8.0.x` parity or document cross-version warnings).
3. Verify per-collection record counts (`users`, `mentorships`, `conversations`, `messages`, `bookings`, `auditlogs`), complete index metadata (`key`, `unique`, `partialFilterExpression`), and deterministic BSON document SHA-256 checksums against the manifest.
4. Run `npm run check:indexes -- --env-file=.env.staging` against the restored DB (verifies `19` models / `79` declared indexes) and run transactional write/rollback sanity checks (`E11000`, `409`, abort rollback).
5. Verify a test login + message history read against the restored API, then securely destroy any temporary local restore directories when complete.
