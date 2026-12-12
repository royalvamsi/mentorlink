import { useState, useEffect } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import {
  adminService,
  type Report,
  type AdminUser,
  type AdminStats as AdminStatsType,
  type ReportStatus,
  type AuditLogEntry,
  type DeletionRequestEntry,
} from '../services/adminService'
import {
  ShieldAlert,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react'
import { AdminStats } from '../components/admin/AdminStats'
import { AdminReportList } from '../components/admin/AdminReportList'
import { AdminUserTable } from '../components/admin/AdminUserTable'
import { AdminAuditLogList } from '../components/admin/AdminAuditLogList'
import { AdminDeletionRequests } from '../components/admin/AdminDeletionRequests'

// ADMIN is excluded from the self-service role dropdown — ADMIN promotion
// must only happen via an explicit elevated action to prevent accidental escalation.
const ASSIGNABLE_ROLES = ['JUNIOR', 'SENIOR', 'ALUMNI']
const ALL_ROLES = ['JUNIOR', 'SENIOR', 'ALUMNI', 'ADMIN']

const STATUS_COLORS: Record<ReportStatus, string> = {
  PENDING:   'bg-amber-50 text-amber-800 border-amber-200',
  REVIEWED:  'bg-blue-50 text-blue-700 border-blue-200',
  RESOLVED:  'bg-emerald-50 text-emerald-700 border-emerald-200',
  DISMISSED: 'bg-slate-100 text-slate-500 border-slate-200',
}

function fmt(d: string) {
  return new Date(d).toLocaleDateString([], { dateStyle: 'medium' })
}

type Tab = 'overview' | 'reports' | 'users' | 'deletions' | 'audit'

export default function AdminPage() {
  const { user } = useAuth()

  const [tab, setTab] = useState<Tab>('overview')
  const [stats, setStats] = useState<AdminStatsType | null>(null)
  const [reports, setReports] = useState<Report[]>([])
  const [users, setUsers] = useState<AdminUser[]>([])
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([])
  const [auditActionFilter, setAuditActionFilter] = useState('')
  const [auditPage, setAuditPage] = useState(1)
  const [auditTotalPages, setAuditTotalPages] = useState(1)
  const [pendingAdminElevationUserId, setPendingAdminElevationUserId] = useState<string | null>(null)
  const [reportFilter, setReportFilter] = useState('')
  const [userSearch, setUserSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [suspending, setSuspending] = useState<string | null>(null)
  const [deletionRequests, setDeletionRequests] = useState<DeletionRequestEntry[]>([])
  const [deletionFilter, setDeletionFilter] = useState('')
  const [processingDeletionId, setProcessingDeletionId] = useState<string | null>(null)

  useEffect(() => {
    if (user?.role !== 'ADMIN') return
    adminService.getStats().then(setStats).catch(() => {})
  }, [user?.role])

  useEffect(() => {
    if (user?.role !== 'ADMIN') return
    if (tab === 'reports') {
      setLoading(true)
      adminService.getReports(reportFilter || undefined).then((d) => setReports(d.reports)).catch(() => setError('Failed to load reports')).finally(() => setLoading(false))
    } else if (tab === 'users') {
      setLoading(true)
      adminService.getUsers(1, userSearch || undefined).then((d) => setUsers(d.users)).catch(() => setError('Failed to load users')).finally(() => setLoading(false))
    } else if (tab === 'audit') {
      setLoading(true)
      adminService
        .getAuditLogs(auditPage, auditActionFilter || undefined)
        .then((d) => {
          setAuditLogs(d.logs)
          setAuditTotalPages(d.totalPages)
        })
        .catch(() => setError('Failed to load audit logs'))
        .finally(() => setLoading(false))
    } else if (tab === 'deletions') {
      setLoading(true)
      adminService
        .getDeletionRequests(deletionFilter || undefined)
        .then((d) => setDeletionRequests(d.requests))
        .catch(() => setError('Failed to load deletion requests'))
        .finally(() => setLoading(false))
    }
  }, [user?.role, tab, reportFilter, userSearch, auditPage, auditActionFilter, deletionFilter])

  async function handleResolve(id: string, status: ReportStatus) {
    setError('')
    setSuccess('')
    try {
      await adminService.resolveReport(id, status)
      setReports((prev) => prev.map((r) => (r._id === id ? { ...r, status } : r)))
      setSuccess('Report status updated')
    } catch {
      setError('Failed to update report')
    }
  }

  async function executeRoleChange(userId: string, role: string) {
    setError('')
    setSuccess('')
    try {
      await adminService.updateUserRole(userId, role)
      setUsers((prev) => prev.map((u) => (u._id === userId ? { ...u, role } : u)))
      setPendingAdminElevationUserId(null)
      setSuccess('User role successfully updated. Active sessions were revoked and recorded in Audit Logs.')
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
      setError(msg ?? 'Failed to update role')
    }
  }

  async function handleRoleChange(userId: string, role: string) {
    if (role === 'ADMIN') {
      setPendingAdminElevationUserId(userId)
      return
    }
    await executeRoleChange(userId, role)
  }

  async function handleToggleStatus(userId: string, currentlyActive: boolean) {
    setError('')
    setSuccess('')
    setSuspending(userId)
    const newStatus = !currentlyActive
    try {
      await adminService.updateUserStatus(userId, newStatus)
      setUsers((prev) => prev.map((u) => (u._id === userId ? { ...u, isActive: newStatus } : u)))
      setSuccess(newStatus ? 'Account reactivated. User must log in again.' : 'Account suspended. All active sessions invalidated.')
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
      setError(msg ?? 'Failed to update account status')
    } finally {
      setSuspending(null)
    }
  }

  async function handleReviewDeletion(requestId: string, action: 'APPROVE_HOLD' | 'REJECT') {
    setError('')
    setSuccess('')
    setProcessingDeletionId(requestId)
    try {
      await adminService.reviewDeletionRequest(requestId, action)
      setDeletionRequests((prev) =>
        prev.map((r) =>
          r._id === requestId
            ? {
                ...r,
                status: action === 'APPROVE_HOLD' ? 'APPROVED_FOR_RETENTION_HOLD' : 'REJECTED',
                processedAt: new Date().toISOString(),
              }
            : r
        )
      )
      setSuccess(
        action === 'APPROVE_HOLD'
          ? 'Deletion retention hold approved. Account suspended and active sessions revoked cleanly.'
          : 'Deletion request rejected and audited.'
      )
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
      setError(msg ?? 'Failed to process deletion request')
    } finally {
      setProcessingDeletionId(null)
    }
  }

  if (user?.role !== 'ADMIN') {
    return <Navigate to="/dashboard" replace />
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col selection:bg-indigo-500 selection:text-white">
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 w-full">
        <div className="flex items-center gap-2 mb-1">
          <span className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600">
            <ShieldAlert className="w-4 h-4" />
          </span>
          <span className="text-xs font-bold uppercase tracking-wider text-indigo-600">Campus Oversight</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">Admin Console</h1>
        <p className="text-slate-500 text-xs sm:text-sm mt-0.5 mb-6">Manage user accounts, roles, content moderation, and platform metrics.</p>

        {error && (
          <div className="mb-4 px-4 py-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {success && (
          <div className="mb-4 px-4 py-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>{success}</span>
          </div>
        )}

        {/* Tab Controls */}
        <div className="flex gap-2 mb-6 border-b border-slate-200 pb-3 flex-wrap">
          {(['overview', 'reports', 'users', 'deletions', 'audit'] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-4 py-2 rounded-xl text-xs font-bold capitalize transition ${
                tab === t
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {t === 'audit' ? 'Audit Logs' : t === 'deletions' ? 'Deletion Requests' : t}
            </button>
          ))}
        </div>

        {/* Explicit Admin Elevation Confirmation Banner */}
        {pendingAdminElevationUserId && (
          <div className="mb-4 px-4 py-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center justify-between gap-3 flex-wrap">
            <span>
              Confirm elevating user{' '}
              <strong className="font-mono">{pendingAdminElevationUserId}</strong> to{' '}
              <strong>ADMIN</strong>? This action grants full administrative access and is audited.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => executeRoleChange(pendingAdminElevationUserId, 'ADMIN')}
                className="px-3 py-1.5 rounded-xl bg-purple-700 text-white font-bold hover:bg-purple-800"
              >
                Confirm Promotion
              </button>
              <button
                type="button"
                onClick={() => setPendingAdminElevationUserId(null)}
                className="px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-amber-900 font-semibold"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Overview Tab */}
        {tab === 'overview' && stats && (
          <AdminStats stats={stats} />
        )}

        {/* Reports Tab */}
        {tab === 'reports' && (
          <AdminReportList
            reports={reports}
            loading={loading}
            reportFilter={reportFilter}
            onFilterChange={setReportFilter}
            onResolve={handleResolve}
            statusColors={STATUS_COLORS}
            formatDate={fmt}
          />
        )}

        {/* Users Tab */}
        {tab === 'users' && (
          <AdminUserTable
            users={users}
            loading={loading}
            userSearch={userSearch}
            onSearchChange={setUserSearch}
            currentUserId={user?.id}
            currentMongoId={user?._id}
            suspending={suspending}
            onRoleChange={handleRoleChange}
            onToggleStatus={handleToggleStatus}
            assignableRoles={ASSIGNABLE_ROLES}
            allRoles={ALL_ROLES}
            formatDate={fmt}
          />
        )}
        {/* Deletion Requests Tab */}
        {tab === 'deletions' && (
          <AdminDeletionRequests
            requests={deletionRequests}
            loading={loading}
            statusFilter={deletionFilter}
            processingId={processingDeletionId}
            onFilterChange={setDeletionFilter}
            onReview={(id, act) => void handleReviewDeletion(id, act)}
            formatDate={fmt}
          />
        )}
        {/* Audit Logs Tab */}
        {tab === 'audit' && (
          <AdminAuditLogList
            logs={auditLogs}
            loading={loading}
            actionFilter={auditActionFilter}
            onFilterChange={(action) => {
              setAuditActionFilter(action)
              setAuditPage(1)
            }}
            page={auditPage}
            totalPages={auditTotalPages}
            onPageChange={setAuditPage}
            formatDate={fmt}
          />
        )}
      </main>
    </div>
  )
}
