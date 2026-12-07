import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import { AppError } from '../utils/AppError'
import { AuthServiceError } from '../services/auth.service'
import { env } from '../config/env'
import { JwtPayload } from '../types/auth.types'

describe('MentorLink Improvements — Unit & Logic Tests', () => {
  describe('AppError Hierarchy', () => {
    it('should create an AppError with correct statusCode, message, and operational flag', () => {
      const err = new AppError(404, 'Resource not found')
      assert.equal(err.statusCode, 404)
      assert.equal(err.message, 'Resource not found')
      assert.equal(err.isOperational, true)
      assert.ok(err instanceof Error)
      assert.ok(err instanceof AppError)
    })

    it('AuthServiceError should inherit from AppError', () => {
      const authErr = new AuthServiceError(401, 'Unauthorized request')
      assert.equal(authErr.statusCode, 401)
      assert.equal(authErr.message, 'Unauthorized request')
      assert.equal(authErr.name, 'AuthServiceError')
      assert.ok(authErr instanceof AppError)
      assert.ok(authErr instanceof Error)
    })
  })

  describe('Session Invalidation & Token Versioning', () => {
    it('should detect when JWT tokenVersion is superseded by a newer DB tokenVersion', () => {
      const oldPayload: JwtPayload = {
        userId: '60d5ec49f1b2c8b1f8e4e1a1',
        role: 'SENIOR',
        tokenVersion: 1,
      }
      const token = jwt.sign(oldPayload, env.JWT_SECRET, { expiresIn: '1h' })
      const decoded = jwt.verify(token, env.JWT_SECRET) as JwtPayload

      // Simulate user's tokenVersion being incremented after password reset
      const currentDbTokenVersion = 2

      const isTokenRevoked = (decoded.tokenVersion ?? 0) < currentDbTokenVersion
      assert.equal(isTokenRevoked, true)
    })

    it('should accept valid JWT when tokenVersion matches DB tokenVersion', () => {
      const currentPayload: JwtPayload = {
        userId: '60d5ec49f1b2c8b1f8e4e1a1',
        role: 'SENIOR',
        tokenVersion: 2,
      }
      const token = jwt.sign(currentPayload, env.JWT_SECRET, { expiresIn: '1h' })
      const decoded = jwt.verify(token, env.JWT_SECRET) as JwtPayload

      const currentDbTokenVersion = 2
      const isTokenRevoked = (decoded.tokenVersion ?? 0) < currentDbTokenVersion
      assert.equal(isTokenRevoked, false)
    })
  })

  describe('Unread Count Aggregation Mapping', () => {
    it('should correctly format aggregation group results into a counts dictionary', () => {
      const mockAggResults = [
        { _id: 'conv_1', count: 3 },
        { _id: 'conv_2', count: 7 },
        { _id: 'conv_3', count: 0 },
      ]

      const counts: Record<string, number | undefined> = {}
      for (const row of mockAggResults) {
        if (row.count > 0) {
          counts[row._id] = row.count
        }
      }

      assert.deepEqual(counts, {
        conv_1: 3,
        conv_2: 7,
      })
      assert.equal('conv_3' in counts, false)
    })
  })

  describe('Secure Download Tickets', () => {
    it('should generate a 64-char hex ticket and consume it once', async () => {
      const { createDownloadTicket, validateAndConsumeTicket } = await import('../services/file.service')
      const fileId = '60d5ec49f1b2c8b1f8e4e1a1'
      const userId = '60d5ec49f1b2c8b1f8e4e1a2'

      const ticket = createDownloadTicket(fileId, userId)
      assert.equal(typeof ticket, 'string')
      assert.equal(ticket.length, 64)

      // First validation: should succeed
      const firstCheck = validateAndConsumeTicket(ticket, fileId)
      assert.equal(firstCheck.valid, true)
      assert.equal(firstCheck.userId, userId)

      // Second validation: should fail (single-use)
      const secondCheck = validateAndConsumeTicket(ticket, fileId)
      assert.equal(secondCheck.valid, false)
    })

    it('should reject tickets for a different fileId', async () => {
      const { createDownloadTicket, validateAndConsumeTicket } = await import('../services/file.service')
      const fileId = '60d5ec49f1b2c8b1f8e4e1a1'
      const wrongFileId = '60d5ec49f1b2c8b1f8e4e1a9'
      const userId = '60d5ec49f1b2c8b1f8e4e1a2'

      const ticket = createDownloadTicket(fileId, userId)
      const check = validateAndConsumeTicket(ticket, wrongFileId)
      assert.equal(check.valid, false)
    })
  })

  describe('Request ID Correlation Middleware', () => {
    it('should generate an X-Request-Id if not provided', async () => {
      const { requestIdMiddleware } = await import('../middleware/requestId')
      const mockReq = {
        header: (_name: string) => undefined,
      } as unknown as import('express').Request
      const headersSent: Record<string, string> = {}
      const mockRes = {
        setHeader: (name: string, val: string) => {
          headersSent[name] = val
        },
      } as unknown as import('express').Response
      let nextCalled = false

      requestIdMiddleware(mockReq, mockRes, () => {
        nextCalled = true
      })

      assert.ok(mockReq.id)
      assert.equal(headersSent['X-Request-Id'], mockReq.id)
      assert.equal(nextCalled, true)
    })

    it('should preserve incoming x-request-id header', async () => {
      const { requestIdMiddleware } = await import('../middleware/requestId')
      const customId = 'client-trace-12345'
      const mockReq = {
        header: (_name: string) => customId,
      } as unknown as import('express').Request
      const headersSent: Record<string, string> = {}
      const mockRes = {
        setHeader: (name: string, val: string) => {
          headersSent[name] = val
        },
      } as unknown as import('express').Response

      requestIdMiddleware(mockReq, mockRes, () => {})

      assert.equal(mockReq.id, customId)
      assert.equal(headersSent['X-Request-Id'], customId)
    })
  })

  describe('Transactional Email Service & Templates', () => {
    it('should generate valid password reset HTML with security expiration', async () => {
      const { getPasswordResetHtml, EmailService } = await import('../services/email.service')
      const resetUrl = 'https://mentorlink.edu/reset-password?token=abcdef123'
      const html = getPasswordResetHtml('Alex Rivera', resetUrl)

      assert.ok(html.includes('Reset Your Password'))
      assert.ok(html.includes(resetUrl))
      assert.ok(html.includes('15 minutes'))

      const sentEmails: unknown[] = []
      const mockAdapter = {
        name: 'Mock',
        send: async (payload: unknown) => {
          sentEmails.push(payload)
          return { success: true, messageId: 'test-123' }
        },
      }
      const service = new EmailService(mockAdapter)
      const sent = await service.sendPasswordResetEmail('alex@campus.edu', 'Alex', resetUrl)
      assert.equal(sent, true)
      assert.equal(sentEmails.length, 1)
    })

    it('should format booking confirmation and cancellation emails', async () => {
      const { getBookingConfirmationHtml, getBookingCancellationHtml } = await import('../services/email.service')
      const now = new Date('2026-09-20T14:00:00Z')

      const confirmHtml = getBookingConfirmationHtml('Jane Doe', 'Dr. Smith', 'Senior Mentor', now)
      assert.ok(confirmHtml.includes('Session Confirmed!'))
      assert.ok(confirmHtml.includes('Dr. Smith'))

      const cancelHtml = getBookingCancellationHtml('Jane Doe', 'Dr. Smith', now, 'Schedule conflict')
      assert.ok(cancelHtml.includes('Session Cancelled'))
      assert.ok(cancelHtml.includes('Schedule conflict'))
    })
  })

  describe('File Storage Abstraction', () => {
    it('should resolve storage paths and support provider abstraction', async () => {
      const { FileStorageService, LocalStorageProvider } = await import('../services/storage.service')
      const localProvider = new LocalStorageProvider()
      const service = new FileStorageService(localProvider)

      assert.equal(service.getProviderName(), 'local')
      const resolvedPath = service.getFilePath('resume-12345.pdf')
      assert.ok(resolvedPath.includes('resume-12345.pdf'))
    })
  })

  describe('SchedulingError Hierarchy', () => {
    it('should inherit from AppError and retain status code', async () => {
      const { SchedulingError } = await import('../services/scheduling.service')
      const { AppError } = await import('../utils/AppError')

      const err = new SchedulingError(409, 'Slot is already booked')
      assert.ok(err instanceof AppError)
      assert.ok(err instanceof Error)
      assert.equal(err.statusCode, 409)
      assert.equal(err.isOperational, true)
      assert.equal(err.message, 'Slot is already booked')
    })
  })

  describe('File Access Policy (IDOR Protection)', () => {
    it('should grant access to admin regardless of ownership', async () => {
      const { verifyFileAccess } = await import('../services/file.service')
      const { Types } = await import('mongoose')

      const mockFile = {
        uploaderId: new Types.ObjectId('60d5ec49f1b2c8b1f8e4e1a1'),
      }

      const hasAccess = await verifyFileAccess(mockFile, '60d5ec49f1b2c8b1f8e4e1a9', 'ADMIN')
      assert.equal(hasAccess, true)
    })

    it('should grant access to file uploader', async () => {
      const { verifyFileAccess } = await import('../services/file.service')
      const { Types } = await import('mongoose')

      const uploaderId = '60d5ec49f1b2c8b1f8e4e1a1'
      const mockFile = {
        uploaderId: new Types.ObjectId(uploaderId),
      }

      const hasAccess = await verifyFileAccess(mockFile, uploaderId, 'JUNIOR')
      assert.equal(hasAccess, true)
    })

    it('should allow public campus files for authenticated users', async () => {
      const { verifyFileAccess } = await import('../services/file.service')
      const { Types } = await import('mongoose')

      const mockFile = {
        uploaderId: new Types.ObjectId('60d5ec49f1b2c8b1f8e4e1a1'),
        mentorshipId: undefined,
        conversationId: undefined,
      }

      const hasAccess = await verifyFileAccess(mockFile, '60d5ec49f1b2c8b1f8e4e1a5', 'JUNIOR')
      assert.equal(hasAccess, true)
    })
  })

  describe('OpenAPI 3.0 Documentation Schema', () => {
    it('should contain all required production endpoints in OpenAPI spec', async () => {
      const { openApiSpec } = await import('../docs/openapi')

      assert.equal(openApiSpec.openapi, '3.0.3')
      assert.ok(openApiSpec.paths['/api/health'])
      assert.ok(openApiSpec.paths['/api/auth/register'])
      assert.ok(openApiSpec.paths['/api/auth/login'])
      assert.ok(openApiSpec.paths['/api/auth/logout'])
      assert.ok(openApiSpec.paths['/api/auth/forgot-password'])
      assert.ok(openApiSpec.paths['/api/auth/reset-password'])
      assert.ok(openApiSpec.paths['/api/mentors'])
      assert.ok(openApiSpec.paths['/api/chat/unread'])
      assert.ok(openApiSpec.paths['/api/files/{id}/ticket'])
      assert.ok(openApiSpec.paths['/api/admin/users'])
      assert.ok(openApiSpec.paths['/api/admin/audit-logs'])
    })
  })

  describe('Mentor Matching Cache Eviction', () => {
    it('should evict cache cleanly without error', async () => {
      const { evictMatchingCache } = await import('../services/matching.service')
      assert.doesNotThrow(() => {
        evictMatchingCache('60d5ec49f1b2c8b1f8e4e1a1')
        evictMatchingCache()
      })
    })
  })
})


