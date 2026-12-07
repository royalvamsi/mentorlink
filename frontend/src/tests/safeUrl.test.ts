import { describe, it, expect } from 'vitest'
import { getSafeExternalUrl } from '../utils/safeUrl'

describe('Phase 1 Security — Safe External URL Sanitizer', () => {
  it('permits valid http and https URLs and normalizes them', () => {
    expect(getSafeExternalUrl('https://github.com/mentorlink')).toBe('https://github.com/mentorlink')
    expect(getSafeExternalUrl('  http://linkedin.com/in/student  ')).toBe('http://linkedin.com/in/student')
  })

  it('blocks javascript:, data:, vbscript:, file:, credentialed, and malformed URLs', () => {
    expect(getSafeExternalUrl('javascript:alert(1)')).toBeNull()
    expect(getSafeExternalUrl('JAVASCRIPT:fetch("//evil")')).toBeNull()
    expect(getSafeExternalUrl('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(getSafeExternalUrl('vbscript:msgbox(1)')).toBeNull()
    expect(getSafeExternalUrl('file:///etc/passwd')).toBeNull()
    expect(getSafeExternalUrl('https://user:pass@evil.com')).toBeNull()
    expect(getSafeExternalUrl('https://evil.com\\path')).toBeNull()
    expect(getSafeExternalUrl('//evil.com')).toBeNull()
    expect(getSafeExternalUrl('not a url')).toBeNull()
    expect(getSafeExternalUrl('')).toBeNull()
    expect(getSafeExternalUrl(undefined)).toBeNull()
  })
})
