import { Schema, model, Document, Types } from 'mongoose'

export interface IConversation extends Document {
  participants: Types.ObjectId[]
  participantKey?: string
  mentorshipId?: Types.ObjectId
  lastMessage?: string
  lastMessageAt?: Date
  createdAt: Date
  updatedAt: Date
}

export function buildParticipantKey(userId1: string, userId2: string): string {
  return [userId1.toString(), userId2.toString()].sort().join(':')
}

const conversationSchema = new Schema<IConversation>(
  {
    participants: [{ type: Schema.Types.ObjectId, ref: 'User', required: true }],
    participantKey: { type: String, trim: true },
    mentorshipId: { type: Schema.Types.ObjectId, ref: 'Mentorship' },
    lastMessage: { type: String },
    lastMessageAt: { type: Date },
  },
  { timestamps: true }
)

conversationSchema.index({ participants: 1 })
conversationSchema.index(
  { participantKey: 1 },
  {
    unique: true,
    name: 'participantKey_unique',
    partialFilterExpression: {
      participantKey: { $exists: true, $type: 'string' },
    },
  }
)

const Conversation = model<IConversation>('Conversation', conversationSchema)
export default Conversation
