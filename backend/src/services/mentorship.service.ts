import MentorshipRequest from '../models/MentorshipRequest'
import Mentorship from '../models/Mentorship'
import User from '../models/User'
import { Types } from 'mongoose'
import {
  enqueueTransactionalNotification,
  processPendingNotificationOutbox,
} from './notification.service'
import { getOrCreateConversation } from './chat.service'
import { isBlockedBetween } from './block.service'
import { recordAuditLog } from './audit.service'
import { AppError } from '../utils/AppError'
import { withOptionalTransaction } from '../utils/dbTransaction'
import { logger } from '../utils/logger'

export class MentorshipServiceError extends AppError {
  constructor(statusCode: number, message: string, code?: string) {
    super(statusCode, message, true, code)
    this.name = 'MentorshipServiceError'
  }
}

function assertObjectId(id: string, label: string): Types.ObjectId {
  if (!id || !Types.ObjectId.isValid(id)) {
    throw new MentorshipServiceError(400, `Invalid ${label}`, 'INVALID_ID')
  }
  return new Types.ObjectId(id)
}

export async function sendRequest(menteeId: string, mentorId: string, message?: string) {
  const menteeOid = assertObjectId(menteeId, 'mentee ID')
  const mentorOid = assertObjectId(mentorId, 'mentor ID')

  if (menteeId === mentorId) {
    throw new MentorshipServiceError(400, 'You cannot send a mentorship request to yourself')
  }

  if (await isBlockedBetween(menteeId, mentorId)) {
    throw new MentorshipServiceError(403, 'Interaction is unavailable because a block is active between these users')
  }

  const [mentee, mentor] = await Promise.all([
    User.findById(menteeOid).select('name role isActive').lean(),
    User.findById(mentorOid).select('name role isActive').lean(),
  ])

  if (!mentee || mentee.isActive === false || mentee.role === 'ADMIN') {
    throw new MentorshipServiceError(403, 'Account is not eligible to send mentorship requests')
  }

  if (!mentor || !['SENIOR', 'ALUMNI'].includes(mentor.role) || mentor.isActive === false) {
    throw new MentorshipServiceError(404, 'Mentor not found')
  }

  const existing = await MentorshipRequest.findOne({
    menteeId: menteeOid,
    mentorId: mentorOid,
    status: 'PENDING',
  }).lean()
  if (existing) {
    throw new MentorshipServiceError(409, 'You already have a pending request with this mentor')
  }

  const activeMentorship = await Mentorship.findOne({
    menteeId: menteeOid,
    mentorId: mentorOid,
    status: 'ACTIVE',
  }).lean()
  if (activeMentorship) {
    throw new MentorshipServiceError(409, 'You already have an active mentorship with this mentor')
  }

  const req = await withOptionalTransaction(async (session) => {
    if (await isBlockedBetween(menteeId, mentorId, session)) {
      throw new MentorshipServiceError(
        403,
        'Interaction is unavailable because a block is active between these users'
      )
    }

    try {
      const created = await MentorshipRequest.create(
        [
          {
            menteeId: menteeOid,
            mentorId: mentorOid,
            message: typeof message === 'string' ? message.trim().slice(0, 500) : undefined,
          },
        ],
        session ? { session } : undefined
      )
      const doc = created[0]!

      await enqueueTransactionalNotification(
        mentorId,
        'MENTORSHIP_REQUEST',
        'New Mentorship Request',
        `${mentee.name} sent you a mentorship request.`,
        '/mentorships',
        { requestId: doc.id, menteeId },
        { dedupeKey: `mentorship_req:${doc.id}`, session }
      )

      return doc
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        throw new MentorshipServiceError(
          409,
          'You already have a pending request with this mentor'
        )
      }
      throw err
    }
  })

  await processPendingNotificationOutbox().catch((err) =>
    logger.error('[Mentorship] Outbox dispatch failed on sendRequest', { error: err })
  )

  return req.result
}

export async function cancelRequest(menteeId: string, requestId: string) {
  const menteeOid = assertObjectId(menteeId, 'mentee ID')
  const reqOid = assertObjectId(requestId, 'request ID')

  const existing = await MentorshipRequest.findById(reqOid)
  if (!existing) throw new MentorshipServiceError(404, 'Request not found')
  if (existing.menteeId.toString() !== menteeId) {
    throw new MentorshipServiceError(403, 'Forbidden')
  }

  const updated = await MentorshipRequest.findOneAndUpdate(
    { _id: reqOid, menteeId: menteeOid, status: 'PENDING' },
    { $set: { status: 'CANCELLED' } },
    { returnDocument: 'after' }
  )
  if (!updated) {
    throw new MentorshipServiceError(400, 'Only pending requests can be cancelled')
  }
  return updated
}

export async function acceptRequest(mentorId: string, requestId: string) {
  const mentorOid = assertObjectId(mentorId, 'mentor ID')
  const reqOid = assertObjectId(requestId, 'request ID')

  const mentor = await User.findById(mentorOid).select('name role isActive').lean()
  if (!mentor || !['SENIOR', 'ALUMNI'].includes(mentor.role) || mentor.isActive === false) {
    throw new MentorshipServiceError(403, 'Only active mentors can accept mentorship requests')
  }

  const { result } = await withOptionalTransaction(async (session) => {
    const existingQuery = MentorshipRequest.findById(reqOid)
    if (session) existingQuery.session(session)
    const existingReq = await existingQuery
    if (!existingReq) throw new MentorshipServiceError(404, 'Request not found')
    if (existingReq.mentorId.toString() !== mentorId) {
      throw new MentorshipServiceError(403, 'Forbidden')
    }
    if (existingReq.status !== 'PENDING') {
      throw new MentorshipServiceError(400, 'Request is no longer pending')
    }

    const menteeQuery = User.findById(existingReq.menteeId).select('isActive').lean()
    if (session) menteeQuery.session(session)
    const menteeDoc = await menteeQuery
    if (!menteeDoc || menteeDoc.isActive === false) {
      throw new MentorshipServiceError(400, 'Cannot accept request from an inactive user')
    }
    if (await isBlockedBetween(existingReq.menteeId.toString(), mentorId, session)) {
      throw new MentorshipServiceError(403, 'Cannot accept request while a block is active between these users')
    }

    const transitionedReq = await MentorshipRequest.findOneAndUpdate(
      { _id: reqOid, mentorId: mentorOid, status: 'PENDING' },
      { $set: { status: 'ACCEPTED' } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    )
    if (!transitionedReq) {
      throw new MentorshipServiceError(409, 'Request status changed concurrently')
    }

    const activeExistingQuery = Mentorship.findOne({
      menteeId: transitionedReq.menteeId,
      mentorId: transitionedReq.mentorId,
      status: 'ACTIVE',
    })
    if (session) activeExistingQuery.session(session)
    const activeExisting = await activeExistingQuery
    if (activeExisting) {
      throw new MentorshipServiceError(409, 'An active mentorship already exists between these users')
    }

    let mentorshipDoc
    try {
      const created = await Mentorship.create(
        [
          {
            menteeId: transitionedReq.menteeId,
            mentorId: transitionedReq.mentorId,
            requestId: transitionedReq._id,
            status: 'ACTIVE',
          },
        ],
        session ? { session } : undefined
      )
      mentorshipDoc = created[0]!
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        throw new MentorshipServiceError(409, 'An active mentorship already exists between these users')
      }
      throw err
    }

    // Ensure canonical 1-on-1 Conversation exists atomically inside the acceptance transaction
    await getOrCreateConversation(
      transitionedReq.menteeId.toString(),
      transitionedReq.mentorId.toString(),
      { mentorshipId: mentorshipDoc._id as Types.ObjectId, session }
    )

    await enqueueTransactionalNotification(
      transitionedReq.menteeId.toString(),
      'REQUEST_ACCEPTED',
      'Mentorship Request Accepted',
      `${mentor.name} accepted your mentorship request! You can now start messaging and booking sessions.`,
      '/mentorships',
      { requestId: transitionedReq.id, mentorshipId: mentorshipDoc.id },
      { dedupeKey: `mentorship_acc:${transitionedReq.id}`, session }
    )

    return { request: transitionedReq, mentorship: mentorshipDoc }
  })

  await processPendingNotificationOutbox().catch((err) =>
    logger.error('[Mentorship] Outbox dispatch failed on acceptRequest', { error: err })
  )

  return result
}

export async function rejectRequest(mentorId: string, requestId: string) {
  const mentorOid = assertObjectId(mentorId, 'mentor ID')
  const reqOid = assertObjectId(requestId, 'request ID')

  const { result } = await withOptionalTransaction(async (session) => {
    const existingQuery = MentorshipRequest.findById(reqOid)
    if (session) existingQuery.session(session)
    const req = await existingQuery
    if (!req) throw new MentorshipServiceError(404, 'Request not found')
    if (req.mentorId.toString() !== mentorId) throw new MentorshipServiceError(403, 'Forbidden')
    if (req.status !== 'PENDING') {
      throw new MentorshipServiceError(400, 'Request is no longer pending')
    }

    const updated = await MentorshipRequest.findOneAndUpdate(
      { _id: reqOid, mentorId: mentorOid, status: 'PENDING' },
      { $set: { status: 'REJECTED' } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    )
    if (!updated) {
      throw new MentorshipServiceError(409, 'Request status changed concurrently')
    }

    await enqueueTransactionalNotification(
      updated.menteeId.toString(),
      'REQUEST_DECLINED',
      'Mentorship Request Declined',
      'Your mentorship request was declined.',
      '/mentorships',
      { requestId: updated.id },
      { dedupeKey: `mentorship_rej:${updated.id}`, session }
    )

    return updated
  })

  await processPendingNotificationOutbox().catch((err) =>
    logger.error('[Mentorship] Outbox dispatch failed on rejectRequest', { error: err })
  )

  return result
}

export async function endMentorship(
  actorId: string,
  actorRole: string,
  mentorshipId: string,
  reason?: string
) {
  const actorOid = assertObjectId(actorId, 'user ID')
  const mentorshipOid = assertObjectId(mentorshipId, 'mentorship ID')

  const { result } = await withOptionalTransaction(async (session) => {
    const query = Mentorship.findById(mentorshipOid)
    if (session) query.session(session)
    const mentorship = await query
    if (!mentorship) throw new MentorshipServiceError(404, 'Mentorship not found')

    const isMember =
      mentorship.mentorId.toString() === actorId ||
      mentorship.menteeId.toString() === actorId
    if (!isMember && actorRole !== 'ADMIN') {
      throw new MentorshipServiceError(403, 'Forbidden')
    }

    if (mentorship.status !== 'ACTIVE') {
      throw new MentorshipServiceError(400, 'Mentorship has already ended')
    }

    const cleanReason = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 500) : undefined
    const ended = await Mentorship.findOneAndUpdate(
      { _id: mentorshipOid, status: 'ACTIVE' },
      {
        $set: {
          status: 'ENDED',
          endedAt: new Date(),
          endedBy: actorOid,
          ...(cleanReason ? { endReason: cleanReason } : {}),
        },
      },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    )
    if (!ended) {
      throw new MentorshipServiceError(409, 'Mentorship status changed concurrently')
    }

    const targets = [ended.mentorId.toString(), ended.menteeId.toString()].filter(
      (id) => id !== actorId
    )
    for (const targetId of targets) {
      await enqueueTransactionalNotification(
        targetId,
        'MENTORSHIP_ENDED',
        'Mentorship Ended',
        'A mentorship relationship has been concluded. Historical messages and goals remain archived.',
        '/mentorships',
        { mentorshipId: ended.id },
        { dedupeKey: `mentorship_end:${ended.id}:${targetId}`, session }
      )
    }

    if (actorRole === 'ADMIN') {
      await recordAuditLog(
        {
          actorId,
          actorRole,
          action: 'MENTORSHIP_ENDED',
          targetType: 'MENTORSHIP',
          targetId: ended.id,
          metadata: {
            mentorId: ended.mentorId.toString(),
            menteeId: ended.menteeId.toString(),
            ...(cleanReason ? { reason: cleanReason } : {}),
          },
        },
        session
      )
    }

    return ended
  })

  await processPendingNotificationOutbox().catch((err) =>
    logger.error('[Mentorship] Outbox dispatch failed on endMentorship', { error: err })
  )

  return result
}

export async function getIncomingRequests(mentorId: string) {
  assertObjectId(mentorId, 'mentor ID')
  return MentorshipRequest.find({ mentorId: new Types.ObjectId(mentorId), status: 'PENDING' })
    .populate('menteeId', 'name role')
    .sort({ createdAt: -1 })
    .lean()
}

export async function getSentRequests(menteeId: string) {
  assertObjectId(menteeId, 'mentee ID')
  return MentorshipRequest.find({ menteeId: new Types.ObjectId(menteeId) })
    .populate('mentorId', 'name role')
    .sort({ createdAt: -1 })
    .lean()
}

export async function getActiveMentorships(userId: string) {
  assertObjectId(userId, 'user ID')
  return Mentorship.find({
    $or: [{ menteeId: new Types.ObjectId(userId) }, { mentorId: new Types.ObjectId(userId) }],
    status: 'ACTIVE',
  })
    .populate('menteeId', 'name role')
    .populate('mentorId', 'name role')
    .sort({ startedAt: -1 })
    .lean()
}
