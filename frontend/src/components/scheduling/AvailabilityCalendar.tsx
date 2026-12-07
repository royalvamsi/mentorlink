import React from 'react'
import { Clock, Trash2 } from 'lucide-react'
import type { AvailabilitySlot } from '../../services/schedulingService'

interface AvailabilityCalendarProps {
  slots: AvailabilitySlot[]
  onDeleteSlot: (slotId: string) => void
  formatDate: (d: string) => string
}

export const AvailabilityCalendar: React.FC<AvailabilityCalendarProps> = ({
  slots,
  onDeleteSlot,
  formatDate,
}) => {
  return (
    <section className="mb-8">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
          My Active Availability Slots ({slots.length})
        </h2>
      </div>

      {slots.length === 0 ? (
        <div className="text-center py-8 px-4 text-slate-500 text-xs bg-white border border-slate-200/80 rounded-2xl">
          <Clock className="w-6 h-6 mx-auto text-slate-300 mb-2" />
          No open slots configured. Add your first time slot to let mentees book sessions with you!
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {slots.map((slot) => (
            <div
              key={slot._id}
              className="bg-white border border-slate-200/80 rounded-2xl p-4 flex items-center justify-between hover:shadow-xs transition"
            >
              <div>
                <div className="text-slate-900 font-bold text-xs">{formatDate(slot.startTime)}</div>
                <div className="text-slate-500 text-[11px] mt-0.5">to {formatDate(slot.endTime)}</div>
              </div>
              <div className="flex items-center gap-2">
                {slot.isBooked ? (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase tracking-wider">
                    Booked
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 uppercase tracking-wider">
                    Open
                  </span>
                )}
                {!slot.isBooked && (
                  <button
                    onClick={() => onDeleteSlot(slot._id)}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                    title="Delete slot"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
