import { Schema, model, Document, Types } from 'mongoose'

export interface IUserBlock extends Document {
  blockerId: Types.ObjectId
  blockedId: Types.ObjectId
  reason?: string
  createdAt: Date
  updatedAt: Date
}

const userBlockSchema = new Schema<IUserBlock>(
  {
    blockerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    blockedId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    reason: { type: String, trim: true, maxlength: 300 },
  },
  { timestamps: true }
)

userBlockSchema.index({ blockerId: 1, blockedId: 1 }, { unique: true, name: 'blocker_blocked_unique' })
userBlockSchema.index({ blockedId: 1, blockerId: 1 })

const UserBlock = model<IUserBlock>('UserBlock', userBlockSchema)
export default UserBlock
