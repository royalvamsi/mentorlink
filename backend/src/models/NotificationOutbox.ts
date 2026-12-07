import { Schema, model, Document, Types } from 'mongoose'
import { NOTIFICATION_TYPES, type NotificationType } from './Notification'

export type OutboxStatus = 'PENDING' | 'SENT' | 'FAILED'

export interface INotificationOutbox extends Document {
  recipientId: Types.ObjectId
  type: NotificationType
  title: string
  body: string
  link?: string
  meta?: Record<string, unknown>
  dedupeKey?: string
  status: OutboxStatus
  attempts: number
  lastError?: string
  nextRetryAt: Date
  dispatchedAt?: Date
  createdAt: Date
  updatedAt: Date
}

const notificationOutboxSchema = new Schema<INotificationOutbox>(
  {
    recipientId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, required: true, trim: true, maxlength: 500 },
    link: { type: String },
    meta: { type: Schema.Types.Mixed },
    dedupeKey: { type: String, trim: true, maxlength: 160 },
    status: {
      type: String,
      enum: ['PENDING', 'SENT', 'FAILED'],
      default: 'PENDING',
      index: true,
    },
    attempts: { type: Number, default: 0, min: 0 },
    lastError: { type: String, maxlength: 500 },
    nextRetryAt: { type: Date, default: Date.now, index: true },
    dispatchedAt: { type: Date },
  },
  { timestamps: true }
)

notificationOutboxSchema.index({ status: 1, nextRetryAt: 1 })
notificationOutboxSchema.index(
  { recipientId: 1, dedupeKey: 1 },
  {
    unique: true,
    name: 'outbox_recipient_dedupe_unique',
    partialFilterExpression: {
      dedupeKey: { $exists: true, $type: 'string' },
    },
  }
)

const NotificationOutbox = model<INotificationOutbox>(
  'NotificationOutbox',
  notificationOutboxSchema
)
export default NotificationOutbox
