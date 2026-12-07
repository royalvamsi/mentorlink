import Report from '../models/Report'
import User from '../models/User'
import { Post, Comment } from '../models/Forum'
import { Types } from 'mongoose'
import type { ReportTargetType, ReportReason, ReportStatus } from '../models/Report'
import { evictUserCache } from '../middleware/verifyToken'
import { disconnectUserSockets } from '../socket/socketHandler'
import { AppError } from '../utils/AppError'

/** Escape regex special chars to prevent ReDoS injection */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export class AdminError extends AppError {
  constructor(statusCode: number, message: string) {
    super(statusCode, message)
    this.name = 'AdminError'
  }
}

// ─── Reports ─────────────────────────────────────────────────────────────────

export async function submitReport(
  reporterId: string,
  targetType: ReportTargetType,
  targetId: string,
  reason: ReportReason,
  description?: string
) {
  if (!Types.ObjectId.isValid(targetId)) throw new AdminError(400, 'Invalid target ID')
  try {
    return await Report.create({
      reporterId: new Types.ObjectId(reporterId),
      targetType,
      targetId: new Types.ObjectId(targetId),
      reason,
      description,
    })
  } catch (err: unknown) {
    if ((err as { code?: number }).code === 11000) throw new AdminError(409, 'You have already reported this content')
    throw err
  }
}

export async function getReports(status?: string, page = 1, pageSize = 20) {
  const filter: Record<string, unknown> = {}
  if (status) filter['status'] = status
  const skip = (page - 1) * pageSize
  const [reports, total] = await Promise.all([
    Report.find(filter)
      .populate('reporterId', 'name email role')
      .populate('resolvedBy', 'name email')
      .sort({ createdAt: -1 })
      .skip(skip).limit(pageSize).lean(),
    Report.countDocuments(filter),
  ])
  return { reports, total, page, totalPages: Math.ceil(total / pageSize) }
}

export async function resolveReport(
  reportId: string,
  adminId: string,
  status: ReportStatus,
  resolutionNote?: string
) {
  const report = await Report.findById(reportId)
  if (!report) throw new AdminError(404, 'Report not found')
  report.status = status
  report.resolvedBy = new Types.ObjectId(adminId)
  report.resolutionNote = resolutionNote
  report.resolvedAt = new Date()
  await report.save()
  return report
}

// ─── Admin User Management ────────────────────────────────────────────────────

export async function listUsers(page = 1, pageSize = 30, search?: string) {
  const filter: Record<string, unknown> = {}
  if (search) {
    const safeSearch = escapeRegex(search)
    filter['$or'] = [{ name: { $regex: safeSearch, $options: 'i' } }, { email: { $regex: safeSearch, $options: 'i' } }]
  }
  const skip = (page - 1) * pageSize
  const [users, total] = await Promise.all([
    User.find(filter).select('-password').sort({ createdAt: -1 }).skip(skip).limit(pageSize).lean(),
    User.countDocuments(filter),
  ])
  return { users, total, page, totalPages: Math.ceil(total / pageSize) }
}

export async function updateUserRole(adminUserId: string, targetUserId: string, role: string) {
  const user = await User.findById(targetUserId).select('+tokenVersion')
  if (!user) throw new AdminError(404, 'User not found')
  const validRoles = ['JUNIOR', 'SENIOR', 'ALUMNI', 'ADMIN']
  if (!validRoles.includes(role)) throw new AdminError(400, 'Invalid role')

  // Prevent admin self-demotion
  if (adminUserId === targetUserId && role !== 'ADMIN') {
    throw new AdminError(400, 'Administrators cannot demote themselves')
  }

  // Prevent demoting the last remaining platform administrator
  if (user.role === 'ADMIN' && role !== 'ADMIN') {
    const adminCount = await User.countDocuments({ role: 'ADMIN' })
    if (adminCount <= 1) {
      throw new AdminError(400, 'Cannot demote the last remaining administrator')
    }
  }

  const previousRole = user.role
  user.role = role as 'JUNIOR' | 'SENIOR' | 'ALUMNI' | 'ADMIN'

  // Bump tokenVersion — this instantly revokes all currently active JWTs for
  // this user. They will be forced to re-login and receive a fresh token that
  // reflects the new role.
  user.tokenVersion = (user.tokenVersion ?? 0) + 1
  await user.save()

  // Evict the short-lived cache entry so the very next request hits the DB
  evictUserCache(targetUserId)
  // Terminate active socket connections so the new role takes effect immediately
  disconnectUserSockets(targetUserId, 'Your role has been updated. Please sign in again.')

  console.log(`[RBAC Audit] Admin ${adminUserId} changed role of user ${targetUserId} (${user.email}) from ${previousRole} to ${role}`)
  return user
}

// ─── Account Suspension ──────────────────────────────────────────────────────

/**
 * Toggle the `isActive` flag for a user account.
 * Bumps `tokenVersion` so any active sessions for this user are immediately
 * invalidated without maintaining a server-side blocklist.
 */
export async function patchUserStatus(
  adminUserId: string,
  targetUserId: string,
  isActive: boolean
) {
  const user = await User.findById(targetUserId).select('+tokenVersion')
  if (!user) throw new AdminError(404, 'User not found')

  // Prevent admins from suspending themselves
  if (adminUserId === targetUserId && !isActive) {
    throw new AdminError(400, 'Administrators cannot suspend their own account')
  }

  // Prevent suspending the last active admin
  if (user.role === 'ADMIN' && !isActive) {
    const activeAdminCount = await User.countDocuments({ role: 'ADMIN', isActive: true })
    if (activeAdminCount <= 1) {
      throw new AdminError(400, 'Cannot suspend the last active administrator')
    }
  }

  user.isActive = isActive
  // Always bump tokenVersion on suspension; also bump on reactivation so the
  // user must log in again with a fresh token.
  user.tokenVersion = (user.tokenVersion ?? 0) + 1
  await user.save()

  // Evict cache so the change takes effect on the very next request
  evictUserCache(targetUserId)
  // Terminate active socket connections if suspended
  if (!isActive) {
    disconnectUserSockets(targetUserId, 'Your account has been suspended by an administrator.')
  }

  console.log(`[RBAC Audit] Admin ${adminUserId} set isActive=${isActive} for user ${targetUserId} (${user.email})`)
  return user
}

// ─── Content Removal ─────────────────────────────────────────────────────────

export async function removePost(postId: string) {
  const post = await Post.findById(postId)
  if (!post) throw new AdminError(404, 'Post not found')
  await post.deleteOne()
  await Comment.deleteMany({ postId: post._id })
}

export async function removeComment(commentId: string) {
  const comment = await Comment.findById(commentId)
  if (!comment) throw new AdminError(404, 'Comment not found')
  await comment.deleteOne()
}

// ─── Stats ────────────────────────────────────────────────────────────────────

export async function getAdminStats() {
  const [totalUsers, totalReports, pendingReports, totalPosts] = await Promise.all([
    User.countDocuments(),
    Report.countDocuments(),
    Report.countDocuments({ status: 'PENDING' }),
    Post.countDocuments(),
  ])
  const roleBreakdown = await User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }])
  return { totalUsers, totalReports, pendingReports, totalPosts, roleBreakdown }
}
