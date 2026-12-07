import React, { type FormEvent } from 'react'

interface GoalModalProps {
  show: boolean
  onClose: () => void
  onSubmit: (e: FormEvent) => void
  title: string
  setTitle: (t: string) => void
  description: string
  setDescription: (d: string) => void
  targetDate: string
  setTargetDate: (d: string) => void
  tags: string
  setTags: (t: string) => void
  milestoneInputs: string[]
  setMilestoneInputs: (inputs: string[]) => void
  creating: boolean
}

export const GoalModal: React.FC<GoalModalProps> = ({
  show,
  onClose,
  onSubmit,
  title,
  setTitle,
  description,
  setDescription,
  targetDate,
  setTargetDate,
  tags,
  setTags,
  milestoneInputs,
  setMilestoneInputs,
  creating,
}) => {
  if (!show) return null

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in">
      <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 w-full max-w-lg shadow-2xl max-h-[90vh] overflow-y-auto">
        <h2 className="text-lg font-extrabold text-slate-900 mb-1">Create Mentorship Goal</h2>
        <p className="text-xs text-slate-500 mb-5">Set a structured target and break it down into actionable milestones.</p>

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Goal Title *</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={200}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
              placeholder="e.g. Build Full-Stack Portfolio & Secure Summer SWE Internship"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Description & Scope</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              maxLength={2000}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
              placeholder="What specific skills or milestones will define success?"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Target Completion Date</label>
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Tags (Comma-separated)</label>
              <input
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                placeholder="react, resume, leetcode"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Key Milestones</label>
            <div className="space-y-2">
              {milestoneInputs.map((m, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    value={m}
                    onChange={(e) => {
                      const n = [...milestoneInputs]
                      n[i] = e.target.value
                      setMilestoneInputs(n)
                    }}
                    className="flex-1 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    placeholder={`Milestone ${i + 1} (e.g. Finish Resume Draft)`}
                  />
                  {milestoneInputs.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setMilestoneInputs(milestoneInputs.filter((_, j) => j !== i))}
                      className="p-2 text-rose-500 hover:bg-rose-50 rounded-lg text-xs"
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={() => setMilestoneInputs([...milestoneInputs, ''])}
                className="text-indigo-600 text-xs font-bold hover:text-indigo-700 transition"
              >
                + Add Another Milestone
              </button>
            </div>
          </div>

          <div className="flex gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-50 transition shadow-xs"
            >
              {creating ? 'Creating...' : 'Create Goal'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
