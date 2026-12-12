import React from 'react'
import { CheckCircle2 } from 'lucide-react'
import type { Report, ReportStatus } from '../../services/adminService'

interface AdminReportListProps {
  reports: Report[]
  loading: boolean
  reportFilter: string
  onFilterChange: (filter: string) => void
  onResolve: (id: string, status: ReportStatus) => void
  statusColors: Record<ReportStatus, string>
  formatDate: (d: string) => string
}

export const AdminReportList: React.FC<AdminReportListProps> = ({
  reports,
  loading,
  reportFilter,
  onFilterChange,
  onResolve,
  statusColors,
  formatDate,
}) => {
  return (
    <div>
      <div className="flex gap-1.5 mb-4 flex-wrap">
        {['', 'PENDING', 'REVIEWED', 'RESOLVED', 'DISMISSED'].map((s) => (
          <button
            key={s || 'all'}
            onClick={() => onFilterChange(s)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              reportFilter === s
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {s || 'All Reports'}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-16 bg-white rounded-3xl border border-slate-200/80">
          <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : reports.length === 0 ? (
        <div className="text-center py-16 px-4 bg-white border border-slate-200/80 rounded-3xl text-slate-400 text-xs shadow-xs">
          <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500 mb-2" />
          <p className="font-bold text-slate-700 mb-1">Zero pending reports</p>
          <p className="text-slate-400">All community moderation items have been reviewed.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {reports.map((r) => (
            <div key={r._id} className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider ${
                        statusColors[r.status]
                      }`}
                    >
                      {r.status}
                    </span>
                    <span className="text-xs px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-semibold">
                      {r.targetType}
                    </span>
                    <span className="text-xs font-bold text-slate-900">{r.reason}</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Reported by <strong className="text-slate-700">{r.reporterId?.name}</strong> on {formatDate(r.createdAt)}
                  </p>
                  {r.description && (
                    <p className="text-xs text-slate-600 italic mt-2 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                      &ldquo;{r.description}&rdquo;
                    </p>
                  )}
                </div>

                {r.status === 'PENDING' && (
                  <div className="flex gap-2 shrink-0">
                    <button
                      onClick={() => onResolve(r._id, 'RESOLVED')}
                      className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 hover:bg-emerald-100 text-xs font-bold transition"
                    >
                      Resolve
                    </button>
                    <button
                      onClick={() => onResolve(r._id, 'DISMISSED')}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs font-semibold transition"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
