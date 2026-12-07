import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react'
import { io, type Socket } from 'socket.io-client'
import { useAuth } from './AuthContext'
import { notificationService, type NotificationItem } from '../services/notificationService'

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:5000'

export type SocketConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'auth_failed'

interface SocketContextValue {
  socket: Socket | null
  connectionState: SocketConnectionState
  isConnected: boolean
  authError: string | null
  reconnectAttempt: number
  onlineUsers: string[]
  isUserOnline: (userId: string) => boolean
  unreadCount: number
  latestNotification: NotificationItem | null
  decrementUnread: () => void
  clearUnread: () => void
  incrementUnread: () => void
}

const SocketContext = createContext<SocketContextValue>({
  socket: null,
  connectionState: 'idle',
  isConnected: false,
  authError: null,
  reconnectAttempt: 0,
  onlineUsers: [],
  isUserOnline: () => false,
  unreadCount: 0,
  latestNotification: null,
  decrementUnread: () => {},
  clearUnread: () => {},
  incrementUnread: () => {},
})

function isSocketAuthFailure(message: string): boolean {
  return (
    message.startsWith('AUTH_') ||
    /authentication|unauthorized|expired|revoked|suspended|invalid token/i.test(message)
  )
}

export function SocketProvider({ children }: { children: ReactNode }) {
  const { token, isAuthenticated, user, logout } = useAuth()
  const [socket, setSocket] = useState<Socket | null>(null)
  const [connectionState, setConnectionState] = useState<SocketConnectionState>('idle')
  const [authError, setAuthError] = useState<string | null>(null)
  const [reconnectAttempt, setReconnectAttempt] = useState(0)
  const [onlineUsers, setOnlineUsers] = useState<string[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [latestNotification, setLatestNotification] = useState<NotificationItem | null>(null)

  const userId = user?.id ?? null

  useEffect(() => {
    if (!isAuthenticated || !token || !userId) {
      setSocket(null)
      setConnectionState('idle')
      setAuthError(null)
      setReconnectAttempt(0)
      setOnlineUsers([])
      setUnreadCount(0)
      setLatestNotification(null)
      return
    }

    setConnectionState('connecting')
    setAuthError(null)
    setReconnectAttempt(0)

    notificationService
      .getAll()
      .then((data) => setUnreadCount(data.unreadCount))
      .catch(() => {})

    const client = io(API_URL, {
      auth: { token },
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
      reconnectionAttempts: 10,
      transports: ['websocket', 'polling'],
    })

    setSocket(client)

    const onConnect = () => {
      setConnectionState('connected')
      setAuthError(null)
      setReconnectAttempt(0)
      notificationService
        .getAll()
        .then((data) => setUnreadCount(data.unreadCount))
        .catch(() => {})
    }

    const onDisconnect = (reason: string) => {
      if (reason === 'io client disconnect') {
        setConnectionState((prev) => (prev === 'auth_failed' ? 'auth_failed' : 'disconnected'))
        return
      }
      // Server or transport disconnect while authenticated triggers Socket.IO reconnect
      setConnectionState((prev) => (prev === 'auth_failed' ? 'auth_failed' : 'reconnecting'))
    }

    const onConnectError = (err: Error) => {
      const msg = err?.message || 'Connection failed'
      if (isSocketAuthFailure(msg)) {
        const cleanMsg = msg.replace(/^AUTH_[A-Z_]+:\s*/i, '')
        setConnectionState('auth_failed')
        setAuthError(cleanMsg)
        client.disconnect()
        logout()
        return
      }
      setConnectionState((prev) => (prev === 'auth_failed' ? 'auth_failed' : 'reconnecting'))
    }

    const onAuthRevoked = (payload?: { message?: string }) => {
      setConnectionState('auth_failed')
      setAuthError(payload?.message || 'Your session has been revoked. Please sign in again.')
      client.disconnect()
      logout()
    }

    const onReconnectAttempt = (attempt: number) => {
      setReconnectAttempt(attempt)
      setConnectionState('reconnecting')
    }

    const onReconnectFailed = () => {
      setConnectionState('disconnected')
    }

    const onOnlineUsers = (users: string[]) => {
      if (Array.isArray(users)) setOnlineUsers(users)
    }

    const onUserOnline = ({ userId: peerId }: { userId: string }) => {
      if (peerId) setOnlineUsers((prev) => (prev.includes(peerId) ? prev : [...prev, peerId]))
    }

    const onUserOffline = ({ userId: peerId }: { userId: string }) => {
      if (peerId) setOnlineUsers((prev) => prev.filter((id) => id !== peerId))
    }

    const onNotification = (notification: NotificationItem) => {
      setLatestNotification(notification)
      setUnreadCount((prev) => prev + 1)
    }

    client.on('connect', onConnect)
    client.on('disconnect', onDisconnect)
    client.on('connect_error', onConnectError)
    client.on('auth_revoked', onAuthRevoked)
    client.on('online_users', onOnlineUsers)
    client.on('user_online', onUserOnline)
    client.on('user_offline', onUserOffline)
    client.on('notification', onNotification)
    client.io.on('reconnect_attempt', onReconnectAttempt)
    client.io.on('reconnect_failed', onReconnectFailed)

    return () => {
      client.io.off('reconnect_attempt', onReconnectAttempt)
      client.io.off('reconnect_failed', onReconnectFailed)
      client.removeAllListeners()
      client.disconnect()
      setSocket(null)
      setConnectionState('idle')
      setOnlineUsers([])
    }
  }, [isAuthenticated, token, userId, logout])

  const isUserOnline = useCallback(
    (peerId: string): boolean => onlineUsers.includes(peerId),
    [onlineUsers]
  )
  const decrementUnread = useCallback(() => setUnreadCount((prev) => Math.max(0, prev - 1)), [])
  const clearUnread = useCallback(() => setUnreadCount(0), [])
  const incrementUnread = useCallback(() => setUnreadCount((prev) => prev + 1), [])

  return (
    <SocketContext.Provider
      value={{
        socket,
        connectionState,
        isConnected: connectionState === 'connected',
        authError,
        reconnectAttempt,
        onlineUsers,
        isUserOnline,
        unreadCount,
        latestNotification,
        decrementUnread,
        clearUnread,
        incrementUnread,
      }}
    >
      {children}
    </SocketContext.Provider>
  )
}

export function useSocket() {
  return useContext(SocketContext)
}
