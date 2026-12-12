import React from 'react'
import { Target } from 'lucide-react'
import type { Goal, GoalStatus } from '../../services/goalService'
import { GoalCard } from './GoalCard'

interface GoalListProps {
  goals: Goal[]
  loading: boolean
  filterStatus: string
  onFilterChange: (status: string) => void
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
  onOpenCreate: () => void
  formatDate: (d?: string) => string
}

export const GoalList: React.FC<GoalListProps> = ({
  goals,
  loading,
  filterStatus,
  onFilterChange,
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
  onOpenCreate,
  formatDate,
}) => {
  return (
    <div>
      {/* Filters */}
      <div className="flex gap-1.5 mb-6 flex-wrap">
        {['', 'NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'ABANDONED'].map((s) => (
          <button
            key={s || 'all'}
            onClick={() => onFilterChange(s)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              filterStatus === s
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {s ? statusLabels[s as GoalStatus] : 'All Goals'}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 bg-white rounded-3xl border border-slate-200/80">
          <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : goals.length === 0 ? (
        <div className="text-center py-16 px-4 bg-white border border-slate-200/80 rounded-3xl max-w-lg mx-auto shadow-xs">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-3">
            <Target className="w-6 h-6" />
          </div>
          <p className="font-bold text-slate-800 text-base mb-1">No goals recorded yet</p>
          <p className="text-xs text-slate-500 mb-5">
            Set clear objectives to keep your mentor informed and track your measurable growth.
          </p>
          <button
            onClick={onOpenCreate}
            className="px-5 py-2.5 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition"
          >
            Set First Goal
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {goals.map((goal) => (
            <GoalCard
              key={goal._id}
              goal={goal}
              statusColors={statusColors}
              statusLabels={statusLabels}
              onStatusChange={onStatusChange}
              onDelete={onDelete}
              onToggleMilestone={onToggleMilestone}
              addingMilestoneTo={addingMilestoneTo}
              newMilestoneTitle={newMilestoneTitle}
              onSetAddingMilestoneTo={onSetAddingMilestoneTo}
              onSetNewMilestoneTitle={onSetNewMilestoneTitle}
              onAddMilestone={onAddMilestone}
              formatDate={formatDate}
            />
          ))}
        </div>
      )}
    </div>
  )
}
