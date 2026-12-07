import React from 'react'
import { Send } from 'lucide-react'

interface ChatInputProps {
  input: string
  onChange: (value: string) => void
  onSubmit: (e: React.FormEvent) => void
  isConnected: boolean
  sendingMsg: boolean
}

export const ChatInput: React.FC<ChatInputProps> = ({
  input,
  onChange,
  onSubmit,
  isConnected,
  sendingMsg,
}) => {
  return (
    <div className="p-4 border-t border-slate-200 bg-white">
      <form onSubmit={onSubmit} className="flex items-center gap-2 sm:gap-3">
        <input
          type="text"
          value={input}
          maxLength={2000}
          onChange={(e) => onChange(e.target.value)}
          placeholder={isConnected ? 'Type your message...' : 'Reconnecting to chat...'}
          disabled={!isConnected}
          className="flex-1 px-4 py-2.5 rounded-full bg-slate-100 border border-slate-200 text-slate-900 text-xs sm:text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!input.trim() || !isConnected || sendingMsg}
          className="p-2.5 rounded-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white transition shadow-sm flex items-center justify-center shrink-0"
          aria-label="Send message"
        >
          {sendingMsg ? (
            <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
          ) : (
            <Send className="w-4 h-4" />
          )}
        </button>
      </form>
    </div>
  )
}
