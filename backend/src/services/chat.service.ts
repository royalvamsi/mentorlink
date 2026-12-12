import Conversation, { buildParticipantKey } from '../models/Conversation'
import Message from '../models/Message'
import User from '../models/User'
import { Types, type ClientSession } from 'mongoose'
import { AppError } from '../utils/AppError'
import { TransientTransactionConflictError } from '../utils/dbTransaction'
import { isBlockedBetween } from './block.service'

function isParticipantKeyDuplicateError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: number; keyPattern?: Record<string, unknown>; message?: string }
  if (e.code !== 11000) return false
  if (e.keyPattern && 'participantKey' in e.keyPattern) return true
  return typeof e.message === 'string' && e.message.includes('participantKey')
}

export class ChatServiceError extends AppError {
  constructor(statusCode: number, message: string, code?: string) {
    super(statusCode, message, true, code)
    this.name = 'ChatServiceError'
  }
}

export async function getOrCreateConversation(
  userId1: string,
  userId2: string,
  options: { mentorshipId?: Types.ObjectId; session?: ClientSession | null } = {}
) {
  if (userId1 === userId2) {
    throw new ChatServiceError(400, 'Cannot start a conversation with yourself')
  }
  if (!Types.ObjectId.isValid(userId1) || !Types.ObjectId.isValid(userId2)) {
    throw new ChatServiceError(400, 'Invalid user ID')
  }
  if (await isBlockedBetween(userId1, userId2, options.session)) {
    throw new ChatServiceError(403, 'Messaging is unavailable due to an active user block')
  }

  const targetQuery = User.findById(userId2).select('_id isActive')
  if (options.session) targetQuery.session(options.session)
  const targetUser = await targetQuery
  if (!targetUser) {
    throw new ChatServiceError(404, 'User not found')
  }

  const participantKey = buildParticipantKey(userId1, userId2)
  const [sortedA, sortedB] = [userId1, userId2].sort()
  const sortedParticipantOids = [new Types.ObjectId(sortedA), new Types.ObjectId(sortedB)]

  const existingQuery = Conversation.findOne({
    $or: [
      { participantKey },
      { participants: { $all: sortedParticipantOids, $size: 2 } },
    ],
  }).populate('participants', 'name role')
  if (options.session) existingQuery.session(options.session)
  const existing = await existingQuery

  if (existing) {
    // Lazily populate canonical participantKey on legacy conversations if absent
    if (!existing.participantKey) {
      if (options.session) {
        try {
          await Conversation.updateOne(
            { _id: existing._id, participantKey: { $exists: false } },
            { $set: { participantKey } },
            { session: options.session }
          )
        } catch (err: unknown) {
          if (isParticipantKeyDuplicateError(err)) {
            throw new TransientTransactionConflictError(
              'Legacy conversation participantKey backfill conflicted inside active transaction'
            )
          }
          throw err
        }
      } else {
        await Conversation.updateOne(
          { _id: existing._id, participantKey: { $exists: false } },
          { $set: { participantKey } }
        ).catch(() => { })
      }
    }
    return existing
  }

  if (targetUser.isActive === false) {
    throw new ChatServiceError(403, 'Cannot start a new conversation with a suspended user')
  }

  try {
    const upserted = await Conversation.findOneAndUpdate(
      { participantKey },
      {
        $setOnInsert: {
          participants: sortedParticipantOids,
          participantKey,
          ...(options.mentorshipId ? { mentorshipId: options.mentorshipId } : {}),
        },
      },
      {
        upsert: true,
        returnDocument: 'after',
        ...(options.session ? { session: options.session } : {}),
      }
    ).populate('participants', 'name role')
    return upserted
  } catch (err: unknown) {
    if (isParticipantKeyDuplicateError(err)) {
      if (options.session) {
        // Server-side transaction is already aborted after E11000; never query on options.session.
        throw new TransientTransactionConflictError(
          'Conversation creation raced on participantKey inside active transaction'
        )
      }
      return Conversation.findOne({ participantKey }).populate('participants', 'name role')
    }
    throw err
  }
}

export async function getMyConversations(userId: string) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new ChatServiceError(400, 'Invalid user ID')
  }
  return Conversation.find({ participants: new Types.ObjectId(userId) })
    .populate('participants', 'name role')
    .sort({ lastMessageAt: -1, updatedAt: -1 })
    .lean()
}

export async function getMessages(
  conversationId: string,
  userId: string,
  page = 1,
  limit = 30,
  after?: string,
  afterId?: string
) {
  if (!Types.ObjectId.isValid(conversationId)) {
    throw new ChatServiceError(400, 'Invalid conversation ID')
  }
  const conversation = await Conversation.findById(conversationId)
  if (!conversation) throw new ChatServiceError(404, 'Conversation not found')
  const isParticipant = conversation.participants.some((p) => p.toString() === userId)
  if (!isParticipant) throw new ChatServiceError(403, 'Access denied')

  const safeLimit = Math.min(Math.max(1, Number.isFinite(limit) ? limit : 30), 100)
  const safePage = Math.max(1, Number.isFinite(page) ? page : 1)

  if (after) {
    const afterDate = new Date(after)
    if (Number.isNaN(afterDate.getTime())) {
      throw new ChatServiceError(400, 'Invalid "after" timestamp filter')
    }
    const filter: Record<string, unknown> =
      afterId && Types.ObjectId.isValid(afterId)
        ? {
          conversationId: new Types.ObjectId(conversationId),
          $or: [
            { createdAt: { $gt: afterDate } },
            { createdAt: afterDate, _id: { $gt: new Types.ObjectId(afterId) } },
          ],
        }
        : {
          // $gte avoids skipping same-millisecond messages when no afterId tie-breaker is provided;
          // frontend cleanly deduplicates by _id and clientMessageId.
          conversationId: new Types.ObjectId(conversationId),
          createdAt: { $gte: afterDate },
        }

    return Message.find(filter)
      .sort({ createdAt: 1, _id: 1 })
      .limit(safeLimit)
      .populate('senderId', 'name role')
      .lean()
  }

  const skip = (safePage - 1) * safeLimit
  const messages = await Message.find({ conversationId: new Types.ObjectId(conversationId) })
    .sort({ createdAt: -1, _id: -1 })
    .skip(skip)
    .limit(safeLimit)
    .populate('senderId', 'name role')
    .lean()
  return messages.reverse()
}

export async function saveMessageIdempotent(
  conversationId: string,
  senderId: string,
  content: string,
  clientMessageId?: string
): Promise<{
  message: Record<string, unknown> | null
  duplicate: boolean
  recipientIds: string[]
}> {
  if (!Types.ObjectId.isValid(conversationId)) {
    throw new ChatServiceError(400, 'Invalid conversation ID')
  }
  if (!Types.ObjectId.isValid(senderId)) {
    throw new ChatServiceError(400, 'Invalid sender ID')
  }
  const trimmed = typeof content === 'string' ? content.trim() : ''
  if (!trimmed) {
    throw new ChatServiceError(400, 'Message content cannot be empty')
  }
  if (trimmed.length > 2000) {
    throw new ChatServiceError(400, 'Message exceeds 2000 character limit')
  }

  const normalizedClientId =
    typeof clientMessageId === 'string' && clientMessageId.trim().length > 0
      ? clientMessageId.trim().slice(0, 128)
      : undefined

  const conversation = await Conversation.findById(conversationId)
  if (!conversation) throw new ChatServiceError(404, 'Conversation not found')
  const isParticipant = conversation.participants.some((p) => p.toString() === senderId)
  if (!isParticipant) throw new ChatServiceError(403, 'Access denied')

  const recipientIds = conversation.participants
    .map((p) => p.toString())
    .filter((id) => id !== senderId)

  for (const rid of recipientIds) {
    if (await isBlockedBetween(senderId, rid)) {
      throw new ChatServiceError(403, 'Messaging is unavailable due to an active user block')
    }
  }

  if (normalizedClientId) {
    const existing = await Message.findOne({
      conversationId: new Types.ObjectId(conversationId),
      senderId: new Types.ObjectId(senderId),
      clientMessageId: normalizedClientId,
    })
      .populate('senderId', 'name role')
      .lean()
    if (existing) {
      return {
        message: existing as unknown as Record<string, unknown>,
        duplicate: true,
        recipientIds,
      }
    }
  }

  let messageId: Types.ObjectId
  try {
    const message = await Message.create({
      conversationId: new Types.ObjectId(conversationId),
      senderId: new Types.ObjectId(senderId),
      content: trimmed,
      ...(normalizedClientId ? { clientMessageId: normalizedClientId } : {}),
      readBy: [new Types.ObjectId(senderId)],
    })
    messageId = message._id as Types.ObjectId
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code
    if (code === 11000 && normalizedClientId) {
      const existing = await Message.findOne({
        conversationId: new Types.ObjectId(conversationId),
        senderId: new Types.ObjectId(senderId),
        clientMessageId: normalizedClientId,
      })
        .populate('senderId', 'name role')
        .lean()
      if (existing) {
        return {
          message: existing as unknown as Record<string, unknown>,
          duplicate: true,
          recipientIds,
        }
      }
    }
    throw err
  }

  await Conversation.updateOne(
    { _id: conversation._id },
    { $set: { lastMessage: trimmed, lastMessageAt: new Date() } }
  )

  const populated = await Message.findById(messageId).populate('senderId', 'name role').lean()
  return {
    message: populated as unknown as Record<string, unknown>,
    duplicate: false,
    recipientIds,
  }
}

export async function saveMessage(
  conversationId: string,
  senderId: string,
  content: string,
  clientMessageId?: string
) {
  const { message } = await saveMessageIdempotent(conversationId, senderId, content, clientMessageId)
  return message
}

export async function markRead(conversationId: string, userId: string) {
  if (!Types.ObjectId.isValid(conversationId)) {
    throw new ChatServiceError(400, 'Invalid conversation ID')
  }
  const conversation = await Conversation.findById(conversationId)
  if (!conversation) throw new ChatServiceError(404, 'Conversation not found')
  const isParticipant = conversation.participants.some((p) => p.toString() === userId)
  if (!isParticipant) throw new ChatServiceError(403, 'Access denied')

  await Message.updateMany(
    { conversationId: new Types.ObjectId(conversationId), readBy: { $ne: new Types.ObjectId(userId) } },
    { $addToSet: { readBy: new Types.ObjectId(userId) } }
  )
}

export async function getUnreadCount(userId: string): Promise<Record<string, number>> {
  if (!Types.ObjectId.isValid(userId)) {
    throw new ChatServiceError(400, 'Invalid user ID')
  }
  const userObjectId = new Types.ObjectId(userId)
  const conversations = await Conversation.find({ participants: userObjectId })
    .select('_id')
    .lean()

  const convIds = conversations.map((c) => c._id as Types.ObjectId)
  if (!convIds.length) return {}

  const results = await Message.aggregate<{ _id: Types.ObjectId; count: number }>([
    {
      $match: {
        conversationId: { $in: convIds },
        senderId: { $ne: userObjectId },
        readBy: { $ne: userObjectId },
      },
    },
    {
      $group: {
        _id: '$conversationId',
        count: { $sum: 1 },
      },
    },
  ])

  const counts: Record<string, number> = {}
  for (const row of results) {
    if (row.count > 0) {
      counts[row._id.toString()] = row.count
    }
  }
  return counts
}

