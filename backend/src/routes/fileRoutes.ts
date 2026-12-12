import { Router } from 'express'
import { verifyToken, optionalVerifyToken } from '../middleware/verifyToken'
import { upload } from '../config/upload'
import {
  uploadFile,
  getFiles,
  createFileTicket,
  downloadFile,
  removeFile,
} from '../controllers/file.controller'

const router = Router()

// Upload file (requires authenticated user)
router.post('/upload', verifyToken, upload.single('file'), uploadFile)

// List accessible files
router.get('/', verifyToken, getFiles)

// Generate 60-second single-use download ticket (prevents JWT leakage in URLs)
router.post('/:id/ticket', verifyToken, createFileTicket)

// Download file (supports single-use ticket or Bearer Authorization header)
router.get('/download/:id', optionalVerifyToken, downloadFile)

// Delete file
router.delete('/:id', verifyToken, removeFile)

export default router
