import { Schema, model, Document, Types } from 'mongoose'

export const NOTIFICATION_TYPES = [
  'MENTORSHIP_REQUEST',
  'REQUEST_ACCEPTED',
  'REQUEST_DECLINED',
  'MENTORSHIP_ENDED',
  'BOOKING_CONFIRMED',
  'BOOKING_CANCELLED',
  'BOOKING_REMINDER',
  'NEW_MESSAGE',
  'FEEDBACK_RECEIVED',
  'GOAL_COMPLETED',
  'FORUM_REPLY',
  'SYSTEM',
] as const

export type NotificationType = (typeof NOTIFICATION_TYPES)[number]

export interface INotification extends Document {
  userId: Types.ObjectId      // recipient
  type: NotificationType
  title: string
  body: string
  read: boolean
  link?: string               // frontend route to navigate to
  meta?: Record<string, unknown>
  dedupeKey?: string
  createdAt: Date
  updatedAt: Date
}

const notificationSchema = new Schema<INotification>(
  {
    userId:    { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type:      { type: String, enum: NOTIFICATION_TYPES, required: true },
    title:     { type: String, required: true, trim: true, maxlength: 200 },
    body:      { type: String, required: true, trim: true, maxlength: 500 },
    read:      { type: Boolean, default: false, index: true },
    link:      { type: String },
    meta:      { type: Schema.Types.Mixed },
    dedupeKey: { type: String, trim: true, maxlength: 160 },
  },
  { timestamps: true }
)

notificationSchema.index({ userId: 1, read: 1, createdAt: -1 })
notificationSchema.index(
  { userId: 1, dedupeKey: 1 },
  {
    unique: true,
    name: 'notification_user_dedupe_unique',
    partialFilterExpression: {
      dedupeKey: { $exists: true, $type: 'string' },
    },
  }
)

const Notification = model<INotification>('Notification', notificationSchema)
export default Notification
