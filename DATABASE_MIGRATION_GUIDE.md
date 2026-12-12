# MentorLink — Database Migration Guide & Index Inventory

## Important Rules
- `autoIndex` is explicitly **disabled** when `NODE_ENV=production` ([db.ts](file:///d:/Projects/MentorLink/backend/src/config/db.ts)).
- All database scripts (`initIndexes.ts`, `checkIndexes.ts`, `001`–`003`, `bootstrapAdmin.ts`) use [scriptEnv.ts](file:///d:/Projects/MentorLink/backend/src/utils/scriptEnv.ts) and connect with `{ autoIndex: false, autoCreate: false }`:
  - Pass `--env-file=.env.staging` (or another explicit path) so the target environment file is read directly, without loading local `.env`, allowing inherited `MONGO_URI` overrides, or requiring application-only secrets such as `JWT_SECRET`.
  - Dry-run mode (`!apply`) creates **zero collections**, **zero indexes**, and **zero document writes**, even against a brand-new empty database (`0` collections).
- Every mutating command (`--apply` on migrations/`init:indexes`, and `bootstrap:admin`) requires explicit `--confirm-db=<exactDatabaseName>` ([migrationGuard.ts](file:///d:/Projects/MentorLink/backend/src/utils/migrationGuard.ts)).
- **Take a backup (`mongodump` on Atlas M0 or Atlas Cloud Backup snapshot on M10+) before running any `--apply` command against staging or production.**

---

## Registered Model & Schema Index Counts

- **Core registered Mongoose models:** **19** (declared across 18 model files; `Forum.ts` exports both `Post` and `Comment`; verified via [registerAllModels.ts](file:///d:/Projects/MentorLink/backend/src/models/registerAllModels.ts))
- **Total declared schema indexes:** **79** (plus MongoDB's automatic `_id_` index per collection)
- **Migration coverage gap solved by `init:indexes`:** Migrations `001`–`003` only create **17** migration-specific indexes (`1` in `002`, `16` in `003`). The remaining **62** base schema indexes (including **4 critical unique constraints**: `User.email`, `Profile.userId`, `Feedback (bookingId, reviewerId)`, `Report (reporterId, targetType, targetId)`, plus `Post` text search, `Booking`, `Availability`, `Notification`, `NotificationOutbox`, `Goal`, etc.) are initialized additively by `initIndexes.ts`.

---

## Script & Migration Inventory

| Script | Purpose | Additive / Fresh DB Notes | Rollback Notes |
| :--- | :--- | :--- | :--- |
| `backend/src/scripts/initIndexes.ts` (`npm run init:indexes`) | Additively creates all missing schema indexes across all **19** models (**79** indexes total) using `collection.createIndex(...)`. Never calls `syncIndexes()` or `dropIndex()`. Detects incompatible existing indexes and fails safely before any writes. | Dry-run default; `--apply --confirm-db=<dbName>` required. On populated legacy DBs still holding unconditional `bookings.availabilityId_1`, fails closed until Migration `002` runs first. | Drop newly created named/auto indexes cleanly via `dropIndex` if needed. |
| `backend/src/scripts/migrations/001_backfill_user_status_and_token_version.ts` | Backfills missing/`null` `isActive: true` and `tokenVersion: 0`. Preserves `isActive: false` and existing valid `tokenVersion`; reports malformed fields without auto-activating. | Safe no-op on fresh empty DB. | Non-destructive backfill; restore pre-migration backup snapshot if reverting legacy nulls. |
| `backend/src/scripts/migrations/002_booking_partial_unique_index.ts` | Creates partial unique index `availabilityId_active_unique` (`PENDING`, `CONFIRMED`, `COMPLETED`, `NO_SHOW`), verifies zero active duplicates, drops legacy unconditional `availabilityId_1`, and reconciles orphaned `Availability.isBooked=true` slots transactionally. | Safe on fresh empty DB (handles `NamespaceNotFound` cleanly during dry-run; creates `availabilityId_active_unique` safely). | **Warning:** Once cancelled+rebooked bookings share an `availabilityId`, recreating legacy `availabilityId_1` fails with `E11000`. Restore from snapshot or archive `CANCELLED` rows before restoring the old index. |
| `backend/src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts` | Detects duplicates (aborts non-destructively if present), backfills canonical `Conversation.participantKey`, and ensures the 16 Phase 2/3 partial unique & query indexes. | Safe on fresh empty DB (`0` conflicts; idempotent). | Drop newly created named indexes (`dropIndex`) safely anytime; backfilled `participantKey` fields are backward-compatible. |
| `backend/src/scripts/checkIndexes.ts` (`npm run check:indexes`) | Read-only audit of all **19** models and **79** declared schema indexes (handles twin keys with distinct options such as `Mentorship`, ordered keys, `name`, `unique`, `partialFilterExpression`, `sparse`, `expireAfterSeconds`, and text index fields/weights). | Exits `1` if collections or indexes are missing without creating any collections. | Read-only. |

---

## Operator Execution Checklists (Windows PowerShell Compatible)

Replace `.env.staging` and `<dbName>` (`mentorlink_staging` or production DB name) as appropriate.

### Scenario A: Fresh Empty Database (Recommended Order: `init:indexes` -> `001` -> `002` -> `003` -> `check:indexes`)

```powershell
cd backend

# 1. Read-only audit & dry runs (0 collections created, 0 writes)
npm run check:indexes -- --env-file=.env.staging
npm run init:indexes -- --env-file=.env.staging
npx tsx src/scripts/migrations/001_backfill_user_status_and_token_version.ts --env-file=.env.staging
npx tsx src/scripts/migrations/002_booking_partial_unique_index.ts --env-file=.env.staging
npx tsx src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts --env-file=.env.staging

# 2. Take a baseline backup before mutations (Atlas M10+ Snapshot or M0 mongodump)
# mongodump --uri="<MONGO_URI_FROM_ENV_STAGING>" --archive=.\pre-migration-backup.archive --gzip

# 3. Initialize all 19 collections & 79 declared schema indexes additively
npm run init:indexes -- --env-file=.env.staging --apply --confirm-db=mentorlink_staging

# 4. Run versioned migrations sequentially with explicit DB confirmation
npx tsx src/scripts/migrations/001_backfill_user_status_and_token_version.ts --env-file=.env.staging --apply --confirm-db=mentorlink_staging
npx tsx src/scripts/migrations/002_booking_partial_unique_index.ts --env-file=.env.staging --apply --confirm-db=mentorlink_staging
npx tsx src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts --env-file=.env.staging --apply --confirm-db=mentorlink_staging

# 5. Verify all 19 models and 79 declared indexes (must exit 0)
npm run check:indexes -- --env-file=.env.staging
```

### Scenario B: Existing Populated Legacy Database (`001` -> `002` -> `003` -> `init:indexes` -> `check:indexes`)

On an existing populated database that may hold legacy unconditional `bookings.availabilityId_1`, run Migrations `001`–`003` **first** (so `002` replaces `availabilityId_1` with `availabilityId_active_unique` with zero unsafe window), and **then** run `init:indexes` to add any remaining base schema indexes:

```powershell
cd backend

# 1. Read-only dry runs + index audit
npm run check:indexes -- --env-file=.env.production
npx tsx src/scripts/migrations/001_backfill_user_status_and_token_version.ts --env-file=.env.production
npx tsx src/scripts/migrations/002_booking_partial_unique_index.ts --env-file=.env.production
npx tsx src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts --env-file=.env.production

# 2. Take Atlas snapshot / mongodump backup and confirm 0 blocking duplicates in 002/003 output

# 3. Apply 001 -> 002 -> 003 -> init:indexes sequentially
npx tsx src/scripts/migrations/001_backfill_user_status_and_token_version.ts --env-file=.env.production --apply --confirm-db=<prodDb>
npx tsx src/scripts/migrations/002_booking_partial_unique_index.ts --env-file=.env.production --apply --confirm-db=<prodDb>
npx tsx src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts --env-file=.env.production --apply --confirm-db=<prodDb>
npm run init:indexes -- --env-file=.env.production --apply --confirm-db=<prodDb>

# 4. Verify 19 models and 79 declared indexes (must exit 0)
npm run check:indexes -- --env-file=.env.production
```

## Backup, Restore & Cross-Version Rules (Phase B5/B7)

- **Credential-Safe Backups:** Never pass `--uri` with inline credentials on CLI. Use `--config=<aclRestrictedYaml>` (deleted in `finally`) and `--archive=<outsideRepo>.archive.gz --gzip`, plus SHA-256 verification and sanitized manifests.
- **Namespace Remapping Trap:** When restoring to a differently named database (e.g., an isolated local recovery DB), omit `/<dbName>` from the URI and explicitly pass `--nsInclude="<src>.*" --nsFrom="<src>.*" --nsTo="<dst>.*"`. Otherwise `mongorestore` silently restores `0` documents. Never pass `--drop` against a live database.
- **Sensitive Admin Credentials in Dumps:** Post-bootstrap backups contain `ADMIN` emails, bcrypt password hashes, and audit logs. Encrypt backup media/storage, restrict NTFS ACLs, and never store backups in Git.
- **MongoDB Version Parity:** Atlas M0 runs `8.0.x` (`8.0.40`). Local restores onto `8.3.8` trigger a cross-version mismatch warning even when BSON checksums match `100%`; validate same-major `8.0.x` restore or Atlas M10+ native snapshots before production launch.
