import React from 'react'
import { Link } from 'react-router-dom'
import { Calendar as CalendarIcon } from 'lucide-react'
import type { Booking } from '../../services/schedulingService'
import { BookingCard } from './BookingCard'

interface ScheduleListProps {
  upcoming: Booking[]
  past: Booking[]
  isMentor: boolean
  statusColors: Record<string, string>
  onStatus: (id: string, status: 'CONFIRMED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW') => void
  formatDate: (d: string) => string
}

export const ScheduleList: React.FC<ScheduleListProps> = ({
  upcoming,
  past,
  isMentor,
  statusColors,
  onStatus,
  formatDate,
}) => {
  return (
    <>
      {/* Upcoming Sessions */}
      <section className="mb-8">
        <h2 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
          Upcoming Sessions ({upcoming.length})
        </h2>

        {upcoming.length === 0 ? (
          <div className="text-center py-10 px-4 text-slate-400 text-xs bg-white border border-slate-200/80 rounded-2xl">
            <CalendarIcon className="w-8 h-8 mx-auto text-slate-300 mb-2" />
            <p className="font-semibold text-slate-700 mb-1">No upcoming sessions</p>
            {isMentor ? (
              <p className="text-slate-400">Sessions booked by mentees will appear here.</p>
            ) : (
              <p>
                Need guidance?{' '}
                <Link to="/mentors" className="text-indigo-600 font-bold hover:underline">
                  Find a mentor
                </Link>{' '}
                and book a 1-on-1 session.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {upcoming.map((b) => (
              <BookingCard
                key={b._id}
                booking={b}
                isMentor={isMentor}
                statusColors={statusColors}
                onStatus={onStatus}
                formatDate={formatDate}
              />
            ))}
          </div>
        )}
      </section>

      {/* Past Sessions */}
      {past.length > 0 && (
        <section>
          <h2 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
            Past Sessions History ({past.length})
          </h2>
          <div className="space-y-2">
            {past.map((b) => {
              const other = isMentor ? b.menteeId : b.mentorId
              return (
                <div
                  key={b._id}
                  className="bg-white border border-slate-200/60 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center font-bold text-slate-500 text-xs shrink-0">
                      {other?.name?.[0]?.toUpperCase() ?? '?'}
                    </div>
                    <div>
                      <div className="text-slate-800 text-xs font-bold">{other?.name ?? 'User'}</div>
                      <div className="text-slate-400 text-[11px]">{formatDate(b.startTime)}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {b.status === 'COMPLETED' && (
                      <Link
                        to={`/feedback?bookingId=${b._id}`}
                        className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-700 hover:bg-indigo-100 text-[11px] font-bold transition"
                      >
                        Leave Review
                      </Link>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase tracking-wider ${
                        statusColors[b.status] ?? 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {b.status}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}
    </>
  )
}
