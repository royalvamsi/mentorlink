import mongoose, { type ClientSession } from 'mongoose'
import { AppError } from './AppError'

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
 * replica set / mongos. In production, a transaction-capable deployment is mandatory
 * (never silently falls back to compensating rollbacks). Standalone fallback is restricted
 * strictly to explicit `development` or `test` environments.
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
    throw err
  } finally {
    await session.endSession()
  }
}
