import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import mongoose, { Types } from 'mongoose'

import User from '../models/User'
import MentorshipRequest from '../models/MentorshipRequest'
import Mentorship from '../models/Mentorship'
import Conversation, { buildParticipantKey } from '../models/Conversation'
import Message from '../models/Message'
import Availability from '../models/Availability'
import Booking from '../models/Booking'
import Notification from '../models/Notification'
import NotificationOutbox from '../models/NotificationOutbox'
import UserBlock from '../models/UserBlock'
import AuditLog from '../models/AuditLog'
import {
  withOptionalTransaction,
  TransientTransactionConflictError,
  MAX_TX_CONFLICT_ATTEMPTS,
} from '../utils/dbTransaction'
import { getOrCreateConversation, saveMessageIdempotent } from '../services/chat.service'
import { sendRequest, acceptRequest } from '../services/mentorship.service'
import { blockUser, isBlockedBetween } from '../services/block.service'
import { createAvailability, createBooking } from '../services/scheduling.service'
import { patchUserStatus, updateUserRole } from '../services/admin.service'
import {
  enqueueTransactionalNotification,
  processPendingNotificationOutbox,
  createNotification,
} from '../services/notification.service'
import { findMongodBinary, startIsolatedReplicaSet, type IsolatedReplicaSetHandle } from './helpers/isolatedDb'

const MONGOD_BIN = findMongodBinary()

describe(
  'Phase B6/B7 — Transaction Recovery, Block Session Propagation & Outbox Hardening',
  { skip: !MONGOD_BIN && !process.env['TEST_MONGO_URI'] },
  () => {
    let dbHandle: IsolatedReplicaSetHandle | null = null

    before(async () => {
      dbHandle = await startIsolatedReplicaSet('mentorlink_phase6_tx_test')
    })

    after(async () => {
      if (dbHandle) await dbHandle.stop()
    })

    beforeEach(async () => {
      await Promise.all([
        User.deleteMany({}),
        MentorshipRequest.deleteMany({}),
        Mentorship.deleteMany({}),
        Conversation.deleteMany({}),
        Message.deleteMany({}),
        Availability.deleteMany({}),
        Booking.deleteMany({}),
        Notification.deleteMany({}),
        NotificationOutbox.deleteMany({}),
        UserBlock.deleteMany({}),
        AuditLog.deleteMany({}),
      ])
    })

    async function seedUsers() {
      return User.create([
        { name: 'Junior User', email: 'jr@tx.edu', password: 'Password123!', role: 'JUNIOR', isActive: true },
        { name: 'Mentor User', email: 'sr@tx.edu', password: 'Password123!', role: 'SENIOR', isActive: true },
        { name: 'Junior Two', email: 'jr2@tx.edu', password: 'Password123!', role: 'JUNIOR', isActive: true },
        { name: 'Admin One', email: 'adm1@tx.edu', password: 'Password123!', role: 'ADMIN', isActive: true },
        { name: 'Admin Two', email: 'adm2@tx.edu', password: 'Password123!', role: 'ADMIN', isActive: true },
      ])
    }

    it('reproduces server-side transaction abort on raw E11000 and proves getOrCreateConversation never queries aborted sessions and recovers via bounded retry', async () => {
      const [junior, mentor] = await seedUsers()
      const key = buildParticipantKey(junior!._id.toString(), mentor!._id.toString())

      // 1. Original defect proof: E11000 inside an active session aborts tx -> subsequent session query throws code 251 (NoSuchTransaction)
      await Conversation.create({ participants: [junior!._id, mentor!._id], participantKey: key })
      const rawSession = await mongoose.startSession()
      try {
        rawSession.startTransaction()
        await assert.rejects(
          () =>
            Conversation.collection.insertOne(
              { participants: [junior!._id, mentor!._id], participantKey: key },
              { session: rawSession }
            ),
          (err: unknown) => (err as { code?: number })?.code === 11000
        )
        await assert.rejects(
          () => Conversation.findOne({ participantKey: key }).session(rawSession),
          (err: unknown) =>
            (err as { code?: number })?.code === 251 ||
            (err as { codeName?: string })?.codeName === 'NoSuchTransaction'
        )
        await rawSession.abortTransaction().catch(() => {})
      } finally {
        await rawSession.endSession()
      }

      // Reset conversation & test fixed bounded whole-tx recovery WITHOUT querying aborted session
      await Conversation.deleteMany({})
      const req = await MentorshipRequest.create({
        menteeId: junior!._id,
        mentorId: mentor!._id,
        status: 'PENDING',
      })

      // Monkey-patch Conversation.findOneAndUpdate ONCE to simulate an external E11000 participantKey race on attempt 1
      const origFindOneAndUpdate = Conversation.findOneAndUpdate.bind(Conversation)
      let simulatedCollisionOnce = false
      const findOneAndUpdateStub = function (this: unknown, ...args: unknown[]) {
        if (!simulatedCollisionOnce) {
          simulatedCollisionOnce = true
          // Commit competing conversation outside the tx, then throw E11000 with participantKey keyPattern
          const pending = Promise.resolve(origFindOneAndUpdate(...(args as [never, never, never])).session(null)).then(() => {
            const dupErr = Object.assign(
              new Error('E11000 duplicate key error collection: conversations index: participantKey_unique'),
              { code: 11000, keyPattern: { participantKey: 1 } }
            )
            throw dupErr
          })
          const chainable = {
            populate: () => chainable,
            session: () => chainable,
            then: pending.then.bind(pending),
            catch: pending.catch.bind(pending),
          }
          return chainable
        }
        return origFindOneAndUpdate(...(args as [never, never, never]))
      }
      ;(Conversation as unknown as { findOneAndUpdate: unknown }).findOneAndUpdate = findOneAndUpdateStub

      try {
        // Spy NotificationOutbox count before/after retry to ensure retry does not duplicate outbox docs
        const accepted = await acceptRequest(mentor!._id.toString(), req._id.toString())
        assert.equal(simulatedCollisionOnce, true)
        assert.equal(accepted.request.status, 'ACCEPTED')
        assert.equal(accepted.mentorship.status, 'ACTIVE')
      } finally {
        ;(Conversation as unknown as { findOneAndUpdate: unknown }).findOneAndUpdate = origFindOneAndUpdate
      }

      assert.equal(await Conversation.countDocuments({ participantKey: key }), 1)
      assert.equal(await Mentorship.countDocuments({ menteeId: junior!._id, mentorId: mentor!._id }), 1)
      assert.equal(
        await NotificationOutbox.countDocuments({
          recipientId: junior!._id,
          type: 'REQUEST_ACCEPTED',
        }),
        1,
        'Bounded retry must commit exactly 1 NotificationOutbox entry without duplicates'
      )
    })

    it('enforces bounded retry exhaustion and refuses to retry unrelated duplicate-key errors', async () => {
      let attemptCount = 0
      await assert.rejects(
        () =>
          withOptionalTransaction(async () => {
            attemptCount++
            throw new TransientTransactionConflictError('Persistent simulated participantKey conflict')
          }),
        (err: unknown) =>
          err instanceof TransientTransactionConflictError &&
          err.statusCode === 409 &&
          err.code === 'TX_RETRY_EXHAUSTED'
      )
      assert.equal(attemptCount, MAX_TX_CONFLICT_ATTEMPTS)

      // Unrelated E11000 (not participantKey) must NOT trigger retry loop and must propagate immediately
      const origFindOneAndUpdate = Conversation.findOneAndUpdate.bind(Conversation)
      let unrelatedAttempts = 0
      ;(Conversation as unknown as { findOneAndUpdate: unknown }).findOneAndUpdate = () => {
        unrelatedAttempts++
        const err = Object.assign(
          new Error('E11000 duplicate key error index: mentorshipId_1'),
          { code: 11000, keyPattern: { mentorshipId: 1 } }
        )
        throw err
      }
      const [junior, mentor] = await seedUsers()
      try {
        await assert.rejects(
          () =>
            withOptionalTransaction(async (session) =>
              getOrCreateConversation(junior!._id.toString(), mentor!._id.toString(), { session })
            ),
          (err: unknown) => (err as { code?: number })?.code === 11000
        )
        assert.equal(unrelatedAttempts, 1, 'Unrelated E11000 must fail immediately on attempt 1 without retrying')
      } finally {
        ;(Conversation as unknown as { findOneAndUpdate: unknown }).findOneAndUpdate = origFindOneAndUpdate
      }
    })

    it('recovers cleanly in non-transactional getOrCreateConversation on participantKey E11000 and handles concurrent calls', async () => {
      const [junior, mentor] = await seedUsers()
      const key = buildParticipantKey(junior!._id.toString(), mentor!._id.toString())

      // Concurrent non-transactional getOrCreateConversation calls
      const created = await Promise.all(
        Array.from({ length: 6 }, () =>
          getOrCreateConversation(junior!._id.toString(), mentor!._id.toString())
        )
      )
      const uniqueIds = new Set(created.map((c) => c?._id?.toString()))
      assert.equal(uniqueIds.size, 1)
      assert.equal(await Conversation.countDocuments({ participantKey: key }), 1)

      // Direct non-tx participantKey E11000 simulation returns existing winner without abort errors
      await Conversation.deleteMany({})
      const existingWinner = await Conversation.create({
        participants: [junior!._id, mentor!._id],
        participantKey: key,
      })
      const origFindOne = Conversation.findOne.bind(Conversation)
      let skipFirstLookup = true
      ;(Conversation as unknown as { findOne: unknown }).findOne = (...args: unknown[]) => {
        if (skipFirstLookup) {
          skipFirstLookup = false
          return {
            populate: () => ({
              session: () => Promise.resolve(null),
              then: (resolve: (v: null) => void) => resolve(null),
            }),
          }
        }
        return origFindOne(...(args as [never]))
      }
      try {
        const recovered = await getOrCreateConversation(junior!._id.toString(), mentor!._id.toString())
        assert.equal(recovered?._id.toString(), existingWinner._id.toString())
      } finally {
        ;(Conversation as unknown as { findOne: unknown }).findOne = origFindOne
      }
    })

    it('handles concurrent mentorship acceptance racing with direct conversation creation, duplicate prevention, rollback & auth', async () => {
      const [junior, mentor, junior2] = await seedUsers()
      const req1 = await sendRequest(junior!._id.toString(), mentor!._id.toString(), 'Req 1')

      // Concurrently accept 5 times + direct getOrCreateConversation race
      const outcomes = await Promise.allSettled([
        acceptRequest(mentor!._id.toString(), req1._id.toString()),
        acceptRequest(mentor!._id.toString(), req1._id.toString()),
        acceptRequest(mentor!._id.toString(), req1._id.toString()),
        getOrCreateConversation(junior!._id.toString(), mentor!._id.toString()),
        getOrCreateConversation(mentor!._id.toString(), junior!._id.toString()),
      ])

      const acceptWins = outcomes.slice(0, 3).filter((o) => o.status === 'fulfilled')
      assert.equal(acceptWins.length, 1)
      assert.equal(outcomes[3]?.status, 'fulfilled')
      assert.equal(outcomes[4]?.status, 'fulfilled')

      const key = buildParticipantKey(junior!._id.toString(), mentor!._id.toString())
      assert.equal(await Conversation.countDocuments({ participantKey: key }), 1)
      assert.equal(await Mentorship.countDocuments({ menteeId: junior!._id, mentorId: mentor!._id }), 1)

      // Duplicate active mentorship blocked even with distinct accepted requestId
      const reqDup = await MentorshipRequest.create({
        menteeId: junior!._id,
        mentorId: mentor!._id,
        status: 'ACCEPTED',
      })
      await assert.rejects(
        () =>
          Mentorship.create({
            menteeId: junior!._id,
            mentorId: mentor!._id,
            requestId: reqDup._id,
            status: 'ACTIVE',
          }),
        /E11000/
      )

      // Authorization enforcement preserved (non-mentor / wrong mentor cannot accept)
      const req2 = await sendRequest(junior2!._id.toString(), mentor!._id.toString(), 'Req 2')
      await assert.rejects(() => acceptRequest(junior!._id.toString(), req2._id.toString()), {
        statusCode: 403,
      })

      // Forced rollback leaves zero partial state
      const abortId = new Types.ObjectId()
      await assert.rejects(
        () =>
          withOptionalTransaction(async (session) => {
            await Availability.create(
              [
                {
                  _id: abortId,
                  mentorId: mentor!._id,
                  startTime: new Date(Date.now() + 7200_000),
                  endTime: new Date(Date.now() + 10800_000),
                },
              ],
              session ? { session } : undefined
            )
            throw new Error('Forced rollback')
          }),
        /Forced rollback/
      )
      assert.equal(await Availability.findById(abortId).lean(), null)
    })

    it('propagates sessions into isBlockedBetween and safely serializes concurrent blockUser vs acceptRequest and conversation creation', async () => {
      const [junior, mentor] = await seedUsers()
      const req = await sendRequest(junior!._id.toString(), mentor!._id.toString(), 'Pending req before block')

      // Verify in-session isBlockedBetween reads transactionally without error
      await withOptionalTransaction(async (session) => {
        const blocked = await isBlockedBetween(junior!._id.toString(), mentor!._id.toString(), session)
        assert.equal(blocked, false)
      })

      // Race blockUser (transactional: UserBlock + cancel PENDING requests) vs acceptRequest
      const [blockOutcome, acceptOutcome] = await Promise.allSettled([
        blockUser(mentor!._id.toString(), 'SENIOR', junior!._id.toString(), 'Abuse block'),
        acceptRequest(mentor!._id.toString(), req._id.toString()),
      ])
      assert.equal(blockOutcome.status, 'fulfilled')
      assert.equal(await UserBlock.countDocuments({ blockerId: mentor!._id, blockedId: junior!._id }), 1)

      // Request & mentorship invariant: if block committed cancellation first, accept must NOT leave ACTIVE mentorship with CANCELLED req
      const reqDoc = await MentorshipRequest.findById(req._id).lean()
      const activeMentorshipCount = await Mentorship.countDocuments({ requestId: req._id, status: 'ACTIVE' })
      if (acceptOutcome.status === 'rejected') {
        assert.equal(reqDoc?.status, 'CANCELLED')
        assert.equal(activeMentorshipCount, 0)
      } else {
        assert.equal(reqDoc?.status, 'ACCEPTED')
        assert.equal(activeMentorshipCount, 1)
      }

      // Any subsequent accept/sendRequest/conversation/message must reject with 403
      await assert.rejects(
        () => getOrCreateConversation(junior!._id.toString(), mentor!._id.toString()),
        (err: unknown) => (err as { statusCode?: number })?.statusCode === 403
      )
      await assert.rejects(
        () => sendRequest(junior!._id.toString(), mentor!._id.toString(), 'Blocked req'),
        (err: unknown) => (err as { statusCode?: number })?.statusCode === 403
      )
    })

    it('verifies outbox crash recovery (inserted Notification before SENT update), concurrent outbox workers, message idempotency, booking & last-admin protection', async () => {
      const [junior, mentor, junior2, admin1, admin2] = await seedUsers()

      // 1. Worker interruption recovery: Notification exists before NotificationOutbox transitions to SENT
      const crashKey = 'crash-recovery-key-1'
      await withOptionalTransaction(async (session) => {
        await enqueueTransactionalNotification(
          junior!._id.toString(),
          'SYSTEM',
          'Crash Recovery Alert',
          'Inserted before worker crash',
          '/notifications',
          {},
          { dedupeKey: crashKey, session }
        )
      })
      // Simulate worker persisted Notification directly before crashing prior to entry.status = 'SENT'
      await Notification.create({
        userId: junior!._id,
        type: 'SYSTEM',
        title: 'Crash Recovery Alert',
        body: 'Inserted before worker crash',
        dedupeKey: crashKey,
      })
      const outboxBeforeRecovery = await NotificationOutbox.findOne({ recipientId: junior!._id, dedupeKey: crashKey }).lean()
      assert.equal(outboxBeforeRecovery?.status, 'PENDING')

      const recoveryResult = await processPendingNotificationOutbox(25)
      assert.equal(recoveryResult.sent, 1)
      assert.equal(recoveryResult.failed, 0)
      const outboxAfterRecovery = await NotificationOutbox.findOne({ recipientId: junior!._id, dedupeKey: crashKey }).lean()
      assert.equal(outboxAfterRecovery?.status, 'SENT')
      assert.equal(await Notification.countDocuments({ userId: junior!._id, dedupeKey: crashKey }), 1)

      // 2. Concurrent replay / multi-worker createNotification deduplication
      await Promise.all(
        Array.from({ length: 5 }, () =>
          createNotification(
            junior2!._id.toString(),
            'SYSTEM',
            'Concurrent Replay',
            'Should deduplicate',
            '/notifications',
            {},
            { dedupeKey: 'concurrent-notif-1' }
          )
        )
      )
      assert.equal(
        await Notification.countDocuments({ userId: junior2!._id, dedupeKey: 'concurrent-notif-1' }),
        1
      )

      // 3. Message idempotency under concurrency
      const conv = await getOrCreateConversation(junior!._id.toString(), mentor!._id.toString())
      // Unblock not needed (never blocked mentor/junior? Wait — junior & mentor WERE blocked in previous test? Clear blocks if any; beforeEach cleared!)
      const msgResults = await Promise.all(
        Array.from({ length: 4 }, () =>
          saveMessageIdempotent(conv!._id.toString(), mentor!._id.toString(), 'Idempotent msg', 'cid-b6')
        )
      )
      assert.equal(msgResults.filter((m) => !m.duplicate).length, 1)
      assert.equal(await Message.countDocuments({ conversationId: conv!._id, clientMessageId: 'cid-b6' }), 1)

      // 4. Double-booking prevention
      const slot = await createAvailability(
        mentor!._id.toString(),
        new Date(Date.now() + 86_400_000),
        new Date(Date.now() + 90_000_000)
      )
      const bookRaces = await Promise.allSettled([
        createBooking(junior!._id.toString(), slot._id.toString(), 'Race 1'),
        createBooking(junior2!._id.toString(), slot._id.toString(), 'Race 2'),
      ])
      assert.equal(bookRaces.filter((b) => b.status === 'fulfilled').length, 1)
      assert.equal(await Booking.countDocuments({ availabilityId: slot._id }), 1)

      // 5. Last-admin protection
      const adminRaces = await Promise.allSettled([
        patchUserStatus(admin1!._id.toString(), admin2!._id.toString(), false, 'corr-1'),
        updateUserRole(admin2!._id.toString(), admin1!._id.toString(), 'JUNIOR', 'corr-2'),
      ])
      assert.equal(adminRaces.filter((a) => a.status === 'fulfilled').length, 1)
      assert.equal(await User.countDocuments({ role: 'ADMIN', isActive: { $ne: false } }), 1)
    })
  }
)
