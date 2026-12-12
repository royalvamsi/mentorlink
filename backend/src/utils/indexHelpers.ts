import mongoose from 'mongoose'
import type { Db, Document, IndexDescription } from 'mongodb'

export interface ExistingMongoIndex extends Omit<IndexDescription, 'key'> {
  name?: string
  key: Record<string, unknown>
  unique?: boolean
  sparse?: boolean
  expireAfterSeconds?: number
  partialFilterExpression?: Record<string, unknown>
  weights?: Record<string, unknown>
  default_language?: string
}

export interface MigrationIndexContract {
  model: string
  collection: string
  spec: Record<string, unknown>
  name?: string
  unique?: boolean
  partialFilterExpression?: Record<string, unknown>
  migration: '002' | '003'
}

export const MIGRATION_INDEX_CONTRACTS: MigrationIndexContract[] = [
  {
    migration: '002',
    model: 'Booking',
    collection: 'bookings',
    spec: { availabilityId: 1 },
    name: 'availabilityId_active_unique',
    unique: true,
    partialFilterExpression: {
      status: { $in: ['PENDING', 'CONFIRMED', 'COMPLETED', 'NO_SHOW'] },
    },
  },
  {
    migration: '003',
    model: 'Message',
    collection: 'messages',
    spec: { conversationId: 1, senderId: 1, clientMessageId: 1 },
    name: 'conversation_sender_client_msg_unique',
    unique: true,
    partialFilterExpression: { clientMessageId: { $exists: true, $type: 'string' } },
  },
  {
    migration: '003',
    model: 'Conversation',
    collection: 'conversations',
    spec: { participantKey: 1 },
    name: 'participantKey_unique',
    unique: true,
    partialFilterExpression: { participantKey: { $exists: true, $type: 'string' } },
  },
  {
    migration: '003',
    model: 'Mentorship',
    collection: 'mentorships',
    spec: { menteeId: 1, mentorId: 1 },
    name: 'mentee_mentor_active_unique',
    unique: true,
    partialFilterExpression: { status: 'ACTIVE' },
  },
  {
    migration: '003',
    model: 'Mentorship',
    collection: 'mentorships',
    spec: { requestId: 1 },
    unique: true,
  },
  {
    migration: '003',
    model: 'MentorshipRequest',
    collection: 'mentorshiprequests',
    spec: { menteeId: 1, mentorId: 1 },
    name: 'mentee_mentor_pending_unique',
    unique: true,
    partialFilterExpression: { status: 'PENDING' },
  },
  {
    migration: '003',
    model: 'Notification',
    collection: 'notifications',
    spec: { userId: 1, dedupeKey: 1 },
    name: 'notification_user_dedupe_unique',
    unique: true,
    partialFilterExpression: { dedupeKey: { $exists: true, $type: 'string' } },
  },
  {
    migration: '003',
    model: 'NotificationOutbox',
    collection: 'notificationoutboxes',
    spec: { recipientId: 1, dedupeKey: 1 },
    name: 'outbox_recipient_dedupe_unique',
    unique: true,
    partialFilterExpression: { dedupeKey: { $exists: true, $type: 'string' } },
  },
  { migration: '003', model: 'Profile', collection: 'profiles', spec: { skills: 1 } },
  { migration: '003', model: 'Profile', collection: 'profiles', spec: { department: 1 } },
  { migration: '003', model: 'Profile', collection: 'profiles', spec: { academicInterests: 1 } },
  { migration: '003', model: 'AuditLog', collection: 'auditlogs', spec: { createdAt: -1 } },
  { migration: '003', model: 'AuditLog', collection: 'auditlogs', spec: { action: 1, createdAt: -1 } },
  {
    migration: '003',
    model: 'UserBlock',
    collection: 'userblocks',
    spec: { blockerId: 1, blockedId: 1 },
    name: 'blocker_blocked_unique',
    unique: true,
  },
  {
    migration: '003',
    model: 'UserBlock',
    collection: 'userblocks',
    spec: { blockedId: 1, blockerId: 1 },
  },
  {
    migration: '003',
    model: 'DeletionRequest',
    collection: 'deletionrequests',
    spec: { userId: 1, status: 1 },
    name: 'deletion_user_pending_unique',
    unique: true,
    partialFilterExpression: { status: 'PENDING' },
  },
  { migration: '003', model: 'SharedFile', collection: 'sharedfiles', spec: { scanStatus: 1 } },
]

/**
 * Serializes an index key specification preserving exact field order.
 */
export function serializeOrderedKey(keySpec: Record<string, unknown>): string {
  return JSON.stringify(Object.entries(keySpec))
}

/**
 * Canonical JSON serialization sorting nested object keys while keeping array order intact.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export function isMongoNamespaceNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: number; codeName?: string; message?: string }
  return (
    e.code === 26 ||
    e.codeName === 'NamespaceNotFound' ||
    (typeof e.message === 'string' && e.message.includes('ns does not exist'))
  )
}

/**
 * Lists indexes for a collection without creating missing collections.
 */
export async function safeListCollectionIndexes(
  db: Db,
  collectionName: string
): Promise<{ collectionExists: boolean; indexes: ExistingMongoIndex[] }> {
  try {
    const indexes = (await db.collection<Document>(collectionName).indexes()) as ExistingMongoIndex[]
    return { collectionExists: true, indexes }
  } catch (err) {
    if (isMongoNamespaceNotFoundError(err)) {
      return { collectionExists: false, indexes: [] }
    }
    throw err
  }
}

function getOptionMismatches(
  declaredSpec: Record<string, unknown>,
  declaredOpts: Record<string, unknown>,
  candidate: ExistingMongoIndex,
  isText: boolean
): string[] {
  const issues: string[] = []
  const label = JSON.stringify(declaredSpec)

  if (!isText && serializeOrderedKey(candidate.key ?? {}) !== serializeOrderedKey(declaredSpec)) {
    issues.push(`${label} key order mismatch (found ${JSON.stringify(candidate.key)})`)
  }

  const expectedName = typeof declaredOpts['name'] === 'string' ? declaredOpts['name'] : undefined
  if (expectedName && candidate.name !== expectedName) {
    issues.push(`${label} expected name '${expectedName}', found '${candidate.name ?? 'unnamed'}'`)
  }

  if (Boolean(declaredOpts['unique']) !== Boolean(candidate.unique)) {
    issues.push(
      `${label} expected unique:${Boolean(declaredOpts['unique'])}, found unique:${Boolean(candidate.unique)}`
    )
  }

  const expectedPartial = declaredOpts['partialFilterExpression']
  if (
    expectedPartial !== undefined &&
    canonicalJson(candidate.partialFilterExpression) !== canonicalJson(expectedPartial)
  ) {
    issues.push(`${label} partialFilterExpression mismatch`)
  } else if (expectedPartial === undefined && candidate.partialFilterExpression !== undefined) {
    issues.push(`${label} unexpected partialFilterExpression present`)
  }

  if (Boolean(declaredOpts['sparse']) !== Boolean(candidate.sparse)) {
    issues.push(
      `${label} expected sparse:${Boolean(declaredOpts['sparse'])}, found sparse:${Boolean(candidate.sparse)}`
    )
  }

  const expectedTtl =
    typeof declaredOpts['expireAfterSeconds'] === 'number'
      ? declaredOpts['expireAfterSeconds']
      : undefined
  const actualTtl =
    typeof candidate.expireAfterSeconds === 'number' ? candidate.expireAfterSeconds : undefined
  if (expectedTtl !== actualTtl) {
    issues.push(`${label} expected expireAfterSeconds:${expectedTtl}, found:${actualTtl}`)
  }

  if (isText) {
    const expectedTextFields = Object.entries(declaredSpec)
      .filter(([, val]) => val === 'text')
      .map(([field]) => field)
      .sort()
    const actualWeightFields = candidate.weights ? Object.keys(candidate.weights).sort() : []
    if (canonicalJson(expectedTextFields) !== canonicalJson(actualWeightFields)) {
      issues.push(
        `${label} text fields mismatch (expected [${expectedTextFields.join(',')}], found [${actualWeightFields.join(',')}])`
      )
    }

    if (
      declaredOpts['weights'] &&
      canonicalJson(declaredOpts['weights']) !== canonicalJson(candidate.weights)
    ) {
      issues.push(`${label} text weights mismatch`)
    }

    if (
      typeof declaredOpts['default_language'] === 'string' &&
      declaredOpts['default_language'] !== candidate.default_language
    ) {
      issues.push(
        `${label} expected default_language '${declaredOpts['default_language']}', found '${candidate.default_language}'`
      )
    }
  }

  return issues
}

export interface SchemaIndexCheckResult {
  status: 'matched' | 'missing' | 'mismatch'
  issues: string[]
  matchedIndexName?: string
}

function isClaimedBySiblingDeclaredIndex(
  candidate: ExistingMongoIndex,
  currentSpec: Record<string, unknown>,
  currentOpts: Record<string, unknown>,
  allDeclaredPairs?: Array<[Record<string, unknown>, Record<string, unknown>]>
): boolean {
  if (!allDeclaredPairs || allDeclaredPairs.length <= 1) return false
  return allDeclaredPairs.some(([otherSpec, rawOtherOpts]) => {
    const otherOpts = rawOtherOpts ?? {}
    if (otherSpec === currentSpec && rawOtherOpts === currentOpts) return false
    const otherIsText = Object.values(otherSpec).some((v) => v === 'text')
    if (!otherIsText && serializeOrderedKey(candidate.key ?? {}) !== serializeOrderedKey(otherSpec)) {
      return false
    }
    return getOptionMismatches(otherSpec, otherOpts, candidate, otherIsText).length === 0
  })
}

/**
 * Matches a single declared Mongoose schema index `[spec, opts]` against existing collection indexes,
 * properly disambiguating multiple indexes with identical key specs (such as Mentorship's compound
 * query index + partial unique active index).
 */
export function evaluateDeclaredIndex(
  declaredSpec: Record<string, unknown>,
  declaredOpts: Record<string, unknown>,
  existingIndexes: ExistingMongoIndex[],
  allDeclaredPairs?: Array<[Record<string, unknown>, Record<string, unknown>]>
): SchemaIndexCheckResult {
  const isText = Object.values(declaredSpec).some((v) => v === 'text')
  const expectedName = typeof declaredOpts['name'] === 'string' ? declaredOpts['name'] : undefined

  // 1. If explicit name is declared, check name match first
  if (expectedName) {
    const namedCandidate = existingIndexes.find((idx) => idx.name === expectedName)
    if (namedCandidate) {
      const issues = getOptionMismatches(declaredSpec, declaredOpts, namedCandidate, isText)
      return issues.length === 0
        ? { status: 'matched', issues: [], matchedIndexName: namedCandidate.name }
        : { status: 'mismatch', issues }
    }
  }

  // 2. Find candidates matching key shape (text or ordered key), excluding indexes owned by siblings
  const rawCandidates = isText
    ? existingIndexes.filter((idx) => idx.key?.['_fts'] === 'text')
    : existingIndexes.filter(
        (idx) => serializeOrderedKey(idx.key ?? {}) === serializeOrderedKey(declaredSpec)
      )

  const candidates = rawCandidates.filter(
    (c) => !isClaimedBySiblingDeclaredIndex(c, declaredSpec, declaredOpts, allDeclaredPairs)
  )

  if (candidates.length === 0) {
    return { status: 'missing', issues: [] }
  }

  // 3. Look for a candidate with zero option mismatches
  for (const candidate of candidates) {
    const issues = getOptionMismatches(declaredSpec, declaredOpts, candidate, isText)
    if (issues.length === 0) {
      return { status: 'matched', issues: [], matchedIndexName: candidate.name }
    }
  }

  // 4. If named index was declared and no index had that name or matched options
  const firstIssues = getOptionMismatches(declaredSpec, declaredOpts, candidates[0]!, isText)
  if (expectedName) {
    const onlyNameDiffers = candidates.some((c) => {
      const withoutNameIssues = getOptionMismatches(
        declaredSpec,
        { ...declaredOpts, name: undefined },
        c,
        isText
      )
      return withoutNameIssues.length === 0
    })
    if (onlyNameDiffers) {
      return { status: 'mismatch', issues: firstIssues }
    }
    return { status: 'missing', issues: [] }
  }

  return { status: 'mismatch', issues: firstIssues }
}

/**
 * Verifies that every migration-defined index contract matches the registered Mongoose schemas
 * (ordered keys, explicit names, uniqueness, and partialFilterExpressions).
 */
export function verifySchemaMigrationCompatibility(): string[] {
  const issues: string[] = []
  for (const contract of MIGRATION_INDEX_CONTRACTS) {
    if (!mongoose.modelNames().includes(contract.model)) {
      issues.push(`Model '${contract.model}' for migration ${contract.migration} is not registered`)
      continue
    }
    const model = mongoose.model(contract.model)
    if (model.collection.collectionName !== contract.collection) {
      issues.push(
        `Model '${contract.model}' collection '${model.collection.collectionName}' does not match migration ${contract.migration} target '${contract.collection}'`
      )
      continue
    }
    const declaredPairs = model.schema.indexes() as Array<
      [Record<string, unknown>, Record<string, unknown>]
    >
    const match = declaredPairs.find(([spec, opts]) => {
      if (serializeOrderedKey(spec) !== serializeOrderedKey(contract.spec)) return false
      if (contract.name && opts['name'] !== contract.name) return false
      if (Boolean(contract.unique) !== Boolean(opts['unique'])) return false
      if (
        canonicalJson(contract.partialFilterExpression) !==
        canonicalJson(opts['partialFilterExpression'])
      ) {
        return false
      }
      return true
    })
    if (!match) {
      issues.push(
        `Migration ${contract.migration} contract ${contract.collection} ${JSON.stringify(contract.spec)} (name=${contract.name ?? 'auto'}) does not match ${contract.model} schema`
      )
    }
  }
  return issues
}
