# MentorLink — Database Migration Guide & Index Inventory

## Important Rules
- `autoIndex` is explicitly **disabled** when `NODE_ENV=production` ([db.ts](file:///d:/Projects/MentorLink/backend/src/config/db.ts)).
- All three migrations default to **DRY-RUN** mode.
- Passing `--apply` requires explicit database confirmation via `--confirm-db=<exactDatabaseName>` ([migrationGuard.ts](file:///d:/Projects/MentorLink/backend/src/utils/migrationGuard.ts)) so commands cannot accidentally modify the wrong database.
- **Take a MongoDB Atlas snapshot before running any `--apply` migration against staging or production.**

---

## Migration Inventory

| Migration | Script | Purpose | Rollback Notes |
| :--- | :--- | :--- | :--- |
| **001** | `backend/src/scripts/migrations/001_backfill_user_status_and_token_version.ts` | Backfills missing/`null` `isActive: true` and `tokenVersion: 0`. Preserves `isActive: false` and existing valid `tokenVersion`; reports malformed fields without auto-activating. | Non-destructive backfill; inspect/restore pre-migration snapshot if reverting legacy nulls. |
| **002** | `backend/src/scripts/migrations/002_booking_partial_unique_index.ts` | Creates partial unique index `availabilityId_active_unique` (`PENDING`, `CONFIRMED`, `COMPLETED`, `NO_SHOW`), verifies zero active duplicates, drops legacy unconditional `availabilityId_1`, and reconciles orphaned `Availability.isBooked=true` slots transactionally. | **Warning:** Once cancelled+rebooked bookings share an `availabilityId`, recreating `availabilityId_1` will fail with `E11000`. Restore from snapshot or archive `CANCELLED` rows before restoring the old index. |
| **003** | `backend/src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts` | Detects duplicates (aborts non-destructively if present), backfills canonical `Conversation.participantKey`, and builds partial unique & query indexes across `Message`, `Conversation`, `Mentorship`, `MentorshipRequest`, `Notification`, `NotificationOutbox`, `Profile`, `AuditLog`, `UserBlock`, `DeletionRequest`, and `SharedFile`. | Drop newly created named indexes (`dropIndex`) safely anytime; backfilled `participantKey` fields are backward-compatible. |

---

## Operator Execution Checklist

### Step 1: Audit Missing Indexes (Read-Only)
```bash
cd backend
npm run check:indexes
```

### Step 2: Run Dry-Run Checks (Read-Only, Zero Mutations)
```bash
npx tsx src/scripts/migrations/001_backfill_user_status_and_token_version.ts
npx tsx src/scripts/migrations/002_booking_partial_unique_index.ts
npx tsx src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts
```

### Step 3: Backup Atlas Cluster Snapshot
- Verify automated/manual snapshot completed in MongoDB Atlas UI before proceeding.
- If dry-run `002` or `003` reports pre-existing duplicate records, **stop and reconcile manually** against the snapshot before applying.

### Step 4: Apply Sequentially With Explicit DB Confirmation
Replace `<dbName>` with the exact target database name from `MONGO_URI` (e.g., `mentorlink` or `mentorlink_staging`):
```bash
npx tsx src/scripts/migrations/001_backfill_user_status_and_token_version.ts --apply --confirm-db=<dbName>
npx tsx src/scripts/migrations/002_booking_partial_unique_index.ts --apply --confirm-db=<dbName>
npx tsx src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts --apply --confirm-db=<dbName>
```

### Step 5: Post-Migration Verification
```bash
npm run check:indexes
```
Verify exit code `0` and zero missing indexes across all 18 registered Mongoose models.
