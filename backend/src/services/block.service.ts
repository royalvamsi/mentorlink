import { Types, type ClientSession } from 'mongoose'
import UserBlock from '../models/UserBlock'
import User from '../models/User'
import MentorshipRequest from '../models/MentorshipRequest'
import { AppError } from '../utils/AppError'
import { withOptionalTransaction } from '../utils/dbTransaction'
import { recordAuditLog } from './audit.service'
import { evictMatchingCache } from './matching.service'

export class BlockServiceError extends AppError {
  constructor(statusCode: number, message: string, code?: string) {
    super(statusCode, message, true, code)
    this.name = 'BlockServiceError'
  }
}

export async function isBlockedBetween(
  userA: string,
  userB: string,
  session?: ClientSession | null
): Promise<boolean> {
  if (!Types.ObjectId.isValid(userA) || !Types.ObjectId.isValid(userB)) return false
  const oidA = new Types.ObjectId(userA)
  const oidB = new Types.ObjectId(userB)
  const query = UserBlock.findOne({
    $or: [
      { blockerId: oidA, blockedId: oidB },
      { blockerId: oidB, blockedId: oidA },
    ],
  }).select('_id')
  if (session) query.session(session)
  const match = await query.lean()
  return Boolean(match)
}

export async function getBlockedUserIds(userId: string): Promise<Set<string>> {
  if (!Types.ObjectId.isValid(userId)) return new Set()
  const oid = new Types.ObjectId(userId)
  const blocks = await UserBlock.find({
    $or: [{ blockerId: oid }, { blockedId: oid }],
  })
    .select('blockerId blockedId')
    .lean()

  const ids = new Set<string>()
  for (const b of blocks) {
    const blocker = b.blockerId.toString()
    const blocked = b.blockedId.toString()
    if (blocker !== userId) ids.add(blocker)
    if (blocked !== userId) ids.add(blocked)
  }
  return ids
}

export async function blockUser(
  blockerId: string,
  blockerRole: string,
  targetUserId: string,
  reason?: string,
  correlationId?: string
) {
  if (!Types.ObjectId.isValid(blockerId) || !Types.ObjectId.isValid(targetUserId)) {
    throw new BlockServiceError(400, 'Invalid user ID', 'INVALID_ID')
  }
  if (blockerId === targetUserId) {
    throw new BlockServiceError(400, 'You cannot block your own account')
  }

  const target = await User.findById(targetUserId).select('_id name role').lean()
  if (!target) {
    throw new BlockServiceError(404, 'Target user not found')
  }

  const blockerOid = new Types.ObjectId(blockerId)
  const targetOid = new Types.ObjectId(targetUserId)
  const cleanReason = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 300) : undefined

  const { result: block } = await withOptionalTransaction(async (session) => {
    const upserted = await UserBlock.findOneAndUpdate(
      { blockerId: blockerOid, blockedId: targetOid },
      {
        $setOnInsert: {
          blockerId: blockerOid,
          blockedId: targetOid,
        },
        ...(cleanReason ? { $set: { reason: cleanReason } } : {}),
      },
      { upsert: true, returnDocument: 'after', ...(session ? { session } : {}) }
    )

    // Atomically cancel pending mentorship requests so concurrent acceptRequest serializes on request lock
    await MentorshipRequest.updateMany(
      {
        status: 'PENDING',
        $or: [
          { menteeId: blockerOid, mentorId: targetOid },
          { menteeId: targetOid, mentorId: blockerOid },
        ],
      },
      { $set: { status: 'CANCELLED' } },
      session ? { session } : undefined
    )

    await recordAuditLog(
      {
        actorId: blockerId,
        actorRole: blockerRole,
        action: 'USER_BLOCKED',
        targetType: 'BLOCK',
        targetId: targetUserId,
        correlationId,
        metadata: { ...(cleanReason ? { reason: cleanReason } : {}) },
      },
      session
    )

    return upserted
  })

  evictMatchingCache(blockerId)
  evictMatchingCache(targetUserId)

  return block
}

export async function unblockUser(
  blockerId: string,
  blockerRole: string,
  targetUserId: string,
  correlationId?: string
) {
  if (!Types.ObjectId.isValid(blockerId) || !Types.ObjectId.isValid(targetUserId)) {
    throw new BlockServiceError(400, 'Invalid user ID', 'INVALID_ID')
  }

  const deleted = await UserBlock.findOneAndDelete({
    blockerId: new Types.ObjectId(blockerId),
    blockedId: new Types.ObjectId(targetUserId),
  })
  if (!deleted) {
    throw new BlockServiceError(404, 'Block record not found')
  }

  await recordAuditLog({
    actorId: blockerId,
    actorRole: blockerRole,
    action: 'USER_UNBLOCKED',
    targetType: 'BLOCK',
    targetId: targetUserId,
    correlationId,
  }).catch(() => {})

  evictMatchingCache(blockerId)
  evictMatchingCache(targetUserId)

  return { unblocked: true }
}

export async function listBlockedUsers(blockerId: string) {
  if (!Types.ObjectId.isValid(blockerId)) {
    throw new BlockServiceError(400, 'Invalid user ID', 'INVALID_ID')
  }

  return UserBlock.find({ blockerId: new Types.ObjectId(blockerId) })
    .populate('blockedId', 'name role')
    .sort({ createdAt: -1 })
    .lean()
}
