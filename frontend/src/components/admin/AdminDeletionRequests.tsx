import React from 'react'
import { ShieldAlert, UserX, CheckCircle2 } from 'lucide-react'
import type { DeletionRequestEntry } from '../../services/adminService'

interface AdminDeletionRequestsProps {
  requests: DeletionRequestEntry[]
  loading: boolean
  statusFilter: string
  processingId: string | null
  onFilterChange: (status: string) => void
  onReview: (requestId: string, action: 'APPROVE_HOLD' | 'REJECT') => void
  formatDate: (d: string) => string
}

const DELETION_STATUS_STYLES: Record<DeletionRequestEntry['status'], string> = {
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  APPROVED_FOR_RETENTION_HOLD: 'bg-rose-50 text-rose-700 border-rose-200',
  REJECTED: 'bg-slate-100 text-slate-600 border-slate-200',
  COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  CANCELLED: 'bg-slate-100 text-slate-500 border-slate-200',
}

export const AdminDeletionRequests: React.FC<AdminDeletionRequestsProps> = ({
  requests,
  loading,
  statusFilter,
  processingId,
  onFilterChange,
  onReview,
  formatDate,
}) => {
  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl bg-amber-50/80 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
        <p>
          <strong>Retention-Hold Governance:</strong> Approving a request suspends the user account, revokes active
          sessions, and places historical records on retention hold without irreversible database purging prior to
          legal/retention-policy sign-off.
        </p>
      </div>

      <div className="flex gap-2 flex-wrap">
        {['', 'PENDING', 'APPROVED_FOR_RETENTION_HOLD', 'REJECTED', 'CANCELLED'].map((st) => (
          <button
            key={st || 'ALL'}
            type="button"
            onClick={() => onFilterChange(st)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
              statusFilter === st
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {st ? st.replaceAll('_', ' ') : 'All Requests'}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
          Loading deletion requests...
        </div>
      ) : requests.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
          No account deletion requests match this filter.
        </div>
      ) : (
        <div className="space-y-3">
          {requests.map((req) => (
            <div
              key={req._id}
              className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-sm text-slate-900">
                    {req.userId?.name ?? 'Unknown Account'}
                  </span>
                  {req.userId?.email && (
                    <span className="text-xs text-slate-500">({req.userId.email})</span>
                  )}
                  <span
                    className={`px-2 py-0.5 text-[10px] font-bold rounded-full border uppercase tracking-wider ${DELETION_STATUS_STYLES[req.status]}`}
                  >
                    {req.status.replaceAll('_', ' ')}
                  </span>
                </div>
                {req.reason && (
                  <p className="text-xs text-slate-600">Reason: {req.reason}</p>
                )}
                {req.resolutionNote && (
                  <p className="text-xs text-slate-500 italic">Resolution: {req.resolutionNote}</p>
                )}
                <p className="text-[11px] text-slate-400">
                  Requested {formatDate(req.requestedAt)}
                  {req.processedAt ? ` · Processed ${formatDate(req.processedAt)}` : ''}
                </p>
              </div>

              {req.status === 'PENDING' && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={processingId === req._id}
                    onClick={() => onReview(req._id, 'APPROVE_HOLD')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition disabled:opacity-50"
                  >
                    <UserX className="w-3.5 h-3.5" />
                    <span>Approve Retention Hold</span>
                  </button>
                  <button
                    type="button"
                    disabled={processingId === req._id}
                    onClick={() => onReview(req._id, 'REJECT')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Reject</span>
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
