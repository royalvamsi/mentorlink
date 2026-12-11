import mongoose from 'mongoose'
import { registerAllModels } from '../models/registerAllModels'
import { loadScriptDatabaseEnv } from '../utils/scriptEnv'
import { evaluateDeclaredIndex, safeListCollectionIndexes } from '../utils/indexHelpers'

// Register all 19 Mongoose models & declared schema indexes
registerAllModels()

export interface IndexAuditEntry {
  model: string
  collection: string
  collectionExists: boolean
  declaredIndexes: number
  existingIndexes: number
  missingKeys: string[]
  mismatchedOptions: string[]
}

export async function auditDatabaseIndexes(): Promise<IndexAuditEntry[]> {
  const results: IndexAuditEntry[] = []
  const db = mongoose.connection.db
  if (!db) throw new Error('Database not connected')

  const modelNames = registerAllModels()
  for (const modelName of modelNames) {
    const model = mongoose.model(modelName)
    const declaredPairs = model.schema.indexes() as Array<
      [Record<string, unknown>, Record<string, unknown>]
    >
    const colName = model.collection.collectionName
    const { collectionExists, indexes: existingIndexes } = await safeListCollectionIndexes(
      db,
      colName
    )

    const missingKeys: string[] = []
    const mismatchedOptions: string[] = []

    for (const [spec, opts] of declaredPairs) {
      const evaluation = evaluateDeclaredIndex(spec, opts ?? {}, existingIndexes, declaredPairs)
      if (evaluation.status === 'missing') {
        const suffix = typeof opts?.['name'] === 'string' ? ` (name: ${opts['name']})` : ''
        missingKeys.push(`${JSON.stringify(spec)}${suffix}`)
      } else if (evaluation.status === 'mismatch') {
        mismatchedOptions.push(...evaluation.issues)
      }
    }

    results.push({
      model: modelName,
      collection: colName,
      collectionExists,
      declaredIndexes: declaredPairs.length,
      existingIndexes: existingIndexes.length,
      missingKeys,
      mismatchedOptions,
    })
  }
  return results
}

async function main() {
  const { mongoUri, redactedUri, uriDatabaseName, envFileUsed } = loadScriptDatabaseEnv({
    args: process.argv.slice(2),
  })
  console.log(
    `[IndexAudit] Connecting read-only to DB '${uriDatabaseName}' (${redactedUri})${envFileUsed ? ` via ${envFileUsed}` : ''}...`
  )
  await mongoose.connect(mongoUri, { autoIndex: false, autoCreate: false })
  try {
    const report = await auditDatabaseIndexes()
    console.table(report)
    const missingCollections = report.filter((r) => !r.collectionExists).length
    const missingTotal = report.reduce((acc, r) => acc + r.missingKeys.length, 0)
    const mismatchTotal = report.reduce((acc, r) => acc + r.mismatchedOptions.length, 0)
    if (missingTotal > 0 || mismatchTotal > 0) {
      console.error(
        `Index audit found ${missingCollections} missing collection(s), ${missingTotal} missing index(es), and ${mismatchTotal} option mismatch(es). Run init:indexes and versioned migrations before launch.`
      )
      process.exitCode = 1
    } else {
      console.log(
        `[IndexAudit] PASS: All ${report.length} models and ${report.reduce((a, r) => a + r.declaredIndexes, 0)} declared indexes verified.`
      )
    }
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Index audit failed:', (err as Error).message)
    process.exit(1)
  })
}
