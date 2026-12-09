import { Request, Response, NextFunction } from 'express'
import fs from 'fs'
import {
  saveFile,
  listFiles,
  getFileRecord,
  verifyFileAccess,
  incrementDownload,
  deleteFile,
  createDownloadTicket,
  validateAndConsumeTicket,
  FileError,
} from '../services/file.service'
import { fileStorage, sanitizeContentDispositionFilename } from '../services/storage.service'
import { validateUserStatus } from '../middleware/verifyToken'
import type { FileCategory } from '../models/SharedFile'

function handleErr(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof FileError) {
    res.status(err.statusCode).json({ status: 'error', message: err.message })
    return
  }
  next(err)
}

function cleanupUploadedTempFile(file?: Express.Multer.File): void {
  if (!file?.path) return
  try {
    if (fs.existsSync(file.path)) {
      fs.unlinkSync(file.path)
    }
  } catch {
    // Best-effort cleanup
  }
}

export async function createFileTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const fileId = req.params['id'] as string
    const file = await getFileRecord(fileId)
    if (file.scanStatus === 'QUARANTINED') {
      res.status(403).json({
        status: 'error',
        message: 'File has been quarantined pending security review',
      })
      return
    }
    const userId = req.user!.userId

    const hasAccess = await verifyFileAccess(file, userId, req.user?.role)
    if (!hasAccess) {
      res.status(403).json({ status: 'error', message: 'Forbidden' })
      return
    }

    const ticket = createDownloadTicket(fileId, userId, req.user?.tokenVersion ?? 0)
    res.status(200).json({ status: 'success', data: { ticket } })
  } catch (err) {
    handleErr(err, res, next)
  }
}

export async function uploadFile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.file) {
      res.status(400).json({ status: 'error', message: 'No file uploaded' })
      return
    }
    const { category = 'OTHER', description, mentorshipId, conversationId } = req.body as {
      category?: string
      description?: string
      mentorshipId?: string
      conversationId?: string
    }
    const data = await saveFile(
      req.user!.userId,
      req.file,
      category as FileCategory,
      description,
      mentorshipId,
      conversationId
    )
    res.status(201).json({ status: 'success', data })
  } catch (err) {
    cleanupUploadedTempFile(req.file)
    handleErr(err, res, next)
  }
}

export async function getFiles(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { mentorshipId } = req.query as { mentorshipId?: string }
    const data = await listFiles(req.user!.userId, mentorshipId)
    res.status(200).json({ status: 'success', data })
  } catch (err) {
    handleErr(err, res, next)
  }
}

export async function downloadFile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const fileId = req.params['id'] as string
    const file = await getFileRecord(fileId)
    if (file.scanStatus === 'QUARANTINED') {
      res.status(403).json({
        status: 'error',
        message: 'File has been quarantined pending security review',
      })
      return
    }

    const ticket = req.query['ticket'] as string | undefined
    if (ticket) {
      const ticketResult = validateAndConsumeTicket(ticket, fileId)
      if (!ticketResult.valid || !ticketResult.userId) {
        res.status(401).json({ status: 'error', message: 'Invalid or expired download ticket' })
        return
      }
      // Verify the ticket owner has not been suspended or logged out since ticket issuance
      const userStatus = await validateUserStatus(
        ticketResult.userId,
        ticketResult.tokenVersion ?? 0
      )
      if (!userStatus.valid) {
        res.status(userStatus.statusCode || 403).json({
          status: 'error',
          message: userStatus.error || 'Access denied',
        })
        return
      }
      // Re-verify file access policy for defense-in-depth
      const hasAccess = await verifyFileAccess(file, ticketResult.userId, userStatus.role)
      if (!hasAccess) {
        res.status(403).json({ status: 'error', message: 'Forbidden' })
        return
      }
    } else if (req.user?.userId) {
      const hasAccess = await verifyFileAccess(file, req.user.userId, req.user.role)
      if (!hasAccess) {
        res.status(403).json({ status: 'error', message: 'Forbidden' })
        return
      }
    } else {
      res.status(401).json({ status: 'error', message: 'Authentication or download ticket required' })
      return
    }

    const safeOriginalName = sanitizeContentDispositionFilename(file.originalName)
    res.setHeader('X-Content-Type-Options', 'nosniff')

    if (
      process.env['STORAGE_REDIRECT_SIGNED_URLS'] === 'true' &&
      fileStorage.getProviderName() === 's3'
    ) {
      const signedUrl = await fileStorage.getDownloadUrl(file.storedName, safeOriginalName, 180)
      if (signedUrl) {
        await incrementDownload(String(file._id))
        res.redirect(302, signedUrl)
        return
      }
    }

    const stream = await fileStorage.getDownloadStream(file.storedName)
    if (!stream) {
      res.status(404).json({ status: 'error', message: 'File binary not found on storage' })
      return
    }

    await incrementDownload(String(file._id))
    res.setHeader('Content-Type', file.mimeType || 'application/octet-stream')
    res.setHeader('Content-Disposition', `attachment; filename="${safeOriginalName}"`)
    stream.on('error', (streamErr) => {
      if (!res.headersSent) {
        next(streamErr)
      } else {
        res.destroy(streamErr)
      }
    })
    stream.pipe(res)
  } catch (err) {
    handleErr(err, res, next)
  }
}

export async function removeFile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await deleteFile(req.params['id'] as string, req.user!.userId, req.user?.role)
    res.status(200).json({ status: 'success', message: 'File deleted' })
  } catch (err) {
    handleErr(err, res, next)
  }
}
