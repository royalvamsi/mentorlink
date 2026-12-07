import React, { type FormEvent } from 'react'

interface AddSlotModalProps {
  show: boolean
  onClose: () => void
  onSubmit: (e: FormEvent) => void
  startTime: string
  setStartTime: (val: string) => void
  endTime: string
  setEndTime: (val: string) => void
  adding: boolean
}

export const AddSlotModal: React.FC<AddSlotModalProps> = ({
  show,
  onClose,
  onSubmit,
  startTime,
  setStartTime,
  endTime,
  setEndTime,
  adding,
}) => {
  if (!show) return null

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in">
      <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 w-full max-w-md shadow-2xl">
        <h2 className="text-lg font-extrabold text-slate-900 mb-1">Add Availability Slot</h2>
        <p className="text-xs text-slate-500 mb-5">Define when juniors can book 1-on-1 guidance sessions with you.</p>

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Start Date & Time</label>
            <input
              type="datetime-local"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">End Date & Time</label>
            <input
              type="datetime-local"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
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
              disabled={adding}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-50 transition shadow-xs"
            >
              {adding ? 'Adding...' : 'Save Slot'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

interface CancelModalProps {
  show: boolean
  onClose: () => void
  onConfirm: () => void
  cancelReason: string
  setCancelReason: (val: string) => void
}

export const CancelSessionModal: React.FC<CancelModalProps> = ({
  show,
  onClose,
  onConfirm,
  cancelReason,
  setCancelReason,
}) => {
  if (!show) return null

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in">
      <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 w-full max-w-md shadow-2xl">
        <h2 className="text-lg font-extrabold text-slate-900 mb-1">Cancel Session</h2>
        <p className="text-xs text-slate-500 mb-4">Provide an optional note to let the other person know why you are cancelling.</p>
        <textarea
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          rows={3}
          placeholder="Reason for cancellation (optional)"
          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500 resize-none mb-4"
        />
        <div className="flex gap-2.5">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold transition"
          >
            Keep Session
          </button>
          <button
            onClick={onConfirm}
            className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition shadow-xs"
          >
            Confirm Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
