import { Types, type ClientSession } from 'mongoose'
import AuditLog, { type AuditAction, type AuditTargetType } from '../models/AuditLog'
import { AppError } from '../utils/AppError'

const SENSITIVE_KEY_PATTERN = /password|token|secret|authorization|cookie|jwt|apikey|privatekey/i

/**
 * Recursively strips any accidental credential/secret/token keys before persistence.
 */
export function sanitizeAuditMetadata(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || value === undefined) return value
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeAuditMetadata(item, depth + 1))
  }
  if (value instanceof Date) return value.toISOString()
  if (value instanceof Types.ObjectId) return value.toString()
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) continue
      clean[key] = sanitizeAuditMetadata(val, depth + 1)
    }
    return clean
  }
  if (typeof value === 'string' && value.length > 500) {
    return `${value.slice(0, 497)}...`
  }
  return value
}

export interface RecordAuditInput {
  actorId?: string | null
  actorRole: string
  action: AuditAction
  targetType: AuditTargetType
  targetId: string
  correlationId?: string
  metadata?: Record<string, unknown>
}

export async function recordAuditLog(
  input: RecordAuditInput,
  session?: ClientSession | null
) {
  const actorObjectId =
    input.actorId && Types.ObjectId.isValid(input.actorId)
      ? new Types.ObjectId(input.actorId)
      : null

  const cleanMeta = input.metadata
    ? (sanitizeAuditMetadata(input.metadata) as Record<string, unknown>)
    : undefined

  const docs = await AuditLog.create(
    [
      {
        actorId: actorObjectId,
        actorRole: input.actorRole,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        correlationId: input.correlationId,
        metadata: cleanMeta,
      },
    ],
    session ? { session } : undefined
  )
  return docs[0]!
}

export async function getAuditLogs(options: {
  action?: string
  actorId?: string
  targetType?: string
  page?: number
  pageSize?: number
}) {
  const filter: Record<string, unknown> = {}
  if (options.action && typeof options.action === 'string') {
    filter['action'] = options.action.trim()
  }
  if (options.targetType && typeof options.targetType === 'string') {
    filter['targetType'] = options.targetType.trim()
  }
  if (options.actorId) {
    if (!Types.ObjectId.isValid(options.actorId)) {
      throw new AppError(400, 'Invalid actorId filter')
    }
    filter['actorId'] = new Types.ObjectId(options.actorId)
  }

  const safePage = Math.max(1, Number.isFinite(options.page) ? Number(options.page) : 1)
  const safePageSize = Math.min(
    Math.max(1, Number.isFinite(options.pageSize) ? Number(options.pageSize) : 25),
    100
  )
  const skip = (safePage - 1) * safePageSize

  const [logs, total] = await Promise.all([
    AuditLog.find(filter)
      .populate('actorId', 'name email role')
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(safePageSize)
      .lean(),
    AuditLog.countDocuments(filter),
  ])

  return {
    logs,
    total,
    page: safePage,
    pageSize: safePageSize,
    totalPages: Math.max(1, Math.ceil(total / safePageSize)),
  }
}
