import React from 'react'
import { Users, Flag, ShieldAlert, MessageSquare } from 'lucide-react'
import type { AdminStats as AdminStatsType } from '../../services/adminService'

interface AdminStatsProps {
  stats: AdminStatsType
}

export const AdminStats: React.FC<AdminStatsProps> = ({ stats }) => {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-xs">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mb-3">
            <Users className="w-5 h-5" />
          </div>
          <div className="text-2xl font-black text-slate-900">{stats.totalUsers}</div>
          <div className="text-xs text-slate-400 mt-0.5">Total Members</div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-xs">
          <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center mb-3">
            <Flag className="w-5 h-5" />
          </div>
          <div className="text-2xl font-black text-slate-900">{stats.pendingReports}</div>
          <div className="text-xs text-slate-400 mt-0.5">Pending Reports</div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-xs">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center mb-3">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="text-2xl font-black text-slate-900">{stats.totalReports}</div>
          <div className="text-xs text-slate-400 mt-0.5">Total Reports Filed</div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-xs">
          <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center mb-3">
            <MessageSquare className="w-5 h-5" />
          </div>
          <div className="text-2xl font-black text-slate-900">{stats.totalPosts}</div>
          <div className="text-xs text-slate-400 mt-0.5">Discussion Posts</div>
        </div>
      </div>

      <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs">
        <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">Role Distribution</h2>
        <div className="flex gap-4 flex-wrap">
          {stats.roleBreakdown.map((r) => (
            <div key={r._id} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 flex items-center gap-3">
              <span className="text-xs font-bold text-slate-700">{r._id}</span>
              <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-xs font-extrabold border border-indigo-100">
                {r.count}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
