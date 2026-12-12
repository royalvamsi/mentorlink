import { Router } from 'express'
import {
  register,
  login,
  getMe,
  getSession,
  forgotPassword,
  resetPassword,
  logout,
  requestDeletion,
  cancelDeletion,
  getDeletionStatus,
} from '../controllers/auth.controller'
import { verifyToken } from '../middleware/verifyToken'

const router = Router()

/**
 * POST /api/auth/register
 * Creates a new user account. Returns a JWT and safe user data on success.
 */
router.post('/register', register)

/**
 * POST /api/auth/login
 * Authenticates an existing user. Returns a JWT and safe user data on success.
 */
router.post('/login', login)

/**
 * POST /api/auth/forgot-password
 * Generates password reset token and sends reset instructions.
 */
router.post('/forgot-password', forgotPassword)

/**
 * POST /api/auth/reset-password
 * Resets user password using a valid reset token.
 */
router.post('/reset-password', resetPassword)

/**
 * POST /api/auth/logout
 * Invalidate current session and disconnects WebSockets on the server.
 */
router.post('/logout', verifyToken, logout)

router.get('/session', getSession)

/**
 * GET /api/auth/me
 * Returns the authenticated user's profile.
 */
router.get('/me', verifyToken, getMe)

router.get('/deletion-request', verifyToken, getDeletionStatus)
router.post('/deletion-request', verifyToken, requestDeletion)
router.delete('/deletion-request', verifyToken, cancelDeletion)

export default router

