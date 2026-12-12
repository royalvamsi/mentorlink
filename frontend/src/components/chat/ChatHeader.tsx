import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, ShieldCheck, Calendar, Flag, Ban } from 'lucide-react'
import { ReportModal } from '../ui/ReportModal'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { blockService } from '../../services/blockService'

interface ChatHeaderProps {
  activeOther: {
    _id: string
    name: string
    role: string
  }
  activeIsOnline: boolean
  onBack: () => void
}

export const ChatHeader: React.FC<ChatHeaderProps> = ({
  activeOther,
  activeIsOnline,
  onBack,
}) => {
  const navigate = useNavigate()
  const [reportOpen, setReportOpen] = useState(false)
  const [blockOpen, setBlockOpen] = useState(false)
  const [blocking, setBlocking] = useState(false)
  const isMentorPartner = activeOther.role === 'SENIOR' || activeOther.role === 'ALUMNI'

  async function handleConfirmBlock() {
    setBlocking(true)
    try {
      await blockService.block(activeOther._id)
      setBlockOpen(false)
      onBack()
      navigate('/profile')
    } finally {
      setBlocking(false)
    }
  }

  return (
    <>
      <div className="px-4 sm:px-6 py-3 border-b border-slate-200/80 bg-white flex items-center justify-between gap-2 shadow-xs shrink-0">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="md:hidden p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 border border-slate-200 shrink-0"
            aria-label="Back to conversations"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="relative shrink-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-purple-600 flex items-center justify-center font-bold text-white text-sm shadow-xs">
              {activeOther.name[0]?.toUpperCase() ?? '?'}
            </div>
            <span
              className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${activeIsOnline ? 'bg-emerald-500' : 'bg-slate-300'
                }`}
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-slate-900 text-sm leading-tight truncate">{activeOther.name}</span>
              <ShieldCheck className="w-3.5 h-3.5 text-teal-600 shrink-0" />
            </div>
            <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-500">
              <span className="px-1.5 py-0.2 rounded bg-slate-100 text-[10px] uppercase font-bold tracking-wider text-slate-600">
                {activeOther.role}
              </span>
              <span>·</span>
              <span className={activeIsOnline ? 'text-emerald-600 font-semibold' : 'text-slate-400'}>
                {activeIsOnline ? 'Active now' : 'Offline'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <Link
            to={isMentorPartner ? `/book/${activeOther._id}` : '/scheduling'}
            className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-teal-700 hover:bg-teal-100 text-xs font-semibold transition"
          >
            <Calendar className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isMentorPartner ? 'Book Slot' : 'Schedule'}</span>
          </Link>
          {isMentorPartner && (
            <Link
              to={`/mentors/${activeOther._id}`}
              className="hidden sm:inline-flex px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
            >
              Profile
            </Link>
          )}
          <button
            type="button"
            onClick={() => setReportOpen(true)}
            title={`Report ${activeOther.name}`}
            aria-label={`Report ${activeOther.name}`}
            className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border border-slate-200 hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-700 text-xs font-semibold transition inline-flex items-center gap-1"
          >
            <Flag className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setBlockOpen(true)}
            title={`Block ${activeOther.name}`}
            aria-label={`Block ${activeOther.name}`}
            className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border border-slate-200 hover:bg-slate-900 hover:border-slate-900 text-slate-500 hover:text-white text-xs font-semibold transition inline-flex items-center gap-1"
          >
            <Ban className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <ReportModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        targetType="USER"
        targetId={activeOther._id}
        targetLabel={activeOther.name}
      />

      <ConfirmDialog
        open={blockOpen}
        title={`Block ${activeOther.name}?`}
        message="Blocking immediately prevents new direct messages and pending mentorship requests between both accounts."
        confirmLabel="Block User"
        variant="danger"
        loading={blocking}
        onConfirm={() => void handleConfirmBlock()}
        onCancel={() => setBlockOpen(false)}
      />
    </>
  )
}
