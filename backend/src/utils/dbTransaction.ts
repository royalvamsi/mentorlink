import mongoose, { type ClientSession } from 'mongoose'
import { AppError } from './AppError'

export const MAX_TX_CONFLICT_ATTEMPTS = 3

/**
 * Thrown when an intra-transaction uniqueness race (e.g. canonical `participantKey` upsert
 * hitting `E11000` inside an active MongoDB transaction) aborts the server-side session so
 * `withOptionalTransaction` can cleanly close the aborted session and retry with a fresh snapshot.
 */
export class TransientTransactionConflictError extends AppError {
  constructor(message = 'Transaction conflicted with a concurrent update. Please retry.') {
    super(409, message, true, 'TX_RETRY_EXHAUSTED')
    this.name = 'TransientTransactionConflictError'
  }
}

/**
 * Determines whether the active Mongoose connection supports multi-document
 * ACID transactions (i.e. connected to a Replica Set or mongos sharded cluster).
 */
export function supportsTransactions(): boolean {
  const conn = mongoose.connection
  if (conn.readyState !== 1) return false

  const client = conn.getClient?.() as
    | { topology?: { description?: { type?: string } } }
    | undefined
  const topologyType = client?.topology?.description?.type
  return (
    topologyType === 'ReplicaSetWithPrimary' ||
    topologyType === 'ReplicaSetNoPrimary' ||
    topologyType === 'Sharded' ||
    topologyType === 'LoadBalanced'
  )
}

function isStandaloneFallbackAllowed(): boolean {
  const envName = process.env['NODE_ENV'] ?? 'development'
  return envName === 'development' || envName === 'test'
}

function isUnsupportedTransactionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const message = 'message' in err && typeof err.message === 'string' ? err.message : ''
  const code = 'code' in err ? (err as { code?: number }).code : undefined
  return (
    code === 20 || // IllegalOperation
    message.includes('Transaction numbers are only allowed on a replica set member or mongos') ||
    message.includes('Sessions are not supported')
  )
}

/**
 * Executes `work` inside a MongoDB multi-document transaction when connected to a
 * replica set / mongos. Performs bounded whole-transaction retries on explicit
 * `TransientTransactionConflictError` races using a fresh session and snapshot.
 * In production, a transaction-capable deployment is mandatory (never silently falls
 * back to compensating rollbacks). Standalone fallback is restricted strictly to
 * explicit `development` or `test` environments.
 */
export async function withOptionalTransaction<T>(
  work: (session: ClientSession | null) => Promise<T>
): Promise<{ result: T; usedTransaction: boolean }> {
  if (!supportsTransactions()) {
    if (!isStandaloneFallbackAllowed()) {
      throw new AppError(
        503,
        'MongoDB multi-document ACID transactions are required in production (replica set or sharded cluster required)'
      )
    }
    const result = await work(null)
    return { result, usedTransaction: false }
  }

  for (let attempt = 1; attempt <= MAX_TX_CONFLICT_ATTEMPTS; attempt++) {
    const session = await mongoose.startSession()
    try {
      let result!: T
      await session.withTransaction(async () => {
        result = await work(session)
      })
      return { result, usedTransaction: true }
    } catch (err) {
      if (isUnsupportedTransactionError(err)) {
        if (!isStandaloneFallbackAllowed()) {
          throw new AppError(
            503,
            'MongoDB multi-document ACID transactions are required in production (replica set or sharded cluster required)'
          )
        }
        const result = await work(null)
        return { result, usedTransaction: false }
      }
      if (err instanceof TransientTransactionConflictError && attempt < MAX_TX_CONFLICT_ATTEMPTS) {
        const backoffMs = 20 + Math.floor(Math.random() * 40) * attempt
        await new Promise((r) => setTimeout(r, backoffMs))
        continue
      }
      throw err
    } finally {
      await session.endSession()
    }
  }

  throw new TransientTransactionConflictError()
}
