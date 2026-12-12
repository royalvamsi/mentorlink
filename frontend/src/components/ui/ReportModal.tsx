import { useState, type FormEvent } from 'react'
import { Flag, AlertCircle, CheckCircle2 } from 'lucide-react'
import { Modal } from './Modal'
import { adminService, type ReportReason, type ReportTargetType } from '../../services/adminService'
import { getApiErrorMessage } from '../../utils/errors'

const REASONS: { value: ReportReason; label: string }[] = [
  { value: 'SPAM', label: 'Spam or promotional solicitation' },
  { value: 'HARASSMENT', label: 'Harassment, bullying, or abusive conduct' },
  { value: 'INAPPROPRIATE', label: 'Inappropriate or unsafe content' },
  { value: 'MISINFORMATION', label: 'Misleading or false information' },
  { value: 'OTHER', label: 'Other safety or policy concern' },
]

interface ReportModalProps {
  open: boolean
  onClose: () => void
  targetType: ReportTargetType
  targetId: string
  targetLabel?: string
}

export function ReportModal({
  open,
  onClose,
  targetType,
  targetId,
  targetLabel,
}: ReportModalProps) {
  const [reason, setReason] = useState<ReportReason>('INAPPROPRIATE')
  const [description, setDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(false)

  function handleClose() {
    setError('')
    setSubmitted(false)
    setDescription('')
    setReason('INAPPROPRIATE')
    onClose()
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      await adminService.submitReport(
        targetType,
        targetId,
        reason,
        description.trim() || undefined
      )
      setSubmitted(true)
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to submit report'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={`Report ${targetType.toLowerCase()}`}
      description={
        targetLabel
          ? `Help keep MentorLink safe. Tell moderators what happened regarding "${targetLabel}".`
          : 'Help keep MentorLink safe. Our moderation team reviews every report.'
      }
    >
      {submitted ? (
        <div className="text-center py-4">
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <p className="text-sm font-bold text-slate-900 mb-1">Report submitted</p>
          <p className="text-xs text-slate-500 mb-5">
            Thank you. Administrators can review this report from the moderation queue.
          </p>
          <button
            type="button"
            onClick={handleClose}
            className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition"
          >
            Done
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label htmlFor="report-reason" className="block text-xs font-bold text-slate-700 mb-1.5">
              Reason *
            </label>
            <select
              id="report-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as ReportReason)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="report-details" className="block text-xs font-bold text-slate-700 mb-1.5">
              Additional Context (Optional)
            </label>
            <textarea
              id="report-details"
              rows={3}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Share details that will help a moderator investigate..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
            />
          </div>

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold transition shadow-xs inline-flex items-center justify-center gap-1.5"
            >
              <Flag className="w-3.5 h-3.5" />
              <span>{submitting ? 'Submitting...' : 'Submit Report'}</span>
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}
