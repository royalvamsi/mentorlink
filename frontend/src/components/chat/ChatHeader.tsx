import React from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, ShieldCheck, Calendar } from 'lucide-react'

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
  return (
    <div className="px-4 sm:px-6 py-3 border-b border-slate-200/80 bg-white flex items-center justify-between shadow-xs">
      <div className="flex items-center gap-2 sm:gap-3">
        <button
          onClick={onBack}
          className="md:hidden p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 border border-slate-200"
          aria-label="Back to conversations"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <div className="relative shrink-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-purple-600 flex items-center justify-center font-bold text-white text-sm shadow-xs">
            {activeOther.name[0]?.toUpperCase()}
          </div>
          <span
            className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${
              activeIsOnline ? 'bg-emerald-500' : 'bg-slate-300'
            }`}
          />
        </div>
        <div>
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-slate-900 text-sm leading-tight">{activeOther.name}</span>
            <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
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

      <div className="flex items-center gap-2">
        <Link
          to={`/scheduling`}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-teal-700 hover:bg-teal-100 text-xs font-semibold transition"
        >
          <Calendar className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Schedule Session</span>
        </Link>
        <Link
          to={`/profile`}
          className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
        >
          Profile
        </Link>
      </div>
    </div>
  )
}
