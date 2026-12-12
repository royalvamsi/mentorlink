import { Schema, model, Document, Types } from 'mongoose'

export type DeletionRequestStatus =
  | 'PENDING'
  | 'APPROVED_FOR_RETENTION_HOLD'
  | 'REJECTED'
  | 'COMPLETED'
  | 'CANCELLED'

export interface IDeletionRequest extends Document {
  userId: Types.ObjectId
  reason?: string
  status: DeletionRequestStatus
  requestedAt: Date
  processedAt?: Date
  processedBy?: Types.ObjectId
  resolutionNote?: string
  createdAt: Date
  updatedAt: Date
}

const deletionRequestSchema = new Schema<IDeletionRequest>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    reason: { type: String, trim: true, maxlength: 500 },
    status: {
      type: String,
      enum: ['PENDING', 'APPROVED_FOR_RETENTION_HOLD', 'REJECTED', 'COMPLETED', 'CANCELLED'],
      default: 'PENDING',
      index: true,
    },
    requestedAt: { type: Date, default: Date.now },
    processedAt: { type: Date },
    processedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    resolutionNote: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true }
)

deletionRequestSchema.index(
  { userId: 1, status: 1 },
  { unique: true, name: 'deletion_user_pending_unique', partialFilterExpression: { status: 'PENDING' } }
)

const DeletionRequest = model<IDeletionRequest>('DeletionRequest', deletionRequestSchema)
export default DeletionRequest
