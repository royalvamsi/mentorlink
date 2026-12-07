import { useEffect, useState } from 'react'
import { useSocket } from '../context/SocketContext'
import { useAuth } from '../context/AuthContext'

export function ConnectionStatusBanner() {
  const { isAuthenticated } = useAuth()
  const { connectionState, authError, reconnectAttempt } = useSocket()
  const [graceElapsed, setGraceElapsed] = useState(false)

  // Avoid flashing the reconnection banner during the brief initial handshake window
  useEffect(() => {
    if (!isAuthenticated || connectionState === 'connected' || connectionState === 'idle') {
      setGraceElapsed(false)
      return
    }
    const delayMs = connectionState === 'connecting' ? 1500 : 800
    const timer = setTimeout(() => setGraceElapsed(true), delayMs)
    return () => clearTimeout(timer)
  }, [isAuthenticated, connectionState])

  if (!isAuthenticated || connectionState === 'connected' || connectionState === 'idle') {
    return null
  }

  if (connectionState === 'connecting' && !graceElapsed) {
    return null
  }

  if (!graceElapsed && connectionState !== 'auth_failed') {
    return null
  }

  if (connectionState === 'auth_failed') {
    return (
      <div
        role="alert"
        className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-rose-900 border border-rose-500/60 shadow-lg flex items-center gap-2 text-sm text-rose-100"
      >
        <span>{authError || 'Real-time authentication failed — please sign in again.'}</span>
      </div>
    )
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-slate-800 border border-amber-500/40 shadow-lg flex items-center gap-2 text-sm text-amber-300"
    >
      <svg className="w-4 h-4 shrink-0 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
      </svg>
      <span>
        {connectionState === 'disconnected'
          ? 'Real-time connection disconnected. Refresh to reconnect.'
          : reconnectAttempt > 1
            ? `Real-time connection lost — reconnecting (attempt ${reconnectAttempt})…`
            : 'Real-time connection lost — reconnecting…'}
      </span>
    </div>
  )
}
