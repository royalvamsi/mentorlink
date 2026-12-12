import React from 'react'
import { Sparkles } from 'lucide-react'
import type { Message } from '../../services/chatService'
import { MessageBubble } from './MessageBubble'

interface ChatMessageAreaProps {
  messages: Message[]
  loadingMsgs: boolean
  currentUserId?: string
  otherUserId?: string
  typingUserName?: string | null
  messagesEndRef: React.RefObject<HTMLDivElement | null>
  onRetryMessage?: (msg: Message) => void
}

export const ChatMessageArea: React.FC<ChatMessageAreaProps> = ({
  messages,
  loadingMsgs,
  currentUserId,
  otherUserId,
  typingUserName,
  messagesEndRef,
  onRetryMessage,
}) => {
  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
      {loadingMsgs ? (
        <div className="flex flex-col items-center justify-center h-full space-y-2">
          <div className="w-6 h-6 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs text-slate-400">Loading messages...</p>
        </div>
      ) : messages.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-full text-center py-12 text-slate-400">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-2">
            <Sparkles className="w-6 h-6" />
          </div>
          <p className="text-xs font-bold text-slate-700 mb-1">Start the conversation</p>
          <p className="text-[11px] text-slate-400">Say hello and introduce your goals or questions!</p>
        </div>
      ) : (
        messages.map((msg) => (
          <MessageBubble
            key={msg.clientMessageId || msg._id}
            msg={msg}
            currentUserId={currentUserId}
            otherUserId={otherUserId}
            onRetry={onRetryMessage}
          />
        ))
      )}

      {/* Typing Indicator */}
      {typingUserName && (
        <div className="flex items-center gap-2 text-xs text-indigo-600 pl-1 pt-1 animate-pulse">
          <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 animate-ping" />
          <span className="font-semibold">{typingUserName} is typing...</span>
        </div>
      )}

      <div ref={messagesEndRef} />
    </div>
  )
}
