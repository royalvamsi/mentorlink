import { useState, useEffect, useRef, useCallback } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useSocket } from '../hooks/useSocket'
import { api } from '../services/authService'
import { getApiErrorMessage } from '../utils/errors'
import { chatService, type Conversation, type Message } from '../services/chatService'
import { MessageSquare, AlertCircle } from 'lucide-react'
import { ChatConversationList } from '../components/chat/ChatConversationList'
import { ChatHeader } from '../components/chat/ChatHeader'
import { ChatMessageArea } from '../components/chat/ChatMessageArea'
import { ChatInput } from '../components/chat/ChatInput'

export default function ChatPage() {
  const { user } = useAuth()
  const { socket, isConnected, isUserOnline } = useSocket()
  const location = useLocation()
  const [searchParams] = useSearchParams()

  const targetUserId = (location.state as { targetUserId?: string })?.targetUserId || searchParams.get('userId')

  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeConv, setActiveConv] = useState<Conversation | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({})
  const [input, setInput] = useState('')
  const [typingUser, setTypingUser] = useState<string | null>(null)
  const [loadingConvs, setLoadingConvs] = useState(true)
  const [loadingMsgs, setLoadingMsgs] = useState(false)
  const [sendingMsg, setSendingMsg] = useState(false)
  const [uploadingFile, setUploadingFile] = useState(false)
  const [errorBanner, setErrorBanner] = useState<string | null>(null)

  const activeConvRef = useRef<Conversation | null>(null)
  activeConvRef.current = activeConv

  const messagesRef = useRef<Message[]>([])
  messagesRef.current = messages

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // ─── Load Initial Conversations & Unread Counts ────────────────────────────
  useEffect(() => {
    let isMounted = true

    async function initData() {
      setLoadingConvs(true)
      try {
        const [convs, unreads] = await Promise.all([
          chatService.getConversations(),
          chatService.getUnreadCounts().catch(() => ({} as Record<string, number>)),
        ])

        if (!isMounted) return
        setConversations(convs)
        setUnreadCounts(unreads)

        // Handle targetUserId if requested via navigation
        if (targetUserId && targetUserId !== user?.id) {
          const existing = convs.find((c) => c.participants.some((p) => p._id === targetUserId))
          if (existing) {
            setActiveConv(existing)
          } else {
            try {
              const newConv = await chatService.openConversation(targetUserId)
              setConversations((prev) => [newConv, ...prev.filter((c) => c._id !== newConv._id)])
              setActiveConv(newConv)
            } catch {
              setErrorBanner('Could not open conversation with requested user.')
            }
          }
        } else if (convs.length > 0 && !activeConvRef.current) {
          setActiveConv(convs[0])
        }
      } catch {
        if (isMounted) setErrorBanner('Failed to load conversations.')
      } finally {
        if (isMounted) setLoadingConvs(false)
      }
    }

    initData()

    return () => {
      isMounted = false
    }
  }, [targetUserId, user?.id])

  // ─── Select & Load Messages ────────────────────────────────────────────────
  const loadMessages = useCallback(
    async (conv: Conversation) => {
      setLoadingMsgs(true)
      setMessages([])
      setTypingUser(null)
      socket?.emit('join_conversation', conv._id)

      try {
        const msgs = await chatService.getMessages(conv._id)
        setMessages(msgs)

        // Mark as read in backend and through socket
        await chatService.markRead(conv._id).catch(() => {})
        socket?.emit('mark_read', conv._id)

        // Clear local unread counter
        setUnreadCounts((prev) => ({ ...prev, [conv._id]: 0 }))
      } catch {
        setErrorBanner('Failed to load message history.')
      } finally {
        setLoadingMsgs(false)
      }
    },
    [socket]
  )

  useEffect(() => {
    if (activeConv) {
      loadMessages(activeConv)
    }
  }, [activeConv, loadMessages])

  // ─── Auto Scroll to Bottom ──────────────────────────────────────────────────
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, typingUser])

  // ─── Stable Socket Event Listeners & Reconnect Recovery ───────────────────
  useEffect(() => {
    if (!socket) return

    const mergeIncomingMessage = (incoming: Message) => {
      setMessages((prev) => {
        const idx = prev.findIndex(
          (m) =>
            m._id === incoming._id ||
            (incoming.clientMessageId && m.clientMessageId === incoming.clientMessageId)
        )
        if (idx >= 0) {
          const updated = [...prev]
          updated[idx] = { ...incoming, deliveryStatus: 'sent' }
          return updated
        }
        return [...prev, { ...incoming, deliveryStatus: 'sent' }]
      })
    }

    const handleReceiveMessage = (msg: Message) => {
      const currentActive = activeConvRef.current

      if (currentActive && msg.conversationId === currentActive._id) {
        mergeIncomingMessage(msg)
        if (typeof msg.senderId === 'object' ? msg.senderId._id !== user?.id : msg.senderId !== user?.id) {
          chatService.markRead(currentActive._id).catch(() => {})
          socket.emit('mark_read', currentActive._id)
        }
      } else {
        setUnreadCounts((prev) => ({
          ...prev,
          [msg.conversationId]: (prev[msg.conversationId] || 0) + 1,
        }))
      }

      setConversations((prev) =>
        prev.map((c) =>
          c._id === msg.conversationId
            ? { ...c, lastMessage: msg.content, lastMessageAt: msg.createdAt, updatedAt: msg.createdAt }
            : c
        )
      )
    }

    const handleReconnectSync = () => {
      const currentActive = activeConvRef.current
      if (!currentActive) return
      socket.emit('join_conversation', currentActive._id)
      const persisted = messagesRef.current.filter((m) => m.deliveryStatus !== 'failed' && !m._id.startsWith('temp_'))
      const latestMsg = persisted.length > 0 ? persisted[persisted.length - 1] : undefined
      const latestTimestamp = latestMsg?.createdAt
      const latestMsgId = latestMsg?._id
      chatService
        .getMessages(currentActive._id, 1, 100, latestTimestamp, latestMsgId)
        .then((missed) => {
          for (const msg of missed) {
            mergeIncomingMessage(msg)
          }
          if (missed.length > 0) {
            chatService.markRead(currentActive._id).catch(() => {})
            socket.emit('mark_read', currentActive._id)
          }
        })
        .catch(() => {})
    }

    const handleSocketError = (payload?: { message?: string }) => {
      if (payload?.message) setErrorBanner(payload.message)
    }

    const handleUserTyping = (data: { userId: string; conversationId: string }) => {
      const currentActive = activeConvRef.current
      if (currentActive && data.conversationId === currentActive._id && data.userId !== user?.id) {
        setTypingUser(data.userId)
        if (typingTimerRef.current) clearTimeout(typingTimerRef.current)
        typingTimerRef.current = setTimeout(() => setTypingUser(null), 2500)
      }
    }

    const handleUserStopTyping = (data: { userId: string; conversationId: string }) => {
      const currentActive = activeConvRef.current
      if (currentActive && data.conversationId === currentActive._id && data.userId !== user?.id) {
        setTypingUser(null)
      }
    }

    const handleMessagesRead = (data: { conversationId: string; userId: string }) => {
      const currentActive = activeConvRef.current
      if (currentActive && data.conversationId === currentActive._id) {
        setMessages((prev) =>
          prev.map((m) =>
            m.readBy.includes(data.userId) ? m : { ...m, readBy: [...m.readBy, data.userId] }
          )
        )
      }
    }

    socket.on('connect', handleReconnectSync)
    socket.on('receive_message', handleReceiveMessage)
    socket.on('user_typing', handleUserTyping)
    socket.on('user_stop_typing', handleUserStopTyping)
    socket.on('messages_read', handleMessagesRead)
    socket.on('error', handleSocketError)

    return () => {
      socket.off('connect', handleReconnectSync)
      socket.off('receive_message', handleReceiveMessage)
      socket.off('user_typing', handleUserTyping)
      socket.off('user_stop_typing', handleUserStopTyping)
      socket.off('messages_read', handleMessagesRead)
      socket.off('error', handleSocketError)
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current)
    }
  }, [socket, user?.id])

  // ─── Input & Reliable Delivery Handlers ───────────────────────────────────
  function createClientMessageId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
    return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  }

  function dispatchWithAck(conversationId: string, content: string, clientMessageId: string) {
    if (!socket || !socket.connected) {
      setMessages((prev) =>
        prev.map((m) => (m.clientMessageId === clientMessageId ? { ...m, deliveryStatus: 'failed' } : m))
      )
      setErrorBanner('Not connected to chat. Message marked failed — retry when online.')
      return
    }

    socket
      .timeout(8000)
      .emit(
        'send_message',
        { conversationId, content, clientMessageId },
        (err: Error | null, ack?: { ok: boolean; message?: Message; error?: string }) => {
          if (err || !ack?.ok) {
            setMessages((prev) =>
              prev.map((m) =>
                m.clientMessageId === clientMessageId ? { ...m, deliveryStatus: 'failed' } : m
              )
            )
            if (ack?.error) setErrorBanner(ack.error)
            return
          }
          if (ack.message) {
            setMessages((prev) =>
              prev.map((m) =>
                m.clientMessageId === clientMessageId
                  ? { ...ack.message!, deliveryStatus: 'sent' }
                  : m
              )
            )
          }
        }
      )
  }

  function handleInputChange(value: string) {
    setInput(value)
    if (activeConv && socket && isConnected) {
      socket.emit('typing', activeConv._id)
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current)
      typingTimerRef.current = setTimeout(() => {
        if (activeConv) socket.emit('stop_typing', activeConv._id)
      }, 1500)
    }
  }

  async function handleSendMessage(e?: React.FormEvent) {
    if (e) e.preventDefault()
    const content = input.trim()
    if (!content || !activeConv || !socket || sendingMsg || !user?.id) return

    const clientMessageId = createClientMessageId()
    const optimisticMsg: Message = {
      _id: `temp_${clientMessageId}`,
      clientMessageId,
      conversationId: activeConv._id,
      senderId: user.id,
      content,
      readBy: [user.id],
      createdAt: new Date().toISOString(),
      deliveryStatus: 'sending',
    }

    setSendingMsg(true)
    setMessages((prev) => [...prev, optimisticMsg])
    setInput('')
    try {
      socket.emit('stop_typing', activeConv._id)
      dispatchWithAck(activeConv._id, content, clientMessageId)
    } finally {
      setSendingMsg(false)
    }
  }

  async function handleAttachFile(file: File) {
    if (!activeConv || !socket || !user?.id) return
    setUploadingFile(true)
    setErrorBanner(null)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('category', 'RESOURCE')
      formData.append('conversationId', activeConv._id)
      await api.post('/api/files/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })

      const shareText = `Shared file: ${file.name} (available in Resource Library)`
      const clientMessageId = createClientMessageId()
      const optimisticMsg: Message = {
        _id: `temp_${clientMessageId}`,
        clientMessageId,
        conversationId: activeConv._id,
        senderId: user.id,
        content: shareText,
        readBy: [user.id],
        createdAt: new Date().toISOString(),
        deliveryStatus: 'sending',
      }
      setMessages((prev) => [...prev, optimisticMsg])
      dispatchWithAck(activeConv._id, shareText, clientMessageId)
    } catch (err) {
      setErrorBanner(getApiErrorMessage(err, 'Failed to upload file attachment'))
    } finally {
      setUploadingFile(false)
    }
  }

  function handleRetryMessage(failedMsg: Message) {
    const cid = failedMsg.clientMessageId || createClientMessageId()
    setMessages((prev) =>
      prev.map((m) =>
        m === failedMsg ? { ...m, clientMessageId: cid, deliveryStatus: 'sending' } : m
      )
    )
    dispatchWithAck(failedMsg.conversationId, failedMsg.content, cid)
  }

  function getOtherParticipant(conv: Conversation) {
    return conv.participants.find((p) => p._id !== user?.id) ?? conv.participants[0]
  }

  const activeOther = activeConv ? getOtherParticipant(activeConv) : null
  const activeIsOnline = activeOther ? isUserOnline(activeOther._id) : false

  return (
    <div className="bg-slate-50 flex flex-col selection:bg-indigo-500 selection:text-white h-[calc(100dvh-4rem)] md:h-[calc(100dvh-6.75rem)] min-h-0 md:min-h-[400px]">
      {/* Error Banner */}
      {errorBanner && (
        <div role="alert" className="bg-rose-50 border-b border-rose-200 px-4 sm:px-6 py-2 flex items-center justify-between text-xs text-rose-700 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
            <span className="truncate">{errorBanner}</span>
          </div>
          <button type="button" onClick={() => setErrorBanner(null)} className="hover:text-rose-900 ml-4 font-bold shrink-0">×</button>
        </div>
      )}

      {/* Main Container */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <ChatConversationList
          conversations={conversations}
          activeConv={activeConv}
          loadingConvs={loadingConvs}
          isConnected={isConnected}
          unreadCounts={unreadCounts}
          onSelectConversation={setActiveConv}
          getOtherParticipant={getOtherParticipant}
          isUserOnline={isUserOnline}
        />

        {/* Chat Message Window */}
        <main className={`flex-1 min-w-0 min-h-0 flex flex-col bg-slate-50 ${!activeConv ? 'hidden md:flex' : 'flex'}`}>
          {!activeConv || !activeOther ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400">
              <div className="w-16 h-16 rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-indigo-600 mb-4 shadow-xs">
                <MessageSquare className="w-8 h-8" />
              </div>
              <h3 className="text-base font-bold text-slate-900 mb-1">Select a conversation</h3>
              <p className="text-xs text-slate-500 max-w-sm">
                Choose a conversation from the sidebar or connect with a mentor to start collaborating.
              </p>
            </div>
          ) : (
            <>
              <ChatHeader
                activeOther={activeOther}
                activeIsOnline={activeIsOnline}
                onBack={() => setActiveConv(null)}
              />

              <ChatMessageArea
                messages={messages}
                loadingMsgs={loadingMsgs}
                currentUserId={user?.id}
                otherUserId={activeOther._id}
                typingUserName={typingUser ? activeOther.name : null}
                messagesEndRef={messagesEndRef}
                onRetryMessage={handleRetryMessage}
              />

              <ChatInput
                input={input}
                onChange={handleInputChange}
                onSubmit={handleSendMessage}
                isConnected={isConnected}
                sendingMsg={sendingMsg}
                onAttachFile={(f) => void handleAttachFile(f)}
                uploadingFile={uploadingFile}
              />
            </>
          )}
        </main>
      </div>
    </div>
  )
}


