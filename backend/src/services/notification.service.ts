import Notification, { type NotificationType, type INotification } from '../models/Notification'
import NotificationOutbox from '../models/NotificationOutbox'
import { Types, type ClientSession } from 'mongoose'
import { logger } from '../utils/logger'
import { AppError } from '../utils/AppError'
import { recordOutboxMetric } from '../utils/telemetry'

// Optional: Server reference for emitting real-time notifications
let _io: import('socket.io').Server | null = null

export function setIo(io: import('socket.io').Server) {
  _io = io
}

export interface CreateNotificationOptions {
  dedupeKey?: string
  session?: ClientSession | null
}

function emitSocketNotification(userId: string, notification: INotification): void {
  if (!_io) return
  _io.to(`user:${userId}`).emit('notification', {
    _id: String(notification._id),
    type: notification.type,
    title: notification.title,
    body: notification.body,
    link: notification.link,
    createdAt: notification.createdAt,
  })
}

async function upsertNotificationDoc(
  userId: string,
  type: NotificationType,
  title: string,
  body: string,
  link?: string,
  meta?: Record<string, unknown>,
  dedupeKey?: string,
  session?: ClientSession | null
): Promise<{ notification: INotification; duplicate: boolean }> {
  const userOid = new Types.ObjectId(userId)

  if (dedupeKey) {
    const existingQuery = Notification.findOne({ userId: userOid, dedupeKey })
    if (session) existingQuery.session(session)
    const existing = await existingQuery
    if (existing) {
      return { notification: existing, duplicate: true }
    }
  }

  try {
    const docs = await Notification.create(
      [
        {
          userId: userOid,
          type,
          title,
          body,
          link,
          meta,
          ...(dedupeKey ? { dedupeKey } : {}),
        },
      ],
      session ? { session } : undefined
    )
    return { notification: docs[0]!, duplicate: false }
  } catch (err: unknown) {
    if ((err as { code?: number })?.code === 11000 && dedupeKey) {
      const existingQuery = Notification.findOne({ userId: userOid, dedupeKey })
      if (session) existingQuery.session(session)
      const existing = await existingQuery
      if (existing) {
        return { notification: existing, duplicate: true }
      }
    }
    throw err
  }
}

/**
 * Enqueues a transactional outbox record inside an active DB session so
 * committed domain state changes never silently drop notifications.
 */
export async function enqueueTransactionalNotification(
  userId: string,
  type: NotificationType,
  title: string,
  body: string,
  link?: string,
  meta?: Record<string, unknown>,
  options: CreateNotificationOptions = {}
) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError(400, 'Invalid recipient ID')
  }
  if (NotificationOutbox.db.readyState !== 1 && process.env['NODE_ENV'] !== 'production') {
    return null
  }
  const recipientId = new Types.ObjectId(userId)
  const dedupeKey = options.dedupeKey?.trim() || undefined

  if (dedupeKey) {
    const existingQuery = NotificationOutbox.findOne({ recipientId, dedupeKey })
    if (options.session) existingQuery.session(options.session)
    const existing = await existingQuery
    if (existing) return existing
  }

  try {
    const docs = await NotificationOutbox.create(
      [
        {
          recipientId,
          type,
          title,
          body,
          link,
          meta,
          ...(dedupeKey ? { dedupeKey } : {}),
          status: 'PENDING',
          attempts: 0,
          nextRetryAt: new Date(),
        },
      ],
      options.session ? { session: options.session } : undefined
    )
    return docs[0]!
  } catch (err: unknown) {
    if ((err as { code?: number })?.code === 11000 && dedupeKey) {
      const existingQuery = NotificationOutbox.findOne({ recipientId, dedupeKey })
      if (options.session) existingQuery.session(options.session)
      const existing = await existingQuery
      if (existing) return existing
    }
    throw err
  }
}

let isProcessingOutbox = false

/**
 * Processes pending or failed outbox entries reliably with idempotency protection
 * and an overlapping-worker execution lock.
 */
export async function processPendingNotificationOutbox(limit = 25): Promise<{
  processed: number
  sent: number
  failed: number
}> {
  if (NotificationOutbox.db.readyState !== 1 && process.env['NODE_ENV'] !== 'production') {
    return { processed: 0, sent: 0, failed: 0 }
  }
  if (isProcessingOutbox) {
    return { processed: 0, sent: 0, failed: 0 }
  }
  isProcessingOutbox = true
  try {
    const now = new Date()
    const dueEntries = await NotificationOutbox.find({
      status: { $in: ['PENDING', 'FAILED'] },
      attempts: { $lt: 5 },
      nextRetryAt: { $lte: now },
    })
      .sort({ createdAt: 1, _id: 1 })
      .limit(limit)

    let sent = 0
    let failed = 0

    for (const entry of dueEntries) {
      try {
        const { notification, duplicate } = await upsertNotificationDoc(
          entry.recipientId.toString(),
          entry.type,
          entry.title,
          entry.body,
          entry.link,
          entry.meta,
          entry.dedupeKey
        )
        if (!duplicate) {
          emitSocketNotification(entry.recipientId.toString(), notification)
        }
        entry.status = 'SENT'
        entry.attempts += 1
        entry.dispatchedAt = new Date()
        entry.lastError = undefined
        await entry.save()
        sent += 1
      } catch (err) {
        failed += 1
        entry.attempts += 1
        entry.status = 'FAILED'
        entry.lastError = err instanceof Error ? err.message.slice(0, 480) : 'Outbox dispatch failed'
        entry.nextRetryAt = new Date(Date.now() + Math.min(60_000, 1000 * Math.pow(2, entry.attempts)))
        await entry.save().catch(() => {})
        logger.error('[NotificationOutbox] Failed to deliver outbox notification', {
          outboxId: entry.id,
          recipientId: entry.recipientId.toString(),
          type: entry.type,
          attempts: entry.attempts,
          error: entry.lastError,
        })
      }
    }

    if (sent > 0 || failed > 0) {
      recordOutboxMetric(sent, failed)
    }
    return { processed: dueEntries.length, sent, failed }
  } finally {
    isProcessingOutbox = false
  }
}

export async function getOutboxStatusSummary(): Promise<{
  pending: number
  failed: number
  deadLettered: number
  sent: number
}> {
  const [pending, failed, deadLettered, sent] = await Promise.all([
    NotificationOutbox.countDocuments({ status: 'PENDING' }),
    NotificationOutbox.countDocuments({ status: 'FAILED', attempts: { $lt: 5 } }),
    NotificationOutbox.countDocuments({ status: 'FAILED', attempts: { $gte: 5 } }),
    NotificationOutbox.countDocuments({ status: 'SENT' }),
  ])
  return { pending, failed, deadLettered, sent }
}

/**
 * Controlled operator replay of failed / dead-lettered notification outbox entries.
 */
export async function replayFailedOutboxEntries(limit = 25) {
  const reset = await NotificationOutbox.updateMany(
    { status: 'FAILED' },
    { $set: { attempts: 0, nextRetryAt: new Date() } }
  )
  const dispatch = await processPendingNotificationOutbox(limit)
  return {
    resetCount: reset.modifiedCount,
    ...dispatch,
  }
}

// ─── Create (Direct or Deduplicated) ─────────────────────────────────────────

export async function createNotification(
  userId: string,
  type: NotificationType,
  title: string,
  body: string,
  link?: string,
  meta?: Record<string, unknown>,
  options: CreateNotificationOptions = {}
) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError(400, 'Invalid recipient ID')
  }

  try {
    const { notification, duplicate } = await upsertNotificationDoc(
      userId,
      type,
      title,
      body,
      link,
      meta,
      options.dedupeKey,
      options.session
    )

    if (!duplicate && !options.session) {
      emitSocketNotification(userId, notification)
    }

    return notification
  } catch (err) {
    logger.error('[NotificationService] Failed to persist notification; queuing recovery', {
      recipientId: userId,
      type,
      error: err instanceof Error ? err.message : String(err),
    })
    if (!options.session) {
      await enqueueTransactionalNotification(userId, type, title, body, link, meta, options).catch(
        (outboxErr) => {
          logger.error('[NotificationService] Outbox fallback also failed', {
            recipientId: userId,
            type,
            error: outboxErr instanceof Error ? outboxErr.message : String(outboxErr),
          })
        }
      )
    }
    throw err
  }
}

// ─── Fetch & Ownership Mutations ─────────────────────────────────────────────

export async function getNotifications(userId: string, onlyUnread = false) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError(400, 'Invalid user ID')
  }
  const filter: Record<string, unknown> = { userId: new Types.ObjectId(userId) }
  if (onlyUnread) filter['read'] = false
  return Notification.find(filter).sort({ createdAt: -1, _id: -1 }).limit(50).lean()
}

export async function getUnreadCount(userId: string) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError(400, 'Invalid user ID')
  }
  return Notification.countDocuments({ userId: new Types.ObjectId(userId), read: false })
}

export async function markRead(id: string, userId: string) {
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(userId)) {
    throw new AppError(400, 'Invalid identifier')
  }
  return Notification.findOneAndUpdate(
    { _id: new Types.ObjectId(id), userId: new Types.ObjectId(userId) },
    { read: true },
    { returnDocument: 'after' }
  )
}

export async function markAllRead(userId: string) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError(400, 'Invalid user ID')
  }
  await Notification.updateMany({ userId: new Types.ObjectId(userId), read: false }, { read: true })
}

export async function deleteNotification(id: string, userId: string) {
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(userId)) {
    throw new AppError(400, 'Invalid identifier')
  }
  await Notification.findOneAndDelete({
    _id: new Types.ObjectId(id),
    userId: new Types.ObjectId(userId),
  })
}
