import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import type { Readable } from 'stream'
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { UPLOAD_DIR } from '../config/upload'
import { logger } from '../utils/logger'
import { AppError } from '../utils/AppError'
import { recordIntegrationFailure } from '../utils/telemetry'

export interface StorageResult {
  storedName: string
  size: number
  storageType: 'local' | 'cloud'
  url?: string
}

export interface IFileStorageProvider {
  name: string
  saveFile(file: Express.Multer.File, keyPrefix?: string): Promise<StorageResult>
  getFilePath(storedName: string): string
  getDownloadStream(storedName: string): Promise<Readable | null>
  deleteFile(storedName: string): Promise<void>
  getSignedDownloadUrl(
    storedName: string,
    originalName: string,
    expiresInSeconds?: number
  ): Promise<string | null>
}

export function sanitizeContentDispositionFilename(rawName: string): string {
  const base = path.basename(rawName || 'download')
  return base.replace(/["\\\r\n;]/g, '_').slice(0, 180) || 'download'
}

function assertSafeObjectKey(storedName: string): string {
  const normalized = storedName.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!normalized || normalized.includes('..') || path.isAbsolute(normalized)) {
    throw new AppError(400, 'Invalid storage key')
  }
  return normalized
}

/**
 * Local Filesystem Storage Provider (for development & automated test environments only).
 * In production, ephemeral container disks lose files across deploys/restarts.
 */
export class LocalStorageProvider implements IFileStorageProvider {
  name = 'local'

  async saveFile(file: Express.Multer.File): Promise<StorageResult> {
    if (process.env['NODE_ENV'] === 'production') {
      throw new AppError(
        503,
        'Local filesystem storage is disabled in production; configure S3-compatible STORAGE_BUCKET'
      )
    }
    return {
      storedName: path.basename(file.filename || file.path),
      size: file.size,
      storageType: 'local',
    }
  }

  getFilePath(storedName: string): string {
    const uploadRoot = path.resolve(UPLOAD_DIR)
    const safeStoredName = path.basename(storedName)
    const resolved = path.resolve(uploadRoot, safeStoredName)
    if (!resolved.startsWith(uploadRoot + path.sep)) {
      throw new AppError(400, 'Invalid storage file path')
    }
    return resolved
  }

  async getDownloadStream(storedName: string): Promise<Readable | null> {
    const filePath = this.getFilePath(storedName)
    if (!fs.existsSync(filePath)) return null
    return fs.createReadStream(filePath)
  }

  async deleteFile(storedName: string): Promise<void> {
    const filePath = this.getFilePath(storedName)
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath)
      } catch (err) {
        logger.error('[Storage:Local] Failed to unlink file', { error: err })
      }
    }
  }

  async getSignedDownloadUrl(
    _storedName: string,
    _originalName: string,
    _expiresInSeconds = 300
  ): Promise<string | null> {
    return null
  }
}

export interface S3StorageConfig {
  bucket: string
  region: string
  endpoint?: string
  forcePathStyle?: boolean
  accessKeyId: string
  secretAccessKey: string
}

/**
 * Genuine S3-Compatible Persistent Object Storage Adapter (AWS S3, Cloudflare R2, MinIO).
 *
 * Security & Operational Limitations:
 *  - Objects are uploaded PRIVATE (no public ACL).
 *  - Signed download URLs cannot be individually revoked once issued; keep TTL short (<= 300s)
 *    or stream via `/api/files/:id/download` when immediate post-ticket revocation is required.
 *  - Malware scanning: files undergo MIME/extension & 10 MB checks pre-upload; production should
 *    wire GuardDuty/ClamAV asynchronous scanning prior to user exposure.
 */
export class S3StorageProvider implements IFileStorageProvider {
  name = 's3'
  private client: S3Client | null = null
  private bucket = ''

  constructor(overrideConfig?: S3StorageConfig) {
    const bucket =
      overrideConfig?.bucket ??
      process.env['STORAGE_BUCKET']?.trim() ??
      process.env['AWS_S3_BUCKET']?.trim() ??
      ''
    const region =
      overrideConfig?.region ??
      process.env['STORAGE_REGION']?.trim() ??
      process.env['AWS_REGION']?.trim() ??
      'us-east-1'
    const endpoint = overrideConfig?.endpoint ?? process.env['STORAGE_ENDPOINT']?.trim()
    const accessKeyId =
      overrideConfig?.accessKeyId ?? process.env['AWS_ACCESS_KEY_ID']?.trim() ?? ''
    const secretAccessKey =
      overrideConfig?.secretAccessKey ?? process.env['AWS_SECRET_ACCESS_KEY']?.trim() ?? ''
    const forcePathStyle =
      overrideConfig?.forcePathStyle ??
      (process.env['STORAGE_FORCE_PATH_STYLE']
        ? process.env['STORAGE_FORCE_PATH_STYLE'].toLowerCase() === 'true'
        : Boolean(endpoint))

    if (bucket && accessKeyId && secretAccessKey) {
      this.bucket = bucket
      this.client = new S3Client({
        region,
        ...(endpoint ? { endpoint } : {}),
        forcePathStyle,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        credentials: {
          accessKeyId,
          secretAccessKey,
        },
        maxAttempts: 3,
      })
    }
  }

  private assertConfigured(): S3Client {
    if (!this.client || !this.bucket) {
      throw new AppError(
        503,
        'S3-compatible object storage is not configured (STORAGE_BUCKET and credentials required)'
      )
    }
    return this.client
  }

  async saveFile(file: Express.Multer.File, keyPrefix = 'mentorlink'): Promise<StorageResult> {
    const client = this.assertConfigured()
    const ext = path.extname(file.originalname || file.filename || '').toLowerCase()
    const safePrefix = keyPrefix.replace(/[^a-zA-Z0-9_-]/g, '') || 'files'
    const objectKey = `${safePrefix}/${randomUUID()}${ext}`

    const bodyStream = file.buffer
      ? file.buffer
      : fs.createReadStream(path.resolve(file.path))

    try {
      await client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
          Body: bodyStream,
          ContentLength: file.size,
          ContentType: file.mimetype || 'application/octet-stream',
          ContentDisposition: `attachment; filename="${sanitizeContentDispositionFilename(file.originalname)}"`,
        })
      )
    } catch (err) {
      recordIntegrationFailure('storage')
      logger.error('[Storage:S3] Upload failed', {
        bucket: this.bucket,
        key: objectKey,
        error: err,
      })
      throw new AppError(502, 'Failed to persist uploaded file to object storage')
    } finally {
      // Remove temporary local multer file after S3 transfer attempt
      if (file.path && fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path)
        } catch {
          // Best-effort temp cleanup
        }
      }
    }

    return {
      storedName: objectKey,
      size: file.size,
      storageType: 'cloud',
    }
  }

  getFilePath(storedName: string): string {
    return assertSafeObjectKey(storedName)
  }

  async getDownloadStream(storedName: string): Promise<Readable | null> {
    const client = this.assertConfigured()
    const key = assertSafeObjectKey(storedName)
    try {
      const response = await client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        })
      )
      if (!response.Body) return null
      return response.Body as Readable
    } catch (err: unknown) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } }
      if (e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) {
        return null
      }
      logger.error('[Storage:S3] Download failed', { bucket: this.bucket, key, error: err })
      throw new AppError(502, 'Failed to read file from object storage')
    }
  }

  async deleteFile(storedName: string): Promise<void> {
    const client = this.assertConfigured()
    const key = assertSafeObjectKey(storedName)
    try {
      await client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        })
      )
    } catch (err) {
      logger.error('[Storage:S3] Delete failed', { bucket: this.bucket, key, error: err })
      throw new AppError(502, 'Failed to delete file from object storage')
    }
  }

  async exists(storedName: string): Promise<boolean> {
    const client = this.assertConfigured()
    const key = assertSafeObjectKey(storedName)
    try {
      await client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))
      return true
    } catch {
      return false
    }
  }

  async getSignedDownloadUrl(
    storedName: string,
    originalName: string,
    expiresInSeconds = 180
  ): Promise<string | null> {
    const client = this.assertConfigured()
    const key = assertSafeObjectKey(storedName)
    const boundedTtl = Math.min(Math.max(30, expiresInSeconds), 600)
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentDisposition: `attachment; filename="${sanitizeContentDispositionFilename(originalName)}"`,
    })
    return getSignedUrl(client, command, { expiresIn: boundedTtl })
  }
}

function createDefaultStorageProvider(): IFileStorageProvider {
  const hasBucket = Boolean(process.env['STORAGE_BUCKET']?.trim() || process.env['AWS_S3_BUCKET']?.trim())
  const hasCreds = Boolean(
    process.env['AWS_ACCESS_KEY_ID']?.trim() && process.env['AWS_SECRET_ACCESS_KEY']?.trim()
  )
  if (hasBucket && hasCreds) {
    return new S3StorageProvider()
  }
  if (process.env['NODE_ENV'] === 'production') {
    return new S3StorageProvider() // Throws explicit 503 if unconfigured; never simulates success
  }
  return new LocalStorageProvider()
}

/**
 * Singleton FileStorage delegating to active provider
 */
export class FileStorageService {
  private provider: IFileStorageProvider

  constructor(provider?: IFileStorageProvider) {
    this.provider = provider ?? createDefaultStorageProvider()
  }

  setProvider(provider: IFileStorageProvider): void {
    this.provider = provider
  }

  getProviderName(): string {
    return this.provider.name
  }

  async save(file: Express.Multer.File, keyPrefix?: string): Promise<StorageResult> {
    return this.provider.saveFile(file, keyPrefix)
  }

  getFilePath(storedName: string): string {
    return this.provider.getFilePath(storedName)
  }

  async getDownloadStream(storedName: string): Promise<Readable | null> {
    return this.provider.getDownloadStream(storedName)
  }

  async delete(storedName: string): Promise<void> {
    return this.provider.deleteFile(storedName)
  }

  async getDownloadUrl(
    storedName: string,
    originalName: string,
    expiresInSeconds = 180
  ): Promise<string | null> {
    return this.provider.getSignedDownloadUrl(storedName, originalName, expiresInSeconds)
  }
}

export const fileStorage = new FileStorageService()
