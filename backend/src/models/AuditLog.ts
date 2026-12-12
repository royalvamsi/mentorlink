import { Schema, model, Document, Types } from 'mongoose'

export const AUDIT_ACTIONS = [
  'ADMIN_BOOTSTRAP',
  'USER_ROLE_CHANGE',
  'USER_STATUS_CHANGE',
  'REPORT_RESOLVED',
  'POST_DELETED',
  'COMMENT_DELETED',
  'ADMIN_ACCESS_DENIED',
  'MENTORSHIP_ENDED',
  'USER_BLOCKED',
  'USER_UNBLOCKED',
  'ACCOUNT_DELETION_REQUESTED',
  'DELETION_REQUEST_APPROVED',
  'DELETION_REQUEST_REJECTED',
  'OUTBOX_REPLAY',
  'FILE_QUARANTINED',
] as const

export type AuditAction = (typeof AUDIT_ACTIONS)[number]
export type AuditTargetType =
  | 'USER'
  | 'REPORT'
  | 'POST'
  | 'COMMENT'
  | 'MENTORSHIP'
  | 'BLOCK'
  | 'DELETION'
  | 'FILE'
  | 'OUTBOX'
  | 'SYSTEM'

export interface IAuditLog extends Document {
  actorId: Types.ObjectId | null
  actorRole: string
  action: AuditAction
  targetType: AuditTargetType
  targetId: string
  correlationId?: string
  metadata?: Record<string, unknown>
  createdAt: Date
  updatedAt: Date
}

const auditLogSchema = new Schema<IAuditLog>(
  {
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    actorRole: { type: String, required: true, trim: true, maxlength: 40 },
    action: { type: String, enum: AUDIT_ACTIONS, required: true, index: true },
    targetType: {
      type: String,
      enum: ['USER', 'REPORT', 'POST', 'COMMENT', 'MENTORSHIP', 'BLOCK', 'DELETION', 'FILE', 'OUTBOX', 'SYSTEM'],
      required: true,
    },
    targetId: { type: String, required: true, trim: true, maxlength: 128, index: true },
    correlationId: { type: String, trim: true, maxlength: 128 },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
)

auditLogSchema.index({ createdAt: -1 })
auditLogSchema.index({ action: 1, createdAt: -1 })

const AuditLog = model<IAuditLog>('AuditLog', auditLogSchema)
export default AuditLog
