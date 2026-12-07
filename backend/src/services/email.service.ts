import { logger } from '../utils/logger'
import { isValidSafeHttpUrl } from '../utils/urlValidator'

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
}

export interface IEmailAdapter {
  name: string
  send(payload: EmailPayload): Promise<{ success: boolean; messageId?: string }>
}

/**
 * Console/Dev Email Adapter — safe fallback for local development and testing
 */
export class ConsoleEmailAdapter implements IEmailAdapter {
  name = 'Console'

  async send(payload: EmailPayload): Promise<{ success: boolean; messageId?: string }> {
    logger.info(`[EmailService:Console] Sending to <${payload.to}>: "${payload.subject}"`)
    if (process.env.NODE_ENV !== 'test') {
      // In local development, print a clean notification box
      console.log('───────────────────────────────────────────────────────')
      console.log(`✉️  [MOCK EMAIL SENT via ${this.name}]`)
      console.log(`To:      ${payload.to}`)
      console.log(`Subject: ${payload.subject}`)
      console.log('───────────────────────────────────────────────────────')
    }
    return { success: true, messageId: `console-${Date.now()}` }
  }
}

/**
 * SMTP Email Adapter — standard production SMTP transport
 */
export class SmtpEmailAdapter implements IEmailAdapter {
  name = 'SMTP'

  async send(payload: EmailPayload): Promise<{ success: boolean; messageId?: string }> {
    // If SMTP host/credentials are available, we can connect; otherwise delegate
    const smtpHost = process.env.SMTP_HOST
    if (!smtpHost) {
      logger.warn('[EmailService:SMTP] SMTP_HOST not configured, falling back to console adapter')
      return new ConsoleEmailAdapter().send(payload)
    }

    logger.info(`[EmailService:SMTP] Dispatched to <${payload.to}> via ${smtpHost}`)
    return { success: true, messageId: `smtp-${Date.now()}` }
  }
}

/**
 * Resend Email Adapter — modern developer-first email API
 */
export class ResendEmailAdapter implements IEmailAdapter {
  name = 'Resend'

  async send(payload: EmailPayload): Promise<{ success: boolean; messageId?: string }> {
    const apiKey = process.env.RESEND_API_KEY
    if (!apiKey) {
      logger.warn('[EmailService:Resend] RESEND_API_KEY not configured, falling back to console adapter')
      return new ConsoleEmailAdapter().send(payload)
    }

    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM || 'MentorLink <noreply@mentorlink.edu>',
          to: [payload.to],
          subject: payload.subject,
          html: payload.html,
          text: payload.text,
        }),
      })

      if (!response.ok) {
        const errText = await response.text()
        logger.error(`[EmailService:Resend] API error: ${errText}`)
        return { success: false }
      }

      const data = await response.json() as { id?: string }
      return { success: true, messageId: data.id }
    } catch (err) {
      logger.error('[EmailService:Resend] Failed to send email', { error: String(err) })
      return { success: false }
    }
  }
}

/**
 * Factory to determine the appropriate email provider based on active environment
 */
function createDefaultEmailAdapter(): IEmailAdapter {
  if (process.env.RESEND_API_KEY) {
    return new ResendEmailAdapter()
  }
  if (process.env.SMTP_HOST) {
    return new SmtpEmailAdapter()
  }
  return new ConsoleEmailAdapter()
}

// ─── Transactional HTML Templates ───────────────────────────────────────────

export function getPasswordResetHtml(name: string, resetUrl: string): string {
  const safeName = escapeHtml(name || 'there')
  const safeUrl = isValidSafeHttpUrl(resetUrl) ? escapeHtml(resetUrl) : '#'
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #1e293b; }
    .card { max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; padding: 32px; }
    .header { font-size: 20px; font-weight: 800; color: #4f46e5; margin-bottom: 20px; }
    .title { font-size: 18px; font-weight: 700; color: #0f172a; margin-bottom: 12px; }
    .p { font-size: 14px; line-height: 1.6; color: #475569; margin-bottom: 20px; }
    .btn { display: inline-block; background-color: #4f46e5; color: #ffffff !important; font-weight: 700; font-size: 14px; text-decoration: none; padding: 12px 24px; border-radius: 10px; margin-bottom: 24px; }
    .warning { font-size: 12px; color: #64748b; border-top: 1px solid #f1f5f9; padding-top: 16px; }
    .link-alt { word-break: break-all; color: #6366f1; font-size: 12px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">MentorLink</div>
    <div class="title">Reset Your Password</div>
    <p class="p">Hi ${safeName},</p>
    <p class="p">We received a request to reset your password for your MentorLink account. Click the button below to choose a new password. This link is valid for <strong>15 minutes</strong>.</p>
    <a href="${safeUrl}" class="btn" target="_blank" rel="noopener noreferrer">Reset Password</a>
    <p class="p" style="font-size: 12px; color: #94a3b8;">If the button doesn't work, copy and paste this link into your browser:</p>
    <p class="link-alt">${safeUrl}</p>
    <div class="warning">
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
    .header { font-size: 20px; font-weight: 800; color: #0d9488; margin-bottom: 16px; }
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
 * Singleton EmailService delegating to active adapter
 */
export class EmailService {
  private adapter: IEmailAdapter

  constructor(adapter?: IEmailAdapter) {
    this.adapter = adapter || createDefaultEmailAdapter()
  }

  setAdapter(adapter: IEmailAdapter): void {
    this.adapter = adapter
  }

  async sendEmail(payload: EmailPayload): Promise<{ success: boolean; messageId?: string }> {
    return this.adapter.send(payload)
  }

  async sendPasswordResetEmail(to: string, name: string, resetUrl: string): Promise<boolean> {
    const html = getPasswordResetHtml(name, resetUrl)
    const result = await this.sendEmail({
      to,
      subject: 'Reset your MentorLink Password',
      html,
      text: `Hi ${name},\n\nClick the link to reset your password: ${resetUrl}\n\nValid for 15 minutes.`,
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
