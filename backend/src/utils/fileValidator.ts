import fs from 'fs'
import path from 'path'

export interface FileSignatureValidationResult {
  valid: boolean
  reason?: string
  detectedType?: string
}

const DANGEROUS_EXTENSIONS = new Set([
  '.exe', '.dll', '.bat', '.cmd', '.sh', '.ps1', '.vbs', '.js', '.mjs', '.cjs',
  '.msi', '.scr', '.com', '.pif', '.jar', '.php', '.py', '.rb', '.pl', '.html', '.htm', '.svg',
])

const EXTENSION_MIME_ALLOWLIST: Record<string, string[]> = {
  '.pdf': ['application/pdf'],
  '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.xls': ['application/vnd.ms-excel'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  '.ppt': ['application/vnd.ms-powerpoint'],
  '.pptx': ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  '.txt': ['text/plain'],
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.gif': ['image/gif'],
  '.webp': ['image/webp'],
  '.zip': ['application/zip', 'application/x-zip-compressed'],
}

function hasPrefix(buf: Buffer, bytes: number[]): boolean {
  if (buf.length < bytes.length) return false
  for (let i = 0; i < bytes.length; i++) {
    if (buf[i] !== bytes[i]) return false
  }
  return true
}

function isExecutableBinaryHeader(buf: Buffer): boolean {
  if (hasPrefix(buf, [0x4d, 0x5a])) return true // Windows PE MZ
  if (hasPrefix(buf, [0x7f, 0x45, 0x4c, 0x46])) return true // Linux ELF
  if (
    hasPrefix(buf, [0xfe, 0xed, 0xfa, 0xce]) ||
    hasPrefix(buf, [0xfe, 0xed, 0xfa, 0xcf]) ||
    hasPrefix(buf, [0xcf, 0xfa, 0xed, 0xfe]) ||
    hasPrefix(buf, [0xca, 0xfe, 0xba, 0xbe])
  ) {
    return true // Mach-O / Java class
  }
  if (hasPrefix(buf, [0x23, 0x21])) return true // Shebang #!
  return false
}

/**
 * Validates file extension vs declared MIME type and inspects leading magic bytes.
 * Note: Signature validation detects spoofed binaries/extensions; it is NOT a substitute
 * for full anti-malware scanning.
 */
export function validateFileBufferSignature(
  buffer: Buffer,
  declaredMime: string,
  originalName: string
): FileSignatureValidationResult {
  const ext = path.extname(originalName || '').toLowerCase()
  if (!ext || DANGEROUS_EXTENSIONS.has(ext)) {
    return { valid: false, reason: `File extension '${ext || '(none)'}' is not permitted` }
  }

  const allowedMimes = EXTENSION_MIME_ALLOWLIST[ext]
  if (!allowedMimes || !allowedMimes.includes(declaredMime)) {
    return {
      valid: false,
      reason: `Declared MIME type '${declaredMime}' does not match extension '${ext}'`,
    }
  }

  if (buffer.length === 0) {
    return { valid: false, reason: 'Empty files are not allowed' }
  }

  if (isExecutableBinaryHeader(buffer)) {
    return { valid: false, reason: 'Executable binary content is not allowed' }
  }

  if (declaredMime === 'application/pdf') {
    if (!buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      return { valid: false, reason: 'Invalid PDF file signature' }
    }
    return { valid: true, detectedType: 'pdf' }
  }

  if (declaredMime === 'image/png') {
    if (!hasPrefix(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      return { valid: false, reason: 'Invalid PNG file signature' }
    }
    return { valid: true, detectedType: 'png' }
  }

  if (declaredMime === 'image/jpeg') {
    if (!hasPrefix(buffer, [0xff, 0xd8, 0xff])) {
      return { valid: false, reason: 'Invalid JPEG file signature' }
    }
    return { valid: true, detectedType: 'jpeg' }
  }

  if (declaredMime === 'image/gif') {
    const hdr = buffer.subarray(0, 6).toString('ascii')
    if (hdr !== 'GIF87a' && hdr !== 'GIF89a') {
      return { valid: false, reason: 'Invalid GIF file signature' }
    }
    return { valid: true, detectedType: 'gif' }
  }

  if (declaredMime === 'image/webp') {
    if (
      buffer.length < 12 ||
      buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
    ) {
      return { valid: false, reason: 'Invalid WEBP file signature' }
    }
    return { valid: true, detectedType: 'webp' }
  }

  if (
    declaredMime === 'application/zip' ||
    declaredMime === 'application/x-zip-compressed' ||
    declaredMime.includes('openxmlformats-officedocument')
  ) {
    if (!hasPrefix(buffer, [0x50, 0x4b, 0x03, 0x04]) && !hasPrefix(buffer, [0x50, 0x4b, 0x05, 0x06])) {
      return { valid: false, reason: 'Invalid ZIP/Office archive signature' }
    }
    return { valid: true, detectedType: 'zip/ooxml' }
  }

  if (
    declaredMime === 'application/msword' ||
    declaredMime === 'application/vnd.ms-excel' ||
    declaredMime === 'application/vnd.ms-powerpoint'
  ) {
    if (!hasPrefix(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
      return { valid: false, reason: 'Invalid legacy Office document signature' }
    }
    return { valid: true, detectedType: 'ole2' }
  }

  if (declaredMime === 'text/plain') {
    if (buffer.includes(0x00)) {
      return { valid: false, reason: 'Binary data is not allowed inside plain text uploads' }
    }
    const sample = buffer.subarray(0, 512).toString('utf8').trimStart().toLowerCase()
    if (sample.startsWith('<!doctype html') || sample.startsWith('<html') || sample.startsWith('<script') || sample.startsWith('<svg')) {
      return { valid: false, reason: 'Active HTML/SVG markup is not permitted inside text uploads' }
    }
    return { valid: true, detectedType: 'text/plain' }
  }

  return { valid: false, reason: 'Unsupported file signature' }
}

export function validateFileOnDiskSignature(
  filePath: string,
  declaredMime: string,
  originalName: string
): FileSignatureValidationResult {
  const fd = fs.openSync(filePath, 'r')
  try {
    const sample = Buffer.alloc(4096)
    const bytesRead = fs.readSync(fd, sample, 0, sample.length, 0)
    return validateFileBufferSignature(sample.subarray(0, bytesRead), declaredMime, originalName)
  } finally {
    fs.closeSync(fd)
  }
}
