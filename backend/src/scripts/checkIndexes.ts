import 'dotenv/config'
import mongoose from 'mongoose'
import { env } from '../config/env'

// Import all models so Mongoose registers every schema & declared index
import '../models/User'
import '../models/Profile'
import '../models/MentorshipRequest'
import '../models/Mentorship'
import '../models/Conversation'
import '../models/Message'
import '../models/Availability'
import '../models/Booking'
import '../models/Feedback'
import '../models/SharedFile'
import '../models/Forum'
import '../models/Goal'
import '../models/Notification'
import '../models/NotificationOutbox'
import '../models/Report'
import '../models/AuditLog'
import '../models/UserBlock'
import '../models/DeletionRequest'

export interface IndexAuditEntry {
  model: string
  collection: string
  declaredIndexes: number
  existingIndexes: number
  missingKeys: string[]
  mismatchedOptions: string[]
}

export async function auditDatabaseIndexes(): Promise<IndexAuditEntry[]> {
  const results: IndexAuditEntry[] = []
  const db = mongoose.connection.db
  if (!db) throw new Error('Database not connected')

  for (const modelName of mongoose.modelNames()) {
    const model = mongoose.model(modelName)
    const declaredPairs = model.schema.indexes() as Array<[Record<string, unknown>, Record<string, unknown>]>
    const colName = model.collection.collectionName
    let existingIndexes: Array<{
      name?: string
      key?: Record<string, unknown>
      weights?: Record<string, unknown>
      unique?: boolean
      partialFilterExpression?: Record<string, unknown>
    }>
    try {
      existingIndexes = await db.collection(colName).indexes()
    } catch {
      existingIndexes = []
    }
    const existingByKey = new Map(existingIndexes.map((idx) => [JSON.stringify(idx.key), idx]))
    const textWeightFields = new Set(
      existingIndexes
        .filter((idx) => idx.key?.['_fts'] === 'text' && idx.weights)
        .flatMap((idx) => Object.keys(idx.weights!))
    )

    const missingKeys: string[] = []
    const mismatchedOptions: string[] = []

    for (const [spec, opts] of declaredPairs) {
      const serialized = JSON.stringify(spec)
      const textFields = Object.entries(spec)
        .filter(([, val]) => val === 'text')
        .map(([field]) => field)
      if (textFields.length > 0) {
        if (!textFields.every((f) => textWeightFields.has(f))) {
          missingKeys.push(serialized)
        }
        continue
      }

      const existing = existingByKey.get(serialized)
      if (!existing) {
        missingKeys.push(serialized)
        continue
      }
      if (Boolean(opts?.['unique']) && !existing.unique) {
        mismatchedOptions.push(`${serialized} expected unique:true`)
      }
      if (
        opts?.['partialFilterExpression'] &&
        JSON.stringify(existing.partialFilterExpression) !== JSON.stringify(opts['partialFilterExpression'])
      ) {
        mismatchedOptions.push(`${serialized} partialFilterExpression mismatch`)
      }
    }

    results.push({
      model: modelName,
      collection: colName,
      declaredIndexes: declaredPairs.length,
      existingIndexes: existingIndexes.length,
      missingKeys,
      mismatchedOptions,
    })
  }
  return results
}

async function main() {
  await mongoose.connect(env.MONGO_URI, { autoIndex: false })
  try {
    const report = await auditDatabaseIndexes()
    console.table(report)
    const missingTotal = report.reduce((acc, r) => acc + r.missingKeys.length, 0)
    const mismatchTotal = report.reduce((acc, r) => acc + r.mismatchedOptions.length, 0)
    if (missingTotal > 0 || mismatchTotal > 0) {
      console.error(
        `Index audit found ${missingTotal} missing index(es) and ${mismatchTotal} option mismatch(es). Run versioned migrations before launch.`
      )
      process.exitCode = 1
    }
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Index audit failed:', err)
    process.exit(1)
  })
}
