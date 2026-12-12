/**
 * Idempotent Migration 003: Phase 2 & Phase 3 Indexes and Canonical Conversation Key Backfill
 *
 * Scope:
 *  - Messages: create partial unique index `conversation_sender_client_msg_unique`
 *  - Conversations: detect duplicates (abort if found — NEVER delete history), safely backfill
 *    canonical `participantKey` on 2-participant legacy conversations, create `participantKey_unique`
 *  - Mentorships: create partial unique `mentee_mentor_active_unique` + unique `requestId`
 *  - MentorshipRequests: create partial unique `mentee_mentor_pending_unique`
 *  - Notifications & NotificationOutbox: create `notification_user_dedupe_unique` & `outbox_recipient_dedupe_unique`
 *  - Profiles & AuditLogs: ensure discovery & audit indexes
 *
 * Safety & Rollback Policy:
 *  - Defaults to DRY RUN mode unless `--apply` is explicitly passed.
 *  - Connects with `{ autoIndex: false }`.
 *  - NEVER deletes duplicate mentorships, conversations, messages, bookings, or user records.
 *  - Aborts before index creation if pre-existing duplicate violations exist so operator can reconcile
 *    after taking an Atlas backup snapshot.
 *  - Rollback: drop newly created named indexes (`dropIndex`) cleanly; backfilled `participantKey` fields
 *    are non-destructive and backward compatible with all application code.
 *
 * Usage (from `backend/`):
 *   npx tsx src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts --env-file=.env.staging
 *   npx tsx src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts --env-file=.env.staging --apply --confirm-db=mentorlink_staging
 */
import mongoose from 'mongoose'
import Message from '../../models/Message'
import Conversation, { buildParticipantKey } from '../../models/Conversation'
import Mentorship from '../../models/Mentorship'
import MentorshipRequest from '../../models/MentorshipRequest'
import Notification from '../../models/Notification'
import NotificationOutbox from '../../models/NotificationOutbox'
import Profile from '../../models/Profile'
import AuditLog from '../../models/AuditLog'
import UserBlock from '../../models/UserBlock'
import DeletionRequest from '../../models/DeletionRequest'
import SharedFile from '../../models/SharedFile'
import { loadScriptDatabaseEnv } from '../../utils/scriptEnv'
import { verifyMigrationTarget } from '../../utils/migrationGuard'

export async function runPhase3IndexesMigration(options: { apply?: boolean } = {}) {
  const apply = Boolean(options.apply)

  const [
    dupMessageClientIds,
    dupActiveMentorships,
    dupPendingRequests,
    dupRequestIdsInMentorships,
    legacyConversations,
  ] = await Promise.all([
    Message.aggregate([
      { $match: { clientMessageId: { $exists: true, $type: 'string' } } },
      {
        $group: {
          _id: {
            conversationId: '$conversationId',
            senderId: '$senderId',
            clientMessageId: '$clientMessageId',
          },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
    ]),
    Mentorship.aggregate([
      { $match: { status: 'ACTIVE' } },
      { $group: { _id: { menteeId: '$menteeId', mentorId: '$mentorId' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ]),
    MentorshipRequest.aggregate([
      { $match: { status: 'PENDING' } },
      { $group: { _id: { menteeId: '$menteeId', mentorId: '$mentorId' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ]),
    Mentorship.aggregate([
      { $group: { _id: '$requestId', count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ]),
    Conversation.find({
      $or: [{ participantKey: { $exists: false } }, { participantKey: null }],
    })
      .select('_id participants')
      .lean(),
  ])

  // Inspect ALL 2-participant conversations for canonical participantKey collisions
  const allTwoPartyConvs = await Conversation.find({ participants: { $size: 2 } })
    .select('_id participants participantKey')
    .lean()

  const keyCounts = new Map<string, number>()
  const updatesNeeded: Array<{ _id: unknown; participantKey: string }> = []
  for (const conv of allTwoPartyConvs) {
    const key = buildParticipantKey(conv.participants[0]!.toString(), conv.participants[1]!.toString())
    keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1)
    if (!conv.participantKey) {
      updatesNeeded.push({ _id: conv._id, participantKey: key })
    }
  }
  const duplicateConversationPairsCount = Array.from(keyCounts.values()).filter((c) => c > 1).length

  if (!apply) {
    return {
      mode: 'dry-run' as const,
      duplicateMessageClientIds: dupMessageClientIds.length,
      duplicateConversationPairs: duplicateConversationPairsCount,
      conversationsNeedingParticipantKey: legacyConversations.length,
      duplicateActiveMentorships: dupActiveMentorships.length,
      duplicatePendingRequests: dupPendingRequests.length,
      duplicateMentorshipRequestIds: dupRequestIdsInMentorships.length,
      backfilledConversations: 0,
      indexesEnsured: false,
    }
  }

  if (
    dupMessageClientIds.length > 0 ||
    duplicateConversationPairsCount > 0 ||
    dupActiveMentorships.length > 0 ||
    dupPendingRequests.length > 0 ||
    dupRequestIdsInMentorships.length > 0
  ) {
    throw new Error(
      `Migration 003 aborted due to pre-existing duplicates (zero records modified/deleted): ` +
      `msg=${dupMessageClientIds.length}, conv=${duplicateConversationPairsCount}, ` +
      `activeMentorship=${dupActiveMentorships.length}, pendingReq=${dupPendingRequests.length}, ` +
      `mentorshipReqId=${dupRequestIdsInMentorships.length}`
    )
  }

  // Safe non-destructive backfill of canonical participantKey
  let backfilledConversations = 0
  for (const item of updatesNeeded) {
    const res = await Conversation.collection.updateOne(
      { _id: item._id as never, $or: [{ participantKey: { $exists: false } }, { participantKey: null }] },
      { $set: { participantKey: item.participantKey } }
    )
    backfilledConversations += res.modifiedCount
  }

  // Create indexes explicitly without dropping existing historical indexes destructively
  await Promise.all([
    Message.collection.createIndex(
      { conversationId: 1, senderId: 1, clientMessageId: 1 },
      {
        unique: true,
        name: 'conversation_sender_client_msg_unique',
        partialFilterExpression: { clientMessageId: { $exists: true, $type: 'string' } },
      }
    ),
    Conversation.collection.createIndex(
      { participantKey: 1 },
      {
        unique: true,
        name: 'participantKey_unique',
        partialFilterExpression: { participantKey: { $exists: true, $type: 'string' } },
      }
    ),
    Mentorship.collection.createIndex(
      { menteeId: 1, mentorId: 1 },
      {
        unique: true,
        name: 'mentee_mentor_active_unique',
        partialFilterExpression: { status: 'ACTIVE' },
      }
    ),
    Mentorship.collection.createIndex({ requestId: 1 }, { unique: true, name: 'requestId_1' }),
    MentorshipRequest.collection.createIndex(
      { menteeId: 1, mentorId: 1 },
      {
        unique: true,
        name: 'mentee_mentor_pending_unique',
        partialFilterExpression: { status: 'PENDING' },
      }
    ),
    Notification.collection.createIndex(
      { userId: 1, dedupeKey: 1 },
      {
        unique: true,
        name: 'notification_user_dedupe_unique',
        partialFilterExpression: { dedupeKey: { $exists: true, $type: 'string' } },
      }
    ),
    NotificationOutbox.collection.createIndex(
      { recipientId: 1, dedupeKey: 1 },
      {
        unique: true,
        name: 'outbox_recipient_dedupe_unique',
        partialFilterExpression: { dedupeKey: { $exists: true, $type: 'string' } },
      }
    ),
    Profile.collection.createIndex({ skills: 1 }),
    Profile.collection.createIndex({ department: 1 }),
    Profile.collection.createIndex({ academicInterests: 1 }),
    AuditLog.collection.createIndex({ createdAt: -1 }),
    AuditLog.collection.createIndex({ action: 1, createdAt: -1 }),
    UserBlock.collection.createIndex({ blockerId: 1, blockedId: 1 }, { unique: true, name: 'blocker_blocked_unique' }),
    UserBlock.collection.createIndex({ blockedId: 1, blockerId: 1 }),
    DeletionRequest.collection.createIndex(
      { userId: 1, status: 1 },
      {
        unique: true,
        name: 'deletion_user_pending_unique',
        partialFilterExpression: { status: 'PENDING' },
      }
    ),
    SharedFile.collection.createIndex({ scanStatus: 1 }),
  ])

  return {
    mode: 'apply' as const,
    duplicateMessageClientIds: 0,
    duplicateConversationPairs: 0,
    conversationsNeedingParticipantKey: legacyConversations.length,
    duplicateActiveMentorships: 0,
    duplicatePendingRequests: 0,
    duplicateMentorshipRequestIds: 0,
    backfilledConversations,
    indexesEnsured: true,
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
      `[Migration 003] Starting in ${apply ? 'APPLY' : 'DRY-RUN'} mode against DB '${connectedDb}' (${redactedUri})${envFileUsed ? ` via ${envFileUsed}` : ''}...`
    )
    const summary = await runPhase3IndexesMigration({ apply })
    console.log('[Migration 003] Summary:', JSON.stringify(summary, null, 2))
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[Migration 003] Failed:', (err as Error).message)
    process.exit(1)
  })
}
