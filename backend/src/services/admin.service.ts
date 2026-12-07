import Report from '../models/Report'
import User from '../models/User'
import Message from '../models/Message'
import { Post, Comment } from '../models/Forum'
import mongoose, { Schema, model, Types } from 'mongoose'
import type { ReportTargetType, ReportReason, ReportStatus } from '../models/Report'
import { evictUserCache } from '../middleware/verifyToken'
import { disconnectUserSockets } from '../socket/socketHandler'
import { AppError } from '../utils/AppError'
import { withOptionalTransaction } from '../utils/dbTransaction'
import { recordAuditLog } from './audit.service'
import { evictMatchingCache } from './matching.service'
import { collectDescendantCommentIds } from './forum.service'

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

const governanceLockSchema = new Schema(
  {
    _id: { type: String, required: true },
    seq: { type: Number, default: 0 },
  },
  { versionKey: false }
)

const AdminGovernanceLock =
  mongoose.models['AdminGovernanceLock'] ||
  model('AdminGovernanceLock', governanceLockSchema, 'admin_governance_locks')

async function acquireAdminCountGuard(session: mongoose.ClientSession | null): Promise<void> {
  await AdminGovernanceLock.findOneAndUpdate(
    { _id: 'ADMIN_COUNT_GUARD' },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', ...(session ? { session } : {}) }
  )
}

function assertValidObjectId(id: string, label: string): void {
  if (!id || !Types.ObjectId.isValid(id)) {
    throw new AdminError(400, `Invalid ${label}`)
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
  assertValidObjectId(targetId, 'target ID')
  const validTargets: ReportTargetType[] = ['USER', 'POST', 'COMMENT', 'MESSAGE']
  if (!validTargets.includes(targetType)) {
    throw new AdminError(400, `targetType must be one of: ${validTargets.join(', ')}`)
  }
  if (targetType === 'USER' && targetId === reporterId) {
    throw new AdminError(400, 'You cannot report your own account')
  }

  let targetExists = false
  if (targetType === 'USER') targetExists = Boolean(await User.exists({ _id: targetId }))
  else if (targetType === 'POST') targetExists = Boolean(await Post.exists({ _id: targetId }))
  else if (targetType === 'COMMENT') targetExists = Boolean(await Comment.exists({ _id: targetId }))
  else if (targetType === 'MESSAGE') targetExists = Boolean(await Message.exists({ _id: targetId }))

  if (!targetExists) {
    throw new AdminError(404, `Reported ${targetType.toLowerCase()} not found`)
  }

  try {
    return await Report.create({
      reporterId: new Types.ObjectId(reporterId),
      targetType,
      targetId: new Types.ObjectId(targetId),
      reason,
      description,
    })
  } catch (err: unknown) {
    if ((err as { code?: number }).code === 11000) {
      throw new AdminError(409, 'You have already reported this content')
    }
    throw err
  }
}

export async function getReports(status?: string, page = 1, pageSize = 20) {
  const filter: Record<string, unknown> = {}
  if (status) filter['status'] = status
  const safePage = Math.max(1, Number.isFinite(page) ? page : 1)
  const safeSize = Math.min(Math.max(1, Number.isFinite(pageSize) ? pageSize : 20), 100)
  const skip = (safePage - 1) * safeSize
  const [reports, total] = await Promise.all([
    Report.find(filter)
      .populate('reporterId', 'name email role')
      .populate('resolvedBy', 'name email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(safeSize)
      .lean(),
    Report.countDocuments(filter),
  ])
  return { reports, total, page: safePage, totalPages: Math.ceil(total / safeSize) }
}

export async function resolveReport(
  reportId: string,
  adminId: string,
  status: ReportStatus,
  resolutionNote?: string,
  correlationId?: string
) {
  assertValidObjectId(reportId, 'report ID')

  const { result: updated } = await withOptionalTransaction(async (session) => {
    const query = Report.findById(reportId)
    if (session) query.session(session)
    const report = await query
    if (!report) throw new AdminError(404, 'Report not found')

    const previousStatus = report.status
    report.status = status
    report.resolvedBy = new Types.ObjectId(adminId)
    report.resolutionNote = resolutionNote
    report.resolvedAt = new Date()
    await report.save(session ? { session } : undefined)

    await recordAuditLog(
      {
        actorId: adminId,
        actorRole: 'ADMIN',
        action: 'REPORT_RESOLVED',
        targetType: 'REPORT',
        targetId: reportId,
        correlationId,
        metadata: {
          before: { status: previousStatus },
          after: { status, hasResolutionNote: Boolean(resolutionNote?.trim()) },
        },
      },
      session
    )

    return report
  })

  return updated
}

// ─── Admin User Management ────────────────────────────────────────────────────

export async function listUsers(page = 1, pageSize = 30, search?: string) {
  const filter: Record<string, unknown> = {}
  if (search) {
    const safeSearch = escapeRegex(search)
    filter['$or'] = [
      { name: { $regex: safeSearch, $options: 'i' } },
      { email: { $regex: safeSearch, $options: 'i' } },
    ]
  }
  const safePage = Math.max(1, Number.isFinite(page) ? page : 1)
  const safeSize = Math.min(Math.max(1, Number.isFinite(pageSize) ? pageSize : 30), 100)
  const skip = (safePage - 1) * safeSize
  const [users, total] = await Promise.all([
    User.find(filter).select('-password').sort({ createdAt: -1 }).skip(skip).limit(safeSize).lean(),
    User.countDocuments(filter),
  ])
  return { users, total, page: safePage, totalPages: Math.ceil(total / safeSize) }
}

export async function updateUserRole(
  adminUserId: string,
  targetUserId: string,
  role: string,
  correlationId?: string
) {
  assertValidObjectId(targetUserId, 'user ID')
  const validRoles = ['JUNIOR', 'SENIOR', 'ALUMNI', 'ADMIN']
  if (!validRoles.includes(role)) throw new AdminError(400, 'Invalid role')

  if (adminUserId === targetUserId && role !== 'ADMIN') {
    throw new AdminError(400, 'Administrators cannot demote themselves')
  }

  const { result } = await withOptionalTransaction(async (session) => {
    // Serialize all role/admin-status mutations to prevent last-admin write skew
    await acquireAdminCountGuard(session)

    const userQuery = User.findById(targetUserId).select('+tokenVersion')
    if (session) userQuery.session(session)
    const user = await userQuery
    if (!user) throw new AdminError(404, 'User not found')

    if (user.role === 'ADMIN' && role !== 'ADMIN') {
      const otherActiveAdminCount = await User.countDocuments({
        _id: { $ne: user._id },
        role: 'ADMIN',
        isActive: { $ne: false },
      }).session(session)

      if (otherActiveAdminCount < 1) {
        throw new AdminError(400, 'Cannot demote the last active administrator')
      }
    }

    const previousRole = user.role
    user.role = role as 'JUNIOR' | 'SENIOR' | 'ALUMNI' | 'ADMIN'
    user.tokenVersion = (user.tokenVersion ?? 0) + 1
    await user.save(session ? { session } : undefined)

    await recordAuditLog(
      {
        actorId: adminUserId,
        actorRole: 'ADMIN',
        action: 'USER_ROLE_CHANGE',
        targetType: 'USER',
        targetId: targetUserId,
        correlationId,
        metadata: {
          before: { role: previousRole },
          after: { role: user.role },
          targetEmail: user.email,
        },
      },
      session
    )

    return { user, previousRole }
  })

  // Revoke session cache & active sockets immediately after commit
  evictUserCache(targetUserId)
  evictMatchingCache()
  disconnectUserSockets(targetUserId, 'Your role has been updated. Please sign in again.')

  console.log(
    `[RBAC Audit] Admin ${adminUserId} changed role of user ${targetUserId} (${result.user.email}) from ${result.previousRole} to ${role}`
  )
  return result.user
}

// ─── Account Suspension ──────────────────────────────────────────────────────

export async function patchUserStatus(
  adminUserId: string,
  targetUserId: string,
  isActive: boolean,
  correlationId?: string
) {
  assertValidObjectId(targetUserId, 'user ID')

  if (adminUserId === targetUserId && !isActive) {
    throw new AdminError(400, 'Administrators cannot suspend their own account')
  }

  const { result: user } = await withOptionalTransaction(async (session) => {
    // Serialize all admin suspension/demotion checks to guarantee >= 1 active admin
    await acquireAdminCountGuard(session)

    const userQuery = User.findById(targetUserId).select('+tokenVersion')
    if (session) userQuery.session(session)
    const doc = await userQuery
    if (!doc) throw new AdminError(404, 'User not found')

    if (doc.role === 'ADMIN' && !isActive) {
      const otherActiveAdminCount = await User.countDocuments({
        _id: { $ne: doc._id },
        role: 'ADMIN',
        isActive: { $ne: false },
      }).session(session)
      if (otherActiveAdminCount < 1) {
        throw new AdminError(400, 'Cannot suspend the last active administrator')
      }
    }

    const previousIsActive = doc.isActive !== false
    doc.isActive = isActive
    doc.tokenVersion = (doc.tokenVersion ?? 0) + 1
    await doc.save(session ? { session } : undefined)

    await recordAuditLog(
      {
        actorId: adminUserId,
        actorRole: 'ADMIN',
        action: 'USER_STATUS_CHANGE',
        targetType: 'USER',
        targetId: targetUserId,
        correlationId,
        metadata: {
          before: { isActive: previousIsActive },
          after: { isActive },
          targetEmail: doc.email,
        },
      },
      session
    )

    return doc
  })

  evictUserCache(targetUserId)
  evictMatchingCache()
  if (!isActive) {
    disconnectUserSockets(targetUserId, 'Your account has been suspended by an administrator.')
  }

  console.log(
    `[RBAC Audit] Admin ${adminUserId} set isActive=${isActive} for user ${targetUserId} (${user.email})`
  )
  return user
}

// ─── Content Removal ─────────────────────────────────────────────────────────

export async function removePost(postId: string, adminId?: string, correlationId?: string) {
  assertValidObjectId(postId, 'post ID')
  await withOptionalTransaction(async (session) => {
    const query = Post.findById(postId)
    if (session) query.session(session)
    const post = await query
    if (!post) throw new AdminError(404, 'Post not found')
    await post.deleteOne(session ? { session } : undefined)
    await Comment.deleteMany({ postId: post._id }, session ? { session } : undefined)

    await recordAuditLog(
      {
        actorId: adminId ?? null,
        actorRole: 'ADMIN',
        action: 'POST_DELETED',
        targetType: 'POST',
        targetId: postId,
        correlationId,
        metadata: { title: post.title, authorId: post.authorId.toString() },
      },
      session
    )
  })
}

export async function removeComment(commentId: string, adminId?: string, correlationId?: string) {
  assertValidObjectId(commentId, 'comment ID')
  await withOptionalTransaction(async (session) => {
    const query = Comment.findById(commentId)
    if (session) query.session(session)
    const comment = await query
    if (!comment) throw new AdminError(404, 'Comment not found')

    const idsToDelete = await collectDescendantCommentIds(
      comment._id as Types.ObjectId,
      comment.postId,
      session
    )
    const deleteRes = await Comment.deleteMany(
      { _id: { $in: idsToDelete } },
      session ? { session } : undefined
    )

    const postQuery = Post.findById(comment.postId)
    if (session) postQuery.session(session)
    const post = await postQuery
    if (post) {
      post.commentCount = Math.max(0, (post.commentCount ?? 0) - deleteRes.deletedCount)
      await post.save(session ? { session } : undefined)
    }

    await recordAuditLog(
      {
        actorId: adminId ?? null,
        actorRole: 'ADMIN',
        action: 'COMMENT_DELETED',
        targetType: 'COMMENT',
        targetId: commentId,
        correlationId,
        metadata: {
          postId: comment.postId.toString(),
          authorId: comment.authorId.toString(),
          deletedCount: deleteRes.deletedCount,
        },
      },
      session
    )
  })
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
