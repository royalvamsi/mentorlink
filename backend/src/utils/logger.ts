/**
 * Structured Logger
 *
 * Provides standardized JSON-formatted logs with timestamps, levels, and metadata.
 * Strips sensitive credentials (passwords, JWTs, reset tokens) automatically.
 */

function sanitizeMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined
  const sanitized = { ...meta }
  const sensitiveKeys = ['password', 'token', 'resetToken', 'authorization', 'secret']

  for (const key of Object.keys(sanitized)) {
    if (sensitiveKeys.some((s) => key.toLowerCase().includes(s))) {
      sanitized[key] = '[REDACTED]'
    }
  }
  return sanitized
}

export const logger = {
  info(message: string, meta?: Record<string, unknown>): void {
    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'INFO',
        message,
        ...sanitizeMeta(meta),
      })
    )
  },

  warn(message: string, meta?: Record<string, unknown>): void {
    console.warn(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'WARN',
        message,
        ...sanitizeMeta(meta),
      })
    )
  },

  error(message: string, meta?: Record<string, unknown>): void {
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'ERROR',
        message,
        ...sanitizeMeta(meta),
      })
    )
  },
}
