import Conversation from '../models/Conversation'
import Message from '../models/Message'
import User from '../models/User'
import { Types } from 'mongoose'
import { AppError } from '../utils/AppError'

export class ChatServiceError extends AppError {
  constructor(statusCode: number, message: string, code?: string) {
    super(statusCode, message, true, code)
    this.name = 'ChatServiceError'
  }
}

export async function getOrCreateConversation(userId1: string, userId2: string) {
  if (userId1 === userId2) {
    throw new ChatServiceError(400, 'Cannot start a conversation with yourself')
  }
  if (!Types.ObjectId.isValid(userId1) || !Types.ObjectId.isValid(userId2)) {
    throw new ChatServiceError(400, 'Invalid user ID')
  }

  const targetUser = await User.findById(userId2)
  if (!targetUser) {
    throw new ChatServiceError(404, 'User not found')
  }

  const existing = await Conversation.findOne({
    participants: { $all: [new Types.ObjectId(userId1), new Types.ObjectId(userId2)], $size: 2 }
  }).populate('participants', 'name email role')

  if (existing) return existing

  const conv = await Conversation.create({
    participants: [new Types.ObjectId(userId1), new Types.ObjectId(userId2)]
  })

  return Conversation.findById(conv._id).populate('participants', 'name email role')
}

export async function getMyConversations(userId: string) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new ChatServiceError(400, 'Invalid user ID')
  }
  return Conversation.find({ participants: new Types.ObjectId(userId) })
    .populate('participants', 'name email role')
    .sort({ lastMessageAt: -1, updatedAt: -1 })
    .lean()
}

export async function getMessages(
  conversationId: string,
  userId: string,
  page = 1,
  limit = 30,
  after?: string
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
    return Message.find({
      conversationId: new Types.ObjectId(conversationId),
      createdAt: { $gt: afterDate },
    })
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

