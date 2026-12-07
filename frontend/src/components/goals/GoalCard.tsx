import React from 'react'
import { Calendar, CheckCircle2, Trash2, Check, Plus } from 'lucide-react'
import type { Goal, GoalStatus } from '../../services/goalService'
import { GoalProgress } from './GoalProgress'

interface GoalCardProps {
  goal: Goal
  statusColors: Record<GoalStatus, string>
  statusLabels: Record<GoalStatus, string>
  onStatusChange: (id: string, status: GoalStatus) => void
  onDelete: (id: string) => void
  onToggleMilestone: (goalId: string, milestoneId: string) => void
  addingMilestoneTo: string | null
  newMilestoneTitle: string
  onSetAddingMilestoneTo: (id: string | null) => void
  onSetNewMilestoneTitle: (title: string) => void
  onAddMilestone: (goalId: string) => void
  formatDate: (d?: string) => string
}

export const GoalCard: React.FC<GoalCardProps> = ({
  goal,
  statusColors,
  statusLabels,
  onStatusChange,
  onDelete,
  onToggleMilestone,
  addingMilestoneTo,
  newMilestoneTitle,
  onSetAddingMilestoneTo,
  onSetNewMilestoneTitle,
  onAddMilestone,
  formatDate,
}) => {
  return (
    <div
      className={`bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 shadow-xs hover:shadow-md transition-shadow ${
        goal.status === 'ABANDONED' ? 'opacity-65' : ''
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <h2 className="font-extrabold text-slate-900 text-base">{goal.title}</h2>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider ${
                statusColors[goal.status]
              }`}
            >
              {statusLabels[goal.status]}
            </span>
          </div>

          {goal.description && (
            <p className="text-xs sm:text-sm text-slate-600 mb-2 leading-relaxed">{goal.description}</p>
          )}

          <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
            {goal.targetDate && (
              <span className="flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-indigo-500" />
                <span>Due {formatDate(goal.targetDate)}</span>
              </span>
            )}
            {goal.completedAt && (
              <span className="text-emerald-600 font-semibold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Completed {formatDate(goal.completedAt)}</span>
              </span>
            )}
            {goal.tags.map((t) => (
              <span
                key={t}
                className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-medium"
              >
                #{t}
              </span>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            value={goal.status}
            onChange={(e) => onStatusChange(goal._id, e.target.value as GoalStatus)}
            className="text-xs font-semibold px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 focus:outline-none cursor-pointer"
          >
            <option value="NOT_STARTED">Not Started</option>
            <option value="IN_PROGRESS">In Progress</option>
            <option value="COMPLETED">Completed</option>
            <option value="ABANDONED">Abandoned</option>
          </select>
          <button
            onClick={() => onDelete(goal._id)}
            className="p-1.5 rounded-xl border border-slate-200 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
            title="Delete goal"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Progress bar */}
      {goal.milestones.length > 0 && (
        <div className="mb-4 p-3 rounded-2xl bg-slate-50 border border-slate-100">
          <div className="flex justify-between text-xs font-bold text-slate-700 mb-1.5">
            <span>Overall Progress</span>
            <span className="text-indigo-600">{goal.progress}%</span>
          </div>
          <GoalProgress value={goal.progress} />
        </div>
      )}

      {/* Milestones checklist */}
      {goal.milestones.length > 0 && (
        <div className="space-y-2 mb-3">
          {goal.milestones.map((ms) => (
            <div key={ms._id} className="flex items-center gap-2.5">
              <button
                onClick={() => onToggleMilestone(goal._id, ms._id)}
                className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition ${
                  ms.completed
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'border-slate-300 hover:border-indigo-500 bg-white'
                }`}
              >
                {ms.completed && <Check className="w-3 h-3 stroke-[3]" />}
              </button>
              <span
                className={`text-xs ${
                  ms.completed
                    ? 'line-through text-slate-400 font-medium'
                    : 'text-slate-700 font-medium'
                }`}
              >
                {ms.title}
              </span>
              {ms.dueDate && (
                <span className="text-[10px] text-slate-400">({formatDate(ms.dueDate)})</span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Add milestone inline */}
      {addingMilestoneTo === goal._id ? (
        <div className="flex gap-2 mt-3 pt-3 border-t border-slate-100">
          <input
            autoFocus
            value={newMilestoneTitle}
            onChange={(e) => onSetNewMilestoneTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                onAddMilestone(goal._id)
              }
              if (e.key === 'Escape') {
                onSetAddingMilestoneTo(null)
                onSetNewMilestoneTitle('')
              }
            }}
            className="flex-1 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            placeholder="Milestone title..."
          />
          <button
            onClick={() => onAddMilestone(goal._id)}
            className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition shadow-xs"
          >
            Add
          </button>
          <button
            onClick={() => {
              onSetAddingMilestoneTo(null)
              onSetNewMilestoneTitle('')
            }}
            className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 transition"
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          onClick={() => onSetAddingMilestoneTo(goal._id)}
          className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 hover:text-indigo-700 transition mt-2"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add Milestone</span>
        </button>
      )}
    </div>
  )
}
