import SharedFile from '../models/SharedFile'
import Mentorship from '../models/Mentorship'
import Conversation from '../models/Conversation'
import { Types } from 'mongoose'
import crypto from 'crypto'
import type { FileCategory } from '../models/SharedFile'
import { AppError } from '../utils/AppError'
import { fileStorage } from './storage.service'
import { validateFileOnDiskSignature } from '../utils/fileValidator'

export class FileError extends AppError {
  constructor(statusCode: number, message: string) {
    super(statusCode, message)
    this.name = 'FileError'
  }
}

interface DownloadTicket {
  fileId: string
  userId: string
  tokenVersion: number
  expiresAt: number
}

// In-memory single-use download tickets (60s lifetime)
const downloadTickets = new Map<string, DownloadTicket>()
const TICKET_TTL_MS = 60_000

export function createDownloadTicket(
  fileId: string,
  userId: string,
  tokenVersion = 0
): string {
  const ticket = crypto.randomBytes(32).toString('hex')
  downloadTickets.set(ticket, {
    fileId,
    userId,
    tokenVersion,
    expiresAt: Date.now() + TICKET_TTL_MS,
  })
  return ticket
}

export function validateAndConsumeTicket(
  ticket: string,
  fileId: string
): { valid: boolean; userId?: string; tokenVersion?: number } {
  const record = downloadTickets.get(ticket)
  if (!record) return { valid: false }

  // Immediately delete ticket on first use (single-use)
  downloadTickets.delete(ticket)

  if (record.expiresAt < Date.now()) {
    return { valid: false }
  }

  if (record.fileId !== fileId) {
    return { valid: false }
  }

  return { valid: true, userId: record.userId, tokenVersion: record.tokenVersion }
}

// Clean up expired tickets every 60s
setInterval(() => {
  const now = Date.now()
  for (const [key, t] of downloadTickets.entries()) {
    if (t.expiresAt < now) downloadTickets.delete(key)
  }
}, 60_000).unref()

export async function saveFile(
  uploaderId: string,
  file: Express.Multer.File,
  category: FileCategory,
  description?: string,
  mentorshipId?: string,
  conversationId?: string
) {
  // Server-side magic-byte / signature check before persisting anywhere
  if (file.path) {
    const sigCheck = validateFileOnDiskSignature(file.path, file.mimetype, file.originalname)
    if (!sigCheck.valid) {
      throw new FileError(400, sigCheck.reason || 'File signature validation failed')
    }
  }

  // Pilot safety: disallow unverified campus-wide public uploads in production
  // until an external anti-malware scanner (e.g., ClamAV) is verified.
  const isScopedShare = Boolean(mentorshipId || conversationId)
  const malwareScannerVerified = process.env['MALWARE_SCANNER_VERIFIED'] === 'true'
  const allowUnscannedPublic = process.env['ALLOW_UNSCANNED_PUBLIC_UPLOADS'] === 'true'
  if (
    process.env['NODE_ENV'] === 'production' &&
    !isScopedShare &&
    !malwareScannerVerified &&
    !allowUnscannedPublic
  ) {
    throw new FileError(
      403,
      'Public library uploads are disabled in production until malware scanning is verified. Share files directly inside mentorships or conversations.'
    )
  }

  // If attached to a mentorship, verify uploader is mentor or mentee
  if (mentorshipId) {
    if (!Types.ObjectId.isValid(mentorshipId)) {
      throw new FileError(400, 'Invalid mentorship ID')
    }
    const mentorship = await Mentorship.findById(mentorshipId).lean()
    if (!mentorship) {
      throw new FileError(404, 'Mentorship not found')
    }
    const isMember =
      mentorship.mentorId.toString() === uploaderId ||
      mentorship.menteeId.toString() === uploaderId
    if (!isMember) {
      throw new FileError(403, 'You are not a member of this mentorship')
    }
  }

  // If attached to a conversation, verify uploader is a participant
  if (conversationId) {
    if (!Types.ObjectId.isValid(conversationId)) {
      throw new FileError(400, 'Invalid conversation ID')
    }
    const conversation = await Conversation.findById(conversationId).lean()
    if (!conversation) {
      throw new FileError(404, 'Conversation not found')
    }
    const isParticipant = conversation.participants.some(
      (p) => p.toString() === uploaderId
    )
    if (!isParticipant) {
      throw new FileError(403, 'You are not a participant in this conversation')
    }
  }

  const stored = await fileStorage.save(file, uploaderId)

  try {
    return await SharedFile.create({
      uploaderId: new Types.ObjectId(uploaderId),
      mentorshipId: mentorshipId ? new Types.ObjectId(mentorshipId) : undefined,
      conversationId: conversationId ? new Types.ObjectId(conversationId) : undefined,
      originalName: file.originalname,
      storedName: stored.storedName,
      mimeType: file.mimetype,
      size: stored.size,
      category,
      description,
      scanStatus: malwareScannerVerified ? 'CLEAN' : 'PENDING_SCAN',
      scanDetails: malwareScannerVerified
        ? 'Verified by configured malware scanner'
        : 'Signature-checked only (no AV daemon verified)',
    })
  } catch (err) {
    // Roll back persisted blob if DB write fails to avoid orphaned storage objects
    await fileStorage.delete(stored.storedName).catch(() => { })
    throw err
  }
}

export async function listFiles(userId: string, mentorshipId?: string) {
  const filter: Record<string, unknown> = {}
  if (mentorshipId) {
    if (!Types.ObjectId.isValid(mentorshipId)) {
      throw new FileError(400, 'Invalid mentorship ID')
    }
    const mentorship = await Mentorship.findById(mentorshipId).lean()
    if (!mentorship) {
      throw new FileError(404, 'Mentorship not found')
    }
    const isMember =
      mentorship.mentorId.toString() === userId ||
      mentorship.menteeId.toString() === userId
    if (!isMember) {
      throw new FileError(403, 'You are not a member of this mentorship')
    }
    filter['mentorshipId'] = new Types.ObjectId(mentorshipId)
  } else {
    // When no mentorshipId is specified, only list public campus files (exclude private mentorship/chat files)
    filter['mentorshipId'] = { $in: [null, undefined] }
    filter['conversationId'] = { $in: [null, undefined] }
  }

  return SharedFile.find(filter)
    .populate('uploaderId', 'name role')
    .sort({ createdAt: -1 })
    .lean()
}

export async function getFileRecord(id: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new FileError(400, 'Invalid file ID')
  }
  const file = await SharedFile.findById(id).lean()
  if (!file) throw new FileError(404, 'File not found')
  return file
}

export function assertFileDownloadAllowed(file: { scanStatus?: string }): void {
  if (file.scanStatus === 'QUARANTINED') {
    throw new FileError(403, 'File has been quarantined pending security review')
  }
  if (file.scanStatus !== 'CLEAN') {
    throw new FileError(
      403,
      'File cannot be downloaded until security scanning verifies it as clean'
    )
  }
}

export async function verifyFileAccess(
  file: {
    uploaderId: Types.ObjectId
    mentorshipId?: Types.ObjectId
    conversationId?: Types.ObjectId
  },
  userId: string,
  userRole?: string
): Promise<boolean> {
  // Admin and uploader always have access
  if (userRole === 'ADMIN' || file.uploaderId.toString() === userId) return true

  // If attached to a private mentorship, ONLY members (mentor or mentee) have access
  if (file.mentorshipId) {
    const mentorship = await Mentorship.findById(file.mentorshipId).lean()
    if (
      mentorship &&
      (mentorship.mentorId.toString() === userId ||
        mentorship.menteeId.toString() === userId)
    ) {
      return true
    }
    return false
  }

  // If attached to a private conversation, ONLY conversation participants have access
  if (file.conversationId) {
    const conversation = await Conversation.findById(file.conversationId).lean()
    if (
      conversation &&
      conversation.participants.some((p) => p.toString() === userId)
    ) {
      return true
    }
    return false
  }

  // General campus library file (not attached to any private mentorship or conversation)
  return true
}

export async function incrementDownload(id: string) {
  await SharedFile.findByIdAndUpdate(id, { $inc: { downloadCount: 1 } })
}

export async function deleteFile(id: string, userId: string, userRole?: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new FileError(400, 'Invalid file ID')
  }
  const file = await SharedFile.findById(id)
  if (!file) throw new FileError(404, 'File not found')
  if (file.uploaderId.toString() !== userId && userRole !== 'ADMIN') throw new FileError(403, 'Forbidden')
  // Delegate storage deletion to fileStorage abstraction
  await fileStorage.delete(file.storedName)
  await file.deleteOne()
}
