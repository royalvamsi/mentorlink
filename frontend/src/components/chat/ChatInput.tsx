import React, { useRef } from 'react'
import { Send, Paperclip } from 'lucide-react'

interface ChatInputProps {
  input: string
  onChange: (value: string) => void
  onSubmit: (e: React.FormEvent) => void
  isConnected: boolean
  sendingMsg: boolean
  onAttachFile?: (file: File) => void
  uploadingFile?: boolean
}

export const ChatInput: React.FC<ChatInputProps> = ({
  input,
  onChange,
  onSubmit,
  isConnected,
  sendingMsg,
  onAttachFile,
  uploadingFile = false,
}) => {
  const fileRef = useRef<HTMLInputElement>(null)

  return (
    <div className="p-3 sm:p-4 border-t border-slate-200 bg-white shrink-0">
      <form onSubmit={onSubmit} className="flex items-center gap-2 sm:gap-3">
        {onAttachFile && (
          <>
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) onAttachFile(file)
                e.target.value = ''
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={!isConnected || uploadingFile}
              aria-label="Attach and share file"
              title="Share file in conversation"
              className="p-2.5 rounded-full border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed transition shrink-0"
            >
              {uploadingFile ? (
                <div className="w-4 h-4 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
              ) : (
                <Paperclip className="w-4 h-4" />
              )}
            </button>
          </>
        )}
        <input
          type="text"
          value={input}
          maxLength={2000}
          onChange={(e) => onChange(e.target.value)}
          placeholder={isConnected ? 'Type your message...' : 'Reconnecting to chat...'}
          disabled={!isConnected}
          aria-label="Chat message"
          className="flex-1 min-w-0 px-4 py-2.5 rounded-full bg-slate-100 border border-slate-200 text-slate-900 text-xs sm:text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition disabled:opacity-50"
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
