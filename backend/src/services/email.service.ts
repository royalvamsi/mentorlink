import crypto from 'crypto'
import nodemailer, { type Transporter } from 'nodemailer'
import { logger } from '../utils/logger'
import { isValidSafeHttpUrl } from '../utils/urlValidator'
import { env } from '../config/env'
import { recordIntegrationFailure } from '../utils/telemetry'

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export interface EmailPayload {
  to: string
  subject: string
  html: string
  text?: string
  idempotencyKey?: string
}

export interface EmailSendResult {
  success: boolean
  messageId?: string
  deduplicated?: boolean
  error?: string
}

export interface IEmailAdapter {
  name: string
  send(payload: EmailPayload): Promise<EmailSendResult>
}

export interface SmtpConfig {
  host: string
  port: number
  secure: boolean
  user?: string
  pass?: string
  from: string
  requireTLS?: boolean
}

function isTrustedResetUrl(rawUrl: string): boolean {
  return isValidSafeHttpUrl(rawUrl)
}

export function isAllowedClientOriginUrl(rawUrl: string, clientOriginCsv = env.CLIENT_ORIGIN): boolean {
  if (!isValidSafeHttpUrl(rawUrl)) return false
  try {
    const targetOrigin = new URL(rawUrl).origin.toLowerCase()
    const allowedOrigins = clientOriginCsv
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean)
      .map((o) => {
        try {
          return new URL(o).origin.toLowerCase()
        } catch {
          return o.replace(/\/+$/, '').toLowerCase()
        }
      })
    return allowedOrigins.includes(targetOrigin)
  } catch {
    return false
  }
}

function isTransientSmtpError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: string; responseCode?: number }
  const transientCodes = new Set([
    'ECONNECTION',
    'ECONNRESET',
    'ETIMEDOUT',
    'ESOCKET',
    'EAI_AGAIN',
  ])
  if (e.code && transientCodes.has(e.code)) return true
  if (typeof e.responseCode === 'number' && e.responseCode >= 500) return true
  return false
}

/**
 * Console/Dev Email Adapter — restricted strictly to development and testing.
 */
export class ConsoleEmailAdapter implements IEmailAdapter {
  name = 'Console'

  async send(payload: EmailPayload): Promise<EmailSendResult> {
    if (process.env['NODE_ENV'] === 'production') {
      throw new Error('ConsoleEmailAdapter is disabled in production')
    }
    logger.info(`[EmailService:Console] Dispatched email`, {
      to: payload.to,
      subject: payload.subject,
    })
    if (process.env['NODE_ENV'] !== 'test') {
      console.log('───────────────────────────────────────────────────────')
      console.log(`✉️  [DEV EMAIL via ${this.name}]`)
      console.log(`To:      ${payload.to}`)
      console.log(`Subject: ${payload.subject}`)
      console.log('───────────────────────────────────────────────────────')
    }
    return { success: true, messageId: `console-${Date.now()}` }
  }
}

/**
 * Production SMTP Email Adapter powered by Nodemailer.
 */
export class SmtpEmailAdapter implements IEmailAdapter {
  name = 'SMTP'
  private transporter: Transporter | null = null
  private config: SmtpConfig | null

  constructor(overrideConfig?: Partial<SmtpConfig>) {
    const host = overrideConfig?.host ?? process.env['SMTP_HOST']?.trim()
    if (!host) {
      this.config = null
      return
    }
    const port = overrideConfig?.port ?? Number.parseInt(process.env['SMTP_PORT'] || '587', 10)
    const secure =
      overrideConfig?.secure ??
      (process.env['SMTP_SECURE']
        ? process.env['SMTP_SECURE'].toLowerCase() === 'true'
        : port === 465)

    this.config = {
      host,
      port,
      secure,
      user: overrideConfig?.user ?? process.env['SMTP_USER']?.trim(),
      pass: overrideConfig?.pass ?? process.env['SMTP_PASS']?.trim(),
      from:
        overrideConfig?.from ??
        process.env['EMAIL_FROM']?.trim() ??
        'MentorLink <noreply@mentorlink.edu>',
      requireTLS:
        overrideConfig?.requireTLS ??
        process.env['SMTP_REQUIRE_TLS']?.toLowerCase() === 'true',
    }

    this.transporter = nodemailer.createTransport({
      host: this.config.host,
      port: this.config.port,
      secure: this.config.secure,
      requireTLS: this.config.requireTLS,
      ...(this.config.user && this.config.pass
        ? { auth: { user: this.config.user, pass: this.config.pass } }
        : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    })
  }

  async verifyConnection(): Promise<boolean> {
    if (!this.transporter) return false
    await this.transporter.verify()
    return true
  }

  async send(payload: EmailPayload): Promise<EmailSendResult> {
    if (!this.transporter || !this.config) {
      logger.error('[EmailService:SMTP] SMTP_HOST is not configured')
      return { success: false, error: 'SMTP_HOST not configured' }
    }

    const maxAttempts = 3
    let lastError = 'Unknown SMTP failure'

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const info = await this.transporter.sendMail({
          from: this.config.from,
          to: payload.to,
          subject: payload.subject,
          html: payload.html,
          text: payload.text,
        })
        logger.info('[EmailService:SMTP] Email delivered', {
          to: payload.to,
          subject: payload.subject,
          messageId: info.messageId,
          attempt,
        })
        return { success: true, messageId: info.messageId }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'SMTP delivery error'
        logger.error('[EmailService:SMTP] Delivery attempt failed', {
          to: payload.to,
          subject: payload.subject,
          attempt,
          error: lastError,
        })
        if (!isTransientSmtpError(err) || attempt === maxAttempts) {
          break
        }
        await new Promise((r) => setTimeout(r, 150 * attempt))
      }
    }

    recordIntegrationFailure('email')
    return { success: false, error: lastError }
  }
}

/**
 * Resend Email Adapter — HTTP transactional email API with bounded timeout & retries
 */
export class ResendEmailAdapter implements IEmailAdapter {
  name = 'Resend'

  async send(payload: EmailPayload): Promise<EmailSendResult> {
    const apiKey = process.env['RESEND_API_KEY']?.trim()
    if (!apiKey) {
      logger.error('[EmailService:Resend] RESEND_API_KEY is not configured')
      return { success: false, error: 'RESEND_API_KEY not configured' }
    }

    const maxAttempts = 3
    let lastError = 'Unknown Resend failure'

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: process.env['EMAIL_FROM'] || 'MentorLink <noreply@mentorlink.edu>',
            to: [payload.to],
            subject: payload.subject,
            html: payload.html,
            text: payload.text,
          }),
          signal: AbortSignal.timeout(10_000),
        })

        if (!response.ok) {
          const errText = await response.text()
          lastError = `HTTP ${response.status}: ${errText}`
          logger.error('[EmailService:Resend] API error', {
            status: response.status,
            attempt,
          })
          if (response.status < 500 || attempt === maxAttempts) {
            return { success: false, error: lastError }
          }
          await new Promise((r) => setTimeout(r, 150 * attempt))
          continue
        }

        const data = (await response.json()) as { id?: string }
        return { success: true, messageId: data.id }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Resend request error'
        logger.error('[EmailService:Resend] Delivery attempt failed', {
          attempt,
          error: lastError,
        })
        if (attempt === maxAttempts) break
        await new Promise((r) => setTimeout(r, 150 * attempt))
      }
    }

    return { success: false, error: lastError }
  }
}

/**
 * Factory to determine the active email provider based on environment.
 * Fails cleanly in production if no real email provider is configured.
 */
function createDefaultEmailAdapter(): IEmailAdapter {
  if (process.env['RESEND_API_KEY']?.trim()) {
    return new ResendEmailAdapter()
  }
  if (process.env['SMTP_HOST']?.trim()) {
    return new SmtpEmailAdapter()
  }
  if (process.env['NODE_ENV'] === 'production') {
    return {
      name: 'UnconfiguredProduction',
      async send() {
        return {
          success: false,
          error: 'No production email provider configured (SMTP_HOST or RESEND_API_KEY required)',
        }
      },
    }
  }
  return new ConsoleEmailAdapter()
}

// ─── Transactional HTML Templates ───────────────────────────────────────────

export function getPasswordResetHtml(name: string, resetUrl: string): string {
  const safeName = escapeHtml(name || 'there')
  const trustedUrl = isTrustedResetUrl(resetUrl) ? escapeHtml(resetUrl) : '#'

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #f8fafc; padding: 24px; color: #1e293b; }
    .card { max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; padding: 32px; box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.05); }
    .header { font-size: 20px; font-weight: 800; color: #4f46e5; margin-bottom: 16px; }
    .title { font-size: 18px; font-weight: 700; color: #0f172a; margin-bottom: 12px; }
    .p { font-size: 14px; line-height: 1.6; color: #475569; margin-bottom: 16px; }
    .btn { display: inline-block; padding: 12px 24px; background-color: #4f46e5; color: #ffffff !important; font-weight: 600; font-size: 14px; text-decoration: none; border-radius: 10px; margin: 8px 0 24px; }
    .footer { font-size: 12px; color: #94a3b8; border-top: 1px solid #f1f5f9; padding-top: 16px; margin-top: 16px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">MentorLink</div>
    <div class="title">Reset Your Password</div>
    <p class="p">Hi ${safeName},</p>
    <p class="p">We received a request to reset your password for your MentorLink account. Click the button below to choose a new password. This link is valid for <strong>15 minutes</strong>.</p>
    <a href="${trustedUrl}" class="btn" target="_blank" rel="noopener noreferrer">Reset Password</a>
    <p class="p">If the button doesn't work, copy and paste this link into your browser:<br><span style="word-break: break-all; color: #64748b; font-size: 12px;">${trustedUrl}</span></p>
    <div class="footer">
      If you did not request a password reset, you can safely ignore this email. Your password will remain unchanged.
    </div>
  </div>
</body>
</html>
`
}

export function getBookingConfirmationHtml(
  userName: string,
  otherName: string,
  role: string,
  startTime: Date
): string {
  const formattedTime = escapeHtml(
    new Date(startTime).toLocaleString([], {
      dateStyle: 'full',
      timeStyle: 'short',
    })
  )
  const safeUserName = escapeHtml(userName)
  const safeOtherName = escapeHtml(otherName)
  const safeRole = escapeHtml(role)

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #f8fafc; padding: 24px; color: #1e293b; }
    .card { max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; padding: 32px; }
    .header { font-size: 20px; font-weight: 800; color: #4f46e5; margin-bottom: 16px; }
    .title { font-size: 18px; font-weight: 700; color: #0f172a; margin-bottom: 12px; }
    .time-box { background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 12px; padding: 16px; margin: 16px 0; font-size: 14px; font-weight: 600; color: #166534; }
    .p { font-size: 14px; line-height: 1.6; color: #475569; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">MentorLink Scheduling</div>
    <div class="title">Session Confirmed!</div>
    <p class="p">Hi ${safeUserName},</p>
    <p class="p">Your 1-on-1 mentorship session with <strong>${safeOtherName}</strong> (${safeRole}) has been confirmed.</p>
    <div class="time-box">
      📅 ${formattedTime}
    </div>
    <p class="p">You can message each other directly on MentorLink prior to the session to prepare topics or share resources.</p>
  </div>
</body>
</html>
`
}

export function getBookingCancellationHtml(
  userName: string,
  otherName: string,
  startTime: Date,
  reason?: string
): string {
  const formattedTime = escapeHtml(
    new Date(startTime).toLocaleString([], {
      dateStyle: 'full',
      timeStyle: 'short',
    })
  )
  const safeUserName = escapeHtml(userName)
  const safeOtherName = escapeHtml(otherName)
  const safeReason = reason ? escapeHtml(reason) : ''

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #f8fafc; padding: 24px; color: #1e293b; }
    .card { max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; padding: 32px; }
    .header { font-size: 20px; font-weight: 800; color: #e11d48; margin-bottom: 16px; }
    .title { font-size: 18px; font-weight: 700; color: #0f172a; margin-bottom: 12px; }
    .time-box { background: #fff1f2; border: 1px solid #fecdd3; border-radius: 12px; padding: 16px; margin: 16px 0; font-size: 14px; color: #9f1239; }
    .p { font-size: 14px; line-height: 1.6; color: #475569; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">MentorLink Scheduling</div>
    <div class="title">Session Cancelled</div>
    <p class="p">Hi ${safeUserName},</p>
    <p class="p">Your session with <strong>${safeOtherName}</strong> scheduled for:</p>
    <div class="time-box">
      <s>${formattedTime}</s>
    </div>
    ${safeReason ? `<p class="p"><strong>Reason provided:</strong> "${safeReason}"</p>` : ''}
    <p class="p">You can log into MentorLink to book an alternative time slot that fits your schedule.</p>
  </div>
</body>
</html>
`
}

/**
 * Singleton EmailService delegating to active adapter with short-window deduplication
 */
export class EmailService {
  private adapter: IEmailAdapter
  private recentSends = new Map<string, number>()
  private readonly dedupeWindowMs = 60_000

  constructor(adapter?: IEmailAdapter) {
    this.adapter = adapter || createDefaultEmailAdapter()
  }

  setAdapter(adapter: IEmailAdapter): void {
    this.adapter = adapter
    this.recentSends.clear()
  }

  getAdapterName(): string {
    return this.adapter.name
  }

  clearDedupeCache(): void {
    this.recentSends.clear()
  }

  private computeDedupeKey(payload: EmailPayload): string {
    if (payload.idempotencyKey) return payload.idempotencyKey
    return crypto
      .createHash('sha256')
      .update(`${payload.to}|${payload.subject}|${payload.html}`)
      .digest('hex')
  }

  async sendEmail(payload: EmailPayload): Promise<EmailSendResult> {
    const now = Date.now()
    for (const [k, expiresAt] of this.recentSends.entries()) {
      if (expiresAt <= now) this.recentSends.delete(k)
    }

    const dedupeKey = this.computeDedupeKey(payload)
    const existingExpiry = this.recentSends.get(dedupeKey)
    if (existingExpiry && existingExpiry > now) {
      logger.info('[EmailService] Suppressed duplicate email dispatch within dedupe window', {
        to: payload.to,
        subject: payload.subject,
      })
      return { success: true, deduplicated: true }
    }

    const result = await this.adapter.send(payload)
    if (result.success) {
      this.recentSends.set(dedupeKey, now + this.dedupeWindowMs)
    }
    return result
  }

  async sendPasswordResetEmail(to: string, name: string, resetUrl: string): Promise<boolean> {
    if (!isValidSafeHttpUrl(resetUrl)) {
      logger.error('[EmailService] Blocked unsafe password reset URL', { to })
      return false
    }
    const html = getPasswordResetHtml(name, resetUrl)
    const result = await this.sendEmail({
      to,
      subject: 'Reset your MentorLink Password',
      html,
      text: `Hi ${name},\n\nClick the link to reset your password: ${resetUrl}\n\nValid for 15 minutes.`,
      idempotencyKey: `pwreset:${crypto.createHash('sha256').update(`${to}:${resetUrl}`).digest('hex')}`,
    })
    return result.success
  }

  async sendBookingConfirmation(
    to: string,
    userName: string,
    otherName: string,
    role: string,
    startTime: Date
  ): Promise<boolean> {
    const html = getBookingConfirmationHtml(userName, otherName, role, startTime)
    const result = await this.sendEmail({
      to,
      subject: `Session Confirmed with ${otherName}`,
      html,
    })
    return result.success
  }

  async sendBookingCancellation(
    to: string,
    userName: string,
    otherName: string,
    startTime: Date,
    reason?: string
  ): Promise<boolean> {
    const html = getBookingCancellationHtml(userName, otherName, startTime, reason)
    const result = await this.sendEmail({
      to,
      subject: `Session Cancelled with ${otherName}`,
      html,
    })
    return result.success
  }
}

export const emailService = new EmailService()
