import mongoose, { type ClientSession } from 'mongoose'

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
 * replica set / mongos. If the deployment is standalone (e.g. unit tests or local
 * non-RS mongod), executes `work(null)` using atomic single-doc operations +
 * compensating fallback.
 */
export async function withOptionalTransaction<T>(
  work: (session: ClientSession | null) => Promise<T>
): Promise<{ result: T; usedTransaction: boolean }> {
  if (!supportsTransactions()) {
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
      const result = await work(null)
      return { result, usedTransaction: false }
    }
    throw err
  } finally {
    await session.endSession()
  }
}
