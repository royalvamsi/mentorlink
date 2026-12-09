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
}

export async function auditDatabaseIndexes(): Promise<IndexAuditEntry[]> {
  const results: IndexAuditEntry[] = []
  const db = mongoose.connection.db
  if (!db) throw new Error('Database not connected')

  for (const modelName of mongoose.modelNames()) {
    const model = mongoose.model(modelName)
    const declaredSpecs = model.schema.indexes().map(([spec]) => spec as Record<string, unknown>)
    const colName = model.collection.collectionName
    let existingIndexes: Array<{ key?: Record<string, unknown>; weights?: Record<string, unknown> }>
    try {
      existingIndexes = await db.collection(colName).indexes()
    } catch {
      existingIndexes = []
    }
    const existingSet = new Set(existingIndexes.map((idx) => JSON.stringify(idx.key)))
    const textWeightFields = new Set(
      existingIndexes
        .filter((idx) => idx.key?.['_fts'] === 'text' && idx.weights)
        .flatMap((idx) => Object.keys(idx.weights!))
    )

    const missingKeys = declaredSpecs
      .filter((spec) => {
        const serialized = JSON.stringify(spec)
        if (existingSet.has(serialized)) return false
        const textFields = Object.entries(spec)
          .filter(([, val]) => val === 'text')
          .map(([field]) => field)
        if (textFields.length > 0) {
          return !textFields.every((f) => textWeightFields.has(f))
        }
        return true
      })
      .map((spec) => JSON.stringify(spec))

    results.push({
      model: modelName,
      collection: colName,
      declaredIndexes: declaredSpecs.length,
      existingIndexes: existingIndexes.length,
      missingKeys,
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
    if (missingTotal > 0) {
      console.error(`Missing ${missingTotal} declared index(es). Run versioned migrations before launch.`)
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
