/**
 * Structured Logger
 *
 * Provides standardized JSON-formatted logs with timestamps, levels, and metadata.
 * Recursively strips sensitive credentials (passwords, JWTs, reset tokens, API keys).
 */

const SENSITIVE_KEY_PATTERN =
  /password|token|resettoken|secret|authorization|cookie|jwt|apikey|accesskey|secretaccesskey|privatekey|credentials|pass/i

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) return value
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1))
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
    }
  }
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        clean[key] = '[REDACTED]'
      } else {
        clean[key] = sanitizeValue(val, depth + 1)
      }
    }
    return clean
  }
  return value
}

export function sanitizeMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined
  return sanitizeValue(meta, 0) as Record<string, unknown>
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
