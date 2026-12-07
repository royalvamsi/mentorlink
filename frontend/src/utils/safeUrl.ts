/**
 * Validates and normalizes an external URL before rendering in `<a href>` or submitting.
 * Strictly permits `http:` and `https:` protocols to prevent XSS via `javascript:` or `data:` URIs.
 */
function hasUnsafeUrlChars(value: string): boolean {
  if (/[\s\\]/.test(value)) return true
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

export function getSafeExternalUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 500 || hasUnsafeUrlChars(trimmed)) return null

  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    if (!parsed.hostname || parsed.username || parsed.password) return null
    return parsed.toString()
  } catch {
    return null
  }
}
