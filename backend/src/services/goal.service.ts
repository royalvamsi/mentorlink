import Goal, { type GoalStatus, type IMilestone } from '../models/Goal'
import Mentorship from '../models/Mentorship'
import { Types } from 'mongoose'
import {
  enqueueTransactionalNotification,
  processPendingNotificationOutbox,
} from './notification.service'
import { AppError } from '../utils/AppError'
import { withOptionalTransaction } from '../utils/dbTransaction'
import { logger } from '../utils/logger'

export class GoalError extends AppError {
  constructor(statusCode: number, message: string, code?: string) {
    super(statusCode, message, true, code)
    this.name = 'GoalError'
  }
}

const VALID_GOAL_STATUSES: GoalStatus[] = ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'ABANDONED']

function computeProgress(milestones: IMilestone[]): number {
  if (!milestones.length) return 0
  return Math.round((milestones.filter((m) => m.completed).length / milestones.length) * 100)
}

async function assertActiveMentorshipForMutation(
  mentorshipId: Types.ObjectId | undefined,
  session?: import('mongoose').ClientSession | null
): Promise<void> {
  if (!mentorshipId) return
  const query = Mentorship.findById(mentorshipId).select('status').lean()
  if (session) query.session(session)
  const mentorship = await query
  if (!mentorship) {
    throw new GoalError(404, 'Linked mentorship not found')
  }
  if (mentorship.status !== 'ACTIVE') {
    throw new GoalError(400, 'Cannot modify goals linked to an ended mentorship')
  }
}

async function enqueueGoalCompletedNotification(
  goal: {
    _id: unknown
    title: string
    userId: Types.ObjectId
    mentorshipId?: Types.ObjectId
  },
  session?: import('mongoose').ClientSession | null
) {
  if (!goal.mentorshipId) return
  const query = Mentorship.findById(goal.mentorshipId).lean()
  if (session) query.session(session)
  const mentorship = await query
  if (!mentorship) return
  const mentorId = mentorship.mentorId.toString()
  if (mentorId === goal.userId.toString()) return

  await enqueueTransactionalNotification(
    mentorId,
    'GOAL_COMPLETED',
    'Mentee Goal Completed',
    `Goal "${goal.title}" has been completed.`,
    '/goals',
    { goalId: String(goal._id), mentorshipId: goal.mentorshipId.toString() },
    {
      // Windowed dedupeKey guards concurrent duplicate notifications while allowing genuine later re-completions
      dedupeKey: `goal_done:${String(goal._id)}:${Math.floor(Date.now() / 10_000)}`,
      session,
    }
  )
}

export async function createGoal(
  userId: string,
  data: {
    title: string
    description?: string
    targetDate?: string
    milestones?: { title: string; dueDate?: string }[]
    tags?: string[]
    mentorshipId?: string
  }
) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new GoalError(400, 'Invalid user ID', 'INVALID_ID')
  }
  if (!data.title || !data.title.trim()) {
    throw new GoalError(400, 'Goal title is required')
  }

  if (data.mentorshipId) {
    if (!Types.ObjectId.isValid(data.mentorshipId)) {
      throw new GoalError(400, 'Invalid mentorship ID', 'INVALID_ID')
    }
    const mentorship = await Mentorship.findById(data.mentorshipId).lean()
    if (!mentorship) {
      throw new GoalError(404, 'Mentorship not found')
    }
    const isMember =
      mentorship.mentorId.toString() === userId || mentorship.menteeId.toString() === userId
    if (!isMember) {
      throw new GoalError(403, 'You are not a member of this mentorship')
    }
    if (mentorship.status !== 'ACTIVE') {
      throw new GoalError(400, 'Cannot create goals under an ended mentorship')
    }
  }

  const milestones = (data.milestones ?? []).map((m) => ({
    title: m.title,
    completed: false,
    dueDate: m.dueDate ? new Date(m.dueDate) : undefined,
  }))

  return Goal.create({
    userId: new Types.ObjectId(userId),
    mentorshipId: data.mentorshipId ? new Types.ObjectId(data.mentorshipId) : undefined,
    title: data.title.trim(),
    description: data.description,
    targetDate: data.targetDate ? new Date(data.targetDate) : undefined,
    milestones,
    tags: data.tags ?? [],
    progress: 0,
  })
}

export async function getGoals(userId: string, status?: string) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new GoalError(400, 'Invalid user ID', 'INVALID_ID')
  }
  const filter: Record<string, unknown> = { userId: new Types.ObjectId(userId) }
  if (status) filter['status'] = status
  return Goal.find(filter).sort({ createdAt: -1 }).lean()
}

export async function getGoalById(id: string, userId: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new GoalError(400, 'Invalid goal ID', 'INVALID_ID')
  }
  const goal = await Goal.findById(id).lean()
  if (!goal) throw new GoalError(404, 'Goal not found')
  if (goal.userId.toString() === userId) return goal

  // Linked mentorship partner (mentor or mentee) may view goal progress
  if (goal.mentorshipId) {
    const mentorship = await Mentorship.findById(goal.mentorshipId).lean()
    if (
      mentorship &&
      (mentorship.mentorId.toString() === userId || mentorship.menteeId.toString() === userId)
    ) {
      return goal
    }
  }

  throw new GoalError(403, 'Access denied')
}

export async function updateGoal(
  id: string,
  userId: string,
  data: {
    title?: string
    description?: string
    status?: string
    targetDate?: string
    tags?: string[]
    progress?: number
  }
) {
  if (!Types.ObjectId.isValid(id)) {
    throw new GoalError(400, 'Invalid goal ID', 'INVALID_ID')
  }
  if (data.status && !VALID_GOAL_STATUSES.includes(data.status as GoalStatus)) {
    throw new GoalError(400, `status must be one of: ${VALID_GOAL_STATUSES.join(', ')}`)
  }
  if (
    data.progress !== undefined &&
    (typeof data.progress !== 'number' || !Number.isFinite(data.progress) || data.progress < 0 || data.progress > 100)
  ) {
    throw new GoalError(400, 'Progress must be a number between 0 and 100')
  }

  let shouldFlushOutbox = false
  const { result } = await withOptionalTransaction(async (session) => {
    const query = Goal.findById(id)
    if (session) query.session(session)
    const goal = await query
    if (!goal) throw new GoalError(404, 'Goal not found')
    if (goal.userId.toString() !== userId) throw new GoalError(403, 'Access denied')

    await assertActiveMentorshipForMutation(goal.mentorshipId, session)

    const wasCompleted = goal.status === 'COMPLETED'
    if (data.title && data.title.trim()) goal.title = data.title.trim()
    if (data.description !== undefined) goal.description = data.description
    if (data.status) {
      goal.status = data.status as GoalStatus
      if (data.status === 'COMPLETED') {
        goal.completedAt = goal.completedAt ?? new Date()
      } else {
        goal.completedAt = undefined
      }
    }
    if (data.targetDate) goal.targetDate = new Date(data.targetDate)
    if (data.tags) goal.tags = data.tags
    await goal.save(session ? { session } : undefined)

    if (!wasCompleted && goal.status === 'COMPLETED') {
      await enqueueGoalCompletedNotification(goal, session)
      shouldFlushOutbox = true
    }
    return goal
  })

  if (shouldFlushOutbox) {
    await processPendingNotificationOutbox().catch((err) =>
      logger.error('[Goal] Outbox dispatch failed', { error: err })
    )
  }

  return result
}

export async function toggleMilestone(goalId: string, milestoneId: string, userId: string) {
  if (!Types.ObjectId.isValid(goalId)) {
    throw new GoalError(400, 'Invalid goal ID', 'INVALID_ID')
  }

  let shouldFlushOutbox = false
  const { result } = await withOptionalTransaction(async (session) => {
    const query = Goal.findById(goalId)
    if (session) query.session(session)
    const goal = await query
    if (!goal) throw new GoalError(404, 'Goal not found')
    if (goal.userId.toString() !== userId) throw new GoalError(403, 'Access denied')

    await assertActiveMentorshipForMutation(goal.mentorshipId, session)

    const ms = goal.milestones.find((m) => String(m._id) === milestoneId)
    if (!ms) throw new GoalError(404, 'Milestone not found')

    const wasCompleted = goal.status === 'COMPLETED'
    ms.completed = !ms.completed
    ms.completedAt = ms.completed ? new Date() : undefined
    goal.progress = computeProgress(goal.milestones)

    if (goal.milestones.length > 0 && goal.milestones.every((m) => m.completed)) {
      goal.status = 'COMPLETED'
      goal.completedAt = goal.completedAt ?? new Date()
    } else if (goal.status === 'COMPLETED' || goal.progress > 0 || goal.status === 'NOT_STARTED') {
      // If a milestone was unchecked on a COMPLETED goal, reopen cleanly and clear completedAt
      if (goal.status === 'COMPLETED') {
        goal.status = goal.progress > 0 ? 'IN_PROGRESS' : 'NOT_STARTED'
        goal.completedAt = undefined
      } else if (goal.progress > 0 && goal.status === 'NOT_STARTED') {
        goal.status = 'IN_PROGRESS'
      } else if (goal.progress === 0 && goal.status === 'IN_PROGRESS') {
        goal.status = 'NOT_STARTED'
      }
    }

    await goal.save(session ? { session } : undefined)

    if (!wasCompleted && goal.status === 'COMPLETED') {
      await enqueueGoalCompletedNotification(goal, session)
      shouldFlushOutbox = true
    }

    return goal
  })

  if (shouldFlushOutbox) {
    await processPendingNotificationOutbox().catch((err) =>
      logger.error('[Goal] Outbox dispatch failed on toggleMilestone', { error: err })
    )
  }

  return result
}

export async function addMilestone(goalId: string, userId: string, title: string, dueDate?: string) {
  if (!Types.ObjectId.isValid(goalId)) {
    throw new GoalError(400, 'Invalid goal ID', 'INVALID_ID')
  }
  if (!title || !title.trim()) {
    throw new GoalError(400, 'Milestone title is required')
  }

  const { result } = await withOptionalTransaction(async (session) => {
    const query = Goal.findById(goalId)
    if (session) query.session(session)
    const goal = await query
    if (!goal) throw new GoalError(404, 'Goal not found')
    if (goal.userId.toString() !== userId) throw new GoalError(403, 'Access denied')

    await assertActiveMentorshipForMutation(goal.mentorshipId, session)

    goal.milestones.push({
      title: title.trim(),
      completed: false,
      dueDate: dueDate ? new Date(dueDate) : undefined,
    })
    goal.progress = computeProgress(goal.milestones)

    // Adding an incomplete milestone reopens a previously completed goal cleanly
    if (goal.status === 'COMPLETED') {
      goal.status = goal.progress > 0 ? 'IN_PROGRESS' : 'NOT_STARTED'
      goal.completedAt = undefined
    }

    await goal.save(session ? { session } : undefined)
    return goal
  })

  return result
}

export async function deleteGoal(id: string, userId: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new GoalError(400, 'Invalid goal ID', 'INVALID_ID')
  }
  const goal = await Goal.findById(id)
  if (!goal) throw new GoalError(404, 'Goal not found')
  if (goal.userId.toString() !== userId) throw new GoalError(403, 'Access denied')
  await assertActiveMentorshipForMutation(goal.mentorshipId)
  await goal.deleteOne()
}
