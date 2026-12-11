import mongoose from 'mongoose'

// Import all 18 model modules (registering all 19 core Mongoose models including Post + Comment)
import './User'
import './Profile'
import './MentorshipRequest'
import './Mentorship'
import './Conversation'
import './Message'
import './Availability'
import './Booking'
import './Feedback'
import './SharedFile'
import './Forum'
import './Goal'
import './Notification'
import './NotificationOutbox'
import './Report'
import './AuditLog'
import './UserBlock'
import './DeletionRequest'

export const CORE_MODEL_NAMES = [
  'User',
  'Profile',
  'MentorshipRequest',
  'Mentorship',
  'Conversation',
  'Message',
  'Availability',
  'Booking',
  'Feedback',
  'SharedFile',
  'Post',
  'Comment',
  'Goal',
  'Notification',
  'NotificationOutbox',
  'Report',
  'AuditLog',
  'UserBlock',
  'DeletionRequest',
] as const

export const EXPECTED_MODEL_COUNT = CORE_MODEL_NAMES.length
export const EXPECTED_DECLARED_INDEX_COUNT = 79

/**
 * Verifies and returns all 19 core domain Mongoose model names, ignoring internal utility
 * lock schemas (e.g. `ScheduleLock`, `AdminGovernanceLock`) if loaded in the same process.
 */
export function registerAllModels(): string[] {
  const registered = new Set(mongoose.modelNames())
  for (const modelName of CORE_MODEL_NAMES) {
    if (!registered.has(modelName)) {
      throw new Error(`Core model '${modelName}' failed to register`)
    }
  }
  return [...CORE_MODEL_NAMES]
}
