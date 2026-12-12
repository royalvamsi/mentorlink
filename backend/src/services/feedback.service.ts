import Feedback from '../models/Feedback'
import Booking from '../models/Booking'
import { Types } from 'mongoose'
import { AppError } from '../utils/AppError'
import { withOptionalTransaction } from '../utils/dbTransaction'
import {
  enqueueTransactionalNotification,
  processPendingNotificationOutbox,
} from './notification.service'
import { evictMatchingCache } from './matching.service'
import { logger } from '../utils/logger'

export class FeedbackError extends AppError {
  constructor(statusCode: number, message: string, code?: string) {
    super(statusCode, message, true, code)
    this.name = 'FeedbackError'
  }
}

export async function submitFeedback(
  bookingId: string,
  reviewerId: string,
  rating: number,
  comment?: string,
  isPublic = true
) {
  if (!Types.ObjectId.isValid(bookingId) || !Types.ObjectId.isValid(reviewerId)) {
    throw new FeedbackError(400, 'Invalid identifier format', 'INVALID_ID')
  }
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating < 1 || rating > 5) {
    throw new FeedbackError(400, 'Rating must be between 1 and 5')
  }

  const { result: feedback } = await withOptionalTransaction(async (session) => {
    const bookingQuery = Booking.findById(bookingId)
    if (session) bookingQuery.session(session)
    const booking = await bookingQuery
    if (!booking) throw new FeedbackError(404, 'Booking not found')
    if (booking.status !== 'COMPLETED') {
      throw new FeedbackError(400, 'Feedback can only be submitted for completed sessions')
    }

    const isMentor = booking.mentorId.toString() === reviewerId
    const isMentee = booking.menteeId.toString() === reviewerId
    if (!isMentor && !isMentee) throw new FeedbackError(403, 'Access denied')

    const revieweeId = isMentor ? booking.menteeId : booking.mentorId

    try {
      const created = await Feedback.create(
        [
          {
            bookingId: new Types.ObjectId(bookingId),
            reviewerId: new Types.ObjectId(reviewerId),
            revieweeId,
            mentorshipId: booking.mentorshipId,
            rating,
            comment: typeof comment === 'string' ? comment.trim().slice(0, 1000) : undefined,
            isPublic,
          },
        ],
        session ? { session } : undefined
      )
      const fb = created[0]!

      await enqueueTransactionalNotification(
        revieweeId.toString(),
        'FEEDBACK_RECEIVED',
        'New Session Feedback Received',
        `You received a ${rating}/5 rating for your completed session.`,
        '/feedback',
        { feedbackId: fb.id, bookingId },
        { dedupeKey: `feedback:${fb.id}`, session }
      )

      return fb
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        throw new FeedbackError(409, 'You have already submitted feedback for this session')
      }
      throw err
    }
  })

  await processPendingNotificationOutbox().catch((err) =>
    logger.error('[Feedback] Outbox dispatch failed on submitFeedback', { error: err })
  )

  evictMatchingCache()

  return feedback
}

export async function getUserFeedback(userId: string) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new FeedbackError(400, 'Invalid user ID', 'INVALID_ID')
  }
  return Feedback.find({ revieweeId: new Types.ObjectId(userId), isPublic: true })
    .populate('reviewerId', 'name role')
    .populate('bookingId', 'startTime endTime')
    .sort({ createdAt: -1 })
    .lean()
}

export async function getUserAverageRating(userId: string) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new FeedbackError(400, 'Invalid user ID', 'INVALID_ID')
  }
  const result = await Feedback.aggregate([
    { $match: { revieweeId: new Types.ObjectId(userId), isPublic: true } },
    { $group: { _id: null, avgRating: { $avg: '$rating' }, count: { $sum: 1 } } },
  ])
  if (!result.length) return { avgRating: null, count: 0 }
  return { avgRating: Number(result[0].avgRating.toFixed(1)), count: result[0].count as number }
}

export async function getMySubmittedFeedback(reviewerId: string) {
  if (!Types.ObjectId.isValid(reviewerId)) {
    throw new FeedbackError(400, 'Invalid user ID', 'INVALID_ID')
  }
  return Feedback.find({ reviewerId: new Types.ObjectId(reviewerId) })
    .populate('revieweeId', 'name role')
    .populate('bookingId', 'startTime endTime')
    .sort({ createdAt: -1 })
    .lean()
}
