/**
 * Additive Fresh Database Schema Index Initializer
 *
 * Scope:
 *  - Covers all 19 registered Mongoose models and verifies all 79 declared schema indexes
 *    against schema definitions and migration contracts.
 *  - Defaults to read-only DRY-RUN mode (`autoIndex: false, autoCreate: false`).
 *  - Requires `--apply --confirm-db=<dbName>` before creating any collection or index.
 *  - Uses strictly additive `collection.createIndex(...)` (NEVER calls `syncIndexes()` or `dropIndex()`).
 *  - Fails safely if incompatible existing indexes are detected.
 *
 * Usage (from `backend/`):
 *   npx tsx src/scripts/initIndexes.ts --env-file=.env.staging
 *   npx tsx src/scripts/initIndexes.ts --env-file=.env.staging --apply --confirm-db=mentorlink_staging
 */
import mongoose from 'mongoose'
import type { CreateIndexesOptions } from 'mongodb'
import {
  EXPECTED_DECLARED_INDEX_COUNT,
  EXPECTED_MODEL_COUNT,
  registerAllModels,
} from '../models/registerAllModels'
import { auditDatabaseIndexes } from './checkIndexes'
import { loadScriptDatabaseEnv } from '../utils/scriptEnv'
import { verifyMigrationTarget } from '../utils/migrationGuard'
import {
  canonicalJson,
  evaluateDeclaredIndex,
  safeListCollectionIndexes,
  serializeOrderedKey,
  verifySchemaMigrationCompatibility,
  type ExistingMongoIndex,
} from '../utils/indexHelpers'

registerAllModels()

export interface InitIndexesSummary {
  mode: 'dry-run' | 'apply'
  registeredModels: number
  totalDeclaredIndexes: number
  missingCollections: number
  existingMatchedCount: number
  plannedCreationsCount: number
  createdIndexesCount: number
  conflicts: string[]
  schemaCompatibilityIssues: string[]
}

function buildAdditiveCreateOptions(declaredOpts: Record<string, unknown>): CreateIndexesOptions {
  const out: CreateIndexesOptions = {}
  if (typeof declaredOpts['name'] === 'string') out.name = declaredOpts['name']
  if (typeof declaredOpts['unique'] === 'boolean') out.unique = declaredOpts['unique']
  if (typeof declaredOpts['sparse'] === 'boolean') out.sparse = declaredOpts['sparse']
  if (typeof declaredOpts['expireAfterSeconds'] === 'number') {
    out.expireAfterSeconds = declaredOpts['expireAfterSeconds']
  }
  if (declaredOpts['partialFilterExpression'] && typeof declaredOpts['partialFilterExpression'] === 'object') {
    out.partialFilterExpression = declaredOpts['partialFilterExpression'] as Record<string, unknown>
  }
  if (declaredOpts['weights'] && typeof declaredOpts['weights'] === 'object') {
    out.weights = declaredOpts['weights'] as Record<string, number>
  }
  if (typeof declaredOpts['default_language'] === 'string') {
    out.default_language = declaredOpts['default_language']
  }
  if (declaredOpts['collation'] && typeof declaredOpts['collation'] === 'object') {
    out.collation = declaredOpts['collation'] as CreateIndexesOptions['collation']
  }
  return out
}

function detectCrossIndexConflict(
  collection: string,
  spec: Record<string, unknown>,
  opts: Record<string, unknown>,
  existingIndexes: ExistingMongoIndex[],
  declaredPairsForModel: Array<[Record<string, unknown>, Record<string, unknown>]>
): string | null {
  const orderedSpecKey = serializeOrderedKey(spec)
  const expectedName = typeof opts['name'] === 'string' ? opts['name'] : undefined

  if (expectedName) {
    const sameName = existingIndexes.find((idx) => idx.name === expectedName)
    if (sameName) {
      return `Index name conflict on ${collection}.${expectedName}`
    }
  }

  const sameKeyExisting = existingIndexes.filter(
    (idx) => serializeOrderedKey(idx.key ?? {}) === orderedSpecKey
  )
  for (const existing of sameKeyExisting) {
    // Allow declared multi-index siblings (e.g. Mentorship non-partial query index + active partial unique)
    const isAnotherDeclaredMatch = declaredPairsForModel.some(([otherSpec, otherOpts]) => {
      if (serializeOrderedKey(otherSpec) !== orderedSpecKey) return false
      if (otherSpec === spec && otherOpts === opts) return false
      const res = evaluateDeclaredIndex(otherSpec, otherOpts ?? {}, [existing])
      return res.status === 'matched'
    })
    if (isAnotherDeclaredMatch) continue

    if (
      Boolean(existing.unique) !== Boolean(opts['unique']) ||
      canonicalJson(existing.partialFilterExpression) !==
        canonicalJson(opts['partialFilterExpression']) ||
      Boolean(existing.sparse) !== Boolean(opts['sparse']) ||
      (existing.expireAfterSeconds ?? undefined) !== (opts['expireAfterSeconds'] ?? undefined)
    ) {
      return `Incompatible existing index '${existing.name ?? 'unnamed'}' on ${collection} (${JSON.stringify(spec)})`
    }
  }

  return null
}

export async function runInitIndexes(options: { apply?: boolean } = {}): Promise<InitIndexesSummary> {
  const apply = Boolean(options.apply)
  const db = mongoose.connection.db
  if (!db) throw new Error('Database not connected')

  const modelNames = registerAllModels()
  if (modelNames.length !== EXPECTED_MODEL_COUNT) {
    throw new Error(
      `Expected ${EXPECTED_MODEL_COUNT} registered Mongoose models, found ${modelNames.length}`
    )
  }

  const schemaCompatibilityIssues = verifySchemaMigrationCompatibility()
  if (schemaCompatibilityIssues.length > 0) {
    throw new Error(
      `Schema/migration index compatibility check failed:\n - ${schemaCompatibilityIssues.join('\n - ')}`
    )
  }

  let totalDeclaredIndexes = 0
  let missingCollections = 0
  let existingMatchedCount = 0
  const plannedCreations: Array<{
    collection: string
    spec: Record<string, unknown>
    createOpts: CreateIndexesOptions
  }> = []
  const conflicts: string[] = []

  for (const modelName of modelNames) {
    const model = mongoose.model(modelName)
    const colName = model.collection.collectionName
    const declaredPairs = model.schema.indexes() as Array<
      [Record<string, unknown>, Record<string, unknown>]
    >
    totalDeclaredIndexes += declaredPairs.length

    const { collectionExists, indexes: existingIndexes } = await safeListCollectionIndexes(
      db,
      colName
    )
    if (!collectionExists) {
      missingCollections++
    }

    for (const [spec, rawOpts] of declaredPairs) {
      const opts = rawOpts ?? {}
      const evaluation = evaluateDeclaredIndex(spec, opts, existingIndexes, declaredPairs)
      if (evaluation.status === 'matched') {
        existingMatchedCount++
        continue
      }

      if (evaluation.status === 'mismatch') {
        conflicts.push(...evaluation.issues.map((issue) => `${colName}: ${issue}`))
        continue
      }

      const crossConflict = detectCrossIndexConflict(
        colName,
        spec,
        opts,
        existingIndexes,
        declaredPairs
      )
      if (crossConflict) {
        conflicts.push(crossConflict)
        continue
      }

      plannedCreations.push({
        collection: colName,
        spec,
        createOpts: buildAdditiveCreateOptions(opts),
      })
    }
  }

  if (totalDeclaredIndexes !== EXPECTED_DECLARED_INDEX_COUNT) {
    throw new Error(
      `Expected ${EXPECTED_DECLARED_INDEX_COUNT} declared schema indexes across ${EXPECTED_MODEL_COUNT} models, found ${totalDeclaredIndexes}`
    )
  }

  if (conflicts.length > 0) {
    throw new Error(
      `Aborting index initialization due to ${conflicts.length} incompatible existing index definition(s):\n - ${conflicts.join('\n - ')}`
    )
  }

  if (!apply) {
    return {
      mode: 'dry-run',
      registeredModels: modelNames.length,
      totalDeclaredIndexes,
      missingCollections,
      existingMatchedCount,
      plannedCreationsCount: plannedCreations.length,
      createdIndexesCount: 0,
      conflicts: [],
      schemaCompatibilityIssues: [],
    }
  }

  let createdIndexesCount = 0
  for (const item of plannedCreations) {
    await db.collection(item.collection).createIndex(item.spec as never, item.createOpts)
    createdIndexesCount++
  }

  // Verify post-apply consistency
  const postAudit = await auditDatabaseIndexes()
  const postMissing = postAudit.reduce((acc, r) => acc + r.missingKeys.length, 0)
  const postMismatch = postAudit.reduce((acc, r) => acc + r.mismatchedOptions.length, 0)
  if (postMissing > 0 || postMismatch > 0) {
    throw new Error(
      `Post-initialization verification failed: ${postMissing} missing index(es), ${postMismatch} option mismatch(es)`
    )
  }

  return {
    mode: 'apply',
    registeredModels: modelNames.length,
    totalDeclaredIndexes,
    missingCollections,
    existingMatchedCount,
    plannedCreationsCount: plannedCreations.length,
    createdIndexesCount,
    conflicts: [],
    schemaCompatibilityIssues: [],
  }
}

async function main() {
  const args = process.argv.slice(2)
  const { mongoUri, redactedUri, uriDatabaseName, envFileUsed } = loadScriptDatabaseEnv({ args })
  await mongoose.connect(mongoUri, { autoIndex: false, autoCreate: false })
  try {
    const { apply, connectedDb } = verifyMigrationTarget(process.argv, 'MONGO_URI')
    if (connectedDb !== uriDatabaseName) {
      throw new Error(
        `Connected database '${connectedDb}' does not match URI target '${uriDatabaseName}'`
      )
    }
    console.log(
      `[InitIndexes] Starting in ${apply ? 'APPLY' : 'DRY-RUN'} mode against DB '${connectedDb}' (${redactedUri})${envFileUsed ? ` via ${envFileUsed}` : ''}...`
    )
    const summary = await runInitIndexes({ apply })
    console.log('[InitIndexes] Summary:', JSON.stringify(summary, null, 2))
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[InitIndexes] Failed:', (err as Error).message)
    process.exit(1)
  })
}
