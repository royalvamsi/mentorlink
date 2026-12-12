import { Server as HttpServer } from 'http'
import { Server as SocketServer, Socket } from 'socket.io'
import jwt from 'jsonwebtoken'
import { Types } from 'mongoose'
import { env, isCookieOnlyAuth } from '../config/env'
import { isOriginAllowed } from '../config/cors'
import { JwtPayload } from '../types/auth.types'
import { saveMessageIdempotent, markRead } from '../services/chat.service'
import { setIo, createNotification } from '../services/notification.service'
import Conversation from '../models/Conversation'
import Mentorship from '../models/Mentorship'
import { validateUserStatus } from '../middleware/verifyToken'
import { getBlockedUserIds, isBlockedBetween } from '../services/block.service'
import { recordSocketMetric } from '../utils/telemetry'
import { logger } from '../utils/logger'

// Map userId -> Set<socketId> (supports multiple active tabs per user)
const onlineUsers = new Map<string, Set<string>>()
let globalIo: SocketServer | null = null

// Per-socket sliding window rate limiting
const messageRateLimits = new Map<string, number[]>()
const typingRateLimits = new Map<string, number[]>()
const roomRateLimits = new Map<string, number[]>()

const MAX_MESSAGE_LENGTH = 2000

export interface SocketAckResponse {
  ok: boolean
  code?: string
  error?: string
  duplicate?: boolean
  clientMessageId?: string
  message?: unknown
}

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

function classifyAuthFailure(errorMessage?: string, statusCode?: number): string {
  if (statusCode === 403 || errorMessage?.toLowerCase().includes('suspended')) {
    return 'AUTH_SUSPENDED: Your account has been suspended.'
  }
  if (errorMessage?.toLowerCase().includes('revoked') || errorMessage?.toLowerCase().includes('session expired')) {
    return 'AUTH_REVOKED: Session has been revoked. Please sign in again.'
  }
  return `AUTH_FAILED: ${errorMessage || 'Authentication failed'}`
}

async function getAuthorizedPeerIds(userId: string): Promise<string[]> {
  if (!Types.ObjectId.isValid(userId)) return []
  const userObjId = new Types.ObjectId(userId)

  const [convs, mentorships, blockedIds] = await Promise.all([
    Conversation.find({ participants: userObjId }).select('participants').lean(),
    Mentorship.find({
      $or: [{ mentorId: userObjId }, { menteeId: userObjId }],
      status: 'ACTIVE',
    })
      .select('mentorId menteeId')
      .lean(),
    getBlockedUserIds(userId),
  ])

  const peers = new Set<string>()
  for (const conv of convs) {
    for (const participant of conv.participants) {
      const pid = participant.toString()
      if (pid !== userId && !blockedIds.has(pid)) peers.add(pid)
    }
  }
  for (const m of mentorships) {
    const mid = m.mentorId.toString()
    const meid = m.menteeId.toString()
    if (mid !== userId && !blockedIds.has(mid)) peers.add(mid)
    if (meid !== userId && !blockedIds.has(meid)) peers.add(meid)
  }
  return Array.from(peers)
}

function parseSessionCookie(cookieHeader: string | undefined, cookieName: string): string | undefined {
  if (!cookieHeader) return undefined
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k === cookieName) {
      const val = rest.join('=').trim()
      return val ? decodeURIComponent(val) : undefined
    }
  }
  return undefined
}

async function verifyConversationMember(conversationId: unknown, userId: string) {
  if (typeof conversationId !== 'string' || !Types.ObjectId.isValid(conversationId)) {
    return null
  }
  const conv = await Conversation.findById(conversationId).lean()
  if (!conv) return null
  const isMember = conv.participants.some((p) => p.toString() === userId)
  return isMember ? conv : null
}

async function ensureSocketActive(socket: Socket, user: JwtPayload): Promise<boolean> {
  const status = await validateUserStatus(user.userId, user.tokenVersion ?? 0)
  if (!status.valid) {
    socket.emit('auth_revoked', {
      code: status.statusCode === 403 ? 'AUTH_SUSPENDED' : 'AUTH_REVOKED',
      message: status.error || 'Session revoked',
    })
    socket.disconnect(true)
    return false
  }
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
        sock.emit('auth_revoked', { code: 'AUTH_REVOKED', message: reason })
        sock.disconnect(true)
      }
    }
    onlineUsers.delete(userId)
    void getAuthorizedPeerIds(userId)
      .then((peers) => {
        if (!globalIo) return
        for (const peerId of peers) {
          globalIo.to(`user:${peerId}`).emit('user_offline', { userId })
        }
      })
      .catch(() => { })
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
    maxHttpBufferSize: 16 * 1024, // 16 KB guard against oversized socket payloads
  })

  globalIo = io
  setIo(io)

  // ─── JWT Authentication Middleware ───────────────────────────────────────
  io.use(async (socket: Socket, next) => {
    const handshakeOrigin = socket.handshake.headers?.['origin']
    if (typeof handshakeOrigin === 'string' && !isOriginAllowed(handshakeOrigin)) {
      return next(new Error('AUTH_ORIGIN_BLOCKED: Origin not allowed'))
    }

    const cookieOnly = isCookieOnlyAuth()
    const rawAuth = socket.handshake.auth?.['token'] || socket.handshake.headers?.['authorization']
    const cookieToken = parseSessionCookie(socket.handshake.headers?.['cookie'], 'ml_session')
    const token = cookieOnly
      ? cookieToken
      : cookieToken ||
        (typeof rawAuth === 'string' && rawAuth.trim()
          ? rawAuth.replace(/^Bearer\s+/i, '').trim()
          : undefined)

    if (!token) {
      return next(new Error('AUTH_REQUIRED: Authentication required'))
    }

    try {
      const decoded = jwt.verify(token, env.JWT_SECRET) as JwtPayload
      if (!decoded || !decoded.userId || !Types.ObjectId.isValid(decoded.userId)) {
        return next(new Error('AUTH_INVALID: Invalid token payload'))
      }

      const validation = await validateUserStatus(decoded.userId, decoded.tokenVersion ?? 0)
      if (!validation.valid) {
        return next(new Error(classifyAuthFailure(validation.error, validation.statusCode)))
      }

      ; (socket as Socket & { user: JwtPayload }).user = {
        ...decoded,
        role: validation.role!,
      }
      next()
    } catch (err) {
      if (err instanceof jwt.TokenExpiredError) {
        return next(new Error('AUTH_EXPIRED: Token has expired'))
      }
      return next(new Error('AUTH_INVALID: Invalid token'))
    }
  })

  io.on('connection', (socket: Socket) => {
    const user = (socket as Socket & { user: JwtPayload }).user
    if (!user || !user.userId) {
      socket.disconnect(true)
      return
    }
    const userId = user.userId

    // ─── Join Private User Room (for targeted notifications & scoped presence)
    recordSocketMetric('connect')
    socket.join(`user:${userId}`)

    // ─── Scoped Presence Management ─────────────────────────────────────────
    const existingSockets = onlineUsers.get(userId) ?? new Set<string>()
    const wasOnline = existingSockets.size > 0
    existingSockets.add(socket.id)
    onlineUsers.set(userId, existingSockets)

    void getAuthorizedPeerIds(userId)
      .then((peers) => {
        if (!socket.connected) return
        const onlinePeers = peers.filter((pid) => isUserOnline(pid))
        socket.emit('online_users', onlinePeers)

        if (!wasOnline) {
          for (const peerId of peers) {
            io.to(`user:${peerId}`).emit('user_online', { userId })
          }
        }
      })
      .catch(() => {
        if (socket.connected) socket.emit('online_users', [])
      })

    // ─── Join Conversation Room ─────────────────────────────────────────────
    socket.on(
      'join_conversation',
      async (
        conversationId: string,
        ack?: (res: SocketAckResponse) => void
      ) => {
        try {
          if (!checkRateLimit(socket.id, roomRateLimits, 30, 5000)) {
            ack?.({ ok: false, code: 'RATE_LIMITED', error: 'Too many room requests' })
            return
          }
          if (!(await ensureSocketActive(socket, user))) {
            ack?.({ ok: false, code: 'AUTH_REVOKED', error: 'Session no longer valid' })
            return
          }
          const conv = await verifyConversationMember(conversationId, userId)
          if (!conv) {
            ack?.({ ok: false, code: 'FORBIDDEN', error: 'Access denied to conversation' })
            return
          }
          const otherIds = conv.participants.map((p) => p.toString()).filter((pid) => pid !== userId)
          for (const pid of otherIds) {
            if (await isBlockedBetween(userId, pid)) {
              ack?.({ ok: false, code: 'BLOCKED', error: 'Conversation is unavailable due to a user block' })
              return
            }
          }
          socket.join(conversationId)

          // Sync peer online presence when joining a newly opened conversation
          const peerOnlineIds = conv.participants
            .map((p) => p.toString())
            .filter((pid) => pid !== userId && isUserOnline(pid))
          if (peerOnlineIds.length > 0) {
            for (const pid of peerOnlineIds) {
              socket.emit('user_online', { userId: pid })
            }
          }
          ack?.({ ok: true })
        } catch (err) {
          console.error('[Socket] join_conversation error:', (err as Error).message)
          ack?.({ ok: false, code: 'SERVER_ERROR', error: 'Failed to join conversation' })
        }
      }
    )

    // ─── Send Message (with Idempotency + Persistence Ack) ──────────────────
    socket.on(
      'send_message',
      async (
        data: { conversationId?: string; content?: string; clientMessageId?: string },
        ack?: (res: SocketAckResponse) => void
      ) => {
        const clientMessageId =
          typeof data?.clientMessageId === 'string' ? data.clientMessageId : undefined

        try {
          if (!checkRateLimit(socket.id, messageRateLimits, 10, 5000)) {
            const errMsg = 'Message rate limit exceeded. Please slow down.'
            socket.emit('error', { code: 'RATE_LIMITED', message: errMsg, clientMessageId })
            ack?.({ ok: false, code: 'RATE_LIMITED', error: errMsg, clientMessageId })
            return
          }

          if (!(await ensureSocketActive(socket, user))) {
            ack?.({ ok: false, code: 'AUTH_REVOKED', error: 'Session revoked', clientMessageId })
            return
          }

          const conversationId = data?.conversationId
          const content = data?.content
          if (typeof content !== 'string' || !content.trim()) {
            ack?.({ ok: false, code: 'INVALID_PAYLOAD', error: 'Message cannot be empty', clientMessageId })
            return
          }
          const trimmed = content.trim()
          if (trimmed.length > MAX_MESSAGE_LENGTH) {
            ack?.({
              ok: false,
              code: 'MESSAGE_TOO_LARGE',
              error: `Message exceeds ${MAX_MESSAGE_LENGTH} character limit`,
              clientMessageId,
            })
            return
          }

          const conv = await verifyConversationMember(conversationId, userId)
          if (!conv || !conversationId) {
            ack?.({ ok: false, code: 'FORBIDDEN', error: 'Access denied to conversation', clientMessageId })
            return
          }
          for (const pid of conv.participants.map((p) => p.toString()).filter((id) => id !== userId)) {
            if (await isBlockedBetween(userId, pid)) {
              ack?.({
                ok: false,
                code: 'BLOCKED',
                error: 'Messaging is unavailable due to an active user block',
                clientMessageId,
              })
              return
            }
          }

          const { message, duplicate, recipientIds } = await saveMessageIdempotent(
            conversationId,
            userId,
            trimmed,
            clientMessageId
          )

          if (!duplicate && message) {
            // Deliver to conversation room AND personal rooms (Socket.IO deduplicates sockets in both)
            let emitter = io.to(conversationId)
            for (const rid of recipientIds) {
              emitter = emitter.to(`user:${rid}`)
            }
            emitter = emitter.to(`user:${userId}`)
            emitter.emit('receive_message', message)

            const senderName =
              typeof (message['senderId'] as { name?: string } | undefined)?.name === 'string'
                ? (message['senderId'] as { name: string }).name
                : 'New message'
            const preview = trimmed.length > 90 ? `${trimmed.slice(0, 87)}...` : trimmed

            for (const recipientId of recipientIds) {
              await createNotification(
                recipientId,
                'NEW_MESSAGE',
                `Message from ${senderName}`,
                preview,
                '/chat',
                { conversationId },
                { dedupeKey: `new_msg:${String(message['_id'])}:${recipientId}` }
              ).catch((notifErr) =>
                logger.error('[Socket] Failed to dispatch NEW_MESSAGE notification', {
                  recipientId,
                  conversationId,
                  error: notifErr,
                })
              )
            }
          }

          ack?.({
            ok: true,
            duplicate,
            clientMessageId,
            message,
          })
        } catch (err) {
          console.error('[Socket] send_message error:', (err as Error).message)
          ack?.({
            ok: false,
            code: 'SERVER_ERROR',
            error: 'Failed to deliver message',
            clientMessageId,
          })
        }
      }
    )

    // ─── Typing Indicators (Membership Enforced on Both) ────────────────────
    socket.on('typing', async (conversationId: string) => {
      try {
        if (!checkRateLimit(socket.id, typingRateLimits, 5, 5000)) return
        if (!(await ensureSocketActive(socket, user))) return
        const conv = await verifyConversationMember(conversationId, userId)
        if (!conv) return
        for (const pid of conv.participants.map((p) => p.toString()).filter((id) => id !== userId)) {
          if (await isBlockedBetween(userId, pid)) return
        }

        socket.to(conversationId).emit('user_typing', { userId, conversationId })
      } catch {
        // Non-critical indicator failure
      }
    })

    socket.on('stop_typing', async (conversationId: string) => {
      try {
        if (!checkRateLimit(socket.id, typingRateLimits, 10, 5000)) return
        if (!(await ensureSocketActive(socket, user))) return
        const conv = await verifyConversationMember(conversationId, userId)
        if (!conv) return
        for (const pid of conv.participants.map((p) => p.toString()).filter((id) => id !== userId)) {
          if (await isBlockedBetween(userId, pid)) return
        }

        socket.to(conversationId).emit('user_stop_typing', { userId, conversationId })
      } catch {
        // Non-critical indicator failure
      }
    })

    // ─── Mark Read ──────────────────────────────────────────────────────────
    socket.on(
      'mark_read',
      async (conversationId: string, ack?: (res: SocketAckResponse) => void) => {
        try {
          if (!(await ensureSocketActive(socket, user))) {
            ack?.({ ok: false, code: 'AUTH_REVOKED', error: 'Session revoked' })
            return
          }
          const conv = await verifyConversationMember(conversationId, userId)
          if (!conv) {
            ack?.({ ok: false, code: 'FORBIDDEN', error: 'Access denied' })
            return
          }
          await markRead(conversationId, userId)
          socket.to(conversationId).emit('messages_read', { conversationId, userId })
          ack?.({ ok: true })
        } catch {
          ack?.({ ok: false, code: 'SERVER_ERROR', error: 'Failed to mark messages as read' })
        }
      }
    )

    // ─── Disconnect ─────────────────────────────────────────────────────────
    socket.on('disconnect', () => {
      recordSocketMetric('disconnect')
      messageRateLimits.delete(socket.id)
      typingRateLimits.delete(socket.id)
      roomRateLimits.delete(socket.id)

      const sockets = onlineUsers.get(userId)
      if (sockets) {
        sockets.delete(socket.id)
        if (sockets.size === 0) {
          onlineUsers.delete(userId)
          void getAuthorizedPeerIds(userId)
            .then((peers) => {
              for (const peerId of peers) {
                io.to(`user:${peerId}`).emit('user_offline', { userId })
              }
            })
            .catch(() => { })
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
