import { Request, Response, NextFunction } from 'express'
import {
  submitReport, getReports, resolveReport,
  listUsers, updateUserRole, patchUserStatus, removePost, removeComment,
  getAdminStats, AdminError, listDeletionRequestsAdmin, reviewDeletionRequest,
} from '../services/admin.service'
import { getAuditLogs, recordAuditLog } from '../services/audit.service'
import { getOutboxStatusSummary, replayFailedOutboxEntries } from '../services/notification.service'
import { getOperationalMetricsSnapshot } from '../utils/telemetry'
import type { ReportReason, ReportStatus, ReportTargetType } from '../models/Report'

function handleErr(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof AdminError) { res.status(err.statusCode).json({ status: 'error', message: err.message }); return }
  next(err)
}

// ─── Reports (any authenticated user can submit) ─────────────────────────────

export async function createReport(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { targetType, targetId, reason, description } = req.body as {
      targetType?: ReportTargetType; targetId?: string; reason?: ReportReason; description?: string
    }
    if (!targetType || !targetId || !reason) { res.status(400).json({ status: 'error', message: 'targetType, targetId and reason required' }); return }
    const data = await submitReport(req.user!.userId, targetType, targetId, reason, description)
    res.status(201).json({ status: 'success', data })
  } catch (err) { handleErr(err, res, next) }
}

// ─── Admin-only ──────────────────────────────────────────────────────────────

export async function listReports(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { status, page } = req.query as { status?: string; page?: string }
    const data = await getReports(status, page ? Number(page) : 1)
    res.status(200).json({ status: 'success', data })
  } catch (err) { handleErr(err, res, next) }
}

export async function patchReport(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { status, resolutionNote } = req.body as { status?: ReportStatus; resolutionNote?: string }
    if (!status) { res.status(400).json({ status: 'error', message: 'status required' }); return }
    const data = await resolveReport(
      req.params['id'] as string,
      req.user!.userId,
      status,
      resolutionNote,
      req.id
    )
    res.status(200).json({ status: 'success', data })
  } catch (err) { handleErr(err, res, next) }
}

export async function getUsers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { page, search } = req.query as { page?: string; search?: string }
    const data = await listUsers(page ? Number(page) : 1, 30, search)
    res.status(200).json({ status: 'success', data })
  } catch (err) { handleErr(err, res, next) }
}

export async function patchUserRole(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { role } = req.body as { role?: string }
    if (!role) { res.status(400).json({ status: 'error', message: 'role required' }); return }
    const data = await updateUserRole(req.user!.userId, req.params['id'] as string, role, req.id)
    res.status(200).json({ status: 'success', data: { id: data._id, name: data.name, role: data.role } })
  } catch (err) { handleErr(err, res, next) }
}

export async function patchUserStatusCtrl(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { isActive } = req.body as { isActive?: boolean }
    if (typeof isActive !== 'boolean') {
      res.status(400).json({ status: 'error', message: 'isActive (boolean) required' })
      return
    }
    const data = await patchUserStatus(
      req.user!.userId,
      req.params['id'] as string,
      isActive,
      req.id
    )
    res.status(200).json({
      status: 'success',
      data: { id: data._id, name: data.name, email: data.email, role: data.role, isActive: data.isActive },
    })
  } catch (err) { handleErr(err, res, next) }
}

export async function deletePost(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await removePost(req.params['id'] as string, req.user!.userId, req.id)
    res.status(200).json({ status: 'success', message: 'Post removed' })
  } catch (err) { handleErr(err, res, next) }
}

export async function deleteComment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await removeComment(req.params['id'] as string, req.user!.userId, req.id)
    res.status(200).json({ status: 'success', message: 'Comment removed' })
  } catch (err) { handleErr(err, res, next) }
}

export async function adminStats(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getAdminStats()
    res.status(200).json({ status: 'success', data })
  } catch (err) { handleErr(err, res, next) }
}

export async function listAuditLogs(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { action, actorId, targetType, page, pageSize } = req.query as {
      action?: string
      actorId?: string
      targetType?: string
      page?: string
      pageSize?: string
    }
    const data = await getAuditLogs({
      action,
      actorId,
      targetType,
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 25,
    })
    res.status(200).json({ status: 'success', data })
  } catch (err) { handleErr(err, res, next) }
}

export async function getSystemMetrics(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const outbox = await getOutboxStatusSummary()
    res.status(200).json({
      status: 'success',
      data: {
        ...getOperationalMetricsSnapshot(),
        outbox,
      },
    })
  } catch (err) {
    handleErr(err, res, next)
  }
}

export async function getNotificationOutbox(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const summary = await getOutboxStatusSummary()
    res.status(200).json({ status: 'success', data: summary })
  } catch (err) {
    handleErr(err, res, next)
  }
}

export async function replayNotificationOutbox(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await replayFailedOutboxEntries(50)
    await recordAuditLog({
      actorId: req.user!.userId,
      actorRole: req.user!.role,
      action: 'OUTBOX_REPLAY',
      targetType: 'OUTBOX',
      targetId: 'notification_outbox',
      correlationId: req.id,
      metadata: result,
    }).catch(() => {})
    res.status(200).json({ status: 'success', data: result })
  } catch (err) {
    handleErr(err, res, next)
  }
}

export async function listDeletionRequests(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { status, page } = req.query as { status?: string; page?: string }
    const data = await listDeletionRequestsAdmin(status, page ? Number(page) : 1)
    res.status(200).json({ status: 'success', data })
  } catch (err) {
    handleErr(err, res, next)
  }
}

export async function reviewDeletionRequestCtrl(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { action, resolutionNote } = req.body as {
      action?: 'APPROVE_HOLD' | 'REJECT'
      resolutionNote?: string
    }
    if (!action) {
      res.status(400).json({ status: 'error', message: 'Review action (APPROVE_HOLD or REJECT) is required' })
      return
    }
    const data = await reviewDeletionRequest(
      req.user!.userId,
      req.params['id'] as string,
      action,
      resolutionNote,
      req.id
    )
    res.status(200).json({ status: 'success', data })
  } catch (err) {
    handleErr(err, res, next)
  }
}
