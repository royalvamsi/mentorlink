import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import request from 'supertest'

import app from '../app'
import { env } from '../config/env'
import { clearUserCache } from '../middleware/verifyToken'
import User from '../models/User'
import Profile from '../models/Profile'
import Mentorship from '../models/Mentorship'
import MentorshipRequest from '../models/MentorshipRequest'
import Conversation from '../models/Conversation'
import Message from '../models/Message'
import Goal from '../models/Goal'
import { Post, Comment } from '../models/Forum'
import Booking from '../models/Booking'
import Feedback from '../models/Feedback'
import Notification from '../models/Notification'
import NotificationOutbox from '../models/NotificationOutbox'

import { getMentors, getMentorById } from '../services/mentor.service'
import { getMatchedMentors, getMatchingCacheSize, evictMatchingCache } from '../services/matching.service'
import { updateMyProfile } from '../services/profile.service'
import { globalSearch } from '../services/search.service'
import {
  sendRequest,
  acceptRequest,
  rejectRequest,
  endMentorship,
} from '../services/mentorship.service'
import { getOrCreateConversation, getMessages, saveMessageIdempotent } from '../services/chat.service'
import {
  createGoal,
  getGoalById,
  toggleMilestone,
  addMilestone,
  updateGoal,
} from '../services/goal.service'
import {
  createPost,
  toggleUpvotePost,
  toggleLockPost,
  addComment,
  deleteComment,
} from '../services/forum.service'
import { submitFeedback, getUserAverageRating } from '../services/feedback.service'
import { submitReport, patchUserStatus } from '../services/admin.service'
import {
  enqueueTransactionalNotification,
  processPendingNotificationOutbox,
  markRead,
} from '../services/notification.service'
import { createAvailability, createBooking, updateBookingStatus } from '../services/scheduling.service'
import { runPhase3IndexesMigration } from '../scripts/migrations/003_phase2_and_3_indexes_and_backfill'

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
  const bootstrapClient = await mongoose
    .createConnection(`mongodb://127.0.0.1:${port}/admin`, {
      directConnection: true,
      serverSelectionTimeoutMS: 5000,
    })
    .asPromise()

  try {
    await bootstrapClient.db!.admin().command({
      replSetInitiate: {
        _id: 'rs0',
        members: [{ _id: 0, host: `127.0.0.1:${port}` }],
      },
    })
  } catch (err: unknown) {
    if ((err as { codeName?: string }).codeName !== 'AlreadyInitialized') throw err
  } finally {
    await bootstrapClient.close()
  }

  for (let i = 0; i < 40; i += 1) {
    try {
      await mongoose.connect(
        `mongodb://127.0.0.1:${port}/mentorlink_phase3_test?replicaSet=rs0`,
        { autoIndex: true, serverSelectionTimeoutMS: 2000 }
      )
      await Promise.all([
        User.syncIndexes(),
        Profile.syncIndexes(),
        Mentorship.syncIndexes(),
        MentorshipRequest.syncIndexes(),
        Conversation.syncIndexes(),
        Message.syncIndexes(),
        Goal.syncIndexes(),
        Post.syncIndexes(),
        Comment.syncIndexes(),
        Booking.syncIndexes(),
        Feedback.syncIndexes(),
        Notification.syncIndexes(),
        NotificationOutbox.syncIndexes(),
      ])
      return
    } catch {
      await mongoose.disconnect().catch(() => {})
      await new Promise((r) => setTimeout(r, 250))
    }
  }
  throw new Error('Replica set failed to reach PRIMARY state')
}

describe('Phase 3 — Discovery, RBAC, Lifecycle, Conversations, Goals, Forums, Feedback, Outbox & Migrations', () => {
  const mongodBin = findMongodBinary()
  let mongodProc: ChildProcess | null = null
  let dbDir = ''

  before(async () => {
    if (!mongodBin) throw new Error('Local mongod binary required for Phase 3 integration tests')
    const mongoPort = await getFreePort()
    dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mentorlink-phase3-rs-'))
    mongodProc = spawn(
      mongodBin,
      ['--dbpath', dbDir, '--port', String(mongoPort), '--bind_ip', '127.0.0.1', '--replSet', 'rs0'],
      { stdio: 'ignore' }
    )
    await waitForPort(mongoPort)
    await initReplicaSetAndConnect(mongoPort)
  })

  after(async () => {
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
    evictMatchingCache()
    const db = mongoose.connection.db
    if (db) {
      const cols = await db.listCollections().toArray()
      for (const c of cols) {
        await db.collection(c.name).deleteMany({})
      }
    }
  })

  // ─── Suite 1: Discovery, Role Eligibility, Search, Matching Cache & RBAC ──
  it('excludes suspended/ADMIN users from discovery/search/matching, paginates cleanly, and invalidates matching cache', async () => {
    const [junior, senior, alumni, suspendedMentor, admin] = await Promise.all([
      User.create({ name: 'Junior', email: 'jun@edu.org', password: 'StrongPassword123!', role: 'JUNIOR' }),
      User.create({ name: 'Alice Senior', email: 'asen@edu.org', password: 'StrongPassword123!', role: 'SENIOR' }),
      User.create({ name: 'Bob Alumni', email: 'balum@edu.org', password: 'StrongPassword123!', role: 'ALUMNI' }),
      User.create({ name: 'Suspended Mentor', email: 'susp@edu.org', password: 'StrongPassword123!', role: 'SENIOR', isActive: false }),
      User.create({ name: 'Platform Admin', email: 'adm@edu.org', password: 'StrongPassword123!', role: 'ADMIN' }),
    ])

    await Promise.all([
      Profile.create({ userId: junior._id, skills: ['TypeScript'], department: 'CS' }),
      Profile.create({ userId: senior._id, skills: ['TypeScript', 'React'], department: 'CS' }),
      Profile.create({ userId: alumni._id, skills: ['Python'], department: 'ECE' }),
      Profile.create({ userId: suspendedMentor._id, skills: ['TypeScript'], department: 'CS' }),
      Profile.create({ userId: admin._id, skills: ['TypeScript'], department: 'CS' }),
    ])

    // 1. Directory hides suspendedMentor & admin; role filter works cleanly
    const allMentors = await getMentors({ page: 1, limit: 10 })
    assert.equal(allMentors.total, 2)
    assert.deepEqual(
      allMentors.mentors.map((m) => m.userId).sort(),
      [senior._id.toString(), alumni._id.toString()].sort()
    )

    const onlySenior = await getMentors({ role: 'SENIOR', page: 1, limit: 10 })
    assert.equal(onlySenior.total, 1)
    assert.equal(onlySenior.mentors[0]!.userId, senior._id.toString())

    await assert.rejects(
      () => getMentors({ role: 'ADMIN' }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400
    )
    await assert.rejects(
      () => getMentorById(suspendedMentor._id.toString()),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 404
    )
    await assert.rejects(
      () => getMentorById(admin._id.toString()),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 404
    )

    // 2. Search hides suspended & admin
    const searchRes = await globalSearch('TypeScript', junior._id.toString(), 'mentors')
    assert.equal(searchRes.total, 1)
    assert.equal(searchRes.results[0]!.id, senior._id.toString())

    // 3. Matching excludes ADMIN & suspendedMentor; invalidates cache when mentor updates profile or admin suspends
    const initialMatches = await getMatchedMentors(junior._id.toString(), 10)
    assert.equal(initialMatches.length, 2)
    assert.equal(initialMatches.some((m) => m.mentorId === admin._id.toString()), false)
    assert.equal(initialMatches.some((m) => m.mentorId === suspendedMentor._id.toString()), false)
    assert.equal(getMatchingCacheSize(), 1)

    await updateMyProfile(alumni._id.toString(), { skills: ['TypeScript', 'Python'] })
    assert.equal(getMatchingCacheSize(), 0)

    await getMatchedMentors(junior._id.toString(), 10)
    assert.equal(getMatchingCacheSize(), 1)

    await patchUserStatus(admin._id.toString(), alumni._id.toString(), false)
    assert.equal(getMatchingCacheSize(), 0)
    const afterSuspendMatches = await getMatchedMentors(junior._id.toString(), 10)
    assert.equal(afterSuspendMatches.length, 1)

    // 4. ADMIN cannot hit mentor-only endpoints via HTTP routes
    const adminToken = jwt.sign(
      { userId: admin._id.toString(), role: 'ADMIN', tokenVersion: 0 },
      env.JWT_SECRET,
      { expiresIn: '1h' }
    )
    const adminAvailRes = await request(app)
      .post('/api/scheduling/availability')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ startTime: new Date(Date.now() + 86_400_000), endTime: new Date(Date.now() + 90_000_000) })
    assert.equal(adminAvailRes.status, 403)
  })

  // ─── Suite 2: Mentorship Lifecycle, Concurrency, Termination & Conversations ──
  it('enforces single-winner request/acceptance concurrency, ending, re-requesting, and canonical conversations', async () => {
    const [mentee, mentor, seniorAsMentee] = await Promise.all([
      User.create({ name: 'Mentee', email: 'me@edu.org', password: 'StrongPassword123!', role: 'JUNIOR' }),
      User.create({ name: 'Mentor', email: 'mr@edu.org', password: 'StrongPassword123!', role: 'SENIOR' }),
      User.create({ name: 'Senior Learner', email: 'sl@edu.org', password: 'StrongPassword123!', role: 'SENIOR' }),
    ])

    // 1. Concurrent duplicate sendRequest -> 1 succeeds, 4 fail (409)
    const reqRaces = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        sendRequest(mentee._id.toString(), mentor._id.toString(), 'Guidance')
      )
    )
    assert.equal(reqRaces.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(reqRaces.filter((r) => r.status === 'rejected').length, 4)
    assert.equal(
      await MentorshipRequest.countDocuments({ menteeId: mentee._id, mentorId: mentor._id, status: 'PENDING' }),
      1
    )

    const reqDoc = (reqRaces.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ _id: mongoose.Types.ObjectId }>).value

    // 2. Unauthorized reject / accept blocked
    await assert.rejects(
      () => acceptRequest(mentee._id.toString(), reqDoc._id.toString()),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    )

    // 3. Concurrent double acceptRequest -> 1 wins, 1 canonical conversation created
    const acceptRaces = await Promise.allSettled([
      acceptRequest(mentor._id.toString(), reqDoc._id.toString()),
      acceptRequest(mentor._id.toString(), reqDoc._id.toString()),
    ])
    assert.equal(acceptRaces.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(acceptRaces.filter((r) => r.status === 'rejected').length, 1)
    assert.equal(await Mentorship.countDocuments({ menteeId: mentee._id, mentorId: mentor._id, status: 'ACTIVE' }), 1)
    assert.equal(await Conversation.countDocuments({}), 1)

    const mentorship = await Mentorship.findOne({ menteeId: mentee._id, status: 'ACTIVE' })

    // 4. Dual mentor/mentee behavior for SENIOR preserved cleanly
    const seniorReq = await sendRequest(seniorAsMentee._id.toString(), mentor._id.toString(), 'Peer mentorship')
    await rejectRequest(mentor._id.toString(), seniorReq._id.toString())

    // 5. Concurrent getOrCreateConversation -> single canonical conversation, zero duplicates
    const convRaces = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        getOrCreateConversation(
          i % 2 === 0 ? mentee._id.toString() : mentor._id.toString(),
          i % 2 === 0 ? mentor._id.toString() : mentee._id.toString()
        )
      )
    )
    const uniqueConvIds = new Set(convRaces.map((c) => c!._id.toString()))
    assert.equal(uniqueConvIds.size, 1)
    assert.equal(await Conversation.countDocuments({}), 1)

    // Same-millisecond message delta catchup safety ($gte + afterId)
    const convId = Array.from(uniqueConvIds)[0]!
    const m1 = await saveMessageIdempotent(convId, mentee._id.toString(), 'First msg', 'delta-1')
    const m2 = await saveMessageIdempotent(convId, mentor._id.toString(), 'Second msg', 'delta-2')
    const msg1CreatedAt = String((m1.message as { createdAt: Date }).createdAt.toISOString())
    const catchupViaAfterOnly = await getMessages(convId, mentee._id.toString(), 1, 50, msg1CreatedAt)
    assert.ok(catchupViaAfterOnly.some((m) => String(m._id) === String(m2.message!['_id'])))

    // 6. End mentorship -> preserves historical row (ENDED), frees pair to initiate future mentorship
    const ended = await endMentorship(
      mentee._id.toString(),
      'JUNIOR',
      mentorship!._id.toString(),
      'Graduated'
    )
    assert.equal(ended.status, 'ENDED')
    assert.ok(ended.endedAt)
    assert.equal(
      await Notification.countDocuments({ userId: mentor._id, type: 'MENTORSHIP_ENDED' }),
      1
    )

    // Ending again rejected (invalid state transition)
    await assert.rejects(
      () => endMentorship(mentor._id.toString(), 'SENIOR', mentorship!._id.toString()),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400
    )

    // Re-requesting after ENDED succeeds cleanly while historical ENDED doc stays preserved
    const newReq = await sendRequest(mentee._id.toString(), mentor._id.toString(), 'New term!')
    await acceptRequest(mentor._id.toString(), newReq._id.toString())
    assert.equal(await Mentorship.countDocuments({ menteeId: mentee._id, mentorId: mentor._id }), 2)
  })

  // ─── Suite 3: Goals, Forums, Feedback, Reports & Outbox Reliability ──────
  it('enforces goal reopening, ended-mentorship goal lock, atomic forum upvotes/cascade delete, feedback eligibility & outbox', async () => {
    const [mentee, mentor, admin, outsider] = await Promise.all([
      User.create({ name: 'Mentee', email: 'gme@edu.org', password: 'StrongPassword123!', role: 'JUNIOR' }),
      User.create({ name: 'Mentor', email: 'gmr@edu.org', password: 'StrongPassword123!', role: 'SENIOR' }),
      User.create({ name: 'Admin', email: 'gadm@edu.org', password: 'StrongPassword123!', role: 'ADMIN' }),
      User.create({ name: 'Outsider', email: 'gout@edu.org', password: 'StrongPassword123!', role: 'JUNIOR' }),
    ])

    const reqDoc = await sendRequest(mentee._id.toString(), mentor._id.toString())
    const { mentorship } = await acceptRequest(mentor._id.toString(), reqDoc._id.toString())

    // 1. Goal lifecycle: completion -> uncheck milestone reopens & clears completedAt -> add milestone reopens
    const goal = await createGoal(mentee._id.toString(), {
      title: 'Master Node',
      mentorshipId: mentorship._id.toString(),
      milestones: [{ title: 'Step 1' }],
    })
    assert.ok(await getGoalById(goal._id.toString(), mentor._id.toString())) // Mentor can view shared mentorship goal
    await assert.rejects(
      () => getGoalById(goal._id.toString(), outsider._id.toString()),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    )

    const completedGoal = await toggleMilestone(
      goal._id.toString(),
      String(goal.milestones[0]!._id),
      mentee._id.toString()
    )
    assert.equal(completedGoal.status, 'COMPLETED')
    assert.ok(completedGoal.completedAt)

    const reopenedByToggle = await toggleMilestone(
      goal._id.toString(),
      String(goal.milestones[0]!._id),
      mentee._id.toString()
    )
    assert.equal(reopenedByToggle.status, 'NOT_STARTED')
    assert.equal(reopenedByToggle.completedAt, undefined)

    await toggleMilestone(goal._id.toString(), String(goal.milestones[0]!._id), mentee._id.toString())
    const reopenedByAdd = await addMilestone(goal._id.toString(), mentee._id.toString(), 'Step 2')
    assert.equal(reopenedByAdd.status, 'IN_PROGRESS')
    assert.equal(reopenedByAdd.completedAt, undefined)
    assert.equal(reopenedByAdd.progress, 50)

    await assert.rejects(
      () => updateGoal(goal._id.toString(), mentee._id.toString(), { progress: 150 }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400
    )

    // Ending mentorship locks further goal mutations while keeping goal readable
    await endMentorship(mentee._id.toString(), 'JUNIOR', mentorship._id.toString())
    await assert.rejects(
      () => addMilestone(goal._id.toString(), mentee._id.toString(), 'Blocked after end'),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400
    )

    // 2. Forum: atomic upvotes, locked post block, cross-post parent block, cascade child reply deletion, report target validation
    const post = await createPost(mentor._id.toString(), 'Career Tips', 'Body content here', 'CAREER', ['career'])
    const postId = String(post!['_id'])
    const secondPost = await createPost(mentee._id.toString(), 'Other Post', 'Other body', 'GENERAL', [])
    const secondPostId = String(secondPost!['_id'])

    // Toggle upvote idempotently without duplicate entries
    const up1 = await toggleUpvotePost(postId, mentee._id.toString())
    assert.equal(up1.upvotes, 1)
    assert.equal(up1.upvoted, true)
    const up2 = await toggleUpvotePost(postId, mentee._id.toString())
    assert.equal(up2.upvotes, 0)
    assert.equal(up2.upvoted, false)

    const parentComment = await addComment(postId, mentee._id.toString(), 'Top-level comment')
    const parentId = String(parentComment!['_id'])
    await addComment(postId, outsider._id.toString(), 'Nested child reply', parentId)

    // Reject cross-post parentCommentId spoofing
    await assert.rejects(
      () => addComment(secondPostId, mentee._id.toString(), 'Cross-post hijack', parentId),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400
    )

    // Deleting parent comment cascades nested child & zeroes commentCount cleanly
    await deleteComment(parentId, mentee._id.toString(), 'JUNIOR')
    assert.equal(await Comment.countDocuments({ postId: new mongoose.Types.ObjectId(postId) }), 0)
    const updatedPost = await Post.findById(postId).lean()
    assert.equal(updatedPost?.commentCount, 0)

    // Locked post rejects comments
    await toggleLockPost(postId)
    await assert.rejects(
      () => addComment(postId, mentee._id.toString(), 'Blocked by lock'),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400
    )

    // Invalid report target rejected with 404; valid post report accepted
    await assert.rejects(
      () => submitReport(mentee._id.toString(), 'POST', new mongoose.Types.ObjectId().toString(), 'SPAM'),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 404
    )
    const validReport = await submitReport(mentee._id.toString(), 'POST', postId, 'SPAM')
    assert.ok(validReport._id)

    // 3. Feedback eligibility, duplicate prevention, and real average aggregation
    const slot = await createAvailability(
      mentor._id.toString(),
      new Date(Date.now() + 86_400_000),
      new Date(Date.now() + 90_000_000)
    )
    const booking = await createBooking(mentee._id.toString(), slot._id.toString())

    // Cannot review CONFIRMED session before COMPLETED
    await assert.rejects(
      () => submitFeedback(booking!._id.toString(), mentee._id.toString(), 5, 'Too early'),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400
    )

    await updateBookingStatus(booking!._id.toString(), mentor._id.toString(), 'SENIOR', 'COMPLETED')
    await submitFeedback(booking!._id.toString(), mentee._id.toString(), 5, 'Great guidance!')

    // Duplicate feedback blocked (409)
    await assert.rejects(
      () => submitFeedback(booking!._id.toString(), mentee._id.toString(), 4, 'Duplicate'),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 409
    )

    const ratingSummary = await getUserAverageRating(mentor._id.toString())
    assert.equal(ratingSummary.avgRating, 5)
    assert.equal(ratingSummary.count, 1)

    // 4. Transactional notification outbox deduplication & ownership checks
    await enqueueTransactionalNotification(
      mentor._id.toString(),
      'SYSTEM',
      'Outbox Test',
      'Retryable notification',
      undefined,
      undefined,
      { dedupeKey: 'unique-outbox-1' }
    )
    await enqueueTransactionalNotification(
      mentor._id.toString(),
      'SYSTEM',
      'Outbox Test',
      'Retryable notification',
      undefined,
      undefined,
      { dedupeKey: 'unique-outbox-1' }
    )
    const outboxStats = await processPendingNotificationOutbox(10)
    assert.equal(outboxStats.sent, 1)
    assert.equal(
      await Notification.countDocuments({ userId: mentor._id, dedupeKey: 'unique-outbox-1' }),
      1
    )

    // Only recipient can mark notification read (outsider cannot mark mentor's notification read)
    const notif = await Notification.findOne({ userId: mentor._id, dedupeKey: 'unique-outbox-1' })
    const unauthorizedMark = await markRead(notif!._id.toString(), outsider._id.toString())
    assert.equal(unauthorizedMark, null)
    const authorizedMark = await markRead(notif!._id.toString(), mentor._id.toString())
    assert.equal(authorizedMark?.read, true)
    assert.ok(admin)
  })

  // ─── Suite 4: Migration 003 Safety, Duplicate Protection & Idempotency ─────
  it('Migration 003 backfills canonical participantKey safely, blocks on duplicates without deleting, and is idempotent', async () => {
    const [u1, u2, u3] = await Promise.all([
      User.create({ name: 'U1', email: 'u1@edu.org', password: 'StrongPassword123!', role: 'JUNIOR' }),
      User.create({ name: 'U2', email: 'u2@edu.org', password: 'StrongPassword123!', role: 'SENIOR' }),
      User.create({ name: 'U3', email: 'u3@edu.org', password: 'StrongPassword123!', role: 'SENIOR' }),
    ])

    // Insert legacy 2-party conversation without participantKey
    await Conversation.collection.insertOne({
      participants: [u1._id, u2._id],
      lastMessage: 'Legacy history',
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    const dry1 = await runPhase3IndexesMigration({ apply: false })
    assert.equal(dry1.mode, 'dry-run')
    assert.equal(dry1.conversationsNeedingParticipantKey, 1)
    assert.equal(dry1.duplicateConversationPairs, 0)

    const applied = await runPhase3IndexesMigration({ apply: true })
    assert.equal(applied.mode, 'apply')
    assert.equal(applied.backfilledConversations, 1)
    assert.equal(applied.indexesEnsured, true)

    // Idempotent re-run succeeds with 0 additional backfills
    const applied2 = await runPhase3IndexesMigration({ apply: true })
    assert.equal(applied2.backfilledConversations, 0)

    // Duplicate conversation pair blocks apply cleanly WITHOUT deleting either conversation
    await Conversation.collection.dropIndex('participantKey_unique')
    await Conversation.collection.insertMany([
      { participants: [u1._id, u3._id], createdAt: new Date(), updatedAt: new Date() },
      { participants: [u3._id, u1._id], createdAt: new Date(), updatedAt: new Date() },
    ])
    await assert.rejects(() => runPhase3IndexesMigration({ apply: true }), /aborted due to pre-existing duplicates/)
    assert.equal(await Conversation.collection.countDocuments({ participants: { $all: [u1._id, u3._id] } }), 2)
  })
})
