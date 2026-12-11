import { Router } from 'express'
import { verifyToken } from '../middleware/verifyToken'
import { requireAdmin } from '../middleware/requireAdmin'
import {
  createReport, listReports, patchReport,
  getUsers, patchUserRole, patchUserStatusCtrl, deletePost, deleteComment, adminStats, listAuditLogs,
  getSystemMetrics, getNotificationOutbox, replayNotificationOutbox, listDeletionRequests, reviewDeletionRequestCtrl,
} from '../controllers/admin.controller'

const router = Router()
router.use(verifyToken)

// Any authenticated user can report content
router.post('/reports', createReport)

// Admin-only routes
router.get('/stats', requireAdmin, adminStats)
router.get('/audit-logs', requireAdmin, listAuditLogs)
router.get('/reports', requireAdmin, listReports)
router.patch('/reports/:id', requireAdmin, patchReport)
router.get('/users', requireAdmin, getUsers)
router.patch('/users/:id/role', requireAdmin, patchUserRole)
router.patch('/users/:id/status', requireAdmin, patchUserStatusCtrl)
router.delete('/forum/posts/:id', requireAdmin, deletePost)
router.delete('/forum/comments/:id', requireAdmin, deleteComment)
router.get('/metrics', requireAdmin, getSystemMetrics)
router.get('/notifications/outbox', requireAdmin, getNotificationOutbox)
router.post('/notifications/replay', requireAdmin, replayNotificationOutbox)
router.get('/deletion-requests', requireAdmin, listDeletionRequests)
router.patch('/deletion-requests/:id', requireAdmin, reviewDeletionRequestCtrl)

export default router
