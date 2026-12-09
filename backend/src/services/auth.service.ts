import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { Types } from 'mongoose'
import User from '../models/User'
import DeletionRequest from '../models/DeletionRequest'
import { env } from '../config/env'
import {
  RegisterRequestBody,
  LoginRequestBody,
  ForgotPasswordRequestBody,
  ResetPasswordRequestBody,
  ForgotPasswordResult,
  AuthResult,
  SafeUser,
  JwtPayload,
  USER_ROLES,
  UserRole,
} from '../types/auth.types'
import { disconnectUserSockets } from '../socket/socketHandler'
import { evictUserCache } from '../middleware/verifyToken'
import { emailService } from './email.service'
import { recordAuditLog } from './audit.service'
import { AppError } from '../utils/AppError'

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Validates an email format (mirrors the Mongoose schema regex). */
function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

/** Builds the JWT payload and signs a token. */
function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  })
}

/** Strips sensitive fields and returns a safe user object for API responses. */
function toSafeUser(user: InstanceType<typeof User>): SafeUser {
  return {
    id: (user._id as object).toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive !== false,
    createdAt: user.createdAt,
  }
}

// ─── Service Errors ───────────────────────────────────────────────────────────

/** A typed service error carries an HTTP status code alongside the message. */
export class AuthServiceError extends AppError {
  constructor(statusCode: number, message: string) {
    super(statusCode, message)
    this.name = 'AuthServiceError'
  }
}

// ─── Register ────────────────────────────────────────────────────────────────

export async function registerUser(
  body: RegisterRequestBody
): Promise<AuthResult> {
  const { name, email, password, role } = body ?? ({} as RegisterRequestBody)

  if (
    typeof name !== 'string' ||
    typeof email !== 'string' ||
    typeof password !== 'string' ||
    typeof role !== 'string' ||
    !name.trim() ||
    !email.trim() ||
    !password ||
    !role
  ) {
    throw new AuthServiceError(400, 'name, email, password, and role are required')
  }

  if (!isValidEmail(email.trim())) {
    throw new AuthServiceError(400, 'Invalid email format')
  }

  if (password.length < 8) {
    throw new AuthServiceError(400, 'Password must be at least 8 characters')
  }

  // ADMIN cannot be self-registered — must be assigned via admin bootstrap/panel
  const REGISTERABLE_ROLES = USER_ROLES.filter((r) => r !== 'ADMIN')
  if (!REGISTERABLE_ROLES.includes(role as (typeof REGISTERABLE_ROLES)[number])) {
    throw new AuthServiceError(
      400,
      `Role must be one of: ${REGISTERABLE_ROLES.join(', ')}`
    )
  }

  const normalisedEmail = email.trim().toLowerCase()

  const existing = await User.findOne({ email: normalisedEmail }).select('_id').lean()
  if (existing) {
    throw new AuthServiceError(409, 'An account with this email already exists')
  }

  const user = await User.create({
    name: name.trim(),
    email: normalisedEmail,
    password,
    role,
    isActive: true,
    tokenVersion: 0,
  })

  const tv = typeof user.tokenVersion === 'number' ? user.tokenVersion : 0
  const token = signToken({
    userId: (user._id as object).toString(),
    role: user.role,
    tokenVersion: tv,
  })

  return { token, user: toSafeUser(user) }
}

// ─── Login ───────────────────────────────────────────────────────────────────

export async function loginUser(body: LoginRequestBody): Promise<AuthResult> {
  const { email, password } = body ?? ({} as LoginRequestBody)

  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    throw new AuthServiceError(400, 'email and password are required')
  }

  const normalisedEmail = email.trim().toLowerCase()

  // Single DB query fetching password and tokenVersion together
  const user = await User.findOne({ email: normalisedEmail }).select('+password +tokenVersion')

  const INVALID_CREDENTIALS_MSG = 'Invalid email or password'

  if (!user) {
    throw new AuthServiceError(401, INVALID_CREDENTIALS_MSG)
  }

  const passwordMatch = await user.comparePassword(password)
  if (!passwordMatch) {
    throw new AuthServiceError(401, INVALID_CREDENTIALS_MSG)
  }

  // Explicit false means suspended; undefined/true means active
  if (user.isActive === false) {
    throw new AuthServiceError(
      403,
      'Your account has been suspended. Please contact support.'
    )
  }

  const tv = typeof user.tokenVersion === 'number' ? user.tokenVersion : 0
  const token = signToken({
    userId: (user._id as object).toString(),
    role: user.role,
    tokenVersion: tv,
  })

  return { token, user: toSafeUser(user) }
}

// ─── Get Me ──────────────────────────────────────────────────────────────────

export async function getMeUser(userId: string, tokenRole?: UserRole): Promise<SafeUser> {
  const user = await User.findById(userId).select('+tokenVersion')
  if (!user) {
    throw new AuthServiceError(404, 'User not found')
  }
  if (user.isActive === false) {
    throw new AuthServiceError(403, 'Your account has been suspended. Please contact support.')
  }

  const safe = toSafeUser(user)
  if (tokenRole && tokenRole !== user.role) {
    // Role was updated in DB without bumping tokenVersion — issue fresh token matching DB role
    const tv = typeof user.tokenVersion === 'number' ? user.tokenVersion : 0
    safe.token = signToken({
      userId: (user._id as object).toString(),
      role: user.role,
      tokenVersion: tv,
    })
  }
  return safe
}

// ─── Forgot Password ─────────────────────────────────────────────────────────

export async function forgotPasswordUser(
  body: ForgotPasswordRequestBody
): Promise<ForgotPasswordResult> {
  const { email } = body ?? ({} as ForgotPasswordRequestBody)

  if (typeof email !== 'string' || !email.trim()) {
    throw new AuthServiceError(400, 'email is required')
  }

  if (!isValidEmail(email.trim())) {
    throw new AuthServiceError(400, 'Invalid email format')
  }

  const normalisedEmail = email.trim().toLowerCase()
  const user = await User.findOne({ email: normalisedEmail })

  const defaultMessage =
    'If an account exists with this email address, password reset instructions have been generated.'

  // Return identical generic response for both nonexistent and suspended accounts
  // to prevent account/status enumeration via password reset.
  if (!user || user.isActive === false) {
    return { message: defaultMessage }
  }

  // Generate a cryptographically secure 32-byte token
  const resetToken = crypto.randomBytes(32).toString('hex')
  const hashedToken = crypto.createHash('sha256').update(resetToken).digest('hex')

  user.passwordResetToken = hashedToken
  user.passwordResetExpires = new Date(Date.now() + 15 * 60 * 1000)
  await user.save({ validateBeforeSave: false })

  const clientOrigin = env.CLIENT_ORIGIN.split(',')[0].trim()
  const resetUrl = `${clientOrigin}/reset-password?token=${resetToken}`

  await emailService.sendPasswordResetEmail(user.email, user.name, resetUrl).catch((err) => {
    console.error(`[Auth] Failed to dispatch password reset email to ${normalisedEmail}:`, err)
  })

  if (env.NODE_ENV !== 'production') {
    return {
      message: defaultMessage,
      resetToken,
      resetUrl,
    }
  }

  return { message: defaultMessage }
}

// ─── Reset Password ──────────────────────────────────────────────────────────

export async function resetPasswordUser(
  body: ResetPasswordRequestBody
): Promise<{ message: string }> {
  const { token, password } = body ?? ({} as ResetPasswordRequestBody)

  if (typeof token !== 'string' || typeof password !== 'string' || !token.trim() || !password) {
    throw new AuthServiceError(400, 'token and password are required')
  }

  if (password.length < 8) {
    throw new AuthServiceError(400, 'Password must be at least 8 characters')
  }

  const hashedToken = crypto.createHash('sha256').update(token.trim()).digest('hex')

  // Atomically consume the reset token so concurrent requests cannot redeem it twice
  const user = await User.findOneAndUpdate(
    {
      passwordResetToken: hashedToken,
      passwordResetExpires: { $gt: new Date() },
    },
    {
      $unset: { passwordResetToken: 1, passwordResetExpires: 1 },
    },
    { new: false }
  ).select('+tokenVersion')

  if (!user) {
    throw new AuthServiceError(400, 'Invalid or expired password reset token')
  }

  if (user.isActive === false) {
    throw new AuthServiceError(403, 'Your account has been suspended. Please contact support.')
  }

  // Update password (triggers bcrypt hashing in User pre-save hook)
  user.password = password
  // Invalidate all existing sessions/tokens upon password reset
  user.tokenVersion = (user.tokenVersion ?? 0) + 1
  await user.save()

  const userIdStr = user._id.toString()
  evictUserCache(userIdStr)
  disconnectUserSockets(userIdStr, 'Password has been reset. Please sign in again.')

  return { message: 'Password has been reset successfully. You can now sign in.' }
}

// ─── Voluntary Logout ────────────────────────────────────────────────────────

/**
 * Server-side logout: increments tokenVersion, evicts user cache, and terminates
 * all active WebSocket connections for this user.
 */
export async function logoutUser(userId: string): Promise<{ message: string }> {
  const user = await User.findById(userId).select('+tokenVersion')
  if (user) {
    user.tokenVersion = (user.tokenVersion ?? 0) + 1
    await user.save()
  }

  evictUserCache(userId)
  disconnectUserSockets(userId, 'Logged out successfully')

  return { message: 'Logged out successfully' }
}

// ─── Account Deletion Requests (Privacy Retention Workflow) ──────────────────

export async function requestAccountDeletion(
  userId: string,
  userRole: string,
  reason?: string,
  correlationId?: string
) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError(400, 'Invalid user ID', true, 'INVALID_ID')
  }
  const userOid = new Types.ObjectId(userId)
  const existing = await DeletionRequest.findOne({ userId: userOid, status: 'PENDING' })
  if (existing) {
    throw new AppError(409, 'You already have a pending account deletion request', true, 'DUPLICATE_REQUEST')
  }

  const cleanReason = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 500) : undefined
  const created = await DeletionRequest.create({
    userId: userOid,
    reason: cleanReason,
    status: 'PENDING',
  })

  await recordAuditLog({
    actorId: userId,
    actorRole: userRole,
    action: 'ACCOUNT_DELETION_REQUESTED',
    targetType: 'DELETION',
    targetId: created.id,
    correlationId,
    metadata: { ...(cleanReason ? { reason: cleanReason } : {}) },
  }).catch(() => {})

  return created
}

export async function cancelAccountDeletion(userId: string) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError(400, 'Invalid user ID', true, 'INVALID_ID')
  }
  const updated = await DeletionRequest.findOneAndUpdate(
    { userId: new Types.ObjectId(userId), status: 'PENDING' },
    { $set: { status: 'CANCELLED', processedAt: new Date() } },
    { returnDocument: 'after' }
  )
  if (!updated) {
    throw new AppError(404, 'No pending deletion request found', true, 'NOT_FOUND')
  }
  return updated
}

export async function getMyDeletionRequest(userId: string) {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError(400, 'Invalid user ID', true, 'INVALID_ID')
  }
  return DeletionRequest.findOne({ userId: new Types.ObjectId(userId) })
    .sort({ createdAt: -1 })
    .lean()
}
