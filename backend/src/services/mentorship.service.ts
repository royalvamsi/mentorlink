import MentorshipRequest from '../models/MentorshipRequest'
import Mentorship from '../models/Mentorship'
import User from '../models/User'
import { Types } from 'mongoose'
import { createNotification } from './notification.service'
import { AppError } from '../utils/AppError'

export class MentorshipServiceError extends AppError {
  constructor(statusCode: number, message: string, code?: string) {
    super(statusCode, message, true, code)
    this.name = 'MentorshipServiceError'
  }
}

export async function sendRequest(menteeId: string, mentorId: string, message?: string) {
  if (menteeId === mentorId) throw new MentorshipServiceError(400, 'You cannot send a mentorship request to yourself')

  const mentor = await User.findById(mentorId).select('role isActive')
  if (!mentor || !['SENIOR', 'ALUMNI'].includes(mentor.role) || mentor.isActive === false) {
    throw new MentorshipServiceError(404, 'Mentor not found')
  }

  // Check for existing pending request
  const existing = await MentorshipRequest.findOne({
    menteeId: new Types.ObjectId(menteeId),
    mentorId: new Types.ObjectId(mentorId),
    status: 'PENDING',
  })
  if (existing) throw new MentorshipServiceError(409, 'You already have a pending request with this mentor')

  // Check for active mentorship
  const activeMentorship = await Mentorship.findOne({
    menteeId: new Types.ObjectId(menteeId),
    mentorId: new Types.ObjectId(mentorId),
    status: 'ACTIVE',
  })
  if (activeMentorship) throw new MentorshipServiceError(409, 'You already have an active mentorship with this mentor')

  const req = await MentorshipRequest.create({
    menteeId: new Types.ObjectId(menteeId),
    mentorId: new Types.ObjectId(mentorId),
    message,
  })

  await createNotification(
    mentorId,
    'MENTORSHIP_REQUEST',
    'New Mentorship Request',
    'A student has requested mentorship with you.',
    '/mentorships',
    { requestId: req.id, menteeId }
  ).catch((err) => console.error('[Mentorship] Notification error:', err))

  return req
}

export async function cancelRequest(menteeId: string, requestId: string) {
  const req = await MentorshipRequest.findById(requestId)
  if (!req) throw new MentorshipServiceError(404, 'Request not found')
  if (req.menteeId.toString() !== menteeId) throw new MentorshipServiceError(403, 'Forbidden')
  if (req.status !== 'PENDING') throw new MentorshipServiceError(400, 'Only pending requests can be cancelled')
  req.status = 'CANCELLED'
  await req.save()
  return req
}

export async function acceptRequest(mentorId: string, requestId: string) {
  const req = await MentorshipRequest.findById(requestId)
  if (!req) throw new MentorshipServiceError(404, 'Request not found')
  if (req.mentorId.toString() !== mentorId) throw new MentorshipServiceError(403, 'Forbidden')
  if (req.status !== 'PENDING') throw new MentorshipServiceError(400, 'Request is no longer pending')

  req.status = 'ACCEPTED'
  await req.save()

  const mentorship = await Mentorship.create({
    menteeId: req.menteeId,
    mentorId: req.mentorId,
    requestId: req._id,
  })

  await createNotification(
    req.menteeId.toString(),
    'REQUEST_ACCEPTED',
    'Mentorship Request Accepted',
    'Your mentorship request has been accepted! You can now start messaging and booking sessions.',
    '/mentorships',
    { requestId: req.id, mentorshipId: mentorship.id }
  ).catch((err) => console.error('[Mentorship] Accept notification error:', err))

  return { request: req, mentorship }
}

export async function rejectRequest(mentorId: string, requestId: string) {
  const req = await MentorshipRequest.findById(requestId)
  if (!req) throw new MentorshipServiceError(404, 'Request not found')
  if (req.mentorId.toString() !== mentorId) throw new MentorshipServiceError(403, 'Forbidden')
  if (req.status !== 'PENDING') throw new MentorshipServiceError(400, 'Request is no longer pending')
  req.status = 'REJECTED'
  await req.save()

  await createNotification(
    req.menteeId.toString(),
    'REQUEST_DECLINED',
    'Mentorship Request Declined',
    'Your mentorship request was declined.',
    '/mentorships',
    { requestId: req.id }
  ).catch((err) => console.error('[Mentorship] Reject notification error:', err))

  return req
}

export async function getIncomingRequests(mentorId: string) {
  return MentorshipRequest.find({ mentorId: new Types.ObjectId(mentorId), status: 'PENDING' })
    .populate('menteeId', 'name email role')
    .sort({ createdAt: -1 })
    .lean()
}

export async function getSentRequests(menteeId: string) {
  return MentorshipRequest.find({ menteeId: new Types.ObjectId(menteeId) })
    .populate('mentorId', 'name email role')
    .sort({ createdAt: -1 })
    .lean()
}

export async function getActiveMentorships(userId: string) {
  return Mentorship.find({
    $or: [{ menteeId: new Types.ObjectId(userId) }, { mentorId: new Types.ObjectId(userId) }],
    status: 'ACTIVE',
  })
    .populate('menteeId', 'name email role')
    .populate('mentorId', 'name email role')
    .sort({ startedAt: -1 })
    .lean()
}
