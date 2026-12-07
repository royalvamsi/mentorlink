import { useState, useEffect, useCallback, type FormEvent } from 'react'
import { goalService, type Goal, type GoalStatus } from '../services/goalService'
import { getApiErrorMessage } from '../utils/errors'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import {
  Target,
  Plus,
  CheckCircle2,
  AlertCircle
} from 'lucide-react'
import { GoalModal } from '../components/goals/GoalModal'
import { GoalList } from '../components/goals/GoalList'

const STATUS_COLORS: Record<GoalStatus, string> = {
  NOT_STARTED: 'bg-slate-100 text-slate-700 border-slate-200',
  IN_PROGRESS: 'bg-blue-50 text-blue-700 border-blue-200',
  COMPLETED:   'bg-emerald-50 text-emerald-700 border-emerald-200',
  ABANDONED:   'bg-slate-100 text-slate-400 border-slate-200',
}

const STATUS_LABELS: Record<GoalStatus, string> = {
  NOT_STARTED: 'Not Started',
  IN_PROGRESS: 'In Progress',
  COMPLETED:   'Completed',
  ABANDONED:   'Abandoned',
}



function fmt(d?: string) {
  if (!d) return ''
  return new Date(d).toLocaleDateString([], { dateStyle: 'medium' })
}

export default function GoalsPage() {
  const [goals, setGoals] = useState<Goal[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [filterStatus, setFilterStatus] = useState<string>('')

  // Create goal modal
  const [showCreate, setShowCreate] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [targetDate, setTargetDate] = useState('')
  const [tags, setTags] = useState('')
  const [milestoneInputs, setMilestoneInputs] = useState<string[]>([''])
  const [creating, setCreating] = useState(false)

  // Add milestone
  const [addingMilestoneTo, setAddingMilestoneTo] = useState<string | null>(null)
  const [newMilestoneTitle, setNewMilestoneTitle] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  function resetForm() {
    setTitle('')
    setDescription('')
    setTargetDate('')
    setTags('')
    setMilestoneInputs([''])
  }

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      setGoals(await goalService.getGoals(filterStatus || undefined))
    } catch {
      setError('Failed to load goals')
    } finally {
      setLoading(false)
    }
  }, [filterStatus])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    if (!title.trim()) return
    setCreating(true); setError(''); setSuccess('')
    try {
      const validMilestones = milestoneInputs.filter(m => m.trim()).map(t => ({ title: t }))
      await goalService.createGoal({
        title,
        description: description || undefined,
        targetDate: targetDate || undefined,
        tags: tags.split(',').map(t => t.trim()).filter(Boolean),
        milestones: validMilestones.length ? validMilestones : undefined,
      })
      setSuccess('Mentorship goal created successfully!')
      setShowCreate(false)
      resetForm()
      await refresh()
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to create goal'))
    } finally {
      setCreating(false)
    }
  }

  async function handleToggleMilestone(goalId: string, milestoneId: string) {
    try {
      const updated = await goalService.toggleMilestone(goalId, milestoneId)
      setGoals(prev => prev.map(g => g._id === goalId ? updated : g))
    } catch { /* ignore */ }
  }

  async function handleAddMilestone(goalId: string) {
    if (!newMilestoneTitle.trim()) return
    try {
      const updated = await goalService.addMilestone(goalId, newMilestoneTitle.trim())
      setGoals(prev => prev.map(g => g._id === goalId ? updated : g))
      setNewMilestoneTitle(''); setAddingMilestoneTo(null)
    } catch { /* ignore */ }
  }

  async function handleStatusChange(goalId: string, status: GoalStatus) {
    try {
      const updated = await goalService.updateGoal(goalId, { status })
      setGoals(prev => prev.map(g => g._id === goalId ? updated : g))
    } catch { /* ignore */ }
  }

  function handleDelete(goalId: string) {
    setConfirmDeleteId(goalId)
  }

  async function confirmDeleteGoal() {
    if (!confirmDeleteId) return
    try {
      await goalService.deleteGoal(confirmDeleteId)
      setGoals(prev => prev.filter(g => g._id !== confirmDeleteId))
      setSuccess('Goal deleted')
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to delete goal'))
    } finally {
      setConfirmDeleteId(null)
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col selection:bg-indigo-500 selection:text-white">
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 w-full">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600">
                <Target className="w-4 h-4" />
              </span>
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-600">Mentorship Milestones</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">Goals & Progress</h1>
            <p className="text-slate-500 text-xs sm:text-sm mt-0.5">Track your personal, academic, and internship roadmap.</p>
          </div>

          <button
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition"
          >
            <Plus className="w-4 h-4" />
            <span>Create New Goal</span>
          </button>
        </div>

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

        {/* Create Modal */}
        <GoalModal
          show={showCreate}
          onClose={() => { setShowCreate(false); resetForm() }}
          onSubmit={handleCreate}
          title={title}
          setTitle={setTitle}
          description={description}
          setDescription={setDescription}
          targetDate={targetDate}
          setTargetDate={setTargetDate}
          tags={tags}
          setTags={setTags}
          milestoneInputs={milestoneInputs}
          setMilestoneInputs={setMilestoneInputs}
          creating={creating}
        />

        {/* Goals List & Filters */}
        <GoalList
          goals={goals}
          loading={loading}
          filterStatus={filterStatus}
          onFilterChange={setFilterStatus}
          statusColors={STATUS_COLORS}
          statusLabels={STATUS_LABELS}
          onStatusChange={handleStatusChange}
          onDelete={handleDelete}
          onToggleMilestone={handleToggleMilestone}
          addingMilestoneTo={addingMilestoneTo}
          newMilestoneTitle={newMilestoneTitle}
          onSetAddingMilestoneTo={setAddingMilestoneTo}
          onSetNewMilestoneTitle={setNewMilestoneTitle}
          onAddMilestone={handleAddMilestone}
          onOpenCreate={() => setShowCreate(true)}
          formatDate={fmt}
        />

        <ConfirmDialog
          open={Boolean(confirmDeleteId)}
          title="Delete Goal"
          message="Are you sure you want to delete this goal and all of its milestones?"
          confirmLabel="Delete Goal"
          variant="danger"
          onConfirm={() => void confirmDeleteGoal()}
          onCancel={() => setConfirmDeleteId(null)}
        />
      </main>
    </div>
  )
}

