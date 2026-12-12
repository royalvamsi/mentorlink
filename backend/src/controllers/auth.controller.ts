import { Request, Response, NextFunction, CookieOptions } from 'express'
import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import {
  registerUser,
  loginUser,
  getMeUser,
  forgotPasswordUser,
  resetPasswordUser,
  logoutUser,
  requestAccountDeletion,
  cancelAccountDeletion,
  getMyDeletionRequest,
  AuthServiceError,
} from '../services/auth.service'
import { env, isCookieOnlyAuth } from '../config/env'
import { parseCookieToken, validateUserStatus } from '../middleware/verifyToken'
import type { JwtPayload } from '../types/auth.types'

const SESSION_COOKIE_NAME = 'ml_session'
const CSRF_COOKIE_NAME = 'ml_csrf'

function getSessionCookieOptions(httpOnly = true): CookieOptions {
  const isProd = env.NODE_ENV === 'production'
  const rawSameSite = process.env['COOKIE_SAME_SITE']?.trim().toLowerCase()
  const sameSite: 'lax' | 'strict' | 'none' =
    rawSameSite === 'strict' || rawSameSite === 'none' || rawSameSite === 'lax'
      ? rawSameSite
      : isProd
        ? 'none'
        : 'lax'
  const cookieDomain = process.env['COOKIE_DOMAIN']?.trim() || undefined

  return {
    httpOnly,
    secure: isProd || sameSite === 'none',
    sameSite,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    ...(cookieDomain ? { domain: cookieDomain } : {}),
  }
}

function setSessionCookies(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE_NAME, token, getSessionCookieOptions(true))
  res.cookie(CSRF_COOKIE_NAME, crypto.randomBytes(24).toString('hex'), getSessionCookieOptions(false))
}

function clearSessionCookies(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, getSessionCookieOptions(true))
  res.clearCookie(CSRF_COOKIE_NAME, getSessionCookieOptions(false))
}
import {
  RegisterRequestBody,
  LoginRequestBody,
  ForgotPasswordRequestBody,
  ResetPasswordRequestBody,
} from '../types/auth.types'

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Centralised error responder for this controller.
 * Passes unexpected errors to Express's global error handler.
 */
function handleError(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof AuthServiceError) {
    res.status(err.statusCode).json({ status: 'error', message: err.message })
    return
  }
  next(err)
}

// ─── Register ────────────────────────────────────────────────────────────────

/**
 * POST /api/auth/register
 *
 * Creates a new user account and returns a JWT on success.
 */
export async function register(
  req: Request<object, object, RegisterRequestBody>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await registerUser(req.body)
    setSessionCookies(res, result.token)
    const responseData = isCookieOnlyAuth() ? { user: result.user } : result
    res.status(201).json({
      status: 'success',
      message: 'Account created successfully',
      data: responseData,
    })
  } catch (err) {
    handleError(err, res, next)
  }
}

// ─── Login ───────────────────────────────────────────────────────────────────

/**
 * POST /api/auth/login
 *
 * Validates credentials and issues a session cookie (omitting raw token in cookie-only mode).
 */
export async function login(
  req: Request<object, object, LoginRequestBody>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await loginUser(req.body)
    setSessionCookies(res, result.token)
    const responseData = isCookieOnlyAuth() ? { user: result.user } : result
    res.status(200).json({
      status: 'success',
      message: 'Login successful',
      data: responseData,
    })
  } catch (err) {
    handleError(err, res, next)
  }
}

// ─── Get Me & Session Hydration ──────────────────────────────────────────────

/**
 * GET /api/auth/me
 *
 * Returns the authenticated user's safe profile.
 */
export async function getMe(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await getMeUser(req.user!.userId, req.tokenRole ?? req.user?.role)
    if (result.token) {
      res.cookie(SESSION_COOKIE_NAME, result.token, getSessionCookieOptions(true))
    }
    if (isCookieOnlyAuth()) {
      const { token: _omitted, ...safeProfile } = result
      void _omitted
      res.status(200).json({ status: 'success', data: safeProfile })
      return
    }
    res.status(200).json({ status: 'success', data: result })
  } catch (err) {
    handleError(err, res, next)
  }
}

/**
 * GET /api/auth/session
 *
 * Non-throwing session hydration endpoint for SPA startup.
 * Avoids 401 console errors on public routes while validating HttpOnly cookies,
 * suspending blocked accounts explicitly with 403, and rotating cookies if role changed.
 */
export async function getSession(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const cookieToken = parseCookieToken(req.headers.cookie, SESSION_COOKIE_NAME)
    const authHeader = req.headers.authorization
    const allowBearer = !isCookieOnlyAuth()
    const token =
      !cookieToken && allowBearer && authHeader?.startsWith('Bearer ')
        ? authHeader.split(' ')[1]
        : cookieToken

    if (!token) {
      res.status(200).json({ status: 'success', data: { authenticated: false, user: null } })
      return
    }

    let decoded: JwtPayload
    try {
      decoded = jwt.verify(token, env.JWT_SECRET) as JwtPayload
    } catch {
      clearSessionCookies(res)
      res.status(200).json({ status: 'success', data: { authenticated: false, user: null } })
      return
    }

    const tokenVersion = typeof decoded.tokenVersion === 'number' ? decoded.tokenVersion : 0
    const validation = await validateUserStatus(decoded.userId, tokenVersion)
    if (!validation.valid) {
      clearSessionCookies(res)
      if (validation.statusCode === 403) {
        res.status(403).json({
          status: 'error',
          message: validation.error || 'Your account has been suspended.',
        })
        return
      }
      res.status(200).json({ status: 'success', data: { authenticated: false, user: null } })
      return
    }

    const profile = await getMeUser(decoded.userId, decoded.role)
    if (profile.token) {
      res.cookie(SESSION_COOKIE_NAME, profile.token, getSessionCookieOptions(true))
    }
    if (!parseCookieToken(req.headers.cookie, CSRF_COOKIE_NAME)) {
      res.cookie(CSRF_COOKIE_NAME, crypto.randomBytes(24).toString('hex'), getSessionCookieOptions(false))
    }
    const { token: _omitted, ...safeUser } = profile
    void _omitted
    res.status(200).json({
      status: 'success',
      data: {
        authenticated: true,
        user: safeUser,
      },
    })
  } catch (err) {
    handleError(err, res, next)
  }
}


// ─── Forgot Password ─────────────────────────────────────────────────────────

/**
 * POST /api/auth/forgot-password
 *
 * Generates a password reset token and dispatches reset instructions.
 */
export async function forgotPassword(
  req: Request<object, object, ForgotPasswordRequestBody>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await forgotPasswordUser(req.body)
    res.status(200).json({
      status: 'success',
      message: result.message,
      data: result,
    })
  } catch (err) {
    handleError(err, res, next)
  }
}

// ─── Reset Password ──────────────────────────────────────────────────────────

/**
 * POST /api/auth/reset-password
 *
 * Validates token and resets user password.
 */
export async function resetPassword(
  req: Request<object, object, ResetPasswordRequestBody>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await resetPasswordUser(req.body)
    res.status(200).json({
      status: 'success',
      message: result.message,
    })
  } catch (err) {
    handleError(err, res, next)
  }
}

// ─── Logout ──────────────────────────────────────────────────────────────────

/**
 * POST /api/auth/logout
 *
 * Invalidate session tokenVersion on the server and terminates active WebSockets.
 */
export async function logout(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await logoutUser(req.user!.userId)
    clearSessionCookies(res)
    res.status(200).json({
      status: 'success',
      message: result.message,
    })
  } catch (err) {
    handleError(err, res, next)
  }
}

export async function requestDeletion(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { reason } = req.body as { reason?: string }
    const data = await requestAccountDeletion(
      req.user!.userId,
      req.user!.role,
      reason,
      req.id
    )
    res.status(201).json({ status: 'success', data })
  } catch (err) {
    handleError(err, res, next)
  }
}

export async function cancelDeletion(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await cancelAccountDeletion(req.user!.userId)
    res.status(200).json({ status: 'success', data })
  } catch (err) {
    handleError(err, res, next)
  }
}

export async function getDeletionStatus(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await getMyDeletionRequest(req.user!.userId)
    res.status(200).json({ status: 'success', data })
  } catch (err) {
    handleError(err, res, next)
  }
}

