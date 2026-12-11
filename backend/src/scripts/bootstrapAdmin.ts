/**
 * Secure First-Administrator Bootstrap CLI
 *
 * Creates the initial platform ADMIN account only when NO administrator exists
 * in the database. Uses transactional locking (`ADMIN_COUNT_GUARD`) so concurrent
 * invocations cannot create conflicting or duplicate initial admins.
 *
 * Security rules:
 *  - Never embeds hardcoded passwords or default credentials.
 *  - Reads inputs from `--name` / `--email` (or `BOOTSTRAP_ADMIN_NAME` / `BOOTSTRAP_ADMIN_EMAIL`),
 *    and reads password securely via interactive hidden prompt, `--password-stdin`, or
 *    `BOOTSTRAP_ADMIN_PASSWORD` (rejects insecure `--password=` process arguments).
 *  - Requires explicit `--confirm-db=<dbName>` confirmation and supports `--env-file=<path>`.
 *  - Persists an immutable `ADMIN_BOOTSTRAP` AuditLog entry atomically.
 */
import { randomUUID } from 'crypto'
import readline from 'node:readline'
import mongoose, { Schema, model } from 'mongoose'
import User from '../models/User'
import { withOptionalTransaction } from '../utils/dbTransaction'
import { recordAuditLog } from '../services/audit.service'
import { loadScriptDatabaseEnv } from '../utils/scriptEnv'
import { verifyMigrationTarget } from '../utils/migrationGuard'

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

async function readPasswordFromStdinPipe(): Promise<string> {
  return await new Promise((resolve, reject) => {
    let data = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => {
      data += chunk
    })
    process.stdin.on('end', () => {
      resolve(data.replace(/\r?\n$/, ''))
    })
    process.stdin.on('error', reject)
  })
}

async function promptHiddenPassword(promptLabel: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error(
      'Cannot prompt interactively without a TTY. Pass --password-stdin or set BOOTSTRAP_ADMIN_PASSWORD.'
    )
  }

  return await new Promise((resolve, reject) => {
    const stdin = process.stdin
    const stdout = process.stdout
    let value = ''

    const cleanup = () => {
      if (stdin.isTTY) {
        try {
          stdin.setRawMode(false)
        } catch {
          // ignore
        }
      }
      stdin.pause()
      stdin.removeListener('data', onData)
    }

    const onData = (buf: Buffer | string) => {
      const str = typeof buf === 'string' ? buf : buf.toString('utf8')
      for (const ch of str) {
        if (ch === '\r' || ch === '\n') {
          stdout.write('\n')
          cleanup()
          resolve(value)
          return
        }
        if (ch === '\u0003') {
          stdout.write('\n')
          cleanup()
          reject(new Error('Password prompt cancelled by user'))
          return
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value.length > 0) {
            value = value.slice(0, -1)
          }
          continue
        }
        value += ch
      }
    }

    stdout.write(promptLabel)
    stdin.setRawMode(true)
    stdin.resume()
    stdin.on('data', onData)
  })
}

export async function resolveBootstrapPassword(args: string[]): Promise<string> {
  if (args.some((a) => a === '--password' || a.startsWith('--password='))) {
    throw new Error(
      'Refusing --password CLI argument to prevent shell-history and process-list credential exposure. Use interactive prompt, --password-stdin, or BOOTSTRAP_ADMIN_PASSWORD.'
    )
  }

  const fromEnv = process.env['BOOTSTRAP_ADMIN_PASSWORD']
  if (typeof fromEnv === 'string' && fromEnv.length > 0) {
    return fromEnv
  }

  if (args.includes('--password-stdin')) {
    return await readPasswordFromStdinPipe()
  }

  // Ensure readline does not leave active handles if stdin was previously used
  readline.emitKeypressEvents(process.stdin)
  return await promptHiddenPassword('Administrator password (hidden, >= 10 chars): ')
}

async function main() {
  const args = process.argv.slice(2)
  const { mongoUri, redactedUri, uriDatabaseName, envFileUsed } = loadScriptDatabaseEnv({ args })
  const name = readCliArg('name') ?? process.env['BOOTSTRAP_ADMIN_NAME'] ?? 'Platform Admin'
  const email = readCliArg('email') ?? process.env['BOOTSTRAP_ADMIN_EMAIL'] ?? ''

  await mongoose.connect(mongoUri, { autoIndex: false, autoCreate: false })
  try {
    const { connectedDb } = verifyMigrationTarget(process.argv, 'MONGO_URI', {
      requireConfirm: true,
    })
    if (connectedDb !== uriDatabaseName) {
      throw new Error(
        `Connected database '${connectedDb}' does not match URI target '${uriDatabaseName}'`
      )
    }

    console.log(
      `[Bootstrap] Verified target DB '${connectedDb}' (${redactedUri})${envFileUsed ? ` via ${envFileUsed}` : ''}`
    )
    const password = await resolveBootstrapPassword(args)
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
