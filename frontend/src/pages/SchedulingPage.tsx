import { useState, useEffect, type FormEvent } from 'react'
import { useAuth } from '../context/AuthContext'
import { schedulingService, type AvailabilitySlot, type Booking } from '../services/schedulingService'
import axios from 'axios'
import {
  Calendar as CalendarIcon,
  Plus,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react'
import { AddSlotModal, CancelSessionModal } from '../components/scheduling/BookingModal'
import { AvailabilityCalendar } from '../components/scheduling/AvailabilityCalendar'
import { ScheduleList } from '../components/scheduling/ScheduleList'

const STATUS_COLORS: Record<string, string> = {
  PENDING:   'bg-amber-50 text-amber-800 border-amber-200/80',
  CONFIRMED: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  CANCELLED: 'bg-slate-100 text-slate-500 border-slate-200',
  COMPLETED: 'bg-blue-50 text-blue-700 border-blue-200/80',
  NO_SHOW:   'bg-rose-50 text-rose-700 border-rose-200/80',
}

function fmt(d: string) {
  return new Date(d).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

export default function SchedulingPage() {
  const { user } = useAuth()
  const isMentor = user?.role === 'SENIOR' || user?.role === 'ALUMNI' || user?.role === 'ADMIN'


  const [slots, setSlots] = useState<AvailabilitySlot[]>([])
  const [bookings, setBookings] = useState<Booking[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  // Add slot form
  const [showAdd, setShowAdd] = useState(false)
  const [startTime, setStartTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [adding, setAdding] = useState(false)

  // Cancel modal
  const [cancelId, setCancelId] = useState<string | null>(null)
  const [cancelReason, setCancelReason] = useState('')

  async function refresh() {
    setLoading(true)
    try {
      if (isMentor && user?.id) {
        const [s, b] = await Promise.all([schedulingService.getMentorSlots(user.id), schedulingService.getBookings('mentor')])
        setSlots(s); setBookings(b)
      } else {
        const b = await schedulingService.getBookings('mentee')
        setBookings(b)
      }
    } catch { setError('Failed to load scheduling data') }
    finally { setLoading(false) }
  }

  useEffect(() => { refresh() }, [isMentor, user?.id])

  async function handleAddSlot(e: FormEvent) {
    e.preventDefault(); setAdding(true); setError(''); setSuccess('')
    try {
      await schedulingService.addSlot(new Date(startTime).toISOString(), new Date(endTime).toISOString())
      setSuccess('Availability slot added successfully!'); setShowAdd(false); setStartTime(''); setEndTime('')
      await refresh()
    } catch (err) {
      if (axios.isAxiosError(err)) setError(err.response?.data?.message ?? 'Failed to add slot')
    } finally { setAdding(false) }
  }

  async function handleDeleteSlot(id: string) {
    setError(''); setSuccess('')
    try { await schedulingService.deleteSlot(id); setSuccess('Slot deleted'); await refresh() }
    catch (err) { if (axios.isAxiosError(err)) setError(err.response?.data?.message ?? 'Failed') }
  }

  async function handleStatus(bookingId: string, status: string) {
    if (status === 'CANCELLED') { setCancelId(bookingId); return }
    setError(''); setSuccess('')
    try { await schedulingService.updateBookingStatus(bookingId, status); setSuccess(`Session marked as ${status.toLowerCase()}`); await refresh() }
    catch (err) { if (axios.isAxiosError(err)) setError(err.response?.data?.message ?? 'Failed') }
  }

  async function handleCancelConfirm() {
    if (!cancelId) return
    setError(''); setSuccess('')
    try {
      await schedulingService.updateBookingStatus(cancelId, 'CANCELLED', cancelReason || undefined)
      setSuccess('Session cancelled'); setCancelId(null); setCancelReason('')
      await refresh()
    } catch (err) { if (axios.isAxiosError(err)) setError(err.response?.data?.message ?? 'Failed') }
  }

  const upcoming = bookings.filter(b => ['PENDING', 'CONFIRMED'].includes(b.status) && new Date(b.startTime) >= new Date())
  const past = bookings.filter(b => !upcoming.includes(b))

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col selection:bg-indigo-500 selection:text-white">
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 w-full">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600">
                <CalendarIcon className="w-4 h-4" />
              </span>
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-600">Calendar & 1-on-1 Sessions</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">Session Scheduling</h1>
            <p className="text-slate-500 text-xs sm:text-sm mt-0.5">All times automatically converted to your local timezone.</p>
          </div>

          {isMentor && (
            <button
              onClick={() => setShowAdd(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition"
            >
              <Plus className="w-4 h-4" />
              <span>Add Availability Slot</span>
            </button>
          )}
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

        {/* Add Slot Modal */}
        <AddSlotModal
          show={showAdd}
          onClose={() => setShowAdd(false)}
          onSubmit={handleAddSlot}
          startTime={startTime}
          setStartTime={setStartTime}
          endTime={endTime}
          setEndTime={setEndTime}
          adding={adding}
        />

        {/* Cancel Modal */}
        <CancelSessionModal
          show={Boolean(cancelId)}
          onClose={() => setCancelId(null)}
          onConfirm={handleCancelConfirm}
          cancelReason={cancelReason}
          setCancelReason={setCancelReason}
        />

        {loading ? (
          <div className="flex items-center justify-center py-20 bg-white rounded-3xl border border-slate-200/80">
            <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <>
            {/* Mentor: Available Slots */}
            {isMentor && (
              <AvailabilityCalendar
                slots={slots}
                onDeleteSlot={handleDeleteSlot}
                formatDate={fmt}
              />
            )}

            {/* Sessions: Upcoming and Past */}
            <ScheduleList
              upcoming={upcoming}
              past={past}
              isMentor={isMentor}
              statusColors={STATUS_COLORS}
              onStatus={handleStatus}
              formatDate={fmt}
            />
          </>
        )}
      </main>
    </div>
  )
}

