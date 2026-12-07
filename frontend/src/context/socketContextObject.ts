import { createContext } from 'react'
import type { Socket } from 'socket.io-client'
import type { NotificationItem } from '../services/notificationService'

export type SocketConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'auth_failed'

export interface SocketContextValue {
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

export const SocketContext = createContext<SocketContextValue>({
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
