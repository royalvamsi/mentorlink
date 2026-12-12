/**
 * Opt-In Live Atlas Transaction Regression Harness (`mentorlink_tx_verify` ONLY)
 *
 * Explicitly tests MentorLink's ACID transaction workflows, Phase B6 E11000
 * bounded recovery, block session propagation, outbox crash recovery, and
 * cross-process concurrency directly against the isolated `mentorlink_tx_verify`
 * Atlas database.
 *
 * Safety rules:
 *  - NEVER invoked by `npm test` or CI.
 *  - Requires BOTH `--confirm-tx-verify` and `--env-file=<path>`.
 *  - Refuses execution unless URI & connected DB equal `mentorlink_tx_verify`.
 *  - Disables external email & S3 storage side effects.
 *  - Preserves existing synthetic data using unique per-run fixture tags.
 *
 * Usage (from `backend/`):
 *   npx tsx src/scripts/verifyAtlasTransactions.ts --env-file=C:\...\tx-verify\.env.tx-verify --confirm-tx-verify
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { spawn } from 'node:child_process'
import mongoose from 'mongoose'
import { buildParticipantKey } from '../models/Conversation'
import { registerAllModels } from '../models/registerAllModels'
import { verifyMigrationTarget } from '../utils/migrationGuard'
import { loadScriptDatabaseEnv } from '../utils/scriptEnv'

const ALLOWED_TARGET_DB = 'mentorlink_tx_verify'

interface WorkerArgs {
  mode: string
  payload: Record<string, unknown>
}

function getArgValue(args: string[], prefix: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (!arg) continue
    if (arg === prefix) {
      return args[i + 1]?.trim()
    }
    if (arg.startsWith(`${prefix}=`)) {
      return arg.slice(`${prefix}=`.length).trim()
    }
  }
  return undefined
}

function buildIsolatedRuntimeEnv(mongoUri: string, envFilePath: string): NodeJS.ProcessEnv {
  const cleanEnv: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'],
    SystemRoot: process.env['SystemRoot'],
    COMSPEC: process.env['COMSPEC'],
    TEMP: process.env['TEMP'],
    TMP: process.env['TMP'],
    HOME: process.env['HOME'],
    USERPROFILE: process.env['USERPROFILE'],
    DOTENV_CONFIG_PATH: envFilePath,
    NODE_ENV: 'production',
    MONGO_URI: mongoUri,
    JWT_SECRET: 'isolated-tx-verify-ephemeral-secret-32chars!!',
    CLIENT_ORIGIN: 'http://localhost:5173',
    COOKIE_ONLY_AUTH: 'true',
  }

  Object.assign(process.env, cleanEnv)
  for (const key of [
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_SECURE',
    'SMTP_USER',
    'SMTP_PASS',
    'RESEND_API_KEY',
    'STORAGE_BUCKET',
    'STORAGE_REGION',
    'STORAGE_ENDPOINT',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
  ]) {
    delete process.env[key]
  }
  return cleanEnv
}

function spawnSelfWorker(
  envFilePath: string,
  worker: WorkerArgs,
  isolatedEnv: NodeJS.ProcessEnv
): Promise<Record<string, unknown>> {
  const tsxCli = path.resolve(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs')
  const scriptPath = path.resolve(process.cwd(), 'src', 'scripts', 'verifyAtlasTransactions.ts')

  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        tsxCli,
        scriptPath,
        `--env-file=${envFilePath}`,
        '--confirm-tx-verify',
        `--worker=${worker.mode}`,
        `--payload=${JSON.stringify(worker.payload)}`,
      ],
      {
        cwd: process.cwd(),
        env: isolatedEnv,
        windowsHide: true,
      }
    )

    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`Worker ${worker.mode} exited ${code}: ${stderr.trim()}`))
        return
      }
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean)
      const lastLine = lines[lines.length - 1] ?? '{}'
      try {
        resolve(JSON.parse(lastLine) as Record<string, unknown>)
      } catch {
        reject(new Error(`Invalid JSON from worker ${worker.mode}: ${stdout}`))
      }
    })
  })
}

async function runWorker(mode: string, payload: Record<string, unknown>): Promise<void> {
  const { createAvailability } = await import('../services/scheduling.service')
  const { acceptRequest } = await import('../services/mentorship.service')
  const { patchUserStatus, updateUserRole } = await import('../services/admin.service')

  const startedAt = Date.now()
  try {
    if (mode === 'createAvailability') {
      const slot = await createAvailability(
        String(payload['mentorId']),
        new Date(String(payload['startIso'])),
        new Date(String(payload['endIso']))
      )
      console.log(JSON.stringify({ ok: true, id: slot._id.toString(), ms: Date.now() - startedAt }))
      return
    }

    if (mode === 'acceptRequest') {
      const res = await acceptRequest(String(payload['mentorId']), String(payload['requestId']))
      console.log(
        JSON.stringify({
          ok: true,
          mentorshipId: res.mentorship._id.toString(),
          ms: Date.now() - startedAt,
        })
      )
      return
    }

    if (mode === 'patchUserStatus') {
      const user = await patchUserStatus(
        String(payload['adminId']),
        String(payload['targetId']),
        Boolean(payload['isActive']),
        String(payload['correlationId'])
      )
      console.log(JSON.stringify({ ok: true, userId: user._id.toString(), ms: Date.now() - startedAt }))
      return
    }

    if (mode === 'updateUserRole') {
      const roleVal = String(payload['role'])
      if (
        roleVal !== 'JUNIOR' &&
        roleVal !== 'SENIOR' &&
        roleVal !== 'ALUMNI' &&
        roleVal !== 'ADMIN'
      ) {
        throw new Error(`Invalid role argument: ${roleVal}`)
      }
      const user = await updateUserRole(
        String(payload['adminId']),
        String(payload['targetId']),
        roleVal,
        String(payload['correlationId'])
      )
      console.log(JSON.stringify({ ok: true, userId: user._id.toString(), ms: Date.now() - startedAt }))
      return
    }

    throw new Error(`Unsupported worker mode: ${mode}`)
  } catch (err: unknown) {
    const e = err as { statusCode?: number; code?: number | string; codeName?: string; message?: string }
    console.log(
      JSON.stringify({
        ok: false,
        statusCode: e?.statusCode ?? null,
        code: e?.code ?? null,
        codeName: e?.codeName ?? null,
        message: e?.message ?? String(err),
      })
    )
  }
}

async function runSuite(
  envFilePath: string,
  isolatedEnv: NodeJS.ProcessEnv
): Promise<Record<string, unknown>> {
  const {
    MAX_TX_CONFLICT_ATTEMPTS,
    TransientTransactionConflictError,
    supportsTransactions,
    withOptionalTransaction,
  } = await import('../utils/dbTransaction')
  const { getOrCreateConversation, saveMessageIdempotent } = await import(
    '../services/chat.service'
  )
  const { createAvailability, createBooking, updateBookingStatus } = await import(
    '../services/scheduling.service'
  )
  const { acceptRequest, sendRequest } = await import('../services/mentorship.service')
  const { blockUser } = await import('../services/block.service')
  const {
    enqueueTransactionalNotification,
    processPendingNotificationOutbox,
  } = await import('../services/notification.service')

  const User = (await import('../models/User')).default
  const Availability = (await import('../models/Availability')).default
  const Booking = (await import('../models/Booking')).default
  const MentorshipRequest = (await import('../models/MentorshipRequest')).default
  const Mentorship = (await import('../models/Mentorship')).default
  const Conversation = (await import('../models/Conversation')).default
  const Message = (await import('../models/Message')).default
  const Notification = (await import('../models/Notification')).default
  const NotificationOutbox = (await import('../models/NotificationOutbox')).default
  const UserBlock = (await import('../models/UserBlock')).default
  const AuditLog = (await import('../models/AuditLog')).default

  assert.equal(supportsTransactions(), true, 'Atlas ReplicaSet transactions required')
  const db = mongoose.connection.db
  if (!db) throw new Error('Active MongoDB database handle unavailable')

  const runTag = `b7reg-${Date.now()}`
  const report: Record<string, unknown> = {
    database: db.databaseName,
    runTag,
    timestamp: new Date().toISOString(),
  }

  // Create isolated synthetic accounts for this regression run only
  const [mentor, junior1, junior2, junior3] = await User.create([
    {
      name: `B7 Mentor ${runTag}`,
      email: `${runTag}.mentor@tx.invalid`,
      password: '$2b$12$syntheticRegressionPlaceholderHash00000000000000000000',
      role: 'SENIOR',
      isActive: true,
      tokenVersion: 0,
    },
    {
      name: `B7 Junior1 ${runTag}`,
      email: `${runTag}.jr1@tx.invalid`,
      password: '$2b$12$syntheticRegressionPlaceholderHash00000000000000000000',
      role: 'JUNIOR',
      isActive: true,
      tokenVersion: 0,
    },
    {
      name: `B7 Junior2 ${runTag}`,
      email: `${runTag}.jr2@tx.invalid`,
      password: '$2b$12$syntheticRegressionPlaceholderHash00000000000000000000',
      role: 'JUNIOR',
      isActive: true,
      tokenVersion: 0,
    },
    {
      name: `B7 Junior3 ${runTag}`,
      email: `${runTag}.jr3@tx.invalid`,
      password: '$2b$12$syntheticRegressionPlaceholderHash00000000000000000000',
      role: 'JUNIOR',
      isActive: true,
      tokenVersion: 0,
    },
  ])

  const mentorId = mentor!._id.toString()
  const junior1Id = junior1!._id.toString()
  const junior2Id = junior2!._id.toString()
  const junior3Id = junior3!._id.toString()

  // ATX-01: Multi-process concurrent availability creation + ScheduleLock verification
  const t01 = Date.now()
  const baseMs = Date.now() + 30 * 24 * 60 * 60 * 1000
  const startIso = new Date(baseMs).toISOString()
  const endIso = new Date(baseMs + 60 * 60 * 1000).toISOString()
  const [wSlot1, wSlot2] = await Promise.all([
    spawnSelfWorker(
      envFilePath,
      { mode: 'createAvailability', payload: { mentorId, startIso, endIso } },
      isolatedEnv
    ),
    spawnSelfWorker(
      envFilePath,
      { mode: 'createAvailability', payload: { mentorId, startIso, endIso } },
      isolatedEnv
    ),
  ])
  const atx01Slots = await Availability.countDocuments({ mentorId: mentor!._id })
  const scheduleLockDoc = await db.collection('schedulelocks').findOne({ _id: mentor!._id as never })
  report['ATX_01'] = {
    pass:
      [wSlot1, wSlot2].filter((w) => w['ok']).length === 1 &&
      [wSlot1, wSlot2].filter((w) => !w['ok']).length === 1 &&
      atx01Slots === 1 &&
      Boolean(scheduleLockDoc),
    durationMs: Date.now() - t01,
    slotsCreated: atx01Slots,
    hasScheduleLock: Boolean(scheduleLockDoc),
  }

  // ATX-02: Concurrent double-booking prevention, cancel & rebook
  const t02 = Date.now()
  const slot = await Availability.findOne({ mentorId: mentor!._id }).lean()
  assert.ok(slot, 'Expected created slot for ATX-02')
  const [b1, b2] = await Promise.allSettled([
    createBooking(junior1Id, slot._id.toString()),
    createBooking(junior2Id, slot._id.toString()),
  ])
  const bWins = [b1, b2].filter((r) => r.status === 'fulfilled')
  assert.equal(bWins.length, 1, 'Exactly 1 concurrent booking should succeed')
  const winnerBooking = (
    bWins[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof createBooking>>>
  ).value
  assert.ok(winnerBooking, 'Expected winning booking document')
  const menteePop = winnerBooking.menteeId as unknown as { _id?: { toString(): string } } | { toString(): string }
  const winnerOwnerId =
    typeof menteePop === 'object' && menteePop !== null && '_id' in menteePop && menteePop._id
      ? menteePop._id.toString()
      : menteePop.toString()
  const otherBookerId = winnerOwnerId === junior1Id ? junior2Id : junior1Id
  const cancelled = await updateBookingStatus(
    winnerBooking._id.toString(),
    winnerOwnerId,
    'JUNIOR',
    'CANCELLED',
    'ATX-02 cancel check'
  )
  const rebooked = await createBooking(otherBookerId, slot._id.toString())
  assert.ok(rebooked, 'Expected rebooked booking document')
  const activeBookingsForSlot = await Booking.countDocuments({
    availabilityId: slot._id,
    status: { $ne: 'CANCELLED' },
  })
  const totalBookingsForSlot = await Booking.countDocuments({ availabilityId: slot._id })
  report['ATX_02'] = {
    pass:
      bWins.length === 1 &&
      cancelled.status === 'CANCELLED' &&
      rebooked.status === 'CONFIRMED' &&
      activeBookingsForSlot === 1 &&
      totalBookingsForSlot === 2,
    durationMs: Date.now() - t02,
    activeBookingsForSlot,
    totalBookingsForSlot,
  }

  // ATX-03: Forced error inside transaction -> 100% rollback
  const t03 = Date.now()
  const rbSlot = await createAvailability(
    mentorId,
    new Date(baseMs + 3 * 60 * 60 * 1000),
    new Date(baseMs + 4 * 60 * 60 * 1000)
  )
  await assert.rejects(() =>
    withOptionalTransaction(async (session) => {
      await Availability.updateOne(
        { _id: rbSlot._id, isBooked: false },
        { $set: { isBooked: true } },
        { session: session ?? undefined }
      )
      await Booking.create(
        [
          {
            availabilityId: rbSlot._id,
            menteeId: junior1!._id,
            mentorId: mentor!._id,
            status: 'CONFIRMED',
          },
        ],
        { session: session ?? undefined }
      )
      await enqueueTransactionalNotification(
        junior1Id,
        'BOOKING_CONFIRMED',
        'Should Rollback',
        'Simulated rollback',
        '/scheduling',
        {},
        { dedupeKey: `atx03-${runTag}`, session }
      )
      throw new Error('ATX_03_FORCED_ROLLBACK')
    })
  )
  const rbSlotAfter = await Availability.findById(rbSlot._id).lean()
  const rbBookings = await Booking.countDocuments({ availabilityId: rbSlot._id })
  const rbOutbox = await NotificationOutbox.countDocuments({ dedupeKey: `atx03-${runTag}` })
  report['ATX_03'] = {
    pass: rbSlotAfter?.isBooked === false && rbBookings === 0 && rbOutbox === 0,
    durationMs: Date.now() - t03,
  }

  // ATX-04: Multi-process acceptRequest racing with direct getOrCreateConversation
  const t04 = Date.now()
  const req04 = await MentorshipRequest.create({
    menteeId: junior1!._id,
    mentorId: mentor!._id,
    status: 'PENDING',
  })
  const [accRes, convRes] = await Promise.all([
    spawnSelfWorker(
      envFilePath,
      { mode: 'acceptRequest', payload: { mentorId, requestId: req04._id.toString() } },
      isolatedEnv
    ),
    getOrCreateConversation(junior1Id, mentorId),
  ])
  assert.ok(convRes, 'Expected created/found conversation in ATX-04')
  const pKey04 = buildParticipantKey(junior1Id, mentorId)
  const convCount04 = await Conversation.countDocuments({ participantKey: pKey04 })
  const msCount04 = await Mentorship.countDocuments({ menteeId: junior1!._id, mentorId: mentor!._id })
  report['ATX_04'] = {
    pass: Boolean(accRes['ok']) && Boolean(convRes._id) && convCount04 === 1 && msCount04 === 1,
    durationMs: Date.now() - t04,
    convCount04,
    msCount04,
  }

  // ATX-04B (Phase B6): Mid-transaction E11000 recovery without NoSuchTransaction (251) + retry exhaustion
  const t04b = Date.now()
  const req04b = await MentorshipRequest.create({
    menteeId: junior2!._id,
    mentorId: mentor!._id,
    status: 'PENDING',
  })
  const origFindOneAndUpdate = Conversation.findOneAndUpdate.bind(Conversation)
  let injectedCollisionOnce = false
  const collidingStub = function (this: unknown, ...args: unknown[]) {
    if (!injectedCollisionOnce) {
      injectedCollisionOnce = true
      const pending = Promise.resolve(
        origFindOneAndUpdate(...(args as [never, never, never])).session(null)
      ).then(() => {
        throw Object.assign(
          new Error('E11000 duplicate key error collection: conversations index: participantKey_unique'),
          { code: 11000, keyPattern: { participantKey: 1 } }
        )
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
  ;(Conversation as unknown as { findOneAndUpdate: unknown }).findOneAndUpdate = collidingStub
  let recovered04b: boolean
  try {
    const acc04b = await acceptRequest(mentorId, req04b._id.toString())
    recovered04b = acc04b.request.status === 'ACCEPTED' && acc04b.mentorship.status === 'ACTIVE'
  } finally {
    ;(Conversation as unknown as { findOneAndUpdate: unknown }).findOneAndUpdate = origFindOneAndUpdate
  }
  const pKey04b = buildParticipantKey(junior2Id, mentorId)
  const convCount04b = await Conversation.countDocuments({ participantKey: pKey04b })
  const msCount04b = await Mentorship.countDocuments({ menteeId: junior2!._id, mentorId: mentor!._id })

  let exhaustAttempts = 0
  let caughtExhaust409 = false
  try {
    await withOptionalTransaction(async () => {
      exhaustAttempts++
      throw new TransientTransactionConflictError('Persistent live conflict')
    })
  } catch (err: unknown) {
    caughtExhaust409 =
      err instanceof TransientTransactionConflictError &&
      err.statusCode === 409 &&
      err.code === 'TX_RETRY_EXHAUSTED'
  }
  report['ATX_04B_B6_E11000_RECOVERY'] = {
    pass:
      injectedCollisionOnce &&
      recovered04b &&
      convCount04b === 1 &&
      msCount04b === 1 &&
      exhaustAttempts === MAX_TX_CONFLICT_ATTEMPTS &&
      caughtExhaust409,
    durationMs: Date.now() - t04b,
    exhaustAttempts,
    caughtExhaust409,
  }

  // ATX-04C (Phase B6): Concurrent blockUser vs acceptRequest with session propagation
  const t04c = Date.now()
  const req04c = await MentorshipRequest.create({
    menteeId: junior3!._id,
    mentorId: mentor!._id,
    status: 'PENDING',
  })
  const [blockSettled, acceptSettled] = await Promise.allSettled([
    blockUser(mentorId, 'SENIOR', junior3Id, 'Live B7 race check'),
    acceptRequest(mentorId, req04c._id.toString()),
  ])
  const req04cAfter = await MentorshipRequest.findById(req04c._id).lean()
  const ms04cAfter = await Mentorship.countDocuments({ menteeId: junior3!._id, mentorId: mentor!._id })
  const blockDoc04c = await UserBlock.findOne({ blockerId: mentor!._id, blockedId: junior3!._id }).lean()
  const blockAudit04c = await AuditLog.countDocuments({
    action: 'USER_BLOCKED',
    actorId: mentorId,
    targetId: junior3Id,
  })
  let postBlockRejects403 = false
  try {
    await getOrCreateConversation(junior3Id, mentorId)
  } catch (err: unknown) {
    postBlockRejects403 = (err as { statusCode?: number })?.statusCode === 403
  }
  try {
    await sendRequest(junior3Id, mentorId, 'Should reject 403')
    postBlockRejects403 = false
  } catch (err: unknown) {
    postBlockRejects403 = postBlockRejects403 && (err as { statusCode?: number })?.statusCode === 403
  }
  const consistentRaceOutcome =
    acceptSettled.status === 'rejected'
      ? req04cAfter?.status === 'CANCELLED' && ms04cAfter === 0
      : req04cAfter?.status === 'ACCEPTED' && ms04cAfter === 1
  report['ATX_04C_BLOCK_SESSION_RACE'] = {
    pass:
      blockSettled.status === 'fulfilled' &&
      consistentRaceOutcome &&
      Boolean(blockDoc04c) &&
      blockAudit04c === 1 &&
      postBlockRejects403,
    durationMs: Date.now() - t04c,
    acceptOutcome: acceptSettled.status,
    postBlockRejects403,
  }

  // ATX-05: Concurrent duplicate messages using same clientMessageId
  const t05 = Date.now()
  const clientMsgId = `atx05-msg-${runTag}`
  const convId04 = convRes._id.toString()
  const [m1, m2, m3] = await Promise.all([
    saveMessageIdempotent(convId04, junior1Id, 'Live msg', clientMsgId),
    saveMessageIdempotent(convId04, junior1Id, 'Live msg', clientMsgId),
    saveMessageIdempotent(convId04, junior1Id, 'Live msg', clientMsgId),
  ])
  const m1Id = (m1.message as { _id: { toString(): string } })._id.toString()
  const m2Id = (m2.message as { _id: { toString(): string } })._id.toString()
  const m3Id = (m3.message as { _id: { toString(): string } })._id.toString()
  const msgCount05 = await Message.countDocuments({ conversationId: convRes._id, clientMessageId: clientMsgId })
  report['ATX_05'] = {
    pass: m1Id === m2Id && m2Id === m3Id && msgCount05 === 1,
    durationMs: Date.now() - t05,
  }

  // ATX-06: Outbox crash recovery (Notification inserted prior to SENT) + concurrent workers
  const t06 = Date.now()
  const crashKey = `atx06-crash-${runTag}`
  await withOptionalTransaction(async (session) => {
    await enqueueTransactionalNotification(
      junior1Id,
      'SYSTEM',
      'Crash-recovered notif',
      'Already inserted before worker crash',
      '/notifications',
      {},
      { dedupeKey: crashKey, session }
    )
  })
  await Notification.create({
    userId: junior1!._id,
    type: 'SYSTEM',
    title: 'Crash-recovered notif',
    body: 'Already inserted before worker crash',
    read: false,
    dedupeKey: crashKey,
  })
  const [wA, wB] = await Promise.all([
    processPendingNotificationOutbox(20),
    processPendingNotificationOutbox(20),
  ])
  const crashOutboxAfter = await NotificationOutbox.findOne({ dedupeKey: crashKey }).lean()
  const crashNotifCount = await Notification.countDocuments({ userId: junior1!._id, dedupeKey: crashKey })
  report['ATX_06_OUTBOX_CRASH_AND_CONCURRENCY'] = {
    pass:
      crashOutboxAfter?.status === 'SENT' &&
      crashNotifCount === 1 &&
      wA.failed === 0 &&
      wB.failed === 0,
    durationMs: Date.now() - t06,
    workerA: wA,
    workerB: wB,
  }

  // ATX-07: Concurrent last-admin suspension/demotion across independent processes (synthetic admins ONLY)
  const t07 = Date.now()
  const existingActiveAdmins = await User.find({ role: 'ADMIN', isActive: { $ne: false } }).lean()
  const neededAdmins = Math.max(0, 2 - existingActiveAdmins.length)
  const createdAdmins =
    neededAdmins > 0
      ? await User.create(
          Array.from({ length: neededAdmins }, (_, idx) => ({
            name: `B7 Admin ${idx} ${runTag}`,
            email: `${runTag}.admin${idx}@tx.invalid`,
            password: '$2b$12$syntheticRegressionPlaceholderHash00000000000000000000',
            role: 'ADMIN' as const,
            isActive: true,
            tokenVersion: 0,
          }))
        )
      : []
  const twoAdmins = [...existingActiveAdmins, ...createdAdmins.map((a) => a.toObject())].slice(0, 2)
  assert.equal(twoAdmins.length, 2, 'Expected 2 synthetic active admins for ATX-07 race')

  const [admW1, admW2] = await Promise.all([
    spawnSelfWorker(
      envFilePath,
      {
        mode: 'patchUserStatus',
        payload: {
          adminId: twoAdmins[0]!._id.toString(),
          targetId: twoAdmins[1]!._id.toString(),
          isActive: false,
          correlationId: `atx07-susp-${runTag}`,
        },
      },
      isolatedEnv
    ),
    spawnSelfWorker(
      envFilePath,
      {
        mode: 'updateUserRole',
        payload: {
          adminId: twoAdmins[1]!._id.toString(),
          targetId: twoAdmins[0]!._id.toString(),
          role: 'JUNIOR',
          correlationId: `atx07-demote-${runTag}`,
        },
      },
      isolatedEnv
    ),
  ])
  const remainingActiveAdmins = await User.countDocuments({ role: 'ADMIN', isActive: { $ne: false } })
  const govLock = await db.collection('admin_governance_locks').findOne({ _id: 'ADMIN_COUNT_GUARD' as never })
  report['ATX_07'] = {
    pass:
      [admW1, admW2].filter((w) => w['ok']).length === 1 &&
      [admW1, admW2].filter((w) => !w['ok']).length === 1 &&
      remainingActiveAdmins === 1 &&
      Boolean(govLock),
    durationMs: Date.now() - t07,
    remainingActiveAdmins,
  }

  // Final DB inventory summary
  const finalCols = (await db.listCollections().toArray()).sort((a, b) => a.name.localeCompare(b.name))
  let totalIndexes = 0
  let totalDocuments = 0
  for (const col of finalCols) {
    totalIndexes += (await db.collection(col.name).indexes()).length
    totalDocuments += await db.collection(col.name).countDocuments({})
  }
  report['inventoryAfter'] = {
    collectionCount: finalCols.length,
    totalIndexes,
    totalDocuments,
  }

  return report
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  if (!args.includes('--confirm-tx-verify')) {
    throw new Error(
      'Refusing to execute live Atlas regression: explicit --confirm-tx-verify flag is required.'
    )
  }

  const envRes = loadScriptDatabaseEnv({ args })
  if (!envRes.explicitEnvFile || !envRes.envFileUsed) {
    throw new Error('Explicit --env-file=<path> pointing to .env.tx-verify is required.')
  }
  if (envRes.uriDatabaseName !== ALLOWED_TARGET_DB) {
    throw new Error(
      `Refusing execution: URI database '${envRes.uriDatabaseName}' !== '${ALLOWED_TARGET_DB}'`
    )
  }

  const isolatedEnv = buildIsolatedRuntimeEnv(envRes.mongoUri, envRes.envFileUsed)
  registerAllModels()

  await mongoose.connect(envRes.mongoUri, {
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 30000,
    connectTimeoutMS: 30000,
  })

  try {
    verifyMigrationTarget(
      ['--apply', `--confirm-db=${ALLOWED_TARGET_DB}`],
      'MONGO_URI',
      { requireConfirm: true }
    )

    const workerMode = getArgValue(args, '--worker')
    if (workerMode) {
      const payloadRaw = getArgValue(args, '--payload') ?? '{}'
      const payload = JSON.parse(payloadRaw) as Record<string, unknown>
      await runWorker(workerMode, payload)
      return
    }

    const report = await runSuite(envRes.envFileUsed, isolatedEnv)
    console.log(JSON.stringify(report, null, 2))
    const allPassed = Object.entries(report)
      .filter(([k]) => k.startsWith('ATX_'))
      .every(([, v]) => Boolean((v as { pass?: boolean })?.pass))
    if (!allPassed) {
      process.exitCode = 1
    }
  } finally {
    await mongoose.disconnect()
  }
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? (err.stack || err.message) : String(err)
  console.error('ATLAS_TX_VERIFY_FAILED:', msg.replace(/(mongodb(?:\+srv)?:\/\/)([^@\s]+)@/gi, '$1<redacted>@'))
  process.exit(1)
})
