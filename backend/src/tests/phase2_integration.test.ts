import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client'

import app from '../app'
import { env, validateProductionIntegrations } from '../config/env'
import { initSocket } from '../socket/socketHandler'
import { clearUserCache } from '../middleware/verifyToken'
import { withOptionalTransaction } from '../utils/dbTransaction'
import { sanitizeMeta } from '../utils/logger'
import User from '../models/User'
import Conversation from '../models/Conversation'
import Message from '../models/Message'
import Notification from '../models/Notification'
import AuditLog from '../models/AuditLog'
import SharedFile from '../models/SharedFile'
import Goal from '../models/Goal'
import { bootstrapFirstAdmin } from '../scripts/bootstrapAdmin'
import { updateUserRole, patchUserStatus } from '../services/admin.service'
import { sendRequest, acceptRequest } from '../services/mentorship.service'
import { createAvailability, createBooking, updateBookingStatus } from '../services/scheduling.service'
import { toggleMilestone } from '../services/goal.service'
import { SmtpEmailAdapter, EmailService, getPasswordResetHtml } from '../services/email.service'
import { S3StorageProvider, fileStorage } from '../services/storage.service'
import { saveFile, deleteFile } from '../services/file.service'

function findMongodBinary(): string | null {
  const candidates = [
    process.env['MONGOD_PATH'],
    'C:\\Program Files\\MongoDB\\Server\\8.3\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe',
  ].filter((p): p is string => Boolean(p))
  return candidates.find((p) => fs.existsSync(p)) ?? null
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as net.AddressInfo
      srv.close(() => resolve(addr.port))
    })
  })
}

async function waitForPort(port: number, timeoutMs = 15_000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      await new Promise<void>((resolve, reject) => {
        const sock = net.createConnection({ port, host: '127.0.0.1' }, () => {
          sock.end()
          resolve()
        })
        sock.on('error', reject)
      })
      return
    } catch {
      await new Promise((r) => setTimeout(r, 150))
    }
  }
  throw new Error(`Timed out waiting for port ${port}`)
}

async function initReplicaSetAndConnect(port: number): Promise<void> {
  const bootstrapClient = await mongoose.createConnection(`mongodb://127.0.0.1:${port}/admin`, {
    directConnection: true,
    serverSelectionTimeoutMS: 5000,
  }).asPromise()

  try {
    await bootstrapClient.db!.admin().command({
      replSetInitiate: {
        _id: 'rs0',
        members: [{ _id: 0, host: `127.0.0.1:${port}` }],
      },
    })
  } catch (err: unknown) {
    const codeName = (err as { codeName?: string }).codeName
    if (codeName !== 'AlreadyInitialized') throw err
  } finally {
    await bootstrapClient.close()
  }

  for (let i = 0; i < 40; i += 1) {
    try {
      await mongoose.connect(
        `mongodb://127.0.0.1:${port}/mentorlink_phase2_test?replicaSet=rs0`,
        { autoIndex: true, serverSelectionTimeoutMS: 2000 }
      )
      await Promise.all([
        User.syncIndexes(),
        Conversation.syncIndexes(),
        Message.syncIndexes(),
        Notification.syncIndexes(),
        AuditLog.syncIndexes(),
        SharedFile.syncIndexes(),
        Goal.syncIndexes(),
      ])
      return
    } catch {
      await mongoose.disconnect().catch(() => {})
      await new Promise((r) => setTimeout(r, 250))
    }
  }
  throw new Error('Replica set did not reach PRIMARY state in time')
}

function connectSocket(baseUrl: string, token?: string): ClientSocket {
  return ioClient(baseUrl, {
    ...(token ? { auth: { token } } : {}),
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  })
}

function waitForEvent<T = unknown>(
  socket: ClientSocket,
  event: string,
  timeoutMs = 5000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler)
      reject(new Error(`Timed out waiting for socket event "${event}"`))
    }, timeoutMs)
    const handler = (payload: T) => {
      clearTimeout(timer)
      socket.off(event, handler)
      resolve(payload)
    }
    socket.on(event, handler)
  })
}

describe('Phase 2 — Real-Time, Admin Governance, API Reliability & Real Integrations', () => {
  const mongodBin = findMongodBinary()
  let mongodProc: ChildProcess | null = null
  let mongoPort = 0
  let dbDir = ''
  let httpServer: http.Server | null = null
  let ioServer: ReturnType<typeof initSocket> | null = null
  let socketBaseUrl = ''

  before(async () => {
    if (!mongodBin) {
      throw new Error('Local mongod binary required for Phase 2 integration tests')
    }
    mongoPort = await getFreePort()
    dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mentorlink-phase2-rs-'))
    mongodProc = spawn(
      mongodBin,
      ['--dbpath', dbDir, '--port', String(mongoPort), '--bind_ip', '127.0.0.1', '--replSet', 'rs0'],
      { stdio: 'ignore' }
    )
    await waitForPort(mongoPort)
    await initReplicaSetAndConnect(mongoPort)

    httpServer = http.createServer(app)
    ioServer = initSocket(httpServer)
    const apiPort = await getFreePort()
    await new Promise<void>((resolve) => httpServer!.listen(apiPort, '127.0.0.1', resolve))
    socketBaseUrl = `http://127.0.0.1:${apiPort}`
  })

  after(async () => {
    if (ioServer) {
      await new Promise<void>((resolve) => ioServer!.close(() => resolve()))
    }
    if (httpServer) {
      httpServer.closeAllConnections?.()
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()))
    }
    await mongoose.disconnect().catch(() => {})
    if (mongodProc) {
      mongodProc.kill()
      await new Promise((r) => setTimeout(r, 400))
    }
    if (dbDir && fs.existsSync(dbDir)) {
      fs.rmSync(dbDir, { recursive: true, force: true })
    }
  })

  beforeEach(async () => {
    clearUserCache()
    const db = mongoose.connection.db
    if (db) {
      const collections = await db.listCollections().toArray()
      for (const col of collections) {
        await db.collection(col.name).deleteMany({})
      }
    }
  })

  // ─── Suite 1: Phase 1 Follow-Up Requirements ──────────────────────────────
  it('enforces mandatory replica-set transactions in production and blocks revoked tokens from /api/auth/me', async () => {
    const prevNodeEnv = process.env['NODE_ENV']
    await mongoose.disconnect()
    try {
      process.env['NODE_ENV'] = 'production'
      await assert.rejects(
        () => withOptionalTransaction(async () => 'should-not-run'),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 503
      )
      assert.throws(
        () =>
          validateProductionIntegrations({
            ...env,
            NODE_ENV: 'production',
            SMTP_HOST: undefined,
            RESEND_API_KEY: undefined,
            STORAGE_BUCKET: undefined,
          }),
        /Production requires real email configuration/
      )
    } finally {
      process.env['NODE_ENV'] = prevNodeEnv
      await mongoose.connect(
        `mongodb://127.0.0.1:${mongoPort}/mentorlink_phase2_test?replicaSet=rs0`,
        { autoIndex: true }
      )
    }

    const user = await User.create({
      name: 'Refresh Test',
      email: 'refresh@college.edu',
      password: 'StrongPassword123!',
      role: 'JUNIOR',
      isActive: true,
      tokenVersion: 2,
    })
    const staleJwt = jwt.sign(
      { userId: user._id.toString(), role: 'JUNIOR', tokenVersion: 1 },
      env.JWT_SECRET,
      { expiresIn: '1h' }
    )
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${staleJwt}`)
    assert.equal(res.status, 401)
    assert.equal(res.body.data?.token, undefined)
  })

  // ─── Suite 2: F-003 & F-007 Real Socket.IO, Idempotency & Notifications ────
  it('verifies Socket.IO auth, scoped presence, idempotent ack messaging, stop_typing auth, reconnect catchup, and notifications', async () => {
    const [alice, bob, eve] = await Promise.all([
      User.create({
        name: 'Alice Mentor',
        email: 'alice@college.edu',
        password: 'StrongPassword123!',
        role: 'SENIOR',
        isActive: true,
        tokenVersion: 0,
      }),
      User.create({
        name: 'Bob Mentee',
        email: 'bob@college.edu',
        password: 'StrongPassword123!',
        role: 'JUNIOR',
        isActive: true,
        tokenVersion: 0,
      }),
      User.create({
        name: 'Eve Outsider',
        email: 'eve@college.edu',
        password: 'StrongPassword123!',
        role: 'JUNIOR',
        isActive: true,
        tokenVersion: 0,
      }),
    ])

    const conv = await Conversation.create({ participants: [alice._id, bob._id] })
    const sign = (u: typeof alice) =>
      jwt.sign({ userId: u._id.toString(), role: u.role, tokenVersion: u.tokenVersion }, env.JWT_SECRET, {
        expiresIn: '1h',
      })

    // 1. Handshake rejections (missing & expired)
    const noAuthSock = connectSocket(socketBaseUrl)
    const noAuthErr = await waitForEvent<Error>(noAuthSock, 'connect_error')
    assert.match(noAuthErr.message, /AUTH_REQUIRED/)
    noAuthSock.disconnect()

    const expiredJwt = jwt.sign(
      { userId: alice._id.toString(), role: 'SENIOR', tokenVersion: 0 },
      env.JWT_SECRET,
      { expiresIn: -5 }
    )
    const expiredSock = connectSocket(socketBaseUrl, expiredJwt)
    const expiredErr = await waitForEvent<Error>(expiredSock, 'connect_error')
    assert.match(expiredErr.message, /AUTH_EXPIRED/)
    expiredSock.disconnect()

    // 2. Connect alice, bob, and eve; check scoped presence
    const aliceSock = connectSocket(socketBaseUrl, sign(alice))
    const aliceOnlinePromise = waitForEvent<string[]>(aliceSock, 'online_users')
    await waitForEvent(aliceSock, 'connect')
    await aliceOnlinePromise

    const eveSock = connectSocket(socketBaseUrl, sign(eve))
    const eveOnlinePromise = waitForEvent<string[]>(eveSock, 'online_users')
    await waitForEvent(eveSock, 'connect')
    const eveOnlineList = await eveOnlinePromise
    assert.equal(eveOnlineList.includes(alice._id.toString()), false)

    const bobSock = connectSocket(socketBaseUrl, sign(bob))
    const bobOnlinePromise = waitForEvent<string[]>(bobSock, 'online_users')
    await waitForEvent(bobSock, 'connect')
    const bobOnlineList = await bobOnlinePromise
    assert.equal(bobOnlineList.includes(alice._id.toString()), true)
    assert.equal(bobOnlineList.includes(eve._id.toString()), false)

    // 3. Join authorization + forbidden stop_typing
    const eveJoinAck = await new Promise<{ ok: boolean; code?: string }>((resolve) =>
      eveSock.emit('join_conversation', conv._id.toString(), resolve)
    )
    assert.equal(eveJoinAck.ok, false)
    assert.equal(eveJoinAck.code, 'FORBIDDEN')

    await new Promise<{ ok: boolean }>((resolve) =>
      aliceSock.emit('join_conversation', conv._id.toString(), resolve)
    )
    await new Promise<{ ok: boolean }>((resolve) =>
      bobSock.emit('join_conversation', conv._id.toString(), resolve)
    )

    let eveTypingLeaked = false
    bobSock.on('user_stop_typing', () => {
      eveTypingLeaked = true
    })
    eveSock.emit('stop_typing', conv._id.toString())
    await new Promise((r) => setTimeout(r, 150))
    assert.equal(eveTypingLeaked, false)

    // 4. Reliable messaging ack + clientMessageId deduplication + notification
    const bobMsgPromise = waitForEvent<{ content: string }>(bobSock, 'receive_message')
    const bobNotifPromise = waitForEvent<{ type: string }>(bobSock, 'notification')

    const ack1 = await new Promise<{ ok: boolean; duplicate?: boolean; message?: { _id: string } }>(
      (resolve) =>
        aliceSock.emit(
          'send_message',
          { conversationId: conv._id.toString(), content: 'Hello Bob!', clientMessageId: 'cid-1' },
          resolve
        )
    )
    assert.equal(ack1.ok, true)
    assert.equal(ack1.duplicate, false)
    const receivedMsg = await bobMsgPromise
    const receivedNotif = await bobNotifPromise
    assert.equal(receivedMsg.content, 'Hello Bob!')
    assert.equal(receivedNotif.type, 'NEW_MESSAGE')

    // Retry with identical clientMessageId -> deduplicated, still 1 DB Message & 1 Notification
    const ackDup = await new Promise<{ ok: boolean; duplicate?: boolean; message?: { _id: string } }>(
      (resolve) =>
        aliceSock.emit(
          'send_message',
          { conversationId: conv._id.toString(), content: 'Hello Bob!', clientMessageId: 'cid-1' },
          resolve
        )
    )
    assert.equal(ackDup.ok, true)
    assert.equal(ackDup.duplicate, true)
    assert.equal(ackDup.message?._id.toString(), ack1.message?._id.toString())
    assert.equal(await Message.countDocuments({ conversationId: conv._id }), 1)
    assert.equal(await Notification.countDocuments({ userId: bob._id, type: 'NEW_MESSAGE' }), 1)

    // Oversized message rejected
    const oversizedAck = await new Promise<{ ok: boolean; code?: string }>((resolve) =>
      aliceSock.emit(
        'send_message',
        { conversationId: conv._id.toString(), content: 'x'.repeat(2005), clientMessageId: 'cid-big' },
        resolve
      )
    )
    assert.equal(oversizedAck.ok, false)
    assert.equal(oversizedAck.code, 'MESSAGE_TOO_LARGE')

    // 5. Disconnect Bob -> Alice sends message -> Bob reconnects + fetches missed messages via ?after=
    const firstMsgTime = new Date().toISOString()
    bobSock.disconnect()
    await new Promise((r) => setTimeout(r, 80))

    const ackWhileOffline = await new Promise<{ ok: boolean }>((resolve) =>
      aliceSock.emit(
        'send_message',
        { conversationId: conv._id.toString(), content: 'While you were away', clientMessageId: 'cid-2' },
        resolve
      )
    )
    assert.equal(ackWhileOffline.ok, true)

    const missedRes = await request(app)
      .get(`/api/chat/conversations/${conv._id.toString()}/messages`)
      .query({ after: firstMsgTime })
      .set('Authorization', `Bearer ${sign(bob)}`)
    assert.equal(missedRes.status, 200)
    assert.equal(missedRes.body.data.length, 1)
    assert.equal(missedRes.body.data[0].content, 'While you were away')

    // 6. Mentorship, Booking, Cancellation, and Goal Notifications
    const mentorReq = await sendRequest(bob._id.toString(), alice._id.toString(), 'Mentor me please')
    assert.equal(
      await Notification.countDocuments({ userId: alice._id, type: 'MENTORSHIP_REQUEST' }),
      1
    )
    const { mentorship } = await acceptRequest(alice._id.toString(), mentorReq._id.toString())
    assert.equal(
      await Notification.countDocuments({ userId: bob._id, type: 'REQUEST_ACCEPTED' }),
      1
    )

    const slot = await createAvailability(
      alice._id.toString(),
      new Date(Date.now() + 86_400_000),
      new Date(Date.now() + 90_000_000)
    )
    const booking = await createBooking(bob._id.toString(), slot._id.toString(), 'Prep')
    assert.equal(
      await Notification.countDocuments({ userId: alice._id, type: 'BOOKING_CONFIRMED' }),
      1
    )
    await updateBookingStatus(
      booking!._id.toString(),
      bob._id.toString(),
      'JUNIOR',
      'CANCELLED',
      'Conflict'
    )
    assert.equal(
      await Notification.countDocuments({ userId: alice._id, type: 'BOOKING_CANCELLED' }),
      1
    )

    const goal = await Goal.create({
      userId: bob._id,
      mentorshipId: mentorship._id,
      title: 'Finish System Design',
      milestones: [{ title: 'Complete chapter 1', completed: false }],
    })
    await toggleMilestone(goal._id.toString(), String(goal.milestones[0]!._id), bob._id.toString())
    assert.equal(
      await Notification.countDocuments({ userId: alice._id, type: 'GOAL_COMPLETED' }),
      1
    )

    // 7. Admin suspension emits auth_revoked & terminates live Alice socket + blocks reconnect
    const admin = await User.create({
      name: 'Admin One',
      email: 'admin1@college.edu',
      password: 'StrongPassword123!',
      role: 'ADMIN',
      isActive: true,
      tokenVersion: 0,
    })
    const revokedPromise = waitForEvent<{ code?: string }>(aliceSock, 'auth_revoked')
    await patchUserStatus(admin._id.toString(), alice._id.toString(), false)
    const revokedPayload = await revokedPromise
    assert.equal(revokedPayload.code, 'AUTH_REVOKED')

    const suspendedReconnect = connectSocket(socketBaseUrl, sign(alice))
    const suspendedErr = await waitForEvent<Error>(suspendedReconnect, 'connect_error')
    assert.match(suspendedErr.message, /AUTH_SUSPENDED/)
    suspendedReconnect.disconnect()
    eveSock.disconnect()
  })

  // ─── Suite 3: F-006 Administrative Governance, Bootstrap & Concurrency ─────
  it('enforces single-winner concurrent bootstrap, RBAC, concurrent last-admin protection, and persistent AuditLogs', async () => {
    // 1. 5-way concurrent bootstrap -> exactly 1 succeeds, AuditLog created without password
    const bootstrapAttempts = await Promise.allSettled(
      Array.from({ length: 5 }, (_, idx) =>
        bootstrapFirstAdmin({
          name: `Admin ${idx}`,
          email: `bootadmin${idx}@college.edu`,
          password: 'VeryStrongAdminPassword!123',
        })
      )
    )
    const bootSuccess = bootstrapAttempts.filter((a) => a.status === 'fulfilled')
    const bootReject = bootstrapAttempts.filter((a) => a.status === 'rejected')
    assert.equal(bootSuccess.length, 1)
    assert.equal(bootReject.length, 4)

    const admins = await User.find({ role: 'ADMIN' }).lean()
    assert.equal(admins.length, 1)

    const bootLogs = await AuditLog.find({ action: 'ADMIN_BOOTSTRAP' }).lean()
    assert.equal(bootLogs.length, 1)
    assert.equal(JSON.stringify(bootLogs[0]).includes('VeryStrongAdminPassword'), false)

    // 2. Non-admin forbidden across admin endpoints
    const student = await User.create({
      name: 'Student',
      email: 'student@college.edu',
      password: 'StrongPassword123!',
      role: 'JUNIOR',
    })
    const studentJwt = jwt.sign(
      { userId: student._id.toString(), role: 'JUNIOR', tokenVersion: 0 },
      env.JWT_SECRET,
      { expiresIn: '1h' }
    )
    const forbiddenRes = await request(app)
      .get('/api/admin/audit-logs')
      .set('Authorization', `Bearer ${studentJwt}`)
    assert.equal(forbiddenRes.status, 403)

    // 3. Create 2nd admin and test self-demotion + 2-way concurrent last-admin protection
    const admin1Id = admins[0]!._id.toString()
    const admin2Doc = await User.create({
      name: 'Second Admin',
      email: 'admin2@college.edu',
      password: 'VeryStrongAdminPassword!456',
      role: 'ADMIN',
      isActive: true,
      tokenVersion: 0,
    })

    await assert.rejects(
      () => updateUserRole(admin1Id, admin1Id, 'JUNIOR'),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400
    )

    // Race admin1 demoting admin2 WHILE admin2 tries suspending admin1
    const [raceA, raceB] = await Promise.allSettled([
      updateUserRole(admin1Id, admin2Doc._id.toString(), 'SENIOR', 'req-corr-1'),
      patchUserStatus(admin2Doc._id.toString(), admin1Id, false, 'req-corr-2'),
    ])
    const raceOk = [raceA, raceB].filter((r) => r.status === 'fulfilled')
    const raceFail = [raceA, raceB].filter((r) => r.status === 'rejected')
    assert.equal(raceOk.length, 1)
    assert.equal(raceFail.length, 1)
    const remainingActiveAdmins = await User.countDocuments({
      role: 'ADMIN',
      isActive: { $ne: false },
    })
    assert.equal(remainingActiveAdmins, 1)

    // 4. Paginated AuditLog retrieval as remaining active admin
    const survivorAdmin = await User.findOne({ role: 'ADMIN', isActive: { $ne: false } })
    const adminJwt = jwt.sign(
      {
        userId: survivorAdmin!._id.toString(),
        role: 'ADMIN',
        tokenVersion: survivorAdmin!.tokenVersion ?? 0,
      },
      env.JWT_SECRET,
      { expiresIn: '1h' }
    )
    const auditRes = await request(app)
      .get('/api/admin/audit-logs')
      .set('Authorization', `Bearer ${adminJwt}`)
    assert.equal(auditRes.status, 200)
    assert.ok(auditRes.body.data.logs.length >= 2)
  })

  // ─── Suite 4: F-008 Centralized API Error Handling & Redaction ────────────
  it('returns structured error envelopes with correlation IDs and redacts nested secrets', async () => {
    const user = await User.create({
      name: 'API Tester',
      email: 'apitester@college.edu',
      password: 'StrongPassword123!',
      role: 'JUNIOR',
    })
    const token = jwt.sign(
      { userId: user._id.toString(), role: 'JUNIOR', tokenVersion: 0 },
      env.JWT_SECRET,
      { expiresIn: '1h' }
    )

    const notFound = await request(app).get('/api/nonexistent-endpoint').set('X-Request-Id', 'corr-404')
    assert.equal(notFound.status, 404)
    assert.equal(notFound.body.code, 'NOT_FOUND')
    assert.equal(notFound.body.requestId, 'corr-404')
    assert.equal(notFound.headers['x-request-id'], 'corr-404')

    const badId = await request(app)
      .get('/api/mentors/not-an-object-id')
      .set('Authorization', `Bearer ${token}`)
    assert.equal(badId.status, 400)

    const disallowedFile = await request(app)
      .post('/api/files/upload')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('MZ'), { filename: 'evil.exe', contentType: 'application/x-msdownload' })
    assert.equal(disallowedFile.status, 400)
    assert.equal(disallowedFile.body.code, 'UNSUPPORTED_FILE_TYPE')

    const redacted = sanitizeMeta({
      user: 'alice',
      nested: {
        password: 'plain',
        secretAccessKey: 'aws-secret',
        authorization: 'Bearer abc',
        safeField: 'visible',
      },
    }) as { nested: Record<string, unknown> }
    assert.equal(redacted.nested['password'], '[REDACTED]')
    assert.equal(redacted.nested['secretAccessKey'], '[REDACTED]')
    assert.equal(redacted.nested['authorization'], '[REDACTED]')
    assert.equal(redacted.nested['safeField'], 'visible')
  })

  // ─── Suite 5: F-004 Real SMTP (Nodemailer) & S3-Compatible Storage ────────
  it('delivers email through a real SMTP TCP server via Nodemailer and handles failures explicitly', async () => {
    const receivedMessages: string[] = []
    const smtpServer = net.createServer((sock) => {
      sock.write('220 localhost ESMTP MentorLinkTest\r\n')
      let inData = false
      let buffer = ''
      let dataAcc = ''

      sock.on('data', (chunk) => {
        buffer += chunk.toString('utf8')
        while (buffer.includes('\r\n')) {
          const idx = buffer.indexOf('\r\n')
          const line = buffer.slice(0, idx)
          buffer = buffer.slice(idx + 2)

          if (inData) {
            if (line === '.') {
              inData = false
              receivedMessages.push(dataAcc)
              dataAcc = ''
              sock.write('250 2.0.0 OK queued\r\n')
            } else {
              dataAcc += line + '\r\n'
            }
          } else if (/^(EHLO|HELO)/i.test(line)) {
            sock.write('250-localhost\r\n250 SIZE 10485760\r\n')
          } else if (/^MAIL FROM/i.test(line) || /^RCPT TO/i.test(line)) {
            sock.write('250 OK\r\n')
          } else if (/^DATA/i.test(line)) {
            inData = true
            sock.write('354 Start mail input\r\n')
          } else if (/^QUIT/i.test(line)) {
            sock.write('221 Bye\r\n')
            sock.end()
          } else {
            sock.write('250 OK\r\n')
          }
        }
      })
    })

    const smtpPort = await getFreePort()
    await new Promise<void>((resolve) => smtpServer.listen(smtpPort, '127.0.0.1', resolve))

    try {
      const adapter = new SmtpEmailAdapter({
        host: '127.0.0.1',
        port: smtpPort,
        secure: false,
        from: 'MentorLink <noreply@mentorlink.edu>',
      })
      const service = new EmailService(adapter)
      const html = getPasswordResetHtml('<script>alert(1)</script>', 'http://localhost:5173/reset-password?token=tok123')
      assert.equal(html.includes('<script>'), false)

      const res1 = await service.sendPasswordResetEmail(
        'student@college.edu',
        'Student',
        'http://localhost:5173/reset-password?token=tok123'
      )
      assert.equal(res1, true)
      assert.equal(receivedMessages.length, 1)
      assert.ok(receivedMessages[0]!.includes('Reset your MentorLink Password'))

      // Deduplication prevents accidental repeat spam within 60s window
      const resDup = await service.sendPasswordResetEmail(
        'student@college.edu',
        'Student',
        'http://localhost:5173/reset-password?token=tok123'
      )
      assert.equal(resDup, true)
      assert.equal(receivedMessages.length, 1)

      // Closed port -> explicit failure, never fake success
      const deadPort = await getFreePort()
      const deadAdapter = new SmtpEmailAdapter({
        host: '127.0.0.1',
        port: deadPort,
        secure: false,
        from: 'MentorLink <noreply@mentorlink.edu>',
      })
      const deadResult = await deadAdapter.send({
        to: 'student@college.edu',
        subject: 'Fail test',
        html: '<p>Test</p>',
      })
      assert.equal(deadResult.success, false)
      assert.ok(deadResult.error)
    } finally {
      await new Promise<void>((resolve) => smtpServer.close(() => resolve()))
    }
  })

  it('persists, presigns, streams, rolls back on DB failure, and deletes files via real S3 HTTP adapter', async () => {
    const objectStore = new Map<string, { body: Buffer; contentType: string }>()
    const s3Server = http.createServer((req, res) => {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1')
      const key = decodeURIComponent(urlObj.pathname.replace(/^\/+/, ''))
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        const body = Buffer.concat(chunks)
        if (req.method === 'PUT') {
          objectStore.set(key, {
            body,
            contentType: String(req.headers['content-type'] || 'application/octet-stream'),
          })
          res.writeHead(200, { ETag: '"mock-etag"' })
          res.end()
        } else if (req.method === 'GET') {
          const entry = objectStore.get(key)
          if (!entry) {
            res.writeHead(404)
            res.end('<Error><Code>NoSuchKey</Code></Error>')
            return
          }
          res.writeHead(200, {
            'Content-Type': entry.contentType,
            'Content-Length': String(entry.body.length),
          })
          res.end(entry.body)
        } else if (req.method === 'HEAD') {
          res.writeHead(objectStore.has(key) ? 200 : 404)
          res.end()
        } else if (req.method === 'DELETE') {
          objectStore.delete(key)
          res.writeHead(204)
          res.end()
        } else {
          res.writeHead(405)
          res.end()
        }
      })
    })

    const s3Port = await getFreePort()
    await new Promise<void>((resolve) => s3Server.listen(s3Port, '127.0.0.1', resolve))

    const prevProvider = fileStorage
    const s3Provider = new S3StorageProvider({
      bucket: 'mentorlink-test-bucket',
      region: 'us-east-1',
      endpoint: `http://127.0.0.1:${s3Port}`,
      forcePathStyle: true,
      accessKeyId: 'test-access-key',
      secretAccessKey: 'test-secret-key',
    })
    prevProvider.setProvider(s3Provider)
    const prevMalwareFlag = process.env['MALWARE_SCANNER_VERIFIED']
    process.env['MALWARE_SCANNER_VERIFIED'] = 'true'

    try {
      const uploader = await User.create({
        name: 'Uploader',
        email: 'uploader@college.edu',
        password: 'StrongPassword123!',
        role: 'SENIOR',
      })
      const token = jwt.sign(
        { userId: uploader._id.toString(), role: 'SENIOR', tokenVersion: 0 },
        env.JWT_SECRET,
        { expiresIn: '1h' }
      )

      const pdfPayload = '%PDF-1.4\nHello S3 Content'
      const uploadRes = await request(app)
        .post('/api/files/upload')
        .set('Authorization', `Bearer ${token}`)
        .field('category', 'RESOURCE')
        .attach('file', Buffer.from(pdfPayload), {
          filename: 'study";guide.pdf',
          contentType: 'application/pdf',
        })
      assert.equal(uploadRes.status, 201)
      const fileId = String(uploadRes.body.data._id)
      const storedKey = String(uploadRes.body.data.storedName)
      assert.equal(await s3Provider.exists(storedKey), true)

      const signedUrl = await s3Provider.getSignedDownloadUrl(storedKey, 'guide.pdf', 120)
      assert.ok(signedUrl && signedUrl.includes('X-Amz-Signature='))

      const downloadRes = await request(app)
        .get(`/api/files/download/${fileId}`)
        .set('Authorization', `Bearer ${token}`)
      assert.equal(downloadRes.status, 200)
      assert.equal(downloadRes.headers['x-content-type-options'], 'nosniff')
      const disp = String(downloadRes.headers['content-disposition'] || '')
      assert.ok(disp.startsWith('attachment; filename="'))
      assert.equal(disp.includes('\r'), false)
      assert.equal(disp.includes('\n'), false)
      assert.equal(disp.endsWith('.pdf"'), true)
      const streamedText = Buffer.isBuffer(downloadRes.body)
        ? downloadRes.body.toString('utf8')
        : String(downloadRes.text ?? '')
      assert.equal(streamedText, pdfPayload)

      // Rollback cleanup if SharedFile.create fails after S3 upload
      const tempRollbackFile = path.join(os.tmpdir(), `rollback-${Date.now()}.txt`)
      fs.writeFileSync(tempRollbackFile, 'Rollback test')
      const fakeMulterFile = {
        originalname: 'rollback.txt',
        filename: 'rollback.txt',
        mimetype: 'text/plain',
        size: 13,
        path: tempRollbackFile,
      } as Express.Multer.File
      const origCreate = SharedFile.create.bind(SharedFile)
      ;(SharedFile as unknown as { create: () => Promise<never> }).create = async () => {
        throw new Error('Simulated DB failure after S3 put')
      }
      try {
        await assert.rejects(() => saveFile(uploader._id.toString(), fakeMulterFile, 'OTHER'))
      } finally {
        ;(SharedFile as unknown as { create: typeof origCreate }).create = origCreate
      }
      // Verify S3 only has the 1 committed object (rollback object was deleted!)
      assert.equal(objectStore.size, 1)

      await deleteFile(fileId, uploader._id.toString(), 'SENIOR')
      assert.equal(objectStore.size, 0)
    } finally {
      if (prevMalwareFlag === undefined) delete process.env['MALWARE_SCANNER_VERIFIED']
      else process.env['MALWARE_SCANNER_VERIFIED'] = prevMalwareFlag
      const { LocalStorageProvider } = await import('../services/storage.service')
      fileStorage.setProvider(new LocalStorageProvider())
      s3Server.closeAllConnections?.()
      await new Promise<void>((resolve) => s3Server.close(() => resolve()))
    }
  })
})
