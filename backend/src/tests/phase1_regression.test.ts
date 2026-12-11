import { describe, it, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { Types } from 'mongoose'
import type { Request, Response, NextFunction } from 'express'

import app from '../app'
import { env, loadEnv } from '../config/env'
import { isOriginAllowed } from '../config/cors'
import User from '../models/User'
import Profile from '../models/Profile'
import Availability from '../models/Availability'
import Booking from '../models/Booking'
import {
  verifyToken,
  validateUserStatus,
  clearUserCache,
} from '../middleware/verifyToken'
import {
  forgotPasswordUser,
  resetPasswordUser,
  getMeUser,
} from '../services/auth.service'
import {
  createAvailability,
  updateAvailability,
  createBooking,
  updateBookingStatus,
} from '../services/scheduling.service'
import { updateMyProfile } from '../services/profile.service'
import {
  getPasswordResetHtml,
  getBookingConfirmationHtml,
  getBookingCancellationHtml,
  emailService,
} from '../services/email.service'
import { isValidSafeHttpUrl, normalizeSafeHttpUrl } from '../utils/urlValidator'
import { createDownloadTicket } from '../services/file.service'
import { downloadFile } from '../controllers/file.controller'
import SharedFile from '../models/SharedFile'
import { runUserBackfillMigration } from '../scripts/migrations/001_backfill_user_status_and_token_version'
import { runBookingIndexMigration } from '../scripts/migrations/002_booking_partial_unique_index'
import type { JwtPayload } from '../types/auth.types'

function mockResponse() {
  const headers: Record<string, string> = {}
  const res: Partial<Response> & { statusCode: number; jsonData: unknown; headers: Record<string, string> } = {
    statusCode: 200,
    jsonData: null,
    headers,
    setHeader(name: string, val: string | number | readonly string[]) {
      headers[name.toLowerCase()] = String(val)
      return this as Response
    },
    status(code: number) {
      this.statusCode = code
      return this as Response
    },
    json(data: unknown) {
      this.jsonData = data
      return this as Response
    },
  }
  return res
}

describe('Phase 1 Regression Suite — F-001, F-002, F-005, F-015, F-016', () => {
  beforeEach(() => {
    clearUserCache()
  })

  afterEach(() => {
    mock.restoreAll()
    clearUserCache()
  })

  // ─── F-001: Auth & Legacy Account Status ─────────────────────────────────
  describe('F-001: Account Status & .lean() Legacy User Handling', () => {
    it('allows legacy user document missing isActive and tokenVersion in DB', async () => {
      const userId = new Types.ObjectId().toString()
      mock.method(User, 'findById', () => ({
        select: () => ({
          lean: async () => ({ _id: userId, role: 'JUNIOR' }), // omits isActive & tokenVersion
        }),
      }))

      const result = await validateUserStatus(userId, 0)
      assert.equal(result.valid, true)
      assert.equal(result.role, 'JUNIOR')
    })

    it('rejects explicitly suspended user (isActive: false) with 403', async () => {
      const userId = new Types.ObjectId().toString()
      mock.method(User, 'findById', () => ({
        select: () => ({
          lean: async () => ({ _id: userId, role: 'SENIOR', isActive: false, tokenVersion: 0 }),
        }),
      }))

      const result = await validateUserStatus(userId, 0)
      assert.equal(result.valid, false)
      assert.equal(result.statusCode, 403)
      assert.equal(result.error, 'Your account has been suspended. Please contact support.')
    })

    it('rejects nonexistent user with 401 and malformed ObjectId with 401 (never 500)', async () => {
      const validMissingId = new Types.ObjectId().toString()
      mock.method(User, 'findById', () => ({
        select: () => ({
          lean: async () => null,
        }),
      }))

      const missingRes = await validateUserStatus(validMissingId, 0)
      assert.equal(missingRes.valid, false)
      assert.equal(missingRes.statusCode, 401)

      const invalidIdRes = await validateUserStatus('not-a-valid-objectid', 0)
      assert.equal(invalidIdRes.valid, false)
      assert.equal(invalidIdRes.statusCode, 401)
    })

    it('rejects any tokenVersion mismatch (!==) and preserves req.tokenRole in verifyToken', async () => {
      const userId = new Types.ObjectId().toString()
      mock.method(User, 'findById', () => ({
        select: () => ({
          lean: async () => ({ _id: userId, role: 'ALUMNI', isActive: true, tokenVersion: 2 }),
        }),
      }))

      // Stale tokenVersion (1 !== 2)
      const staleToken = jwt.sign(
        { userId, role: 'JUNIOR', tokenVersion: 1 } satisfies JwtPayload,
        env.JWT_SECRET,
        { expiresIn: '1h' }
      )
      const staleReq = { headers: { authorization: `Bearer ${staleToken}` } } as Request
      const staleRes = mockResponse()
      let nextCalled = false
      await verifyToken(staleReq, staleRes as unknown as Response, () => { nextCalled = true })
      assert.equal(nextCalled, false)
      assert.equal(staleRes.statusCode, 401)

      // Matching tokenVersion (2 === 2) preserves tokenRole='JUNIOR' while syncing req.user.role='ALUMNI'
      const validToken = jwt.sign(
        { userId, role: 'JUNIOR', tokenVersion: 2 } satisfies JwtPayload,
        env.JWT_SECRET,
        { expiresIn: '1h' }
      )
      const validReq = { headers: { authorization: `Bearer ${validToken}` } } as Request
      const validRes = mockResponse()
      let validNext = false
      await verifyToken(validReq, validRes as unknown as Response, () => { validNext = true })
      assert.equal(validNext, true)
      assert.equal(validReq.tokenRole, 'JUNIOR')
      assert.equal(validReq.user?.role, 'ALUMNI')
    })

    it('Migration 001 supports dry-run and backfills only missing fields without overwriting tokenVersion', async () => {
      const filtersSeen: unknown[] = []
      const updatesSeen: unknown[] = []

      mock.method(User.collection, 'countDocuments', async (filter: unknown) => {
        filtersSeen.push(filter)
        return 3
      })
      const updateManyMock = mock.method(
        User.collection,
        'updateMany',
        async (filter: unknown, update: unknown) => {
          updatesSeen.push({ filter, update })
          return { modifiedCount: 3 }
        }
      )

      const dry = await runUserBackfillMigration({ apply: false })
      assert.equal(dry.mode, 'dry-run')
      assert.equal(dry.missingIsActiveCount, 3)
      assert.equal(dry.missingTokenVersionCount, 3)
      assert.equal(updateManyMock.mock.callCount(), 0)

      const applied = await runUserBackfillMigration({ apply: true })
      assert.equal(applied.mode, 'apply')
      assert.equal(applied.modifiedIsActiveCount, 3)
      assert.equal(applied.modifiedTokenVersionCount, 3)
      assert.equal(updateManyMock.mock.callCount(), 2)
      assert.deepEqual(updatesSeen[0], {
        filter: { $or: [{ isActive: { $exists: false } }, { isActive: null }] },
        update: { $set: { isActive: true } },
      })
      assert.deepEqual(updatesSeen[1], {
        filter: { $or: [{ tokenVersion: { $exists: false } }, { tokenVersion: null }] },
        update: { $set: { tokenVersion: 0 } },
      })
    })
  })

  // ─── F-005: Auth Lifecycle & Password Reset Non-Enumeration ──────────────
  describe('F-005: Auth Lifecycle & Password Reset Security', () => {
    it('returns identical generic response for nonexistent and suspended users on forgot-password', async () => {
      const sendSpy = mock.method(emailService, 'sendPasswordResetEmail', async () => true)

      mock.method(User, 'findOne', async () => null)
      const missingRes = await forgotPasswordUser({ email: 'nobody@college.edu' })

      let saveCalled = false
      mock.method(User, 'findOne', async () => ({
        email: 'suspended@college.edu',
        name: 'Suspended User',
        isActive: false,
        save: async () => { saveCalled = true },
      }))
      const suspendedRes = await forgotPasswordUser({ email: 'suspended@college.edu' })

      assert.deepEqual(suspendedRes, missingRes)
      assert.equal(saveCalled, false)
      assert.equal(sendSpy.mock.callCount(), 0)
    })

    it('blocks password reset for suspended users with 403 and atomically consumes token', async () => {
      const suspendedDoc = {
        _id: new Types.ObjectId(),
        isActive: false,
        tokenVersion: 0,
      }
      const findOneAndUpdateMock = mock.method(User, 'findOneAndUpdate', () => ({
        select: async () => suspendedDoc,
      }))

      await assert.rejects(
        () => resetPasswordUser({ token: 'raw-token', password: 'NewPassword123!' }),
        (err: unknown) =>
          err instanceof Error &&
          (err as { statusCode?: number }).statusCode === 403 &&
          err.message.includes('suspended')
      )
      assert.equal(findOneAndUpdateMock.mock.callCount(), 1)
    })

    it('getMeUser issues refreshed JWT when tokenRole differs from live DB role', async () => {
      const userId = new Types.ObjectId()
      mock.method(User, 'findById', () => ({
        select: async () => ({
          _id: userId,
          name: 'Alex',
          email: 'alex@college.edu',
          role: 'SENIOR',
          isActive: true,
          tokenVersion: 4,
          createdAt: new Date(),
        }),
      }))

      const me = await getMeUser(userId.toString(), 'JUNIOR')
      assert.equal(me.role, 'SENIOR')
      assert.ok(me.token)
      const decoded = jwt.verify(me.token!, env.JWT_SECRET) as JwtPayload
      assert.equal(decoded.role, 'SENIOR')
      assert.equal(decoded.tokenVersion, 4)
    })
  })

  // ─── F-002: Booking & Scheduling Integrity ───────────────────────────────
  describe('F-002: Booking Partial Unique Index & Scheduling Integrity', () => {
    it('Booking schema defines partial unique index excluding CANCELLED bookings', () => {
      const indexes = Booking.schema.indexes()
      const availabilityIdx = indexes.find(([fields]) => fields['availabilityId'] === 1)
      assert.ok(availabilityIdx, 'Expected availabilityId index on Booking schema')
      const options = availabilityIdx[1] as {
        unique?: boolean
        partialFilterExpression?: { status?: { $in?: string[] } }
      }
      assert.equal(options.unique, true)
      assert.deepEqual(options.partialFilterExpression, {
        status: { $in: ['PENDING', 'CONFIRMED', 'COMPLETED', 'NO_SHOW'] },
      })
    })

    it('rejects invalid dates and update overlaps with 400/409 SchedulingError', async () => {
      const mentorId = new Types.ObjectId().toString()
      await assert.rejects(
        () => createAvailability(mentorId, new Date('invalid'), new Date()),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 400
      )

      const slotId = new Types.ObjectId()
      mock.method(Availability, 'findById', async () => ({
        _id: slotId,
        mentorId: new Types.ObjectId(mentorId),
        isBooked: false,
      }))
      mock.method(Availability, 'findOne', async () => ({ _id: new Types.ObjectId() }))

      const start = new Date(Date.now() + 3600_000)
      const end = new Date(Date.now() + 7200_000)
      await assert.rejects(
        () => updateAvailability(slotId.toString(), mentorId, start, end),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 409
      )
    })

    it('rolls back Availability.isBooked if Booking.create fails with E11000', async () => {
      const mentorId = new Types.ObjectId()
      const menteeId = new Types.ObjectId().toString()
      const slotId = new Types.ObjectId()
      const futureStart = new Date(Date.now() + 86_400_000)
      const futureEnd = new Date(Date.now() + 90_000_000)

      mock.method(Availability, 'findById', async () => ({
        _id: slotId,
        mentorId,
        startTime: futureStart,
        endTime: futureEnd,
        isBooked: false,
      }))
      mock.method(User, 'findById', () => ({
        select: () => ({
          lean: async () => ({ _id: mentorId, isActive: true }),
        }),
      }))
      mock.method(Availability, 'findOneAndUpdate', async () => ({
        _id: slotId,
        isBooked: true,
      }))
      const rollbackMock = mock.method(Availability, 'updateOne', async () => ({ modifiedCount: 1 }))
      mock.method(Booking, 'create', async () => {
        const dupErr = new Error('E11000 duplicate key') as Error & { code: number }
        dupErr.code = 11000
        throw dupErr
      })

      await assert.rejects(
        () => createBooking(menteeId, slotId.toString()),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 409
      )
      assert.equal(rollbackMock.mock.callCount(), 1)
    })

    it('prevents booking a suspended mentor slot (403) and handles cancellation + rebooking', async () => {
      const mentorId = new Types.ObjectId()
      const menteeId = new Types.ObjectId().toString()
      const slotId = new Types.ObjectId()
      const futureStart = new Date(Date.now() + 86_400_000)
      const futureEnd = new Date(Date.now() + 90_000_000)

      mock.method(Availability, 'findById', async () => ({
        _id: slotId,
        mentorId,
        startTime: futureStart,
        endTime: futureEnd,
        isBooked: false,
      }))
      mock.method(User, 'findById', () => ({
        select: () => ({
          lean: async () => ({ _id: mentorId, isActive: false }),
        }),
      }))

      await assert.rejects(
        () => createBooking(menteeId, slotId.toString()),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 403
      )

      // Now test atomic cancellation freeing slot
      const bookingId = new Types.ObjectId()
      let findBookingCall = 0
      mock.method(Booking, 'findById', () => {
        findBookingCall += 1
        if (findBookingCall === 1) {
          return Promise.resolve({
            _id: bookingId,
            mentorId,
            menteeId: new Types.ObjectId(menteeId),
            availabilityId: slotId,
            status: 'CONFIRMED',
          }) as never
        }
        return {
          populate: () => ({
            populate: () => ({
              lean: async () => null,
            }),
          }),
        } as never
      })
      mock.method(Booking, 'findOneAndUpdate', async () => ({
        _id: bookingId,
        status: 'CANCELLED',
      }))
      const freeSlotMock = mock.method(Availability, 'updateOne', async () => ({ modifiedCount: 1 }))

      const cancelled = await updateBookingStatus(bookingId.toString(), menteeId, 'JUNIOR', 'CANCELLED', 'Conflict')
      assert.equal(cancelled.status, 'CANCELLED')
      assert.equal(freeSlotMock.mock.callCount(), 1)
    })

    it('Migration 002 safely detects legacy index and orphaned slots in dry-run', async () => {
      mock.method(Booking.collection, 'indexes', async () => [
        { name: 'availabilityId_1', key: { availabilityId: 1 }, unique: true },
      ])
      mock.method(Booking, 'aggregate', async () => [])
      mock.method(Booking, 'distinct', async () => [])
      mock.method(Availability, 'countDocuments', async () => 2)
      const dropSpy = mock.method(Booking.collection, 'dropIndex', async () => ({}))

      const dry = await runBookingIndexMigration({ apply: false })
      assert.equal(dry.mode, 'dry-run')
      assert.equal(dry.hasLegacyUnconditionalIndex, true)
      assert.equal(dry.hasPartialUniqueIndex, false)
      assert.equal(dry.orphanedBookedSlotsCount, 2)
      assert.equal(dropSpy.mock.callCount(), 0)
    })
  })

  // ─── F-015: Security Hardening (URLs, Emails, Profile Types, Files) ──────
  describe('F-015: Security Hardening', () => {
    it('validates safe HTTP/HTTPS URLs and rejects javascript:, data:, file:, credentialed URIs', () => {
      assert.equal(isValidSafeHttpUrl('https://github.com/octocat'), true)
      assert.equal(isValidSafeHttpUrl('http://linkedin.com/in/user'), true)
      assert.equal(isValidSafeHttpUrl(''), true)
      assert.equal(isValidSafeHttpUrl('javascript:alert(1)'), false)
      assert.equal(isValidSafeHttpUrl('DATA:text/html,<script>alert(1)</script>'), false)
      assert.equal(isValidSafeHttpUrl('file:///etc/passwd'), false)
      assert.equal(isValidSafeHttpUrl('https://user:pass@evil.com'), false)
      assert.equal(isValidSafeHttpUrl('https://evil.com\\path'), false)
      assert.throws(() => normalizeSafeHttpUrl('javascript:alert(1)', 'linkedIn'))
    })

    it('rejects unsafe URLs and malformed field types in updateMyProfile with 400', async () => {
      const userId = new Types.ObjectId().toString()
      mock.method(User, 'findById', async () => ({ _id: userId, name: 'Test', email: 't@e.com', role: 'JUNIOR' }))
      mock.method(Profile, 'findOneAndUpdate', async () => null)

      await assert.rejects(
        () => updateMyProfile(userId, { linkedIn: 'javascript:alert(1)' }),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 400
      )

      await assert.rejects(
        () => updateMyProfile(userId, { skills: 'React' as unknown as string[] }),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 400
      )
    })

    it('escapes HTML payloads in email templates and sanitizes unsafe reset URLs', () => {
      const resetHtml = getPasswordResetHtml('<script>alert(1)</script>', 'javascript:alert(1)')
      assert.equal(resetHtml.includes('<script>alert(1)</script>'), false)
      assert.ok(resetHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
      assert.equal(resetHtml.includes('href="javascript:'), false)

      const confirmHtml = getBookingConfirmationHtml('<b>Bob</b>', 'Alice & Co', 'SENIOR', new Date())
      assert.equal(confirmHtml.includes('<b>Bob</b>'), false)
      assert.ok(confirmHtml.includes('&lt;b&gt;Bob&lt;/b&gt;'))
      assert.ok(confirmHtml.includes('Alice &amp; Co'))

      const cancelHtml = getBookingCancellationHtml('Bob', 'Alice', new Date(), '<img src=x onerror=alert(1)>')
      assert.equal(cancelHtml.includes('<img src=x'), false)
      assert.ok(cancelHtml.includes('&lt;img src=x onerror=alert(1)&gt;'))
    })

    it('blocks ticket file download when ticket owner has been suspended since ticket creation', async () => {
      const fileId = new Types.ObjectId().toString()
      const userId = new Types.ObjectId().toString()

      mock.method(SharedFile, 'findById', () => ({
        lean: async () => ({
          _id: fileId,
          uploaderId: new Types.ObjectId(userId),
          storedName: 'safe.pdf',
          originalName: 'safe.pdf',
          scanStatus: 'CLEAN',
        }),
      }))
      mock.method(User, 'findById', () => ({
        select: () => ({
          lean: async () => ({ _id: userId, role: 'JUNIOR', isActive: false, tokenVersion: 0 }),
        }),
      }))

      const ticket = createDownloadTicket(fileId, userId, 3)
      const req = { params: { id: fileId }, query: { ticket } } as unknown as Request
      const res = mockResponse()

      await downloadFile(req, res as unknown as Response, (() => {}) as NextFunction)
      assert.equal(res.statusCode, 403)

      // Also verify an active user with tokenVersion=3 passes status/access checks (stops at missing disk binary -> 404, not 401)
      clearUserCache()
      mock.method(User, 'findById', () => ({
        select: () => ({
          lean: async () => ({ _id: userId, role: 'JUNIOR', isActive: true, tokenVersion: 3 }),
        }),
      }))
      const validTicket = createDownloadTicket(fileId, userId, 3)
      const validReq = { params: { id: fileId }, query: { ticket: validTicket } } as unknown as Request
      const validRes = mockResponse()
      await downloadFile(validReq, validRes as unknown as Response, (() => {}) as NextFunction)
      assert.equal(validRes.statusCode, 404)
    })
  })

  // ─── F-016: Production Configuration, CORS, Rate Limiting & Error Handling ─
  describe('F-016: Production Config & Express App Hardening', () => {
    it('enforces strong JWT_SECRET and explicit CLIENT_ORIGIN in production', () => {
      assert.throws(
        () =>
          loadEnv({
            NODE_ENV: 'production',
            MONGO_URI: 'mongodb+srv://user:pass@cluster.example.net/db',
            JWT_SECRET: 'short_secret',
            CLIENT_ORIGIN: 'https://mentorlink.example.com',
          }),
        /Weak JWT_SECRET/
      )

      assert.throws(
        () =>
          loadEnv({
            NODE_ENV: 'production',
            MONGO_URI: 'mongodb+srv://user:pass@cluster.example.net/db',
            JWT_SECRET: 'replace_with_a_strong_random_secret',
            CLIENT_ORIGIN: 'https://mentorlink.example.com',
          }),
        /Weak JWT_SECRET/
      )

      assert.throws(
        () =>
          loadEnv({
            NODE_ENV: 'production',
            MONGO_URI: 'mongodb+srv://user:pass@cluster.example.net/db',
            JWT_SECRET: 'a_very_strong_random_production_secret_over_32_chars',
            CLIENT_ORIGIN: '*',
          }),
        /Wildcard CLIENT_ORIGIN/
      )

      const validProd = loadEnv({
        NODE_ENV: 'production',
        MONGO_URI: 'mongodb+srv://user:pass@cluster.example.net/db',
        JWT_SECRET: 'a_very_strong_random_production_secret_over_32_chars',
        CLIENT_ORIGIN: 'https://mentorlink.example.com',
      })
      assert.equal(validProd.TRUST_PROXY, 1)
      assert.equal(validProd.ENABLE_API_DOCS, false)
    })

    it('normalizes trailing slashes in CORS origin checks', () => {
      assert.equal(isOriginAllowed('http://localhost:5173/'), true)
      assert.equal(isOriginAllowed('http://localhost:5173'), true)
    })

    it('returns clean 400 for malformed JSON, 200 on /api/health, and CSP-safe Swagger init script', async () => {
      const healthRes = await request(app).get('/api/health')
      assert.equal(healthRes.status, 200)
      assert.equal(healthRes.body.status, 'ok')

      const badJsonRes = await request(app)
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"email":')
      assert.equal(badJsonRes.status, 400)
      assert.equal(badJsonRes.body.message, 'Malformed JSON request body')

      const docsRes = await request(app).get('/api/docs/')
      if (env.ENABLE_API_DOCS) {
        assert.equal(docsRes.status, 200)
        const csp = docsRes.headers['content-security-policy'] ?? ''
        const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src')) ?? ''
        assert.ok(scriptSrc.includes("'self' https://unpkg.com"))
        assert.equal(scriptSrc.includes("'unsafe-inline'"), false)

        const initRes = await request(app).get('/api/docs/swagger-init.js')
        assert.equal(initRes.status, 200)
        assert.ok(initRes.text.includes('SwaggerUIBundle'))
      }
    })
  })
})
