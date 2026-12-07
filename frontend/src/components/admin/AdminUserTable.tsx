import React from 'react'
import { Search, UserX, UserCheck } from 'lucide-react'
import type { AdminUser } from '../../services/adminService'

interface AdminUserTableProps {
  users: AdminUser[]
  loading: boolean
  userSearch: string
  onSearchChange: (search: string) => void
  currentUserId?: string
  currentMongoId?: string
  suspending: string | null
  onRoleChange: (userId: string, newRole: string) => void
  onToggleStatus: (userId: string, currentActive: boolean) => void
  assignableRoles: readonly string[]
  allRoles: readonly string[]
  formatDate: (d: string) => string
}

export const AdminUserTable: React.FC<AdminUserTableProps> = ({
  users,
  loading,
  userSearch,
  onSearchChange,
  currentUserId,
  currentMongoId,
  suspending,
  onRoleChange,
  onToggleStatus,
  assignableRoles,
  allRoles,
  formatDate,
}) => {
  return (
    <div>
      <div className="relative max-w-sm mb-4">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input
          value={userSearch}
          onChange={(e) => onSearchChange(e.target.value)}
          className="w-full pl-9.5 pr-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-900 text-xs placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-xs"
          placeholder="Search members by name or email..."
        />
      </div>

      {loading ? (
        <div className="flex justify-center py-16 bg-white rounded-3xl border border-slate-200/80">
          <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : (
        <div className="bg-white border border-slate-200/80 rounded-3xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-slate-500 uppercase tracking-wider font-bold text-[10px]">
                  <th className="px-5 py-3.5 text-left">Member Name</th>
                  <th className="px-5 py-3.5 text-left">Email Address</th>
                  <th className="px-5 py-3.5 text-left">Joined Date</th>
                  <th className="px-5 py-3.5 text-left">Access Role</th>
                  <th className="px-5 py-3.5 text-left">Status</th>
                  <th className="px-5 py-3.5 text-left">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => {
                  const isSelf = Boolean(
                    (currentUserId && u._id === currentUserId) ||
                    (currentMongoId && u._id === currentMongoId)
                  )
                  const isActive = u.isActive !== false

                  return (
                    <tr
                      key={u._id}
                      className={`hover:bg-slate-50/70 transition ${!isActive ? 'opacity-60' : ''}`}
                    >
                      <td className="px-5 py-3.5 text-slate-900 font-bold">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 ${
                              isActive
                                ? 'bg-indigo-50 text-indigo-700'
                                : 'bg-slate-100 text-slate-400'
                            }`}
                          >
                            {u.name[0]?.toUpperCase()}
                          </div>
                          <span>{u.name}</span>
                          {isSelf && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-600 font-bold border border-indigo-100">
                              You
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-slate-500">{u.email}</td>
                      <td className="px-5 py-3.5 text-slate-400">{formatDate(u.createdAt)}</td>
                      <td className="px-5 py-3.5">
                        {u.role === 'ADMIN' ? (
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 uppercase tracking-wider">
                              ADMIN
                            </span>
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() => onRoleChange(u._id, 'SENIOR')}
                                className="text-[10px] font-semibold text-slate-500 hover:text-rose-600 underline"
                                title="Demote administrator back to SENIOR"
                              >
                                Demote
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <select
                              value={u.role}
                              onChange={(e) => onRoleChange(u._id, e.target.value)}
                              disabled={isSelf}
                              title={isSelf ? 'You cannot change your own role' : undefined}
                              className="text-xs font-semibold px-2.5 py-1 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 focus:outline-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {assignableRoles.map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                            {isActive && (
                              <button
                                type="button"
                                onClick={() => onRoleChange(u._id, 'ADMIN')}
                                className="text-[10px] font-semibold text-purple-600 hover:text-purple-800 underline"
                                title="Elevate user to platform ADMIN"
                              >
                                Make Admin
                              </button>
                            )}
                          </div>
                        )}
                        {!allRoles.includes(u.role) && (
                          <span className="text-xs text-rose-500 font-bold ml-1">Unknown role</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider ${
                            isActive
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {isActive ? 'Active' : 'Suspended'}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        {!isSelf && (
                          <button
                            onClick={() => onToggleStatus(u._id, isActive)}
                            disabled={suspending === u._id}
                            title={
                              isActive
                                ? 'Suspend account — immediately revokes all active sessions'
                                : 'Reactivate account'
                            }
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition disabled:opacity-50 disabled:cursor-wait ${
                              isActive
                                ? 'bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100'
                                : 'bg-emerald-50 border border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                            }`}
                          >
                            {suspending === u._id ? (
                              <div className="w-3 h-3 border border-current border-t-transparent rounded-full animate-spin" />
                            ) : isActive ? (
                              <>
                                <UserX className="w-3 h-3" /> Suspend
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3 h-3" /> Activate
                              </>
                            )}
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
