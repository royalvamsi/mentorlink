/**
 * Safe External URL Validation Utilities
 *
 * Uses standard WHATWG URL parsing and strictly limits protocols to http: and https:
 * to prevent stored XSS via javascript:, data:, vbscript:, or file: URIs.
 */

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])
const MAX_URL_LENGTH = 500

function hasUnsafeUrlChars(value: string): boolean {
  if (/[\s\\]/.test(value)) return true
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

export function isValidSafeHttpUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim()
  if (!trimmed) return true
  if (trimmed.length > MAX_URL_LENGTH) return false
  if (hasUnsafeUrlChars(trimmed)) return false

  try {
    const parsed = new URL(trimmed)
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol) || !parsed.hostname) {
      return false
    }
    // Reject embedded credentials (e.g. https://user:pass@host)
    if (parsed.username || parsed.password) {
      return false
    }
    return true
  } catch {
    return false
  }
}

export function normalizeSafeHttpUrl(rawUrl: string, fieldName = 'URL'): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''

  if (!isValidSafeHttpUrl(trimmed)) {
    throw new Error(`${fieldName} must be a valid http:// or https:// URL`)
  }

  return new URL(trimmed).toString()
}
