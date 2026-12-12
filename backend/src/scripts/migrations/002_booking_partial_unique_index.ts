/**
 * Idempotent Migration 002: Replace unconditional `Booking.availabilityId` unique index
 * with a named partial unique index (`availabilityId_active_unique`) covering non-cancelled
 * bookings, and safely reconcile availability slots stuck with `isBooked: true` without an active booking.
 *
 * Safety & Zero-Unsafe-Window Guarantees:
 *  - Defaults to DRY RUN mode unless `--apply` is explicitly passed.
 *  - Creates `availabilityId_active_unique` BEFORE dropping legacy `availabilityId_1`,
 *    eliminating any window without uniqueness enforcement.
 *  - Verifies zero conflicting non-cancelled duplicate bookings exist before creating index.
 *  - Preserves all historical `CANCELLED` booking records.
 *  - Reconciles orphaned `Availability` slots inside a MongoDB transaction (when supported)
 *    with a configurable `updatedAt` grace cutoff so active in-flight bookings cannot race.
 *
 * Rollback Warning (Historical Multiple-Booking Constraint):
 *  - Once `availabilityId_active_unique` is active and users have cancelled and rebooked
 *    an `Availability` slot, multiple Booking documents (e.g., 1+ `CANCELLED` plus 1 active)
 *    will legitimately share the same `availabilityId`.
 *  - Because of those historical records, naively recreating the old unconditional unique
 *    index (`availabilityId_1`) will FAIL with `E11000` duplicate key errors.
 *  - Safe rollback options:
 *    1. Restore from the pre-migration MongoDB Atlas backup snapshot taken before `--apply`, OR
 *    2. Archive/export historical `CANCELLED` booking records (only with explicit operator approval)
 *       so each `availabilityId` has at most one document before recreating `availabilityId_1`, OR
 *    3. Replace with a non-unique `{ availabilityId: 1 }` index temporarily while deploying
 *       application-level rollback fixes.
 *
 * Usage (from `backend/`):
 *   npx tsx src/scripts/migrations/002_booking_partial_unique_index.ts --env-file=.env.staging
 *   npx tsx src/scripts/migrations/002_booking_partial_unique_index.ts --env-file=.env.staging --apply --confirm-db=mentorlink_staging
 */
import mongoose, { type Types } from 'mongoose'
import Booking from '../../models/Booking'
import Availability from '../../models/Availability'
import { withOptionalTransaction } from '../../utils/dbTransaction'
import { loadScriptDatabaseEnv } from '../../utils/scriptEnv'
import { isMongoNamespaceNotFoundError, type ExistingMongoIndex } from '../../utils/indexHelpers'
import { verifyMigrationTarget } from '../../utils/migrationGuard'

export const ACTIVE_BOOKING_INDEX_NAME = 'availabilityId_active_unique'
export const ACTIVE_BOOKING_STATUSES = ['PENDING', 'CONFIRMED', 'COMPLETED', 'NO_SHOW'] as const

export async function runBookingIndexMigration(
  options: { apply?: boolean; orphanGraceMs?: number } = {}
) {
  const apply = Boolean(options.apply)
  const orphanGraceMs = options.orphanGraceMs ?? 5000
  const collection = Booking.collection
  let collectionExists = true
  let existingIndexes: ExistingMongoIndex[]
  try {
    existingIndexes = (await collection.indexes()) as ExistingMongoIndex[]
  } catch (err) {
    if (isMongoNamespaceNotFoundError(err)) {
      collectionExists = false
      existingIndexes = []
    } else {
      throw err
    }
  }
  const legacyAvailabilityIdx = existingIndexes.find(
    (idx) =>
      idx.key &&
      idx.key['availabilityId'] === 1 &&
      Object.keys(idx.key).length === 1 &&
      idx.unique === true &&
      !idx.partialFilterExpression
  )

  const partialAvailabilityIdx = existingIndexes.find(
    (idx) =>
      idx.key &&
      idx.key['availabilityId'] === 1 &&
      Object.keys(idx.key).length === 1 &&
      idx.unique === true &&
      Boolean(idx.partialFilterExpression)
  )

  // Detect any pre-existing conflicting non-cancelled duplicates (safe if collection missing)
  let conflictingDuplicates: Array<{ _id: unknown; count: number }> = []
  let activeBookingSlotIds: Types.ObjectId[] = []
  if (collectionExists) {
    conflictingDuplicates = await Booking.aggregate([
      { $match: { status: { $in: [...ACTIVE_BOOKING_STATUSES] } } },
      { $group: { _id: '$availabilityId', count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ])
    activeBookingSlotIds = (await Booking.distinct('availabilityId', {
      status: { $in: [...ACTIVE_BOOKING_STATUSES] },
    })) as Types.ObjectId[]
  }

  const cutoffDate = new Date(Date.now() - orphanGraceMs)
  let orphanedBookedSlotsCount = 0
  try {
    orphanedBookedSlotsCount = await Availability.countDocuments({
      isBooked: true,
      _id: { $nin: activeBookingSlotIds },
      updatedAt: { $lte: cutoffDate },
    })
  } catch (err) {
    if (!isMongoNamespaceNotFoundError(err)) throw err
  }

  if (!apply) {
    return {
      mode: 'dry-run' as const,
      existingIndexNames: existingIndexes.map((i) => i.name).filter(Boolean),
      hasLegacyUnconditionalIndex: Boolean(legacyAvailabilityIdx),
      legacyIndexName: legacyAvailabilityIdx?.name ?? null,
      hasPartialUniqueIndex: Boolean(partialAvailabilityIdx),
      partialIndexName: partialAvailabilityIdx?.name ?? null,
      conflictingDuplicateSlots: conflictingDuplicates.length,
      orphanedBookedSlotsCount,
      reconciledSlotsCount: 0,
    }
  }

  if (conflictingDuplicates.length > 0) {
    throw new Error(
      `Cannot create partial unique index: ${conflictingDuplicates.length} availabilityId(s) have multiple non-cancelled bookings`
    )
  }

  // Step 1: Create named partial unique index FIRST while legacy index remains active
  if (!partialAvailabilityIdx) {
    await collection.createIndex(
      { availabilityId: 1 },
      {
        name: ACTIVE_BOOKING_INDEX_NAME,
        unique: true,
        partialFilterExpression: {
          status: { $in: [...ACTIVE_BOOKING_STATUSES] },
        },
      }
    )
  }

  // Step 2: Verify partial unique index exists before dropping legacy unconditional index
  const postCreateIndexes = await collection.indexes()
  const verifiedPartialIdx = postCreateIndexes.find(
    (idx) =>
      idx.key &&
      idx.key['availabilityId'] === 1 &&
      Object.keys(idx.key).length === 1 &&
      idx.unique === true &&
      Boolean(idx.partialFilterExpression)
  )
  if (!verifiedPartialIdx) {
    throw new Error('Aborting legacy index drop: partial unique index could not be verified')
  }

  let droppedLegacyIndexName: string | null = null
  if (legacyAvailabilityIdx?.name) {
    await collection.dropIndex(legacyAvailabilityIdx.name)
    droppedLegacyIndexName = legacyAvailabilityIdx.name
  }

  // Step 3: Reconcile orphaned booked slots inside a transaction (when supported)
  // Re-evaluate activeBookingSlotIds inside the transaction and enforce grace cutoff
  const { result: reconciledSlotsCount } = await withOptionalTransaction(async (session) => {
    const activeIdsInTx = await Booking.distinct(
      'availabilityId',
      { status: { $in: [...ACTIVE_BOOKING_STATUSES] } }
    ).session(session)

    const reconcileResult = await Availability.updateMany(
      {
        isBooked: true,
        _id: { $nin: activeIdsInTx },
        updatedAt: { $lte: cutoffDate },
      },
      { $set: { isBooked: false } },
      session ? { session } : undefined
    )
    return reconcileResult.modifiedCount
  })

  return {
    mode: 'apply' as const,
    existingIndexNames: postCreateIndexes
      .map((i) => i.name)
      .filter((n): n is string => Boolean(n) && n !== droppedLegacyIndexName),
    hasLegacyUnconditionalIndex: false,
    legacyIndexName: droppedLegacyIndexName,
    hasPartialUniqueIndex: true,
    partialIndexName: verifiedPartialIdx.name ?? ACTIVE_BOOKING_INDEX_NAME,
    conflictingDuplicateSlots: 0,
    orphanedBookedSlotsCount,
    reconciledSlotsCount,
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
      `[Migration 002] Starting in ${apply ? 'APPLY' : 'DRY-RUN'} mode against DB '${connectedDb}' (${redactedUri})${envFileUsed ? ` via ${envFileUsed}` : ''}...`
    )
    const summary = await runBookingIndexMigration({ apply })
    console.log('[Migration 002] Summary:', JSON.stringify(summary, null, 2))
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[Migration 002] Failed:', (err as Error).message)
    process.exit(1)
  })
}
