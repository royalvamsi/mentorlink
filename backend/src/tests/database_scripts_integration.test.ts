import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import mongoose, { Types } from 'mongoose'

import User from '../models/User'
import Profile from '../models/Profile'
import Availability from '../models/Availability'
import Feedback from '../models/Feedback'
import Report from '../models/Report'
import Conversation, { buildParticipantKey } from '../models/Conversation'
import Message from '../models/Message'
import MentorshipRequest from '../models/MentorshipRequest'
import Mentorship from '../models/Mentorship'
import UserBlock from '../models/UserBlock'
import DeletionRequest from '../models/DeletionRequest'
import AuditLog from '../models/AuditLog'
import { loadScriptDatabaseEnv } from '../utils/scriptEnv'
import { evaluateDeclaredIndex, type ExistingMongoIndex } from '../utils/indexHelpers'
import { auditDatabaseIndexes } from '../scripts/checkIndexes'
import { runInitIndexes } from '../scripts/initIndexes'
import { runUserBackfillMigration } from '../scripts/migrations/001_backfill_user_status_and_token_version'
import { runBookingIndexMigration } from '../scripts/migrations/002_booking_partial_unique_index'
import { runPhase3IndexesMigration } from '../scripts/migrations/003_phase2_and_3_indexes_and_backfill'
import { withOptionalTransaction, supportsTransactions } from '../utils/dbTransaction'
import { createAvailability, createBooking } from '../services/scheduling.service'

const BACKEND_ROOT = path.resolve(__dirname, '../..')
const TSX_CLI = path.join(BACKEND_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs')

function findMongodBinary(): string | null {
  if (process.env['MONGOD_PATH'] && fs.existsSync(process.env['MONGOD_PATH'])) {
    return process.env['MONGOD_PATH']
  }
  const candidates = [
    '/usr/bin/mongod',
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
      const port = typeof addr === 'object' && addr ? addr.port : 27037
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

function runScriptCli(
  scriptRelPath: string,
  args: string[],
  options: { envOverrides?: Record<string, string | undefined>; stdin?: string; cwd?: string } = {}
) {
  const mergedEnv: NodeJS.ProcessEnv = { ...process.env }
  if (options.envOverrides) {
    for (const [k, v] of Object.entries(options.envOverrides)) {
      if (v === undefined) delete mergedEnv[k]
      else mergedEnv[k] = v
    }
  }

  return spawnSync(process.execPath, [TSX_CLI, path.join(BACKEND_ROOT, scriptRelPath), ...args], {
    cwd: options.cwd ?? BACKEND_ROOT,
    env: mergedEnv,
    input: options.stdin,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000,
  })
}

const MONGOD_BIN = findMongodBinary()

describe('Unit — Safe Script Environment Loader & Index Audit Matching', () => {
  it('loadScriptDatabaseEnv isolates explicit --env-file from inherited env & local .env and fails closed', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mentorlink-scriptenv-'))
    try {
      const defaultDotEnv = path.join(tmpDir, '.env')
      const stagingEnv = path.join(tmpDir, '.env.staging')
      const emptyEnv = path.join(tmpDir, '.env.empty')
      const noDbPathEnv = path.join(tmpDir, '.env.nodb')
      const badSchemeEnv = path.join(tmpDir, '.env.bad')

      fs.writeFileSync(defaultDotEnv, 'MONGO_URI=mongodb://127.0.0.1:27017/wrong_dotenv_db\n')
      fs.writeFileSync(
        stagingEnv,
        'MONGO_URI=mongodb://user_only:SuperSecret99@127.0.0.1:27017/explicit_staging_db\n'
      )
      fs.writeFileSync(emptyEnv, '# no MONGO_URI here\n')
      fs.writeFileSync(noDbPathEnv, 'MONGO_URI=mongodb://127.0.0.1:27017/\n')
      fs.writeFileSync(badSchemeEnv, 'MONGO_URI=http://127.0.0.1:27017/explicit_staging_db\n')

      // Inherited env MUST NOT override explicit --env-file, and JWT_SECRET is NOT required
      const loaded = loadScriptDatabaseEnv({
        args: ['--env-file=.env.staging'],
        cwd: tmpDir,
        env: { MONGO_URI: 'mongodb://127.0.0.1:27017/wrong_inherited_db' },
      })
      assert.equal(loaded.explicitEnvFile, true)
      assert.equal(loaded.uriDatabaseName, 'explicit_staging_db')
      assert.ok(loaded.mongoUri.endsWith('/explicit_staging_db'))
      assert.equal(loaded.redactedUri.includes('SuperSecret99'), false)
      assert.equal(loaded.redactedUri.includes('user_only'), false)
      assert.ok(loaded.redactedUri.includes('<redacted>@'))

      // Fail-closed checks
      assert.throws(
        () => loadScriptDatabaseEnv({ args: ['--env-file=.env.missing'], cwd: tmpDir, env: {} }),
        /does not exist/
      )
      assert.throws(
        () => loadScriptDatabaseEnv({ args: ['--env-file='], cwd: tmpDir, env: {} }),
        /Missing file path/
      )
      assert.throws(
        () => loadScriptDatabaseEnv({ args: ['--env-file=.env.empty'], cwd: tmpDir, env: {} }),
        /Missing required MONGO_URI/
      )
      assert.throws(
        () => loadScriptDatabaseEnv({ args: ['--env-file=.env.nodb'], cwd: tmpDir, env: {} }),
        /explicit target database name/
      )
      assert.throws(
        () => loadScriptDatabaseEnv({ args: ['--env-file=.env.bad'], cwd: tmpDir, env: {} }),
        /Invalid MONGO_URI format/
      )
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('evaluateDeclaredIndex validates ordered keys, names, sparse, TTL, partial filters, text metadata, and sibling keys', () => {
    // 1. Ordered key mismatch
    const orderedSpec = { mentorId: 1, startTime: 1 }
    const wrongOrderExisting: ExistingMongoIndex[] = [
      { key: { startTime: 1, mentorId: 1 }, name: 'startTime_1_mentorId_1' },
    ]
    assert.equal(evaluateDeclaredIndex(orderedSpec, {}, wrongOrderExisting).status, 'missing')

    // 2. Sparse & TTL mismatches
    const ttlExisting: ExistingMongoIndex[] = [
      { key: { expiresAt: 1 }, name: 'expiresAt_1', sparse: false, expireAfterSeconds: 60 },
    ]
    const ttlEval = evaluateDeclaredIndex(
      { expiresAt: 1 },
      { sparse: true, expireAfterSeconds: 120 },
      ttlExisting
    )
    assert.equal(ttlEval.status, 'mismatch')
    assert.ok(ttlEval.issues.some((m) => m.includes('sparse')))
    assert.ok(ttlEval.issues.some((m) => m.includes('expireAfterSeconds')))

    // 3. Text index field/metadata mismatch
    const textSpec = { title: 'text', body: 'text', tags: 'text' }
    const incompleteTextExisting: ExistingMongoIndex[] = [
      {
        key: { _fts: 'text', _ftsx: 1 },
        name: 'title_text_body_text',
        weights: { body: 1, title: 1 },
        default_language: 'english',
      },
    ]
    const textEval = evaluateDeclaredIndex(textSpec, {}, incompleteTextExisting)
    assert.equal(textEval.status, 'mismatch')
    assert.ok(textEval.issues.some((m) => m.includes('text fields mismatch')))

    // 4. Twin-key disambiguation (Mentorship query index vs active partial unique index)
    const pair0: [Record<string, unknown>, Record<string, unknown>] = [{ menteeId: 1, mentorId: 1 }, {}]
    const pair1: [Record<string, unknown>, Record<string, unknown>] = [
      { menteeId: 1, mentorId: 1 },
      {
        name: 'mentee_mentor_active_unique',
        unique: true,
        partialFilterExpression: { status: 'ACTIVE' },
      },
    ]
    const siblings = [pair0, pair1]
    const onlyPartialExisting: ExistingMongoIndex[] = [
      {
        key: { menteeId: 1, mentorId: 1 },
        name: 'mentee_mentor_active_unique',
        unique: true,
        partialFilterExpression: { status: 'ACTIVE' },
      },
    ]
    // Non-unique sibling is missing (not falsely flagged as conflicting with partial unique sibling)
    assert.equal(
      evaluateDeclaredIndex(pair0[0], pair0[1], onlyPartialExisting, siblings).status,
      'missing'
    )
    // Partial unique sibling is matched cleanly
    assert.equal(
      evaluateDeclaredIndex(pair1[0], pair1[1], onlyPartialExisting, siblings).status,
      'matched'
    )
  })
})

describe(
  'Isolated MongoDB 8.x ReplicaSet — Migrations, Fresh Index Init, Audit & Bootstrap',
  { skip: !MONGOD_BIN && !process.env['TEST_MONGO_URI'] },
  () => {
    let mongodProc: ChildProcess | null = null
    let tempDbDir: string | null = null
    let tempEnvDir: string
    let baseUri = ''
    let freshDbUri = ''
    let populatedDbUri = ''
    let wrongEnvDbUri = ''
    let freshEnvPath = ''
    let populatedEnvPath = ''
    let rsHostPort = ''

    function uriForDb(dbName: string): string {
      if (process.env['TEST_MONGO_URI']) {
        const u = new URL(process.env['TEST_MONGO_URI'])
        u.pathname = `/${dbName}`
        return u.toString()
      }
      return `mongodb://${rsHostPort}/${dbName}?replicaSet=rs0`
    }

    before(async () => {
      tempEnvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mentorlink-dbscripts-env-'))
      if (!process.env['TEST_MONGO_URI']) {
        const port = await getFreePort()
        rsHostPort = `127.0.0.1:${port}`
        tempDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mentorlink-dbscripts-rs-'))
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
        const directUri = `mongodb://127.0.0.1:${port}/admin?directConnection=true`
        await mongoose.connect(directUri, { autoIndex: false, autoCreate: false })
        const adminDb = mongoose.connection.db!.admin()
        await adminDb.command({
          replSetInitiate: {
            _id: 'rs0',
            members: [{ _id: 0, host: rsHostPort }],
          },
        })
        const deadline = Date.now() + 15_000
        while (Date.now() < deadline) {
          const hello = await adminDb.command({ hello: 1 })
          if (hello['isWritablePrimary']) break
          await new Promise((r) => setTimeout(r, 200))
        }
        await mongoose.disconnect()
      }

      baseUri = uriForDb('mentorlink_scripts_fresh_test')
      freshDbUri = baseUri
      populatedDbUri = uriForDb('mentorlink_scripts_populated_test')
      wrongEnvDbUri = uriForDb('mentorlink_scripts_wrong_target_test')

      freshEnvPath = path.join(tempEnvDir, '.env.fresh')
      populatedEnvPath = path.join(tempEnvDir, '.env.populated')
      fs.writeFileSync(freshEnvPath, `MONGO_URI=${freshDbUri}\n`)
      fs.writeFileSync(populatedEnvPath, `MONGO_URI=${populatedDbUri}\n`)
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
      if (tempEnvDir && fs.existsSync(tempEnvDir)) {
        fs.rmSync(tempEnvDir, { recursive: true, force: true })
      }
    })

    it('dry-runs (001, 002, 003, initIndexes) & checkIndexes leave an empty database with 0 collections and 0 writes', async () => {
      // Create a decoy .env + inherited MONGO_URI in temp cwd pointing to wrong target to verify isolation
      const decoyDir = path.join(tempEnvDir, 'decoy_cwd')
      fs.mkdirSync(decoyDir, { recursive: true })
      fs.writeFileSync(path.join(decoyDir, '.env'), `MONGO_URI=${wrongEnvDbUri}\n`)

      const envIsolation = { MONGO_URI: wrongEnvDbUri, JWT_SECRET: undefined }

      // Migration 001 dry-run
      const r001 = runScriptCli(
        'src/scripts/migrations/001_backfill_user_status_and_token_version.ts',
        [`--env-file=${freshEnvPath}`],
        { cwd: decoyDir, envOverrides: envIsolation }
      )
      assert.equal(r001.status, 0, `001 dry-run failed: ${r001.stderr}`)
      assert.ok(r001.stdout.includes("DB 'mentorlink_scripts_fresh_test'"))

      // Migration 002 dry-run (must handle missing bookings collection without NamespaceNotFound)
      const r002 = runScriptCli(
        'src/scripts/migrations/002_booking_partial_unique_index.ts',
        [`--env-file=${freshEnvPath}`],
        { cwd: decoyDir, envOverrides: envIsolation }
      )
      assert.equal(r002.status, 0, `002 dry-run failed: ${r002.stderr}`)

      // Migration 003 dry-run
      const r003 = runScriptCli(
        'src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts',
        [`--env-file=${freshEnvPath}`],
        { cwd: decoyDir, envOverrides: envIsolation }
      )
      assert.equal(r003.status, 0, `003 dry-run failed: ${r003.stderr}`)

      // initIndexes dry-run
      const rInit = runScriptCli(
        'src/scripts/initIndexes.ts',
        [`--env-file=${freshEnvPath}`],
        { cwd: decoyDir, envOverrides: envIsolation }
      )
      assert.equal(rInit.status, 0, `initIndexes dry-run failed: ${rInit.stderr}`)
      assert.ok(rInit.stdout.includes('"totalDeclaredIndexes": 79'))
      assert.ok(rInit.stdout.includes('"registeredModels": 19'))
      assert.ok(rInit.stdout.includes('"plannedCreationsCount": 79'))
      assert.ok(rInit.stdout.includes('"createdIndexesCount": 0'))

      // checkIndexes audit on empty DB exits non-zero cleanly without creating collections
      const rAudit = runScriptCli(
        'src/scripts/checkIndexes.ts',
        [`--env-file=${freshEnvPath}`],
        { cwd: decoyDir, envOverrides: envIsolation }
      )
      assert.notEqual(rAudit.status, 0)
      assert.ok(rAudit.stderr.includes('19 missing collection(s)'))
      assert.ok(rAudit.stderr.includes('79 missing index(es)'))

      // Confirm fresh DB AND wrong-target DB both still have 0 collections
      await mongoose.connect(freshDbUri, { autoIndex: false, autoCreate: false })
      const freshCollections = await mongoose.connection.db!.listCollections().toArray()
      await mongoose.disconnect()
      assert.equal(freshCollections.length, 0, 'Dry-runs & index audit must create 0 collections')

      await mongoose.connect(wrongEnvDbUri, { autoIndex: false, autoCreate: false })
      const wrongCollections = await mongoose.connection.db!.listCollections().toArray()
      await mongoose.disconnect()
      assert.equal(wrongCollections.length, 0, 'Wrong target DB must remain completely untouched')
    })

    it('wrong --confirm-db prevents all --apply mutations across initIndexes, 001-003, and bootstrapAdmin', async () => {
      for (const script of [
        'src/scripts/initIndexes.ts',
        'src/scripts/migrations/001_backfill_user_status_and_token_version.ts',
        'src/scripts/migrations/002_booking_partial_unique_index.ts',
        'src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts',
      ]) {
        const noConfirm = runScriptCli(script, [`--env-file=${freshEnvPath}`, '--apply'])
        assert.notEqual(noConfirm.status, 0, `${script} must reject --apply without --confirm-db`)

        const wrongConfirm = runScriptCli(script, [
          `--env-file=${freshEnvPath}`,
          '--apply',
          '--confirm-db=mentorlink_wrong_name',
        ])
        assert.notEqual(wrongConfirm.status, 0, `${script} must reject mismatched --confirm-db`)
      }

      const bootstrapNoConfirm = runScriptCli('src/scripts/bootstrapAdmin.ts', [
        `--env-file=${freshEnvPath}`,
        '--name=Admin',
        '--email=admin@example.edu',
        '--password-stdin',
      ], { stdin: 'StrongPass123!\n' })
      assert.notEqual(bootstrapNoConfirm.status, 0)

      await mongoose.connect(freshDbUri, { autoIndex: false, autoCreate: false })
      const cols = await mongoose.connection.db!.listCollections().toArray()
      await mongoose.disconnect()
      assert.equal(cols.length, 0)
    })

    it('initializes fresh DB (79 indexes), enforces unique constraints, preserves idempotency, executes real transactions & enforces bootstrap safeguards', async () => {
      // Step 1: Apply initIndexes + migrations 001 -> 002 -> 003
      const applyInit1 = runScriptCli('src/scripts/initIndexes.ts', [
        `--env-file=${freshEnvPath}`,
        '--apply',
        '--confirm-db=mentorlink_scripts_fresh_test',
      ])
      assert.equal(applyInit1.status, 0, applyInit1.stderr)
      assert.ok(applyInit1.stdout.includes('"createdIndexesCount": 79'))

      for (const mig of [
        'src/scripts/migrations/001_backfill_user_status_and_token_version.ts',
        'src/scripts/migrations/002_booking_partial_unique_index.ts',
        'src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts',
      ]) {
        const res = runScriptCli(mig, [
          `--env-file=${freshEnvPath}`,
          '--apply',
          '--confirm-db=mentorlink_scripts_fresh_test',
        ])
        assert.equal(res.status, 0, `${mig} apply failed: ${res.stderr}`)
      }

      // Step 2: Re-run initIndexes + migrations (idempotency verification)
      const applyInit2 = runScriptCli('src/scripts/initIndexes.ts', [
        `--env-file=${freshEnvPath}`,
        '--apply',
        '--confirm-db=mentorlink_scripts_fresh_test',
      ])
      assert.equal(applyInit2.status, 0, applyInit2.stderr)
      assert.ok(applyInit2.stdout.includes('"plannedCreationsCount": 0'))
      assert.ok(applyInit2.stdout.includes('"createdIndexesCount": 0'))

      const auditOk = runScriptCli('src/scripts/checkIndexes.ts', [`--env-file=${freshEnvPath}`])
      assert.equal(auditOk.status, 0, auditOk.stderr)
      assert.ok(auditOk.stdout.includes('PASS: All 19 models and 79 declared indexes verified'))

      // Step 3: Verify bootstrapAdmin rejects CLI --password= flag, succeeds via --password-stdin, and blocks duplicate admin
      const rejectedCliPw = runScriptCli('src/scripts/bootstrapAdmin.ts', [
        `--env-file=${freshEnvPath}`,
        '--confirm-db=mentorlink_scripts_fresh_test',
        '--name=Staging Admin',
        '--email=admin-fresh@example.edu',
        '--password=UnsafeCliPassword99!',
      ])
      assert.notEqual(rejectedCliPw.status, 0)
      assert.ok(rejectedCliPw.stderr.includes('Refusing --password CLI argument'))

      const bootstrapOk = runScriptCli(
        'src/scripts/bootstrapAdmin.ts',
        [
          `--env-file=${freshEnvPath}`,
          '--confirm-db=mentorlink_scripts_fresh_test',
          '--name=Staging Admin',
          '--email=admin-fresh@example.edu',
          '--password-stdin',
        ],
        { stdin: 'SafeStdinAdminPass99!\n' }
      )
      assert.equal(bootstrapOk.status, 0, bootstrapOk.stderr)
      assert.ok(bootstrapOk.stdout.includes('Initial ADMIN created: admin-fresh@example.edu'))

      const secondBootstrap = runScriptCli(
        'src/scripts/bootstrapAdmin.ts',
        [
          `--env-file=${freshEnvPath}`,
          '--confirm-db=mentorlink_scripts_fresh_test',
          '--name=Second Admin',
          '--email=admin-second@example.edu',
          '--password-stdin',
        ],
        { stdin: 'AnotherSafePass99!\n' }
      )
      assert.notEqual(secondBootstrap.status, 0)
      assert.ok(secondBootstrap.stderr.includes('already exists'))

      // Step 4: Connect in-process and verify critical unique constraints + real multi-doc transaction execution + index audit nuances
      await mongoose.connect(freshDbUri, { autoIndex: false, autoCreate: false })
      try {
        assert.equal(supportsTransactions(), true)

        const auditRecord = await AuditLog.findOne({ action: 'ADMIN_BOOTSTRAP' }).lean()
        assert.ok(auditRecord, 'ADMIN_BOOTSTRAP audit log entry should exist')

        const u1 = await User.create({
          name: 'Mentor One',
          email: 'mentor1@example.edu',
          password: 'Password123!',
          role: 'SENIOR',
          isActive: true,
        })
        const u2 = await User.create({
          name: 'Junior One',
          email: 'junior1@example.edu',
          password: 'Password123!',
          role: 'JUNIOR',
          isActive: true,
        })

        // Duplicate User email rejected
        await assert.rejects(
          () =>
            User.create({
              name: 'Dup Email',
              email: 'mentor1@example.edu',
              password: 'Password123!',
              role: 'JUNIOR',
            }),
          /E11000/
        )

        // Duplicate Profile userId rejected
        await Profile.create({ userId: u1._id, skills: ['TypeScript'], department: 'CSE' })
        await assert.rejects(() => Profile.create({ userId: u1._id }), /E11000/)

        // Duplicate Report & Feedback rejected
        const fakeBookingId = new Types.ObjectId()
        await Feedback.create({
          bookingId: fakeBookingId,
          reviewerId: u2._id,
          revieweeId: u1._id,
          rating: 5,
          comment: 'Great session',
        })
        await assert.rejects(
          () =>
            Feedback.create({
              bookingId: fakeBookingId,
              reviewerId: u2._id,
              revieweeId: u1._id,
              rating: 4,
              comment: 'Duplicate',
            }),
          /E11000/
        )

        const postId = new Types.ObjectId()
        await Report.create({
          reporterId: u2._id,
          targetType: 'POST',
          targetId: postId,
          reason: 'SPAM',
          description: 'Spam link',
        })
        await assert.rejects(
          () =>
            Report.create({
              reporterId: u2._id,
              targetType: 'POST',
              targetId: postId,
              reason: 'SPAM',
              description: 'Duplicate report',
            }),
          /E11000/
        )

        // Duplicate active Mentorship & pending MentorshipRequest rejected
        const req1 = await MentorshipRequest.create({
          menteeId: u2._id,
          mentorId: u1._id,
          message: 'Please mentor me',
          status: 'PENDING',
        })
        await assert.rejects(
          () =>
            MentorshipRequest.create({
              menteeId: u2._id,
              mentorId: u1._id,
              message: 'Duplicate pending',
              status: 'PENDING',
            }),
          /E11000/
        )
        await Mentorship.create({
          menteeId: u2._id,
          mentorId: u1._id,
          requestId: req1._id,
          status: 'ACTIVE',
        })
        const req2 = await MentorshipRequest.create({
          menteeId: u2._id,
          mentorId: u1._id,
          message: 'Second req after accept',
          status: 'ACCEPTED',
        })
        await assert.rejects(
          () =>
            Mentorship.create({
              menteeId: u2._id,
              mentorId: u1._id,
              requestId: req2._id,
              status: 'ACTIVE',
            }),
          /E11000/
        )

        // Duplicate Conversation participantKey, Message clientMessageId, UserBlock, DeletionRequest rejected
        const key1 = buildParticipantKey(u1._id.toString(), u2._id.toString())
        const key2 = buildParticipantKey(u2._id.toString(), u1._id.toString())
        assert.equal(key1, key2)
        const conv = await Conversation.create({
          participants: [u1._id, u2._id],
          participantKey: key1,
        })
        await assert.rejects(
          () =>
            Conversation.create({
              participants: [u2._id, u1._id],
              participantKey: key2,
            }),
          /E11000/
        )
        await Message.create({
          conversationId: conv._id,
          senderId: u1._id,
          content: 'Hello',
          clientMessageId: 'cid-1',
        })
        await assert.rejects(
          () =>
            Message.create({
              conversationId: conv._id,
              senderId: u1._id,
              content: 'Hello dup',
              clientMessageId: 'cid-1',
            }),
          /E11000/
        )
        await UserBlock.create({ blockerId: u1._id, blockedId: u2._id })
        await assert.rejects(
          () => UserBlock.create({ blockerId: u1._id, blockedId: u2._id }),
          /E11000/
        )
        await DeletionRequest.create({ userId: u2._id, status: 'PENDING', reason: 'Graduated' })
        await assert.rejects(
          () => DeletionRequest.create({ userId: u2._id, status: 'PENDING', reason: 'Dup' }),
          /E11000/
        )

        // Real multi-document transaction execution (createAvailability + createBooking + rollback test)
        const start = new Date(Date.now() + 3600_000)
        const end = new Date(Date.now() + 7200_000)
        const slot = await createAvailability(u1._id.toString(), start, end)
        const booking = await createBooking(
          u2._id.toString(),
          slot._id.toString(),
          'Transaction execution check'
        )
        assert.ok(booking && booking._id)

        // Mid-transaction abort verifies full rollback
        const rollbackStart = new Date(Date.now() + 10800_000)
        const rollbackEnd = new Date(Date.now() + 14400_000)
        const rollbackSlotId = new Types.ObjectId()
        await assert.rejects(
          () =>
            withOptionalTransaction(async (session) => {
              await Availability.create(
                [{ _id: rollbackSlotId, mentorId: u1._id, startTime: rollbackStart, endTime: rollbackEnd }],
                session ? { session } : undefined
              )
              throw new Error('forced rollback test')
            }),
          /forced rollback test/
        )
        const rolledBack = await Availability.findById(rollbackSlotId).lean()
        assert.equal(rolledBack, null, 'Aborted replica-set transaction must roll back inserts')

        // Index audit checks identical keys with different options accurately (Mentorship)
        // Drop `mentee_mentor_active_unique` while keeping non-unique `menteeId_1_mentorId_1`
        await Mentorship.collection.dropIndex('mentee_mentor_active_unique')
        const afterDropReport = await auditDatabaseIndexes()
        const mentorshipAuditAfterDrop = afterDropReport.find((r) => r.model === 'Mentorship')!
        assert.equal(mentorshipAuditAfterDrop.missingKeys.length, 1)
        assert.ok(mentorshipAuditAfterDrop.missingKeys[0]!.includes('mentee_mentor_active_unique'))

        // Recreate with wrong unique option -> audit must flag mismatch
        await Mentorship.collection.createIndex(
          { menteeId: 1, mentorId: 1 },
          {
            name: 'mentee_mentor_active_unique',
            unique: false,
            partialFilterExpression: { status: 'ACTIVE' },
          }
        )
        const tamperedReport = await auditDatabaseIndexes()
        const mentorshipTampered = tamperedReport.find((r) => r.model === 'Mentorship')!
        assert.equal(mentorshipTampered.mismatchedOptions.length, 1)
        assert.ok(mentorshipTampered.mismatchedOptions[0]!.includes('expected unique:true'))

        // initIndexes must fail closed on tampered incompatible index without dropping it
        await assert.rejects(() => runInitIndexes({ apply: true }), /incompatible existing index/i)

        // Restore valid partial unique index and confirm audit passes cleanly again
        await Mentorship.collection.dropIndex('mentee_mentor_active_unique')
        await runInitIndexes({ apply: true })
        const restoredReport = await auditDatabaseIndexes()
        const totalIssues = restoredReport.reduce(
          (acc, r) => acc + r.missingKeys.length + r.mismatchedOptions.length,
          0
        )
        assert.equal(totalIssues, 0)
      } finally {
        await mongoose.disconnect()
      }
    })

    it('supports existing populated legacy databases, blocks incompatible initIndexes until Migration 002 runs, and reaches clean 79-index state', async () => {
      await mongoose.connect(populatedDbUri, { autoIndex: false, autoCreate: false })
      try {
        const db = mongoose.connection.db!

        // Seed legacy populated records directly via raw collections
        await db.collection('users').insertMany([
          { name: 'Legacy Active', email: 'legacy-ok@example.edu', password: 'hash', role: 'JUNIOR' },
          {
            name: 'Legacy Suspended',
            email: 'legacy-susp@example.edu',
            password: 'hash',
            role: 'JUNIOR',
            isActive: false,
            tokenVersion: 4,
          },
          {
            name: 'Legacy Malformed',
            email: 'legacy-bad@example.edu',
            password: 'hash',
            role: 'SENIOR',
            isActive: 'pending_review',
          },
        ])

        const slotId = new Types.ObjectId()
        await db.collection('availabilities').insertOne({
          _id: slotId,
          mentorId: new Types.ObjectId(),
          startTime: new Date(Date.now() + 3600_000),
          endTime: new Date(Date.now() + 7200_000),
          isBooked: true,
          updatedAt: new Date(Date.now() - 60_000),
        })
        await db.collection('bookings').createIndex({ availabilityId: 1 }, { unique: true, name: 'availabilityId_1' })
        await db.collection('bookings').insertOne({
          availabilityId: slotId,
          mentorId: new Types.ObjectId(),
          menteeId: new Types.ObjectId(),
          startTime: new Date(Date.now() + 3600_000),
          endTime: new Date(Date.now() + 7200_000),
          status: 'CANCELLED',
        })

        const pA = new Types.ObjectId()
        const pB = new Types.ObjectId()
        await db.collection('conversations').insertOne({ participants: [pB, pA] })

        // initIndexes MUST fail closed while legacy unconditional `availabilityId_1` is still present
        await assert.rejects(() => runInitIndexes({ apply: true }), /Incompatible existing index 'availabilityId_1'/)

        // Run 001 -> 002 -> 003 -> initIndexes -> audit
        const s001 = await runUserBackfillMigration({ apply: true })
        assert.equal(s001.modifiedIsActiveCount, 1)
        assert.equal(s001.malformedIsActiveCount, 1)

        const suspAfter = await db.collection('users').findOne({ email: 'legacy-susp@example.edu' })
        const badAfter = await db.collection('users').findOne({ email: 'legacy-bad@example.edu' })
        assert.equal(suspAfter?.['isActive'], false)
        assert.equal(suspAfter?.['tokenVersion'], 4)
        assert.equal(badAfter?.['isActive'], 'pending_review')

        const s002 = await runBookingIndexMigration({ apply: true, orphanGraceMs: 1000 })
        assert.equal(s002.hasPartialUniqueIndex, true)
        assert.equal(s002.legacyIndexName, 'availabilityId_1')
        assert.equal(s002.reconciledSlotsCount, 1)

        const s003 = await runPhase3IndexesMigration({ apply: true })
        assert.equal(s003.backfilledConversations, 1)
        assert.equal(s003.indexesEnsured, true)

        const initRemaining = await runInitIndexes({ apply: true })
        assert.ok(initRemaining.createdIndexesCount > 0)

        const finalAudit = await auditDatabaseIndexes()
        const missing = finalAudit.reduce((a, r) => a + r.missingKeys.length, 0)
        const mismatch = finalAudit.reduce((a, r) => a + r.mismatchedOptions.length, 0)
        assert.equal(missing, 0)
        assert.equal(mismatch, 0)
      } finally {
        await mongoose.disconnect()
      }
    })
  }
)
