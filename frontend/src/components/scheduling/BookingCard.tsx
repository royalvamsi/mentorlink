import React from 'react'
import { ShieldCheck, Clock } from 'lucide-react'
import type { Booking } from '../../services/schedulingService'

interface BookingCardProps {
  booking: Booking
  isMentor: boolean
  statusColors: Record<string, string>
  onStatus: (id: string, status: 'CONFIRMED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW') => void
  formatDate: (d: string) => string
}

export const BookingCard: React.FC<BookingCardProps> = ({
  booking,
  isMentor,
  statusColors,
  onStatus,
  formatDate,
}) => {
  const other = isMentor ? booking.menteeId : booking.mentorId

  return (
    <div className="bg-white border border-slate-200/80 rounded-2xl p-5 hover:shadow-xs transition">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-purple-600 flex items-center justify-center font-bold text-white text-sm shadow-xs shrink-0">
            {other?.name?.[0]?.toUpperCase() ?? '?'}
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-slate-900 text-sm">{other?.name ?? 'User'}</span>
              <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
            </div>
            <span className="text-slate-500 text-xs font-medium">{other?.role}</span>
          </div>
        </div>
        <span
          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border uppercase tracking-wider ${
            statusColors[booking.status] ?? 'bg-slate-100 text-slate-700'
          }`}
        >
          {booking.status}
        </span>
      </div>

      <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-center gap-2 text-xs text-slate-700 mb-3">
        <Clock className="w-4 h-4 text-indigo-600 shrink-0" />
        <span className="font-semibold">{formatDate(booking.startTime)}</span>
        <span className="text-slate-400">→</span>
        <span>{formatDate(booking.endTime)}</span>
      </div>

      {booking.notes && (
        <p className="text-xs text-slate-600 mb-3 italic">
          "{booking.notes}"
        </p>
      )}

      <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
        {isMentor && booking.status === 'CONFIRMED' && (
          <>
            <button
              onClick={() => onStatus(booking._id, 'COMPLETED')}
              className="px-3 py-1.5 text-xs rounded-xl bg-blue-50 border border-blue-200 text-blue-700 hover:bg-blue-100 font-semibold transition"
            >
              Mark Completed
            </button>
            <button
              onClick={() => onStatus(booking._id, 'NO_SHOW')}
              className="px-3 py-1.5 text-xs rounded-xl bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 font-semibold transition"
            >
              No Show
            </button>
          </>
        )}
        {['PENDING', 'CONFIRMED'].includes(booking.status) && (
          <button
            onClick={() => onStatus(booking._id, 'CANCELLED')}
            className="px-3 py-1.5 text-xs rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold transition"
          >
            Cancel Session
          </button>
        )}
      </div>
    </div>
  )
}
