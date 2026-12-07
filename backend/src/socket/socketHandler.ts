import { Server as HttpServer } from 'http'
import { Server as SocketServer, Socket } from 'socket.io'
import jwt from 'jsonwebtoken'
import { env } from '../config/env'
import { isOriginAllowed } from '../config/cors'
import { JwtPayload } from '../types/auth.types'
import { saveMessage, markRead } from '../services/chat.service'
import { setIo } from '../services/notification.service'
import Conversation from '../models/Conversation'
import { Types } from 'mongoose'
import { validateUserStatus } from '../middleware/verifyToken'

// Map userId -> Set<socketId> (supports multiple active tabs per user)
const onlineUsers = new Map<string, Set<string>>()
let globalIo: SocketServer | null = null

// Per-socket sliding window rate limiting
const messageRateLimits = new Map<string, number[]>()
const typingRateLimits = new Map<string, number[]>()

function checkRateLimit(
  socketId: string,
  limitsMap: Map<string, number[]>,
  maxEvents: number,
  windowMs: number
): boolean {
  const now = Date.now()
  const timestamps = (limitsMap.get(socketId) ?? []).filter((t) => now - t < windowMs)
  if (timestamps.length >= maxEvents) {
    return false
  }
  timestamps.push(now)
  limitsMap.set(socketId, timestamps)
  return true
}

/**
 * Disconnects all active WebSocket connections for a user whose session
 * has been revoked or account deactivated.
 */
export function disconnectUserSockets(userId: string, reason = 'Session revoked'): void {
  const socketIds = onlineUsers.get(userId)
  if (socketIds && globalIo) {
    for (const socketId of socketIds) {
      const sock = globalIo.sockets.sockets.get(socketId)
      if (sock) {
        sock.emit('auth_revoked', { message: reason })
        sock.disconnect(true)
      }
    }
    onlineUsers.delete(userId)
    globalIo.emit('user_offline', { userId })
  }
}

export function initSocket(httpServer: HttpServer) {
  const io = new SocketServer(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          callback(null, true)
        } else {
          callback(new Error('Socket CORS blocked origin'))
        }
      },
      credentials: true,
    },
  })

  globalIo = io
  // Expose io to notification service for real-time delivery
  setIo(io)

  // ─── JWT Authentication Middleware ───────────────────────────────────────
  io.use(async (socket: Socket, next) => {
    const rawAuth = socket.handshake.auth?.['token'] || socket.handshake.headers?.['authorization']
    const token = typeof rawAuth === 'string' ? rawAuth.replace('Bearer ', '').trim() : undefined

    if (!token) {
      return next(new Error('Authentication required'))
    }

    try {
      const decoded = jwt.verify(token, env.JWT_SECRET) as JwtPayload
      if (!decoded || !decoded.userId) {
        return next(new Error('Invalid token payload'))
      }

      // Check DB/cache for user suspension (isActive) and token revocation (tokenVersion)
      const validation = await validateUserStatus(decoded.userId, decoded.tokenVersion ?? 0)
      if (!validation.valid) {
        return next(new Error(validation.error || 'Authentication failed'))
      }

      ;(socket as Socket & { user: JwtPayload }).user = {
        ...decoded,
        role: validation.role!,
      }
      next()
    } catch {
      next(new Error('Invalid or expired token'))
    }
  })

  io.on('connection', (socket: Socket) => {
    const user = (socket as Socket & { user: JwtPayload }).user
    if (!user || !user.userId) {
      socket.disconnect(true)
      return
    }
    const userId = user.userId

    // ─── Presence Management ────────────────────────────────────────────────
    const existingSockets = onlineUsers.get(userId) ?? new Set<string>()
    const wasOnline = existingSockets.size > 0
    existingSockets.add(socket.id)
    onlineUsers.set(userId, existingSockets)

    // Emit list of currently online user IDs to the newly connected client
    socket.emit('online_users', Array.from(onlineUsers.keys()))

    // Broadcast to others only if this is the user's first connected socket
    if (!wasOnline) {
      socket.broadcast.emit('user_online', { userId })
    }

    // ─── Join Private User Room (for targeted notifications) ─────────────────
    socket.join(`user:${userId}`)

    // ─── Join Conversation Room ─────────────────────────────────────────────
    socket.on('join_conversation', async (conversationId: string) => {
      try {
        if (!conversationId || !Types.ObjectId.isValid(conversationId)) return
        const conv = await Conversation.findById(conversationId)
        if (!conv) return
        const isMember = conv.participants.some((p) => p.toString() === userId)
        if (!isMember) return
        socket.join(conversationId)
      } catch (err) {
        console.error('[Socket] join_conversation error:', err)
      }
    })

    // ─── Send Message ───────────────────────────────────────────────────────
    socket.on('send_message', async (data: { conversationId: string; content: string }) => {
      try {
        // Rate limit: max 10 messages per 5 seconds per socket
        if (!checkRateLimit(socket.id, messageRateLimits, 10, 5000)) {
          socket.emit('error', { message: 'Message rate limit exceeded. Please slow down.' })
          return
        }

        const { conversationId, content } = data
        if (!content || typeof content !== 'string') return
        const trimmed = content.trim()
        if (!trimmed || trimmed.length > 2000 || !conversationId || !Types.ObjectId.isValid(conversationId)) {
          return
        }

        // Verify membership before saving
        const conv = await Conversation.findById(conversationId)
        if (!conv) return
        const isMember = conv.participants.some((p) => p.toString() === userId)
        if (!isMember) return

        const message = await saveMessage(conversationId, userId, trimmed)
        io.to(conversationId).emit('receive_message', message)
      } catch (err) {
        console.error('[Socket] send_message error:', err)
      }
    })

    // ─── Typing Indicators ──────────────────────────────────────────────────
    socket.on('typing', async (conversationId: string) => {
      try {
        // Rate limit: max 5 typing events per 5 seconds
        if (!checkRateLimit(socket.id, typingRateLimits, 5, 5000)) return
        if (!conversationId || !Types.ObjectId.isValid(conversationId)) return
        const conv = await Conversation.findById(conversationId)
        if (!conv) return
        const isMember = conv.participants.some((p) => p.toString() === userId)
        if (!isMember) return

        socket.to(conversationId).emit('user_typing', { userId, conversationId })
      } catch { /* ignore */ }
    })

    socket.on('stop_typing', async (conversationId: string) => {
      try {
        if (!conversationId || !Types.ObjectId.isValid(conversationId)) return
        socket.to(conversationId).emit('user_stop_typing', { userId, conversationId })
      } catch { /* ignore */ }
    })

    // ─── Mark Read ──────────────────────────────────────────────────────────
    socket.on('mark_read', async (conversationId: string) => {
      try {
        if (!conversationId || !Types.ObjectId.isValid(conversationId)) return
        // Verify membership before allowing mark-read (authorization check)
        const conv = await Conversation.findById(conversationId)
        if (!conv) return
        const isMember = conv.participants.some((p) => p.toString() === userId)
        if (!isMember) return
        await markRead(conversationId, userId)
        socket.to(conversationId).emit('messages_read', { conversationId, userId })
      } catch { /* ignore */ }
    })

    // ─── Disconnect ─────────────────────────────────────────────────────────
    socket.on('disconnect', () => {
      messageRateLimits.delete(socket.id)
      typingRateLimits.delete(socket.id)

      const sockets = onlineUsers.get(userId)
      if (sockets) {
        sockets.delete(socket.id)
        if (sockets.size === 0) {
          onlineUsers.delete(userId)
          io.emit('user_offline', { userId })
        }
      }
    })
  })

  return io
}

export function isUserOnline(userId: string): boolean {
  const sockets = onlineUsers.get(userId)
  return !!(sockets && sockets.size > 0)
}

