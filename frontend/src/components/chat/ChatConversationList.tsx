import React from 'react'
import { MessageSquare } from 'lucide-react'
import type { Conversation } from '../../services/chatService'

interface ChatConversationListProps {
  conversations: Conversation[]
  activeConv: Conversation | null
  loadingConvs: boolean
  isConnected: boolean
  unreadCounts: Record<string, number>
  onSelectConversation: (conv: Conversation) => void
  getOtherParticipant: (conv: Conversation) => { _id: string; name: string; role: string } | null
  isUserOnline: (userId: string) => boolean
}

export const ChatConversationList: React.FC<ChatConversationListProps> = ({
  conversations,
  activeConv,
  loadingConvs,
  isConnected,
  unreadCounts,
  onSelectConversation,
  getOtherParticipant,
  isUserOnline,
}) => {
  return (
    <aside
      className={`w-full md:w-80 border-r border-slate-200 bg-white flex flex-col shrink-0 ${
        activeConv ? 'hidden md:flex' : 'flex'
      }`}
    >
      <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
        <div className="flex items-center gap-2">
          <h2 className="font-bold text-slate-900 text-sm">Direct Messages</h2>
          <span
            className={`w-2 h-2 rounded-full ${
              isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-rose-400'
            }`}
            title={isConnected ? 'Connected' : 'Reconnecting...'}
          />
        </div>
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold border border-indigo-100">
          {conversations.length}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
        {loadingConvs ? (
          <div className="p-6 space-y-4">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="flex items-center gap-3 animate-pulse">
                <div className="w-10 h-10 rounded-xl bg-slate-200 shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 bg-slate-200 rounded w-1/2" />
                  <div className="h-2.5 bg-slate-100 rounded w-3/4" />
                </div>
              </div>
            ))}
          </div>
        ) : conversations.length === 0 ? (
          <div className="p-8 text-center text-slate-400 text-xs">
            <MessageSquare className="w-8 h-8 mx-auto text-slate-300 mb-2" />
            <p className="font-semibold text-slate-700 mb-1">No conversations yet</p>
            <p className="text-slate-400">Accepted mentorship requests will automatically appear here.</p>
          </div>
        ) : (
          conversations.map((conv) => {
            const other = getOtherParticipant(conv)
            const isActive = activeConv?._id === conv._id
            const isOnline = other ? isUserOnline(other._id) : false
            const unread = unreadCounts[conv._id] || 0

            return (
              <button
                key={conv._id}
                onClick={() => onSelectConversation(conv)}
                className={`w-full flex items-center gap-3.5 px-4 py-3.5 hover:bg-slate-50 transition text-left relative ${
                  isActive ? 'bg-indigo-50/60 border-l-3 border-indigo-600' : ''
                }`}
              >
                <div className="relative shrink-0">
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-purple-600 flex items-center justify-center font-bold text-white text-sm shadow-xs">
                    {other?.name?.[0]?.toUpperCase() ?? '?'}
                  </div>
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${
                      isOnline ? 'bg-emerald-500' : 'bg-slate-300'
                    }`}
                    title={isOnline ? 'Online' : 'Offline'}
                  />
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="font-bold text-slate-900 text-xs sm:text-sm truncate">
                      {other?.name ?? 'User'}
                    </span>
                    {conv.lastMessageAt && (
                      <span className="text-[10px] text-slate-400 shrink-0 ml-1 font-medium">
                        {new Date(conv.lastMessageAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-xs text-slate-500 truncate max-w-[150px]">
                      {conv.lastMessage ?? 'Started a conversation'}
                    </p>
                    {unread > 0 && (
                      <span className="shrink-0 px-1.5 py-0.2 rounded-full bg-indigo-600 text-white text-[10px] font-extrabold">
                        {unread}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            )
          })
        )}
      </div>
    </aside>
  )
}
