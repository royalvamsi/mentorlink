/**
 * Secure First-Administrator Bootstrap CLI
 *
 * Creates the initial platform ADMIN account only when NO administrator exists
 * in the database. Uses transactional locking (`ADMIN_COUNT_GUARD`) so concurrent
 * invocations cannot create conflicting or duplicate initial admins.
 *
 * Security rules:
 *  - Never embeds hardcoded passwords or default credentials.
 *  - Reads inputs from CLI flags (`--email`, `--password`, `--name`) or environment
 *    variables (`BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `BOOTSTRAP_ADMIN_NAME`).
 *  - Persists an immutable `ADMIN_BOOTSTRAP` AuditLog entry atomically.
 */
import 'dotenv/config'
import { randomUUID } from 'crypto'
import mongoose, { Schema, model } from 'mongoose'
import { env } from '../config/env'
import User from '../models/User'
import { withOptionalTransaction } from '../utils/dbTransaction'
import { recordAuditLog } from '../services/audit.service'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const WEAK_PASSWORDS = new Set(['admin123', 'password', 'password123', '12345678', 'mentorlink'])

const governanceLockSchema = new Schema(
  {
    _id: { type: String, required: true },
    seq: { type: Number, default: 0 },
  },
  { versionKey: false }
)

const AdminGovernanceLock =
  mongoose.models['AdminGovernanceLock'] ||
  model('AdminGovernanceLock', governanceLockSchema, 'admin_governance_locks')

export interface BootstrapAdminInput {
  name: string
  email: string
  password: string
  correlationId?: string
}

export async function bootstrapFirstAdmin(input: BootstrapAdminInput) {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
  const password = typeof input.password === 'string' ? input.password : ''

  if (!name || !EMAIL_RE.test(email)) {
    throw new Error('Valid --name and --email (or BOOTSTRAP_ADMIN_NAME/EMAIL) are required')
  }
  if (password.length < 10 || WEAK_PASSWORDS.has(password.toLowerCase())) {
    throw new Error('Administrator password must be at least 10 characters and non-trivial')
  }

  const correlationId = input.correlationId ?? `cli-bootstrap-${randomUUID()}`

  const { result } = await withOptionalTransaction(async (session) => {
    // Serialize concurrent bootstrap attempts using singleton guard document
    await AdminGovernanceLock.findOneAndUpdate(
      { _id: 'FIRST_ADMIN_BOOTSTRAP' },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after', ...(session ? { session } : {}) }
    )

    const existingAdminCount = await User.countDocuments({ role: 'ADMIN' }).session(session)
    if (existingAdminCount > 0) {
      throw new Error(
        'An administrator account already exists. Bootstrap CLI only creates the initial administrator.'
      )
    }

    const emailInUse = await User.findOne({ email }).session(session)
    if (emailInUse) {
      throw new Error(`An account with email ${email} already exists`)
    }

    const created = await User.create(
      [
        {
          name,
          email,
          password,
          role: 'ADMIN',
          isActive: true,
          tokenVersion: 0,
        },
      ],
      session ? { session } : undefined
    )
    const admin = created[0]!

    await recordAuditLog(
      {
        actorId: admin._id.toString(),
        actorRole: 'SYSTEM_CLI',
        action: 'ADMIN_BOOTSTRAP',
        targetType: 'USER',
        targetId: admin._id.toString(),
        correlationId,
        metadata: {
          email: admin.email,
          role: 'ADMIN',
        },
      },
      session
    )

    return {
      id: admin._id.toString(),
      name: admin.name,
      email: admin.email,
      role: admin.role,
    }
  })

  return result
}

function readCliArg(flag: string): string | undefined {
  const prefix = `--${flag}=`
  const hit = process.argv.find((arg) => arg.startsWith(prefix))
  return hit ? hit.slice(prefix.length) : undefined
}

async function main() {
  const name = readCliArg('name') ?? process.env['BOOTSTRAP_ADMIN_NAME'] ?? 'Platform Admin'
  const email = readCliArg('email') ?? process.env['BOOTSTRAP_ADMIN_EMAIL'] ?? ''
  const password = readCliArg('password') ?? process.env['BOOTSTRAP_ADMIN_PASSWORD'] ?? ''

  await mongoose.connect(env.MONGO_URI, { autoIndex: false })
  try {
    const admin = await bootstrapFirstAdmin({ name, email, password })
    console.log(`[Bootstrap] Initial ADMIN created: ${admin.email} (id=${admin.id})`)
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[Bootstrap] Failed:', (err as Error).message)
    process.exit(1)
  })
}
