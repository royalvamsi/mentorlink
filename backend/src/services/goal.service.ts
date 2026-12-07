import Goal from '../models/Goal'
import Mentorship from '../models/Mentorship'
import { Types } from 'mongoose'
import type { GoalStatus, IMilestone } from '../models/Goal'
import { createNotification } from './notification.service'
import { AppError } from '../utils/AppError'

export class GoalError extends AppError {
  constructor(statusCode: number, message: string, code?: string) {
    super(statusCode, message, true, code)
    this.name = 'GoalError'
  }
}

function computeProgress(milestones: IMilestone[]): number {
  if (!milestones.length) return 0
  return Math.round((milestones.filter((m) => m.completed).length / milestones.length) * 100)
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
  if (data.mentorshipId) {
    if (!Types.ObjectId.isValid(data.mentorshipId)) {
      throw new GoalError(400, 'Invalid mentorship ID')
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
  }

  const milestones = (data.milestones ?? []).map((m) => ({
    title: m.title,
    completed: false,
    dueDate: m.dueDate ? new Date(m.dueDate) : undefined,
  }))

  return Goal.create({
    userId: new Types.ObjectId(userId),
    mentorshipId: data.mentorshipId ? new Types.ObjectId(data.mentorshipId) : undefined,
    title: data.title,
    description: data.description,
    targetDate: data.targetDate ? new Date(data.targetDate) : undefined,
    milestones,
    tags: data.tags ?? [],
    progress: 0,
  })
}

export async function getGoals(userId: string, status?: string) {
  const filter: Record<string, unknown> = { userId: new Types.ObjectId(userId) }
  if (status) filter['status'] = status
  return Goal.find(filter).sort({ createdAt: -1 }).lean()
}

export async function getGoalById(id: string, userId: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new GoalError(400, 'Invalid goal ID')
  }
  const goal = await Goal.findById(id).lean()
  if (!goal) throw new GoalError(404, 'Goal not found')
  if (goal.userId.toString() !== userId) throw new GoalError(403, 'Access denied')
  return goal
}

async function notifyMentorGoalCompleted(goal: {
  _id: unknown
  title: string
  userId: Types.ObjectId
  mentorshipId?: Types.ObjectId
}) {
  if (!goal.mentorshipId) return
  const mentorship = await Mentorship.findById(goal.mentorshipId).lean()
  if (!mentorship) return
  const mentorId = mentorship.mentorId.toString()
  if (mentorId === goal.userId.toString()) return
  await createNotification(
    mentorId,
    'GOAL_COMPLETED',
    'Mentee Goal Completed',
    `Goal "${goal.title}" has been completed.`,
    '/goals',
    { goalId: String(goal._id), mentorshipId: goal.mentorshipId.toString() }
  ).catch((err) => console.error('[Goal] Notification error:', err))
}

export async function updateGoal(
  id: string,
  userId: string,
  data: { title?: string; description?: string; status?: string; targetDate?: string; tags?: string[] }
) {
  if (!Types.ObjectId.isValid(id)) {
    throw new GoalError(400, 'Invalid goal ID')
  }
  const goal = await Goal.findById(id)
  if (!goal) throw new GoalError(404, 'Goal not found')
  if (goal.userId.toString() !== userId) throw new GoalError(403, 'Access denied')
  const wasCompleted = goal.status === 'COMPLETED'
  if (data.title) goal.title = data.title
  if (data.description !== undefined) goal.description = data.description
  if (data.status) {
    goal.status = data.status as GoalStatus
    if (data.status === 'COMPLETED') goal.completedAt = new Date()
  }
  if (data.targetDate) goal.targetDate = new Date(data.targetDate)
  if (data.tags) goal.tags = data.tags
  await goal.save()
  if (!wasCompleted && goal.status === 'COMPLETED') {
    await notifyMentorGoalCompleted(goal)
  }
  return goal
}

export async function toggleMilestone(goalId: string, milestoneId: string, userId: string) {
  if (!Types.ObjectId.isValid(goalId)) {
    throw new GoalError(400, 'Invalid goal ID')
  }
  const goal = await Goal.findById(goalId)
  if (!goal) throw new GoalError(404, 'Goal not found')
  if (goal.userId.toString() !== userId) throw new GoalError(403, 'Access denied')
  const ms = goal.milestones.find((m) => String(m._id) === milestoneId)
  if (!ms) throw new GoalError(404, 'Milestone not found')
  const wasCompleted = goal.status === 'COMPLETED'
  ms.completed = !ms.completed
  ms.completedAt = ms.completed ? new Date() : undefined
  goal.progress = computeProgress(goal.milestones)
  // Auto-complete goal if all milestones done
  if (goal.milestones.length > 0 && goal.milestones.every((m) => m.completed)) {
    goal.status = 'COMPLETED'
    goal.completedAt = new Date()
  }
  await goal.save()
  if (!wasCompleted && goal.status === 'COMPLETED') {
    await notifyMentorGoalCompleted(goal)
  }
  return goal
}

export async function addMilestone(goalId: string, userId: string, title: string, dueDate?: string) {
  if (!Types.ObjectId.isValid(goalId)) {
    throw new GoalError(400, 'Invalid goal ID')
  }
  const goal = await Goal.findById(goalId)
  if (!goal) throw new GoalError(404, 'Goal not found')
  if (goal.userId.toString() !== userId) throw new GoalError(403, 'Access denied')
  goal.milestones.push({ title, completed: false, dueDate: dueDate ? new Date(dueDate) : undefined })
  goal.progress = computeProgress(goal.milestones)
  await goal.save()
  return goal
}

export async function deleteGoal(id: string, userId: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new GoalError(400, 'Invalid goal ID')
  }
  const goal = await Goal.findById(id)
  if (!goal) throw new GoalError(404, 'Goal not found')
  if (goal.userId.toString() !== userId) throw new GoalError(403, 'Access denied')
  await goal.deleteOne()
}
