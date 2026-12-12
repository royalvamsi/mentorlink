import React from 'react'
import { History } from 'lucide-react'
import type { AuditLogEntry } from '../../services/adminService'

interface AdminAuditLogListProps {
  logs: AuditLogEntry[]
  loading: boolean
  actionFilter: string
  onFilterChange: (action: string) => void
  page: number
  totalPages: number
  onPageChange: (nextPage: number) => void
  formatDate: (d: string) => string
}

const AUDIT_ACTIONS = [
  'ADMIN_BOOTSTRAP',
  'USER_ROLE_CHANGE',
  'USER_STATUS_CHANGE',
  'REPORT_RESOLVED',
  'POST_DELETED',
  'COMMENT_DELETED',
  'USER_BLOCKED',
  'USER_UNBLOCKED',
  'ACCOUNT_DELETION_REQUESTED',
  'DELETION_REQUEST_APPROVED',
  'DELETION_REQUEST_REJECTED',
  'OUTBOX_REPLAY',
]

export const AdminAuditLogList: React.FC<AdminAuditLogListProps> = ({
  logs,
  loading,
  actionFilter,
  onFilterChange,
  page,
  totalPages,
  onPageChange,
  formatDate,
}) => {
  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-indigo-600" />
          <select
            value={actionFilter}
            onChange={(e) => onFilterChange(e.target.value)}
            className="text-xs font-semibold px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="">All Actions</option>
            {AUDIT_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500">
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => onPageChange(page - 1)}
            className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold disabled:opacity-40"
          >
            Prev
          </button>
          <span className="font-semibold">
            Page {page} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages || loading}
            onClick={() => onPageChange(page + 1)}
            className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-16 bg-white rounded-3xl border border-slate-200/80">
          <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : logs.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-3xl border border-slate-200/80 text-xs text-slate-500">
          No audit log entries recorded yet.
        </div>
      ) : (
        <div className="bg-white border border-slate-200/80 rounded-3xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-slate-500 uppercase tracking-wider font-bold text-[10px]">
                  <th className="px-4 py-3 text-left">Timestamp</th>
                  <th className="px-4 py-3 text-left">Actor</th>
                  <th className="px-4 py-3 text-left">Action</th>
                  <th className="px-4 py-3 text-left">Target</th>
                  <th className="px-4 py-3 text-left">Details</th>
                  <th className="px-4 py-3 text-left">Correlation ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((entry) => (
                  <tr key={entry._id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 text-slate-500 whitespace-nowrap">
                      {formatDate(entry.createdAt)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-800">
                      {entry.actorId?.email ?? entry.actorRole}
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                        {entry.action}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600 font-mono text-[11px]">
                      {entry.targetType}:{entry.targetId.slice(-6)}
                    </td>
                    <td className="px-4 py-3 text-slate-500 max-w-xs truncate font-mono text-[11px]">
                      {entry.metadata ? JSON.stringify(entry.metadata) : '—'}
                    </td>
                    <td className="px-4 py-3 text-slate-400 font-mono text-[11px]">
                      {entry.correlationId ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
