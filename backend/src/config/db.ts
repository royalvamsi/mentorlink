import mongoose from 'mongoose'
import { env } from './env'
import { supportsTransactions } from '../utils/dbTransaction'

/**
 * Establishes a connection to MongoDB using Mongoose.
 *
 * Called once at application startup (from server.ts).
 * Exits the process on failure — in production, also requires a transaction-capable
 * replica-set or sharded topology.
 */
export async function connectDB(): Promise<void> {
  try {
    const conn = await mongoose.connect(env.MONGO_URI, {
      // Avoid implicit runtime index builds/collisions on startup in production;
      // index changes in production must go through explicit migration scripts.
      autoIndex: env.NODE_ENV !== 'production',
    })
    if (env.NODE_ENV === 'production' && !supportsTransactions()) {
      console.error(
        '[DB] Fatal: Production requires a transaction-capable MongoDB deployment (Replica Set or mongos cluster).'
      )
      await mongoose.disconnect()
      process.exit(1)
    }
    console.log(`[DB] MongoDB connected: ${conn.connection.host}`)
  } catch (error) {
    console.error('[DB] Connection failed:', error)
    process.exit(1)
  }
}
