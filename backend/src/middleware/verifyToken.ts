import { Request, Response, NextFunction } from 'express'
import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { Types } from 'mongoose'
import { env, isCookieOnlyAuth } from '../config/env'
import { isOriginAllowed } from '../config/cors'
import { JwtPayload, UserRole } from '../types/auth.types'
import User from '../models/User'

// ─── Augment Express Request ──────────────────────────────────────────────────

/**
 * Attach the decoded JWT payload to `req.user` and original token role to
 * `req.tokenRole` so downstream handlers can inspect both live and token roles.
 */
declare module 'express-serve-static-core' {
  interface Request {
    user?: JwtPayload
    tokenRole?: UserRole
  }
}

// ─── Token User Cache ─────────────────────────────────────────────────────────

/**
 * Short-lived in-memory cache that stores the live DB values for a user.
 * Keyed by userId; entries expire after CACHE_TTL_MS.
 *
 * This prevents a DB round-trip on every authenticated request while still
 * reflecting role changes, account suspensions, and token revocations within
 * the TTL window (30 seconds).
 */
interface CachedUser {
  role: string
  isActive: boolean
  tokenVersion: number
  expiresAt: number
}

const userCache = new Map<string, CachedUser>()
const CACHE_TTL_MS = 30_000 // 30 seconds

/** Evict a single user's cache entry (called on role change / suspension). */
export function evictUserCache(userId: string): void {
  userCache.delete(userId)
}

/** Clear all cached user entries (used in automated tests). */
export function clearUserCache(): void {
  userCache.clear()
}

/** Set a user cache entry (used in testing and session initialization). */
export function setUserCache(userId: string, entry: CachedUser): void {
  userCache.set(userId, entry)
}

/** Periodically clean up expired entries to avoid memory leaks. */
setInterval(() => {
  const now = Date.now()
  for (const [key, entry] of userCache.entries()) {
    if (entry.expiresAt <= now) userCache.delete(key)
  }
}, 60_000).unref() // clean every 60 s

// ─── User Status Validation (Shared with Socket.IO) ──────────────────────────

/**
 * Validates a user's live status against the database / in-memory cache.
 * Checks account activation (isActive !== false) and session validity (tokenVersion).
 */
export async function validateUserStatus(
  userId: string,
  jwtTokenVersion = 0
): Promise<{
  valid: boolean
  role?: JwtPayload['role']
  error?: string
  statusCode?: number
}> {
  if (!userId || !Types.ObjectId.isValid(userId)) {
    return { valid: false, error: 'Invalid token payload', statusCode: 401 }
  }

  const now = Date.now()
  let cached = userCache.get(userId)

  if (!cached || cached.expiresAt <= now) {
    try {
      const dbUser = await User.findById(userId)
        .select('role isActive tokenVersion')
        .lean()

      if (!dbUser) {
        return { valid: false, error: 'User no longer exists', statusCode: 401 }
      }

      const rawTokenVersion = (dbUser as { tokenVersion?: unknown }).tokenVersion
      cached = {
        role: dbUser.role,
        // Legacy user documents created before `isActive` was added lack the field;
        // `.lean()` skips Mongoose defaults, so only explicit `false` means suspended.
        isActive: dbUser.isActive !== false,
        tokenVersion: typeof rawTokenVersion === 'number' ? rawTokenVersion : 0,
        expiresAt: now + CACHE_TTL_MS,
      }
      userCache.set(userId, cached)
    } catch {
      return { valid: false, error: 'Authentication check failed', statusCode: 500 }
    }
  }

  if (cached.isActive === false) {
    return {
      valid: false,
      error: 'Your account has been suspended. Please contact support.',
      statusCode: 403,
    }
  }

  if (jwtTokenVersion !== cached.tokenVersion) {
    return {
      valid: false,
      error: 'Session has been invalidated. Please log in again.',
      statusCode: 401,
    }
  }

  return { valid: true, role: cached.role as JwtPayload['role'] }
}

// ─── Middleware ───────────────────────────────────────────────────────────────

export function parseCookieToken(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k === name) {
      const value = rest.join('=').trim()
      return value ? decodeURIComponent(value) : undefined
    }
  }
  return undefined
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

function validateCsrfRequest(req: Request): boolean {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
  if (originHeader && !isOriginAllowed(originHeader)) {
    return false
  }
  if (!originHeader && typeof req.headers.referer === 'string') {
    try {
      const refOrigin = new URL(req.headers.referer).origin
      if (!isOriginAllowed(refOrigin)) return false
    } catch {
      return false
    }
  }

  const csrfCookie = parseCookieToken(req.headers.cookie, 'ml_csrf')
  const csrfHeaderRaw = req.headers['x-csrf-token']
  const csrfHeader = typeof csrfHeaderRaw === 'string' ? csrfHeaderRaw.trim() : undefined

  if (csrfCookie) {
    return Boolean(csrfHeader && safeTokenEquals(csrfCookie, csrfHeader))
  }

  const hasCustomHeader = Boolean(req.headers['x-requested-with'])
  const originVerified = originHeader ? isOriginAllowed(originHeader) : false
  return hasCustomHeader || originVerified
}

/**
 * Optional token verification: if Bearer header (non-cookie-only) or HttpOnly session cookie is present, verifies it;
 * otherwise proceeds to next handler without rejecting.
 */
export async function optionalVerifyToken(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization
  const cookieToken = parseCookieToken(req.headers.cookie, 'ml_session')
  const allowBearer = !isCookieOnlyAuth()
  if ((allowBearer && authHeader && authHeader.startsWith('Bearer ')) || cookieToken) {
    return verifyToken(req, res, next)
  }
  next()
}

export async function verifyToken(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  // In strict cookie-only mode (production default), accept HttpOnly ml_session cookie exclusively.
  // In non-production dev/test mode when COOKIE_ONLY_AUTH!=true, Bearer fallback remains supported.
  const cookieOnly = isCookieOnlyAuth()
  const authHeader = req.headers.authorization
  let token: string | undefined
  let usedCookieAuth = false

  const cookieToken = parseCookieToken(req.headers.cookie, 'ml_session')
  if (!cookieOnly && authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1]
  } else if (cookieToken) {
    token = cookieToken
    usedCookieAuth = true
  }

  // CSRF guard for cookie-authenticated mutating requests
  if (usedCookieAuth && MUTATING_METHODS.has(req.method.toUpperCase())) {
    if (!validateCsrfRequest(req)) {
      res.status(403).json({
        status: 'error',
        code: 'CSRF_VALIDATION_FAILED',
        message: 'Cross-site request validation failed',
      })
      return
    }
  }

  if (!token) {
    res
      .status(401)
      .json({
        status: 'error',
        message: cookieOnly
          ? 'Cookie session authentication required'
          : 'Authentication token required',
      })
    return
  }

  let decoded: JwtPayload
  try {
    decoded = jwt.verify(token, env.JWT_SECRET) as JwtPayload
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      res.status(401).json({ status: 'error', message: 'Token has expired' })
      return
    }
    res.status(401).json({ status: 'error', message: 'Invalid token' })
    return
  }

  if (!decoded || typeof decoded.userId !== 'string') {
    res.status(401).json({ status: 'error', message: 'Invalid token payload' })
    return
  }

  // ── DB Sync & Validation ───────────────────────────────────────────────────
  const tokenVersion = typeof decoded.tokenVersion === 'number' ? decoded.tokenVersion : 0
  const validation = await validateUserStatus(decoded.userId, tokenVersion)
  if (!validation.valid) {
    res.status(validation.statusCode || 401).json({
      status: 'error',
      message: validation.error || 'Unauthorized',
    })
    return
  }

  // ── Attach synced payload to request ──────────────────────────────────────
  // Preserve original token role on req.tokenRole while setting live DB role on req.user.role
  req.tokenRole = decoded.role
  req.user = {
    ...decoded,
    tokenVersion,
    role: validation.role!,
  }

  next()
}
