import React from 'react'
import type { Message } from '../../services/chatService'

interface MessageBubbleProps {
  msg: Message
  currentUserId?: string
  otherUserId?: string
}

export const MessageBubble: React.FC<MessageBubbleProps> = ({ msg, currentUserId, otherUserId }) => {
  const sender = typeof msg.senderId === 'object' ? msg.senderId : null
  const isMe = (sender?._id ?? msg.senderId) === currentUserId
  const isReadByOther = otherUserId ? msg.readBy.some((id) => id === otherUserId) : false

  return (
    <div className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
      <div
        className={`max-w-md md:max-w-lg px-4 py-2.5 rounded-2xl text-xs sm:text-sm leading-relaxed shadow-xs break-words ${
          isMe
            ? 'bg-indigo-600 text-white rounded-br-xs'
            : 'bg-white text-slate-800 border border-slate-200/80 rounded-bl-xs'
        }`}
      >
        <p>{msg.content}</p>
      </div>
      <div className="flex items-center gap-1.5 mt-1 px-1 text-[10px] text-slate-400 font-medium">
        <span>
          {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
        {isMe && (
          <span className={isReadByOther ? 'text-indigo-600' : 'text-slate-400'}>
            {isReadByOther ? '✓✓ Read' : '✓ Sent'}
          </span>
        )}
      </div>
    </div>
  )
}
