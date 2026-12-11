/**
 * Idempotent Migration 001: Backfill missing/null `isActive` and `tokenVersion` fields on User documents.
 *
 * Policy & Safety Guarantees:
 *  - Defaults to DRY RUN mode unless `--apply` is explicitly passed.
 *  - Distinguishes missing (`$exists: false`), `null`, and malformed values.
 *  - Only backfills `isActive: true` when `isActive` is missing or `null`.
 *  - NEVER alters `isActive: false` (explicitly suspended accounts remain suspended).
 *  - NEVER automatically activates malformed/ambiguous `isActive` values (reports them for manual audit).
 *  - Only backfills `tokenVersion: 0` when `tokenVersion` is missing or `null`.
 *  - NEVER overwrites an existing valid `tokenVersion` value.
 *
 * Usage (from `backend/`):
 *   npx tsx src/scripts/migrations/001_backfill_user_status_and_token_version.ts --env-file=.env.staging
 *   npx tsx src/scripts/migrations/001_backfill_user_status_and_token_version.ts --env-file=.env.staging --apply --confirm-db=mentorlink_staging
 */
import mongoose from 'mongoose'
import User from '../../models/User'
import { loadScriptDatabaseEnv } from '../../utils/scriptEnv'
import { verifyMigrationTarget } from '../../utils/migrationGuard'

export async function runUserBackfillMigration(options: { apply?: boolean } = {}) {
  const apply = Boolean(options.apply)

  const missingIsActiveFilter = { isActive: { $exists: false } }
  const nullIsActiveFilter = {
    isActive: { $eq: null, $exists: true },
  }
  const malformedIsActiveFilter = {
    isActive: { $exists: true, $ne: null, $not: { $type: 'bool' } },
  }
  const suspendedFilter = { isActive: false }

  const missingTokenVersionFilter = { tokenVersion: { $exists: false } }
  const nullTokenVersionFilter = {
    tokenVersion: { $eq: null, $exists: true },
  }
  const malformedTokenVersionFilter = {
    $or: [
      { tokenVersion: { $exists: true, $ne: null, $not: { $type: 'number' } } },
      { tokenVersion: { $lt: 0 } },
    ],
  }

  const [
    totalUsers,
    suspendedUsersCount,
    missingIsActiveCount,
    nullIsActiveCount,
    malformedIsActiveCount,
    missingTokenVersionCount,
    nullTokenVersionCount,
    malformedTokenVersionCount,
  ] = await Promise.all([
    User.collection.countDocuments({}),
    User.collection.countDocuments(suspendedFilter),
    User.collection.countDocuments(missingIsActiveFilter),
    User.collection.countDocuments(nullIsActiveFilter),
    User.collection.countDocuments(malformedIsActiveFilter),
    User.collection.countDocuments(missingTokenVersionFilter),
    User.collection.countDocuments(nullTokenVersionFilter),
    User.collection.countDocuments(malformedTokenVersionFilter),
  ])

  const backfillIsActiveFilter = {
    $or: [{ isActive: { $exists: false } }, { isActive: null }],
  }
  const backfillTokenVersionFilter = {
    $or: [{ tokenVersion: { $exists: false } }, { tokenVersion: null }],
  }

  if (!apply) {
    return {
      mode: 'dry-run' as const,
      totalUsers,
      suspendedUsersCount,
      missingIsActiveCount,
      nullIsActiveCount,
      malformedIsActiveCount,
      missingTokenVersionCount,
      nullTokenVersionCount,
      malformedTokenVersionCount,
      modifiedIsActiveCount: 0,
      modifiedTokenVersionCount: 0,
    }
  }

  // Separate, non-destructive backfills (malformed & false/valid values untouched)
  const isActiveResult = await User.collection.updateMany(backfillIsActiveFilter, {
    $set: { isActive: true },
  })

  const tokenVersionResult = await User.collection.updateMany(backfillTokenVersionFilter, {
    $set: { tokenVersion: 0 },
  })

  return {
    mode: 'apply' as const,
    totalUsers,
    suspendedUsersCount,
    missingIsActiveCount,
    nullIsActiveCount,
    malformedIsActiveCount,
    missingTokenVersionCount,
    nullTokenVersionCount,
    malformedTokenVersionCount,
    modifiedIsActiveCount: isActiveResult.modifiedCount,
    modifiedTokenVersionCount: tokenVersionResult.modifiedCount,
  }
}

async function main() {
  const { mongoUri, redactedUri, uriDatabaseName, envFileUsed } = loadScriptDatabaseEnv({
    args: process.argv.slice(2),
  })
  await mongoose.connect(mongoUri, { autoIndex: false, autoCreate: false })
  try {
    const { apply, connectedDb } = verifyMigrationTarget(process.argv, 'MONGO_URI')
    if (connectedDb !== uriDatabaseName) {
      throw new Error(
        `Connected database '${connectedDb}' does not match URI target '${uriDatabaseName}'`
      )
    }
    console.log(
      `[Migration 001] Starting in ${apply ? 'APPLY' : 'DRY-RUN'} mode against DB '${connectedDb}' (${redactedUri})${envFileUsed ? ` via ${envFileUsed}` : ''}...`
    )
    const summary = await runUserBackfillMigration({ apply })
    console.log('[Migration 001] Summary:', JSON.stringify(summary, null, 2))
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[Migration 001] Failed:', (err as Error).message)
    process.exit(1)
  })
}
