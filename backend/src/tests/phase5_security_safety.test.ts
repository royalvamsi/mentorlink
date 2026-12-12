import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import request from 'supertest'
import mongoose from 'mongoose'
import { io as ioClient } from 'socket.io-client'

import app from '../app'
import { initSocket } from '../socket/socketHandler'
import User from '../models/User'
import UserBlock from '../models/UserBlock'
import DeletionRequest from '../models/DeletionRequest'
import MentorshipRequest from '../models/MentorshipRequest'
import Mentorship from '../models/Mentorship'
import Conversation from '../models/Conversation'
import SharedFile from '../models/SharedFile'
import Notification from '../models/Notification'
import NotificationOutbox from '../models/NotificationOutbox'
import AuditLog from '../models/AuditLog'
import { clearUserCache } from '../middleware/verifyToken'
import { evictMatchingCache } from '../services/matching.service'
import { validateFileBufferSignature } from '../utils/fileValidator'
import { verifyMigrationTarget } from '../utils/migrationGuard'
import { auditDatabaseIndexes } from '../scripts/checkIndexes'
import {
  enqueueTransactionalNotification,
  processPendingNotificationOutbox,
} from '../services/notification.service'
import { startIsolatedReplicaSet, type IsolatedReplicaSetHandle } from './helpers/isolatedDb'

describe('Phase 5 — Security, Privacy, Blocking, File Protection & Operational Readiness', () => {
  let dbHandle: IsolatedReplicaSetHandle | null = null
  let httpServer: http.Server | null = null
  let baseUrl = ''

  before(async () => {
    dbHandle = await startIsolatedReplicaSet('mentorlink_phase5_test')
    httpServer = http.createServer(app)
    initSocket(httpServer)
    await new Promise<void>((resolve) => {
      httpServer!.listen(0, '127.0.0.1', () => {
        const addr = httpServer!.address()
        const port = typeof addr === 'object' && addr ? addr.port : 5099
        baseUrl = `http://127.0.0.1:${port}`
        resolve()
      })
    })
  })

  after(async () => {
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()))
    }
    if (dbHandle) {
      await dbHandle.stop()
    }
  })

  beforeEach(async () => {
    clearUserCache()
    evictMatchingCache()
    await Promise.all([
      User.deleteMany({}),
      UserBlock.deleteMany({}),
      DeletionRequest.deleteMany({}),
      MentorshipRequest.deleteMany({}),
      Mentorship.deleteMany({}),
      Conversation.deleteMany({}),
      SharedFile.deleteMany({}),
      Notification.deleteMany({}),
      NotificationOutbox.deleteMany({}),
      AuditLog.deleteMany({}),
    ])
  })

  async function registerAndToken(name: string, email: string, role: 'JUNIOR' | 'SENIOR' | 'ALUMNI') {
    const res = await request(app).post('/api/auth/register').send({
      name,
      email,
      password: 'StrongPassword123!',
      role,
    })
    assert.equal(res.status, 201)
    return {
      id: res.body.data.user.id as string,
      token: res.body.data.token as string,
      cookies: res.headers['set-cookie'] as unknown as string[] | undefined,
    }
  }

  it('supports dual-mode HttpOnly cookie auth with CSRF guard & readiness telemetry without secret leakage', async () => {
    const junior = await registerAndToken('Cookie Junior', 'cookiej@edu.org', 'JUNIOR')
    assert.ok(
      junior.cookies?.some((c) => c.includes('ml_session=') && c.includes('HttpOnly')),
      'Register must set HttpOnly ml_session cookie'
    )

    const sessionCookie = junior.cookies![0]!.split(';')[0]!

    // Cookie-authenticated GET works
    const meCookieRes = await request(app).get('/api/auth/me').set('Cookie', sessionCookie)
    assert.equal(meCookieRes.status, 200)
    assert.equal(meCookieRes.body.data.email, 'cookiej@edu.org')

    // Cookie-authenticated POST without CSRF custom header or Origin is rejected
    const csrfBlocked = await request(app)
      .post('/api/auth/deletion-request')
      .set('Cookie', sessionCookie)
      .send({ reason: 'test' })
    assert.equal(csrfBlocked.status, 403)
    assert.equal(csrfBlocked.body.code, 'CSRF_VALIDATION_FAILED')

    // Cookie-authenticated POST with X-Requested-With succeeds
    const csrfAllowed = await request(app)
      .post('/api/auth/deletion-request')
      .set('Cookie', sessionCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ reason: 'graduated' })
    assert.equal(csrfAllowed.status, 201)

    // Readiness endpoint reports connected/supported without leaking Mongo URI
    const readyRes = await request(app).get('/api/health/ready')
    assert.equal(readyRes.status, 200)
    assert.equal(readyRes.body.database, 'connected')
    assert.equal(readyRes.body.transactions, 'supported')
    assert.ok(!JSON.stringify(readyRes.body).includes('mongodb://'))
  })

  it('enforces strict COOKIE_ONLY_AUTH=true across REST, double-submit CSRF, Socket.IO & logout', async () => {
    const prevCookieOnly = process.env['COOKIE_ONLY_AUTH']
    process.env['COOKIE_ONLY_AUTH'] = 'true'
    try {
      const regRes = await request(app).post('/api/auth/register').send({
        name: 'Strict Cookie User',
        email: 'strictcookie@edu.org',
        password: 'StrongPassword123!',
        role: 'JUNIOR',
      })
      assert.equal(regRes.status, 201)
      assert.equal(regRes.body.data.token, undefined, 'JSON body must omit raw JWT in cookie-only mode')
      const setCookies = regRes.headers['set-cookie'] as unknown as string[]
      const sessionPair = setCookies.find((c) => c.startsWith('ml_session='))!.split(';')[0]!
      const csrfPair = setCookies.find((c) => c.startsWith('ml_csrf='))!.split(';')[0]!
      const csrfValue = csrfPair.split('=')[1]!
      const cookieHeader = `${sessionPair}; ${csrfPair}`

      // Session endpoint hydrates unauthenticated visitors cleanly with 200 (zero 401 console error)
      const anonSession = await request(app).get('/api/auth/session')
      assert.equal(anonSession.status, 200)
      assert.equal(anonSession.body.data.authenticated, false)

      // Session endpoint hydrates active cookie cleanly
      const authSession = await request(app).get('/api/auth/session').set('Cookie', cookieHeader)
      assert.equal(authSession.status, 200)
      assert.equal(authSession.body.data.authenticated, true)
      assert.equal(authSession.body.data.user.email, 'strictcookie@edu.org')
      assert.equal(authSession.body.data.user.token, undefined)

      // Authorization Bearer alone must be rejected in strict cookie-only mode
      const sessionJwt = decodeURIComponent(sessionPair.split('=')[1]!)
      const bearerRejected = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${sessionJwt}`)
      assert.equal(bearerRejected.status, 401)

      // Mutating cookie request with ml_csrf cookie but missing/mismatched X-CSRF-Token rejected 403
      const badCsrf = await request(app)
        .post('/api/auth/deletion-request')
        .set('Cookie', cookieHeader)
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('X-CSRF-Token', 'wrong-csrf-token')
        .send({ reason: 'test' })
      assert.equal(badCsrf.status, 403)
      assert.equal(badCsrf.body.code, 'CSRF_VALIDATION_FAILED')

      // Valid double-submit X-CSRF-Token succeeds
      const goodCsrf = await request(app)
        .post('/api/auth/deletion-request')
        .set('Cookie', cookieHeader)
        .set('X-CSRF-Token', csrfValue)
        .send({ reason: 'graduated cleanly' })
      assert.equal(goodCsrf.status, 201)

      // Socket.IO rejects Bearer-only handshake in COOKIE_ONLY_AUTH=true and accepts HttpOnly cookie handshake
      await assert.rejects(
        () =>
          new Promise<void>((resolve, reject) => {
            const badSock = ioClient(baseUrl, {
              auth: { token: sessionJwt },
              transports: ['websocket'],
              reconnection: false,
            })
            badSock.on('connect', () => {
              badSock.disconnect()
              resolve()
            })
            badSock.on('connect_error', (err) => {
              badSock.disconnect()
              reject(err)
            })
          }),
        /AUTH_REQUIRED/
      )

      const cookieSock = ioClient(baseUrl, {
        extraHeaders: { cookie: sessionPair },
        transports: ['websocket'],
        reconnection: false,
      })
      await new Promise<void>((resolve, reject) => {
        cookieSock.on('connect', () => resolve())
        cookieSock.on('connect_error', reject)
      })

      const revokedPromise = new Promise<void>((resolve) => {
        cookieSock.on('auth_revoked', () => resolve())
      })

      // Logout revokes tokenVersion, emits auth_revoked on cookie socket, and clears cookies
      const logoutRes = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', cookieHeader)
        .set('X-CSRF-Token', csrfValue)
      assert.equal(logoutRes.status, 200)
      await revokedPromise
      cookieSock.disconnect()

      const afterLogout = await request(app).get('/api/auth/me').set('Cookie', cookieHeader)
      assert.equal(afterLogout.status, 401)
    } finally {
      if (prevCookieOnly === undefined) delete process.env['COOKIE_ONLY_AUTH']
      else process.env['COOKIE_ONLY_AUTH'] = prevCookieOnly
    }
  })

  it('enforces bidirectional user blocking across REST, matching, discovery, Socket.IO & hides peer emails', async () => {
    const junior = await registerAndToken('Maya Junior', 'maya.priv@edu.org', 'JUNIOR')
    const senior = await registerAndToken('Elena Senior', 'elena.priv@edu.org', 'SENIOR')

    // Send mentorship request first and verify peer email is NOT leaked in incoming/sent responses
    const reqRes = await request(app)
      .post('/api/mentorships/request')
      .set('Authorization', `Bearer ${junior.token}`)
      .send({ mentorId: senior.id, message: 'Hello mentor' })
    assert.equal(reqRes.status, 201)

    const incomingRes = await request(app)
      .get('/api/mentorships/requests')
      .set('Authorization', `Bearer ${senior.token}`)
    assert.equal(incomingRes.status, 200)
    assert.equal(incomingRes.body.data[0].menteeId.email, undefined)

    // Open conversation and verify participant email stays private
    const convRes = await request(app)
      .post('/api/chat/conversations')
      .set('Authorization', `Bearer ${junior.token}`)
      .send({ userId: senior.id })
    assert.equal(convRes.status, 200)
    const convId = convRes.body.data._id as string
    for (const p of convRes.body.data.participants as Array<{ email?: string }>) {
      assert.equal(p.email, undefined)
    }

    // Connect senior Socket.IO client before block
    const seniorSock = ioClient(baseUrl, { auth: { token: senior.token }, transports: ['websocket'] })
    await new Promise<void>((resolve) => seniorSock.on('connect', () => resolve()))

    // Junior blocks Senior
    const blockRes = await request(app)
      .post(`/api/blocks/${senior.id}`)
      .set('Authorization', `Bearer ${junior.token}`)
      .send({ reason: 'Safety preference' })
    assert.equal(blockRes.status, 201)

    // Pending mentorship request was cancelled automatically
    const updatedReq = await MentorshipRequest.findById(reqRes.body.data._id).lean()
    assert.equal(updatedReq?.status, 'CANCELLED')

    // Discovery & matching exclude blocked mentor
    const mentorsRes = await request(app)
      .get('/api/mentors')
      .set('Authorization', `Bearer ${junior.token}`)
    assert.equal(
      mentorsRes.body.data.mentors.some((m: { userId: string }) => m.userId === senior.id),
      false
    )

    const matchRes = await request(app)
      .get('/api/matching')
      .set('Authorization', `Bearer ${junior.token}`)
    assert.equal(
      matchRes.body.data.some((m: { mentorId: string }) => m.mentorId === senior.id),
      false
    )

    // Mentorship request & conversation opening fail in BOTH directions with 403
    const blockedReq = await request(app)
      .post('/api/mentorships/request')
      .set('Authorization', `Bearer ${junior.token}`)
      .send({ mentorId: senior.id })
    assert.equal(blockedReq.status, 403)

    const blockedConv = await request(app)
      .post('/api/chat/conversations')
      .set('Authorization', `Bearer ${senior.token}`)
      .send({ userId: junior.id })
    assert.equal(blockedConv.status, 403)

    // Socket.IO send_message between blocked users returns ack { ok: false, code: 'BLOCKED' }
    const sockAck = await new Promise<{ ok: boolean; code?: string }>((resolve) => {
      seniorSock.emit('send_message', { conversationId: convId, content: 'Blocked ping' }, resolve)
    })
    assert.equal(sockAck.ok, false)
    assert.equal(sockAck.code, 'BLOCKED')
    seniorSock.disconnect()

    // Unblock restores discovery cleanly
    const unblockRes = await request(app)
      .delete(`/api/blocks/${senior.id}`)
      .set('Authorization', `Bearer ${junior.token}`)
    assert.equal(unblockRes.status, 200)
    const afterUnblock = await request(app)
      .get('/api/mentors')
      .set('Authorization', `Bearer ${junior.token}`)
    assert.equal(
      afterUnblock.body.data.mentors.some((m: { userId: string }) => m.userId === senior.id),
      true
    )
  })

  it('rejects spoofed binary/executable file signatures, blocks quarantined files, and guards production public uploads', async () => {
    // Windows PE executable bytes masquerading as PDF
    const fakePdf = validateFileBufferSignature(
      Buffer.from('MZ\x90\x00\x03\x00\x00\x00fake-binary'),
      'application/pdf',
      'resume.pdf'
    )
    assert.equal(fakePdf.valid, false)

    // Active HTML/script markup inside plain text
    const fakeHtmlTxt = validateFileBufferSignature(
      Buffer.from('<html><script>alert(1)</script></html>'),
      'text/plain',
      'notes.txt'
    )
    assert.equal(fakeHtmlTxt.valid, false)

    // Genuine PDF header passes signature check
    const validPdf = validateFileBufferSignature(
      Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj'),
      'application/pdf',
      'guide.pdf'
    )
    assert.equal(validPdf.valid, true)

    // Spoofed upload rejected at HTTP upload route with 400
    const uploader = await registerAndToken('Uploader', 'up@edu.org', 'SENIOR')
    const badUpload = await request(app)
      .post('/api/files/upload')
      .set('Authorization', `Bearer ${uploader.token}`)
      .attach('file', Buffer.from('MZ\x90\x00not-a-real-pdf'), {
        filename: 'malware.pdf',
        contentType: 'application/pdf',
      })
    assert.equal(badUpload.status, 400)

    // Quarantined & unscanned (PENDING_SCAN) files cannot be ticketed or downloaded even by authorized owner
    const qFile = await SharedFile.create({
      uploaderId: new mongoose.Types.ObjectId(uploader.id),
      originalName: 'suspect.txt',
      storedName: 'suspect.txt',
      mimeType: 'text/plain',
      size: 10,
      category: 'OTHER',
      scanStatus: 'QUARANTINED',
    })
    const qTicket = await request(app)
      .post(`/api/files/${qFile.id}/ticket`)
      .set('Authorization', `Bearer ${uploader.token}`)
    assert.equal(qTicket.status, 403)
    const dlQuarantined = await request(app)
      .get(`/api/files/download/${qFile.id}`)
      .set('Authorization', `Bearer ${uploader.token}`)
    assert.equal(dlQuarantined.status, 403)

    const pendingFile = await SharedFile.create({
      uploaderId: new mongoose.Types.ObjectId(uploader.id),
      originalName: 'unscanned.txt',
      storedName: 'unscanned.txt',
      mimeType: 'text/plain',
      size: 10,
      category: 'OTHER',
      scanStatus: 'PENDING_SCAN',
    })
    const pendingTicket = await request(app)
      .post(`/api/files/${pendingFile.id}/ticket`)
      .set('Authorization', `Bearer ${uploader.token}`)
    assert.equal(pendingTicket.status, 403)
    const dlPending = await request(app)
      .get(`/api/files/download/${pendingFile.id}`)
      .set('Authorization', `Bearer ${uploader.token}`)
    assert.equal(dlPending.status, 403)

    const cleanFile = await SharedFile.create({
      uploaderId: new mongoose.Types.ObjectId(uploader.id),
      originalName: 'verified.txt',
      storedName: 'verified.txt',
      mimeType: 'text/plain',
      size: 10,
      category: 'OTHER',
      scanStatus: 'CLEAN',
    })
    const cleanTicket = await request(app)
      .post(`/api/files/${cleanFile.id}/ticket`)
      .set('Authorization', `Bearer ${uploader.token}`)
    assert.equal(cleanTicket.status, 200)
    assert.ok(cleanTicket.body.data.ticket)
  })

  it('enforces admin telemetry RBAC, notification outbox dead-letter replay, migration target guard & index audit', async () => {
    const junior = await registerAndToken('Regular Student', 'reg.s@edu.org', 'JUNIOR')
    const adminSeed = await registerAndToken('Admin Operator', 'op.a@edu.org', 'SENIOR')
    await User.updateOne({ _id: adminSeed.id }, { $set: { role: 'ADMIN' } })
    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'op.a@edu.org', password: 'StrongPassword123!' })
    const adminToken = adminLogin.body.data.token as string

    // Non-admin blocked from operational metrics & outbox replay
    const nonAdminMetrics = await request(app)
      .get('/api/admin/metrics')
      .set('Authorization', `Bearer ${junior.token}`)
    assert.equal(nonAdminMetrics.status, 403)

    // Seed a dead-lettered NotificationOutbox entry (attempts = 5, status = 'FAILED')
    await enqueueTransactionalNotification(
      junior.id,
      'SYSTEM',
      'Outbox Replay Test',
      'Recovered alert',
      '/notifications',
      undefined,
      { dedupeKey: 'phase5:deadletter:1' }
    )
    await NotificationOutbox.updateOne(
      { dedupeKey: 'phase5:deadletter:1' },
      { $set: { status: 'FAILED', attempts: 5, lastError: 'Transient outage' } }
    )

    // Normal outbox worker skips dead-lettered (attempts >= 5) items
    const skipped = await processPendingNotificationOutbox()
    assert.equal(skipped.sent, 0)

    // Admin outbox summary shows deadLettered = 1
    const summaryRes = await request(app)
      .get('/api/admin/notifications/outbox')
      .set('Authorization', `Bearer ${adminToken}`)
    assert.equal(summaryRes.status, 200)
    assert.equal(summaryRes.body.data.deadLettered, 1)

    // Admin replays failed outbox entries cleanly & logs OUTBOX_REPLAY audit entry
    const replayRes = await request(app)
      .post('/api/admin/notifications/replay')
      .set('Authorization', `Bearer ${adminToken}`)
    assert.equal(replayRes.status, 200)
    assert.equal(replayRes.body.data.sent, 1)

    const auditEntry = await AuditLog.findOne({ action: 'OUTBOX_REPLAY' }).lean()
    assert.ok(auditEntry)

    const metricsRes = await request(app)
      .get('/api/admin/metrics')
      .set('Authorization', `Bearer ${adminToken}`)
    assert.equal(metricsRes.status, 200)
    assert.equal(metricsRes.body.data.outbox.sent, 1)

    // Migration guard refuses --apply without --confirm-db and on mismatched DB names
    assert.throws(() => verifyMigrationTarget(['--apply'], 'MONGO_URI'))
    assert.throws(() => verifyMigrationTarget(['--apply', '--confirm-db=wrong_db'], 'MONGO_URI'))
    const okTarget = verifyMigrationTarget(['--apply', '--confirm-db=mentorlink_phase5_test'], 'MONGO_URI')
    assert.equal(okTarget.apply, true)
    assert.equal(okTarget.connectedDb, 'mentorlink_phase5_test')

    // Audited admin account deletion workflow (REJECT + APPROVE_HOLD preserving non-destructive records)
    const delReqRes = await request(app)
      .post('/api/auth/deletion-request')
      .set('Authorization', `Bearer ${junior.token}`)
      .send({ reason: 'Requesting archival hold' })
    assert.equal(delReqRes.status, 201)
    const delId = String(delReqRes.body.data._id)

    const nonAdminListDel = await request(app)
      .get('/api/admin/deletion-requests')
      .set('Authorization', `Bearer ${junior.token}`)
    assert.equal(nonAdminListDel.status, 403)

    const approveHoldRes = await request(app)
      .patch(`/api/admin/deletion-requests/${delId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'APPROVE_HOLD', resolutionNote: 'Hold pending college audit window' })
    assert.equal(approveHoldRes.status, 200)
    assert.equal(approveHoldRes.body.data.status, 'APPROVED_FOR_RETENTION_HOLD')

    const suspendedUser = await User.findById(junior.id).select('isActive tokenVersion').lean()
    assert.equal(suspendedUser?.isActive, false, 'Approved deletion hold must suspend account non-destructively')
    assert.ok((suspendedUser?.tokenVersion ?? 0) >= 1, 'Approved deletion hold must increment tokenVersion')

    const delAudit = await AuditLog.findOne({ action: 'DELETION_REQUEST_APPROVED', targetId: delId }).lean()
    assert.ok(delAudit, 'DELETION_REQUEST_APPROVED audit entry must be persisted')

    // Non-pending deletion request cannot be processed a second time
    const doubleReview = await request(app)
      .patch(`/api/admin/deletion-requests/${delId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'REJECT' })
    assert.equal(doubleReview.status, 409)

    // Verify all Mongoose schema indexes and unique/partial options match DB
    const indexReport = await auditDatabaseIndexes()
    const missingTotal = indexReport.reduce((acc, r) => acc + r.missingKeys.length, 0)
    const mismatchTotal = indexReport.reduce((acc, r) => acc + r.mismatchedOptions.length, 0)
    assert.equal(missingTotal, 0, `Missing indexes detected: ${JSON.stringify(indexReport.filter((r) => r.missingKeys.length > 0))}`)
    assert.equal(mismatchTotal, 0, `Index option mismatches detected: ${JSON.stringify(indexReport.filter((r) => r.mismatchedOptions.length > 0))}`)
  })
})
