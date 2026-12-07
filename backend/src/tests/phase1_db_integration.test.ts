import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import mongoose, { Types } from 'mongoose'

import app from '../app'
import { env } from '../config/env'
import User from '../models/User'
import Availability from '../models/Availability'
import Booking from '../models/Booking'
import { clearUserCache } from '../middleware/verifyToken'
import {
  loginUser,
  forgotPasswordUser,
  resetPasswordUser,
  logoutUser,
  getMeUser,
} from '../services/auth.service'
import { updateUserRole, patchUserStatus } from '../services/admin.service'
import {
  createAvailability,
  createBooking,
  updateBookingStatus,
} from '../services/scheduling.service'
import { supportsTransactions, withOptionalTransaction } from '../utils/dbTransaction'
import { runUserBackfillMigration } from '../scripts/migrations/001_backfill_user_status_and_token_version'
import {
  runBookingIndexMigration,
  ACTIVE_BOOKING_INDEX_NAME,
} from '../scripts/migrations/002_booking_partial_unique_index'
import type { JwtPayload } from '../types/auth.types'

function findMongodBinary(): string | null {
  if (process.env['MONGOD_PATH'] && fs.existsSync(process.env['MONGOD_PATH'])) {
    return process.env['MONGOD_PATH']
  }
  const candidates = [
    'C:\\Program Files\\MongoDB\\Server\\8.3\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe',
  ]
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  return null
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 27027
      srv.close(() => resolve(port))
    })
  })
}

async function waitForPort(port: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ok = await new Promise<boolean>((resolve) => {
      const sock = net.createConnection({ port, host: '127.0.0.1' }, () => {
        sock.destroy()
        resolve(true)
      })
      sock.on('error', () => {
        sock.destroy()
        resolve(false)
      })
    })
    if (ok) return
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Timed out waiting for mongod on port ${port}`)
}

const MONGOD_BIN = findMongodBinary()

describe('Phase 1.1 — Isolated MongoDB 8.x ReplicaSet Integration & Concurrency Tests', {
  skip: !MONGOD_BIN && !process.env['TEST_MONGO_URI'],
}, () => {
  let mongodProc: ChildProcess | null = null
  let tempDbDir: string | null = null

  before(async () => {
    let uri = process.env['TEST_MONGO_URI']
    if (!uri) {
      const port = await getFreePort()
      tempDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mentorlink-rs-'))
      mongodProc = spawn(
        MONGOD_BIN!,
        [
          '--replSet',
          'rs0',
          '--port',
          String(port),
          '--dbpath',
          tempDbDir,
          '--bind_ip',
          '127.0.0.1',
          '--quiet',
        ],
        { stdio: 'ignore', windowsHide: true }
      )

      await waitForPort(port)
      const directUri = `mongodb://127.0.0.1:${port}/mentorlink_phase1_test?directConnection=true`
      await mongoose.connect(directUri, { autoIndex: false })
      const adminDb = mongoose.connection.db!.admin()
      await adminDb.command({
        replSetInitiate: {
          _id: 'rs0',
          members: [{ _id: 0, host: `127.0.0.1:${port}` }],
        },
      })

      // Wait for primary election
      const deadline = Date.now() + 15_000
      while (Date.now() < deadline) {
        const hello = await adminDb.command({ hello: 1 })
        if (hello['isWritablePrimary']) break
        await new Promise((r) => setTimeout(r, 200))
      }
      await mongoose.disconnect()
      uri = `mongodb://127.0.0.1:${port}/mentorlink_phase1_test?replicaSet=rs0`
    }

    await mongoose.connect(uri, { autoIndex: false })
    assert.equal(supportsTransactions(), true, 'Expected ReplicaSet transaction support')
  })

  after(async () => {
    await mongoose.disconnect().catch(() => {})
    if (mongodProc && !mongodProc.killed) {
      mongodProc.kill('SIGTERM')
      await new Promise((r) => setTimeout(r, 500))
    }
    if (tempDbDir && fs.existsSync(tempDbDir)) {
      fs.rmSync(tempDbDir, { recursive: true, force: true })
    }
  })

  beforeEach(async () => {
    clearUserCache()
    const db = mongoose.connection.db!
    const cols = await db.listCollections().toArray()
    for (const col of cols) {
      await db.collection(col.name).deleteMany({})
    }
  })

  // ─── Task 3: Migration 002 Safe Index Upgrade & Orphan Reconciliation ─────
  it('Migration 002 upgrades legacy availabilityId_1 index with zero unsafe window and preserves CANCELLED history', async () => {
    const bookingsCol = Booking.collection
    await bookingsCol.dropIndexes().catch(() => {})
    // Simulate legacy unconditional unique index on availabilityId
    await bookingsCol.createIndex({ availabilityId: 1 }, { name: 'availabilityId_1', unique: true })

    const mentorId = new Types.ObjectId()
    const menteeId = new Types.ObjectId()
    const slotId = new Types.ObjectId()
    const orphanSlotId = new Types.ObjectId()
    const oldTime = new Date(Date.now() - 60_000)

    await Availability.collection.insertMany([
      {
        _id: slotId,
        mentorId,
        startTime: new Date(Date.now() + 86_400_000),
        endTime: new Date(Date.now() + 90_000_000),
        isBooked: false,
        createdAt: oldTime,
        updatedAt: oldTime,
      },
      {
        _id: orphanSlotId,
        mentorId,
        startTime: new Date(Date.now() + 172_800_000),
        endTime: new Date(Date.now() + 176_400_000),
        isBooked: true, // orphaned: no active booking exists
        createdAt: oldTime,
        updatedAt: oldTime,
      },
    ])

    await bookingsCol.insertOne({
      mentorId,
      menteeId,
      availabilityId: slotId,
      startTime: new Date(Date.now() + 86_400_000),
      endTime: new Date(Date.now() + 90_000_000),
      status: 'CANCELLED',
      createdAt: oldTime,
      updatedAt: oldTime,
    })

    const dry = await runBookingIndexMigration({ apply: false, orphanGraceMs: 1000 })
    assert.equal(dry.hasLegacyUnconditionalIndex, true)
    assert.equal(dry.hasPartialUniqueIndex, false)
    assert.equal(dry.orphanedBookedSlotsCount, 1)

    const applied = await runBookingIndexMigration({ apply: true, orphanGraceMs: 1000 })
    assert.equal(applied.hasLegacyUnconditionalIndex, false)
    assert.equal(applied.legacyIndexName, 'availabilityId_1')
    assert.equal(applied.hasPartialUniqueIndex, true)
    assert.equal(applied.partialIndexName, ACTIVE_BOOKING_INDEX_NAME)
    assert.equal(applied.reconciledSlotsCount, 1)

    // Verify orphaned slot was freed and CANCELLED booking preserved
    const orphanAfter = await Availability.findById(orphanSlotId).lean()
    assert.equal(orphanAfter?.isBooked, false)
    assert.equal(await Booking.countDocuments({ availabilityId: slotId, status: 'CANCELLED' }), 1)

    // Idempotent re-run
    const secondRun = await runBookingIndexMigration({ apply: true, orphanGraceMs: 1000 })
    assert.equal(secondRun.legacyIndexName, null)
    assert.equal(secondRun.reconciledSlotsCount, 0)
  })

  // ─── Task 3: Migration 001 Safe Backfill & Malformed Guard ───────────────
  it('Migration 001 backfills missing/null fields, preserves suspended/tokenVersion, and skips malformed values', async () => {
    const hash = await bcrypt.hash('Password123!', 10)
    const legacyId = new Types.ObjectId()
    const suspendedId = new Types.ObjectId()
    const versionedId = new Types.ObjectId()
    const malformedId = new Types.ObjectId()

    await User.collection.insertMany([
      { _id: legacyId, name: 'Legacy', email: 'legacy@college.edu', password: hash, role: 'JUNIOR' },
      { _id: suspendedId, name: 'Suspended', email: 'susp@college.edu', password: hash, role: 'SENIOR', isActive: false, tokenVersion: 2 },
      { _id: versionedId, name: 'NullActive', email: 'null@college.edu', password: hash, role: 'ALUMNI', isActive: null, tokenVersion: 5 },
      { _id: malformedId, name: 'Malformed', email: 'bad@college.edu', password: hash, role: 'JUNIOR', isActive: 'yes', tokenVersion: -3 },
    ])

    const dry = await runUserBackfillMigration({ apply: false })
    assert.equal(dry.totalUsers, 4)
    assert.equal(dry.suspendedUsersCount, 1)
    assert.equal(dry.missingIsActiveCount, 1)
    assert.equal(dry.nullIsActiveCount, 1)
    assert.equal(dry.malformedIsActiveCount, 1)
    assert.equal(dry.missingTokenVersionCount, 1)
    assert.equal(dry.malformedTokenVersionCount, 1)

    const applied = await runUserBackfillMigration({ apply: true })
    assert.equal(applied.modifiedIsActiveCount, 2)
    assert.equal(applied.modifiedTokenVersionCount, 1)

    const legacyDoc = await User.collection.findOne({ _id: legacyId })
    const suspendedDoc = await User.collection.findOne({ _id: suspendedId })
    const versionedDoc = await User.collection.findOne({ _id: versionedId })
    const malformedDoc = await User.collection.findOne({ _id: malformedId })

    assert.equal(legacyDoc?.['isActive'], true)
    assert.equal(legacyDoc?.['tokenVersion'], 0)
    assert.equal(suspendedDoc?.['isActive'], false)
    assert.equal(suspendedDoc?.['tokenVersion'], 2)
    assert.equal(versionedDoc?.['isActive'], true)
    assert.equal(versionedDoc?.['tokenVersion'], 5) // preserved!
    assert.equal(malformedDoc?.['isActive'], 'yes') // ambiguous state NOT auto-activated
    assert.equal(malformedDoc?.['tokenVersion'], -3) // malformed NOT overwritten

    // Idempotent second run
    const secondRun = await runUserBackfillMigration({ apply: true })
    assert.equal(secondRun.modifiedIsActiveCount, 0)
    assert.equal(secondRun.modifiedTokenVersionCount, 0)
  })

  // ─── Task 4 & Task 5: Auth, Legacy Users, Revocation, Role Change, Reset ─
  it('authenticates legacy users without isActive, enforces suspension, role change, logout, and atomic password reset', async () => {
    const password = 'StrongPassword123!'
    const hash = await bcrypt.hash(password, 10)
    const legacyId = new Types.ObjectId()
    const adminId = new Types.ObjectId()
    const suspendedId = new Types.ObjectId()

    await User.collection.insertMany([
      { _id: legacyId, name: 'Legacy Student', email: 'leg@college.edu', password: hash, role: 'JUNIOR' },
      { _id: adminId, name: 'Admin', email: 'admin@college.edu', password: hash, role: 'ADMIN', isActive: true, tokenVersion: 0 },
      { _id: suspendedId, name: 'Suspended', email: 'blocked@college.edu', password: hash, role: 'SENIOR', isActive: false, tokenVersion: 0 },
    ])

    // 1. Legacy user login + protected REST endpoints succeed (NO 403!)
    const loginRes = await loginUser({ email: 'leg@college.edu', password })
    assert.equal(loginRes.user.isActive, true)
    const resMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginRes.token}`)
    assert.equal(resMe.status, 200)

    const resChat = await request(app)
      .get('/api/chat/conversations')
      .set('Authorization', `Bearer ${loginRes.token}`)
    assert.equal(resChat.status, 200)

    // 2. Suspended user login & token rejected with 403
    await assert.rejects(() => loginUser({ email: 'blocked@college.edu', password }))
    const suspendedToken = jwt.sign(
      { userId: suspendedId.toString(), role: 'SENIOR', tokenVersion: 0 } satisfies JwtPayload,
      env.JWT_SECRET,
      { expiresIn: '1h' }
    )
    const blockedRes = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${suspendedToken}`)
    assert.equal(blockedRes.status, 403)

    // 3. Role change immediately invalidates previous JWT via tokenVersion + cache eviction
    await updateUserRole(adminId.toString(), legacyId.toString(), 'SENIOR')
    const afterRoleRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginRes.token}`)
    assert.equal(afterRoleRes.status, 401)

    // Re-login after role change -> tokenVersion=1, role=SENIOR
    const login2 = await loginUser({ email: 'leg@college.edu', password })
    assert.equal(login2.user.role, 'SENIOR')
    const me2 = await getMeUser(legacyId.toString(), 'JUNIOR') // simulate stale role in JWT
    assert.ok(me2.token, 'Expected refreshed token when tokenRole !== DB role')

    // 4. Logout immediately revokes token
    await logoutUser(legacyId.toString())
    const afterLogoutRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${login2.token}`)
    assert.equal(afterLogoutRes.status, 401)

    // 5. Forgot + concurrent double Reset Password -> only 1 succeeds, old tokens invalidated
    const login3 = await loginUser({ email: 'leg@college.edu', password })
    const forgot = await forgotPasswordUser({ email: 'leg@college.edu' })
    assert.ok(forgot.resetToken)

    const [r1, r2] = await Promise.allSettled([
      resetPasswordUser({ token: forgot.resetToken!, password: 'NewStrongPassword456!' }),
      resetPasswordUser({ token: forgot.resetToken!, password: 'NewStrongPassword456!' }),
    ])
    const successes = [r1, r2].filter((r) => r.status === 'fulfilled')
    const failures = [r1, r2].filter((r) => r.status === 'rejected')
    assert.equal(successes.length, 1)
    assert.equal(failures.length, 1)

    const afterResetRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${login3.token}`)
    assert.equal(afterResetRes.status, 401)

    // 6. Account suspension immediately revokes active token (bypassing 30s cache via evictUserCache)
    const login4 = await loginUser({ email: 'leg@college.edu', password: 'NewStrongPassword456!' })
    // Prime cache first
    const beforeSuspendRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${login4.token}`)
    assert.equal(beforeSuspendRes.status, 200)

    await patchUserStatus(adminId.toString(), legacyId.toString(), false)
    const afterSuspendRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${login4.token}`)
    assert.equal(afterSuspendRes.status, 403)

    // 7. Reactivation bumps tokenVersion -> stale token rejected with 401; deleted user rejected with 401 after cache eviction
    await patchUserStatus(adminId.toString(), legacyId.toString(), true)
    const afterReactivateStaleRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${login4.token}`)
    assert.equal(afterReactivateStaleRes.status, 401)

    const login5 = await loginUser({ email: 'leg@college.edu', password: 'NewStrongPassword456!' })
    await User.deleteOne({ _id: legacyId })
    clearUserCache()
    const afterDeleteRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${login5.token}`)
    assert.equal(afterDeleteRes.status, 401)
  })

  // ─── Task 2 & Task 4: Transaction Atomicity & Booking Concurrency ─────────
  it('enforces single-winner concurrent bookings, transaction rollback, cancellation + rebooking, and overlap locking', async () => {
    // Ensure partial unique index is built cleanly on the test DB
    await runBookingIndexMigration({ apply: true, orphanGraceMs: 0 })

    const mentor = await User.create({
      name: 'Mentor',
      email: 'mentor@college.edu',
      password: 'StrongPassword123!',
      role: 'SENIOR',
    })
    const mentees = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        User.create({
          name: `Mentee ${i}`,
          email: `mentee${i}@college.edu`,
          password: 'StrongPassword123!',
          role: 'JUNIOR',
        })
      )
    )

    const baseStart = new Date(Date.now() + 86_400_000)
    const baseEnd = new Date(Date.now() + 90_000_000)

    // 1. Concurrent overlapping createAvailability -> exactly 1 succeeds
    const availAttempts = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        createAvailability(
          mentor._id.toString(),
          new Date(baseStart.getTime() + i * 60_000),
          new Date(baseEnd.getTime() + i * 60_000)
        )
      )
    )
    const availSuccesses = availAttempts.filter((a) => a.status === 'fulfilled')
    const availConflicts = availAttempts.filter((a) => a.status === 'rejected')
    assert.equal(availSuccesses.length, 1)
    assert.equal(availConflicts.length, 4)

    const slot = (availSuccesses[0] as PromiseFulfilledResult<InstanceType<typeof Availability>>).value

    // 2. Concurrent createBooking (10 mentees racing for 1 slot) -> exactly 1 succeeds
    const bookingAttempts = await Promise.allSettled(
      mentees.map((m) => createBooking(m._id.toString(), slot._id.toString(), 'Help please'))
    )
    const bookedOk = bookingAttempts.filter((b) => b.status === 'fulfilled')
    const bookedFail = bookingAttempts.filter((b) => b.status === 'rejected')
    assert.equal(bookedOk.length, 1)
    assert.equal(bookedFail.length, 9)
    assert.equal(await Booking.countDocuments({ availabilityId: slot._id, status: 'CONFIRMED' }), 1)

    const firstBooking = (bookedOk[0] as PromiseFulfilledResult<{ _id: Types.ObjectId; menteeId: { _id: Types.ObjectId } }>).value!

    // 3. Cancel booking -> Availability freed, CANCELLED record preserved -> Rebook succeeds
    await updateBookingStatus(
      firstBooking._id.toString(),
      firstBooking.menteeId._id.toString(),
      'JUNIOR',
      'CANCELLED',
      'Rescheduling'
    )
    const slotAfterCancel = await Availability.findById(slot._id).lean()
    assert.equal(slotAfterCancel?.isBooked, false)

    const rebooked = await createBooking(mentees[1]!._id.toString(), slot._id.toString(), 'Second try')
    assert.ok(rebooked)
    assert.equal(await Booking.countDocuments({ availabilityId: slot._id }), 2)
    assert.equal(await Booking.countDocuments({ availabilityId: slot._id, status: 'CANCELLED' }), 1)
    assert.equal(await Booking.countDocuments({ availabilityId: slot._id, status: 'CONFIRMED' }), 1)

    // 4. Invalid status transitions rejected
    await assert.rejects(
      () =>
        updateBookingStatus(
          firstBooking._id.toString(),
          mentor._id.toString(),
          'SENIOR',
          'CONFIRMED'
        ),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400
    )

    // 5. Partial unique index rejects duplicate active booking directly in DB
    await assert.rejects(
      () =>
        Booking.create({
          mentorId: mentor._id,
          menteeId: mentees[2]!._id,
          availabilityId: slot._id,
          startTime: baseStart,
          endTime: baseEnd,
          status: 'CONFIRMED',
        }),
      (err: unknown) => (err as { code?: number }).code === 11000
    )

    // 6. Transaction rollback verification: simulated mid-transaction error leaves Availability untouched
    const rollbackSlot = await createAvailability(
      mentor._id.toString(),
      new Date(Date.now() + 172_800_000),
      new Date(Date.now() + 176_400_000)
    )
    await assert.rejects(() =>
      withOptionalTransaction(async (session) => {
        await Availability.updateOne(
          { _id: rollbackSlot._id },
          { $set: { isBooked: true } },
          { session: session ?? undefined }
        )
        throw new Error('Simulated crash mid-transaction')
      })
    )
    const afterRollback = await Availability.findById(rollbackSlot._id).lean()
    assert.equal(afterRollback?.isBooked, false)

    // 7. Concurrent cancellation + rebooking race maintains strict Availability/Booking invariant
    const raceSlot = await createAvailability(
      mentor._id.toString(),
      new Date(Date.now() + 259_200_000),
      new Date(Date.now() + 262_800_000)
    )
    const initialRaceBooking = (await createBooking(
      mentees[3]!._id.toString(),
      raceSlot._id.toString(),
      'Initial booking'
    )) as unknown as { _id: Types.ObjectId }

    const [cancelRace, rebookRace] = await Promise.allSettled([
      updateBookingStatus(
        initialRaceBooking._id.toString(),
        mentees[3]!._id.toString(),
        'JUNIOR',
        'CANCELLED',
        'Cancel race'
      ),
      createBooking(mentees[4]!._id.toString(), raceSlot._id.toString(), 'Concurrent rebook race'),
    ])
    assert.equal(cancelRace.status, 'fulfilled')
    const activeAfterRace = await Booking.countDocuments({
      availabilityId: raceSlot._id,
      status: { $ne: 'CANCELLED' },
    })
    const cancelledAfterRace = await Booking.countDocuments({
      availabilityId: raceSlot._id,
      status: 'CANCELLED',
    })
    const raceSlotFinal = await Availability.findById(raceSlot._id).lean()
    assert.equal(cancelledAfterRace, 1)
    assert.ok(activeAfterRace <= 1)
    if (rebookRace.status === 'fulfilled') {
      assert.equal(activeAfterRace, 1)
      assert.equal(raceSlotFinal?.isBooked, true)
    } else {
      assert.equal(activeAfterRace, 0)
      assert.equal(raceSlotFinal?.isBooked, false)
    }
  })
})
