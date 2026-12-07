import Availability from '../models/Availability'
import Booking, { type BookingStatus } from '../models/Booking'
import User from '../models/User'
import mongoose, { Schema, model, Types, type ClientSession } from 'mongoose'
import { AppError } from '../utils/AppError'
import { emailService } from './email.service'
import { withOptionalTransaction } from '../utils/dbTransaction'
import {
  enqueueTransactionalNotification,
  processPendingNotificationOutbox,
} from './notification.service'
import { evictMatchingCache } from './matching.service'
import { logger } from '../utils/logger'

export class SchedulingError extends AppError {
  constructor(statusCode: number, message: string) {
    super(statusCode, message)
    this.name = 'SchedulingError'
  }
}

/**
 * Lightweight per-mentor lock document used inside MongoDB transactions to serialize
 * concurrent availability overlap checks (since read queries alone do not acquire
 * write locks under WiredTiger snapshot isolation).
 */
interface IScheduleLock {
  _id: Types.ObjectId
  seq: number
}

const scheduleLockSchema = new Schema<IScheduleLock>(
  {
    _id: { type: Schema.Types.ObjectId, required: true },
    seq: { type: Number, default: 0 },
  },
  { versionKey: false }
)

const ScheduleLock =
  mongoose.models['ScheduleLock'] ||
  model<IScheduleLock>('ScheduleLock', scheduleLockSchema)

// In-process per-mentor async mutex for standalone non-transaction environments
const mentorMutexQueues = new Map<string, Promise<unknown>>()

async function withMentorLocalMutex<T>(mentorId: string, fn: () => Promise<T>): Promise<T> {
  const prev = mentorMutexQueues.get(mentorId) ?? Promise.resolve()
  let release!: () => void
  const next = new Promise<void>((resolve) => {
    release = resolve
  })
  const queued = prev.then(() => next)
  mentorMutexQueues.set(mentorId, queued)

  await prev
  try {
    return await fn()
  } finally {
    release()
    if (mentorMutexQueues.get(mentorId) === queued) {
      mentorMutexQueues.delete(mentorId)
    }
  }
}

function assertValidDate(value: Date, label: string): void {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new SchedulingError(400, `Invalid ${label} date`)
  }
}

function assertValidObjectId(id: string, label: string): void {
  if (!id || !Types.ObjectId.isValid(id)) {
    throw new SchedulingError(400, `Invalid ${label}`)
  }
}

async function acquireMentorScheduleWriteLock(
  mentorId: Types.ObjectId,
  session: ClientSession | null
): Promise<void> {
  if (!session) return
  await ScheduleLock.findOneAndUpdate(
    { _id: mentorId },
    { $inc: { seq: 1 } },
    { upsert: true, session }
  )
}

async function findOverlappingSlot(
  mentorId: Types.ObjectId,
  startTime: Date,
  endTime: Date,
  excludeSlotId?: Types.ObjectId,
  session?: ClientSession | null
) {
  const filter: Record<string, unknown> = {
    mentorId,
    isBooked: false,
    $or: [
      { startTime: { $lt: endTime, $gte: startTime } },
      { endTime: { $gt: startTime, $lte: endTime } },
      { startTime: { $lte: startTime }, endTime: { $gte: endTime } },
    ],
  }
  if (excludeSlotId) {
    filter['_id'] = { $ne: excludeSlotId }
  }
  const query = Availability.findOne(filter)
  if (session) query.session(session)
  return query
}

// ─── Availability ─────────────────────────────────────────────────────────────

export async function createAvailability(
  mentorId: string,
  startTime: Date,
  endTime: Date
) {
  assertValidObjectId(mentorId, 'mentor ID')
  assertValidDate(startTime, 'startTime')
  assertValidDate(endTime, 'endTime')

  if (startTime >= endTime) {
    throw new SchedulingError(400, 'startTime must be before endTime')
  }
  if (startTime <= new Date()) {
    throw new SchedulingError(400, 'Cannot create availability in the past')
  }

  const mentorOid = new Types.ObjectId(mentorId)
  return withMentorLocalMutex(mentorId, async () => {
    const { result } = await withOptionalTransaction(async (session) => {
      await acquireMentorScheduleWriteLock(mentorOid, session)

      const overlap = await findOverlappingSlot(mentorOid, startTime, endTime, undefined, session)
      if (overlap) {
        throw new SchedulingError(409, 'This time slot overlaps with an existing availability slot')
      }

      const docs = await Availability.create(
        [{ mentorId: mentorOid, startTime, endTime }],
        session ? { session } : undefined
      )
      return docs[0]!
    })
    evictMatchingCache()
    return result
  })
}

export async function getMentorAvailability(mentorId: string, fromNow = true) {
  assertValidObjectId(mentorId, 'mentor ID')

  const mentor = await User.findById(mentorId).select('isActive').lean()
  if (!mentor || mentor.isActive === false) {
    return []
  }

  const query: Record<string, unknown> = {
    mentorId: new Types.ObjectId(mentorId),
    isBooked: false,
  }
  if (fromNow) query['startTime'] = { $gt: new Date() }
  return Availability.find(query).sort({ startTime: 1 }).lean()
}

export async function updateAvailability(
  id: string,
  mentorId: string,
  startTime: Date,
  endTime: Date,
  userRole?: string
) {
  assertValidObjectId(id, 'slot ID')
  assertValidDate(startTime, 'startTime')
  assertValidDate(endTime, 'endTime')

  if (startTime >= endTime) throw new SchedulingError(400, 'startTime must be before endTime')
  if (startTime <= new Date()) throw new SchedulingError(400, 'Cannot set availability in the past')

  const existingSlot = await Availability.findById(id)
  if (!existingSlot) throw new SchedulingError(404, 'Slot not found')
  if (existingSlot.mentorId.toString() !== mentorId && userRole !== 'ADMIN') {
    throw new SchedulingError(403, 'Forbidden')
  }
  if (existingSlot.isBooked) throw new SchedulingError(400, 'Cannot modify a booked slot')

  const slotMentorId = existingSlot.mentorId
  return withMentorLocalMutex(slotMentorId.toString(), async () => {
    const { result } = await withOptionalTransaction(async (session) => {
      await acquireMentorScheduleWriteLock(slotMentorId, session)

      const slotQuery = Availability.findById(id)
      if (session) slotQuery.session(session)
      const slot = await slotQuery
      if (!slot) throw new SchedulingError(404, 'Slot not found')
      if (slot.isBooked) throw new SchedulingError(400, 'Cannot modify a booked slot')

      const overlap = await findOverlappingSlot(
        slot.mentorId,
        startTime,
        endTime,
        slot._id as Types.ObjectId,
        session
      )
      if (overlap) {
        throw new SchedulingError(409, 'This time slot overlaps with an existing availability slot')
      }

      slot.startTime = startTime
      slot.endTime = endTime
      await slot.save(session ? { session } : undefined)
      return slot
    })
    evictMatchingCache()
    return result
  })
}

export async function deleteAvailability(id: string, mentorId: string, userRole?: string) {
  assertValidObjectId(id, 'slot ID')
  const slot = await Availability.findById(id)
  if (!slot) throw new SchedulingError(404, 'Slot not found')
  if (slot.mentorId.toString() !== mentorId && userRole !== 'ADMIN') {
    throw new SchedulingError(403, 'Forbidden')
  }
  if (slot.isBooked) throw new SchedulingError(400, 'Cannot delete a booked slot')
  const deleted = await Availability.findOneAndDelete({
    _id: slot._id,
    isBooked: false,
  })
  if (!deleted) {
    throw new SchedulingError(409, 'Cannot delete slot because it was just booked')
  }
  evictMatchingCache()
}

// ─── Bookings ────────────────────────────────────────────────────────────────

export async function createBooking(menteeId: string, availabilityId: string, notes?: string) {
  assertValidObjectId(menteeId, 'mentee ID')
  assertValidObjectId(availabilityId, 'availability ID')

  const trimmedNotes = typeof notes === 'string' ? notes.trim() : undefined

  const { result: booking } = await withOptionalTransaction(async (session) => {
    const slotQuery = Availability.findById(availabilityId)
    if (session) slotQuery.session(session)
    const slot = await slotQuery

    if (!slot) throw new SchedulingError(404, 'Availability slot not found')
    if (slot.isBooked) throw new SchedulingError(409, 'This slot has already been booked')
    if (slot.startTime <= new Date()) throw new SchedulingError(400, 'Cannot book a past slot')
    if (slot.mentorId.toString() === menteeId) throw new SchedulingError(400, 'Cannot book your own slot')

    const mentorQuery = User.findById(slot.mentorId).select('isActive')
    if (session) mentorQuery.session(session)
    const mentor = await mentorQuery.lean()
    if (!mentor || mentor.isActive === false) {
      throw new SchedulingError(403, 'This mentor is currently unavailable for bookings')
    }

    // Atomically claim the slot only if unbooked and still in the future
    const updatedSlot = await Availability.findOneAndUpdate(
      { _id: slot._id, isBooked: false, startTime: { $gt: new Date() } },
      { $set: { isBooked: true } },
      { new: true, ...(session ? { session } : {}) }
    )
    if (!updatedSlot) throw new SchedulingError(409, 'Slot was just booked by someone else')

    try {
      const created = await Booking.create(
        [
          {
            mentorId: slot.mentorId,
            menteeId: new Types.ObjectId(menteeId),
            availabilityId: slot._id,
            startTime: slot.startTime,
            endTime: slot.endTime,
            status: 'CONFIRMED',
            notes: trimmedNotes,
          },
        ],
        session ? { session } : undefined
      )
      const createdBooking = created[0]!

      await enqueueTransactionalNotification(
        slot.mentorId.toString(),
        'BOOKING_CONFIRMED',
        'New Session Booked',
        `A mentee booked a session for ${new Date(slot.startTime).toLocaleString()}.`,
        '/scheduling',
        { bookingId: createdBooking.id },
        { dedupeKey: `booking_confirm:${createdBooking.id}`, session }
      )

      return createdBooking
    } catch (err: unknown) {
      // In standalone non-transaction mode, roll back Availability immediately
      if (!session) {
        await Availability.updateOne(
          { _id: slot._id, isBooked: true },
          { $set: { isBooked: false } }
        ).catch(() => {})
      }

      if (err && typeof err === 'object' && 'code' in err && (err as { code?: number }).code === 11000) {
        throw new SchedulingError(409, 'This slot has already been booked')
      }
      throw err
    }
  })

  const populated = await Booking.findById(booking._id)
    .populate('mentorId', 'name email role')
    .populate('menteeId', 'name email role')
    .lean()

  // Flush outbox notification & dispatch confirmation emails safely after commit
  await processPendingNotificationOutbox().catch((err) =>
    logger.error('[Scheduling] Outbox dispatch failed on createBooking', { error: err })
  )

  if (populated) {
    const mentorPop = populated.mentorId as { _id?: Types.ObjectId; name?: string; email?: string; role?: string }
    const menteePop = populated.menteeId as { _id?: Types.ObjectId; name?: string; email?: string; role?: string }
    if (menteePop?.email && mentorPop?.name) {
      emailService
        .sendBookingConfirmation(
          menteePop.email,
          menteePop.name ?? 'Mentee',
          mentorPop.name,
          mentorPop.role ?? 'Mentor',
          populated.startTime
        )
        .catch(() => {})
    }
    if (mentorPop?.email && menteePop?.name) {
      emailService
        .sendBookingConfirmation(
          mentorPop.email,
          mentorPop.name ?? 'Mentor',
          menteePop.name,
          menteePop.role ?? 'Mentee',
          populated.startTime
        )
        .catch(() => {})
    }
  }

  evictMatchingCache()
  return populated
}

export async function getBookings(userId: string, role: 'mentor' | 'mentee' | 'all' = 'all') {
  assertValidObjectId(userId, 'user ID')
  const filter: Record<string, unknown> = {}
  if (role === 'mentor') filter['mentorId'] = new Types.ObjectId(userId)
  else if (role === 'mentee') filter['menteeId'] = new Types.ObjectId(userId)
  else filter['$or'] = [{ mentorId: new Types.ObjectId(userId) }, { menteeId: new Types.ObjectId(userId) }]

  return Booking.find(filter)
    .populate('mentorId', 'name email role')
    .populate('menteeId', 'name email role')
    .sort({ startTime: 1 })
    .lean()
}

export async function getBookingById(id: string, userId: string) {
  assertValidObjectId(id, 'booking ID')
  const booking = await Booking.findById(id)
    .populate('mentorId', 'name email role')
    .populate('menteeId', 'name email role')
    .lean()
  if (!booking) throw new SchedulingError(404, 'Booking not found')
  const mid = (booking.mentorId as { _id: Types.ObjectId })._id.toString()
  const meid = (booking.menteeId as { _id: Types.ObjectId })._id.toString()
  if (mid !== userId && meid !== userId) throw new SchedulingError(403, 'Access denied')
  return booking
}

export function getAllowedBookingTransitions(
  currentStatus: BookingStatus,
  isMentorOrAdmin: boolean
): BookingStatus[] {
  const allowed: Record<BookingStatus, BookingStatus[]> = {
    CONFIRMED: isMentorOrAdmin ? ['CANCELLED', 'COMPLETED', 'NO_SHOW'] : ['CANCELLED'],
    PENDING: isMentorOrAdmin ? ['CONFIRMED', 'CANCELLED'] : ['CANCELLED'],
    CANCELLED: [],
    COMPLETED: [],
    NO_SHOW: [],
  }
  return allowed[currentStatus] ?? []
}

export async function updateBookingStatus(
  id: string,
  userId: string,
  userRole: string,
  status: string,
  cancellationReason?: string
) {
  assertValidObjectId(id, 'booking ID')

  const { result: updatedBooking } = await withOptionalTransaction(async (session) => {
    const bookingQuery = Booking.findById(id)
    if (session) bookingQuery.session(session)
    const booking = await bookingQuery
    if (!booking) throw new SchedulingError(404, 'Booking not found')

    const isMentor = booking.mentorId.toString() === userId
    const isMentee = booking.menteeId.toString() === userId
    const isAdmin = userRole === 'ADMIN'

    if (!isMentor && !isMentee && !isAdmin) throw new SchedulingError(403, 'Access denied')

    const allowed = getAllowedBookingTransitions(booking.status, isMentor || isAdmin)
    if (!allowed.includes(status as BookingStatus)) {
      throw new SchedulingError(400, `Cannot transition from ${booking.status} to ${status}`)
    }

    const updateFields: Record<string, unknown> = { status }
    if (status === 'CANCELLED') {
      updateFields['cancelledBy'] = new Types.ObjectId(userId)
      if (typeof cancellationReason === 'string' && cancellationReason.trim()) {
        updateFields['cancellationReason'] = cancellationReason.trim()
      }
    }

    const transitioned = await Booking.findOneAndUpdate(
      { _id: booking._id, status: booking.status },
      { $set: updateFields },
      { new: true, ...(session ? { session } : {}) }
    )
    if (!transitioned) {
      throw new SchedulingError(409, 'Booking status was updated concurrently. Please refresh.')
    }

    if (status === 'CANCELLED') {
      // Only free the slot if there is no other active booking for the slot
      await Availability.updateOne(
        { _id: booking.availabilityId, isBooked: true },
        { $set: { isBooked: false } },
        session ? { session } : undefined
      )

      const cancelTargets = [booking.mentorId.toString(), booking.menteeId.toString()].filter(
        (targetId) => targetId !== userId
      )
      for (const targetId of cancelTargets) {
        await enqueueTransactionalNotification(
          targetId,
          'BOOKING_CANCELLED',
          'Session Cancelled',
          `Your session scheduled for ${new Date(booking.startTime).toLocaleString()} was cancelled.`,
          '/scheduling',
          { bookingId: transitioned.id },
          { dedupeKey: `booking_cancel:${transitioned.id}:${targetId}`, session }
        )
      }
    }

    return transitioned
  })

  if (status === 'CANCELLED') {
    await processPendingNotificationOutbox().catch((err) =>
      logger.error('[Scheduling] Outbox dispatch failed on updateBookingStatus', { error: err })
    )
    const populated = await Booking.findById(updatedBooking._id)
      .populate('mentorId', 'name email')
      .populate('menteeId', 'name email')
      .lean()
    if (populated) {
      const mentor = populated.mentorId as { _id?: Types.ObjectId; name?: string; email?: string }
      const mentee = populated.menteeId as { _id?: Types.ObjectId; name?: string; email?: string }
      if (mentee?.email && mentor?.name) {
        emailService
          .sendBookingCancellation(
            mentee.email,
            mentee.name ?? 'Mentee',
            mentor.name,
            populated.startTime,
            cancellationReason
          )
          .catch(() => {})
      }
      if (mentor?.email && mentee?.name) {
        emailService
          .sendBookingCancellation(
            mentor.email,
            mentor.name ?? 'Mentor',
            mentee.name,
            populated.startTime,
            cancellationReason
          )
          .catch(() => {})
      }
    }
  }

  evictMatchingCache()
  return updatedBooking
}
