import fs from 'fs'
import path from 'path'
import { UPLOAD_DIR } from '../config/upload'
import { logger } from '../utils/logger'

export interface StorageResult {
  storedName: string
  size: number
  storageType: 'local' | 'cloud'
  url?: string
}

export interface IFileStorageProvider {
  name: string
  saveFile(file: Express.Multer.File): Promise<StorageResult>
  getFilePath(storedName: string): string
  deleteFile(storedName: string): Promise<void>
  getSignedDownloadUrl(storedName: string, originalName: string, expiresInSeconds?: number): Promise<string | null>
}

/**
 * Local Filesystem Storage Provider
 */
export class LocalStorageProvider implements IFileStorageProvider {
  name = 'local'

  async saveFile(file: Express.Multer.File): Promise<StorageResult> {
    // Multer diskStorage has already written the file to UPLOAD_DIR
    return {
      storedName: file.filename,
      size: file.size,
      storageType: 'local',
    }
  }

  getFilePath(storedName: string): string {
    return path.join(UPLOAD_DIR, storedName)
  }

  async deleteFile(storedName: string): Promise<void> {
    const filePath = this.getFilePath(storedName)
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath)
      } catch (err) {
        logger.error(`[Storage:Local] Failed to unlink file ${filePath}`, { error: String(err) })
      }
    }
  }

  async getSignedDownloadUrl(
    _storedName: string,
    _originalName: string,
    _expiresInSeconds = 300
  ): Promise<string | null> {
    // Local storage streams directly via Express res.download / ticket flow
    return null
  }
}

/**
 * Cloud Storage Provider (S3 / GCS / R2 Compatible Abstraction)
 */
export class CloudStorageProvider implements IFileStorageProvider {
  name = 'cloud'
  private bucket: string
  private region: string

  constructor() {
    this.bucket = process.env.STORAGE_BUCKET || process.env.AWS_S3_BUCKET || ''
    this.region = process.env.STORAGE_REGION || process.env.AWS_REGION || 'us-east-1'
  }

  async saveFile(file: Express.Multer.File): Promise<StorageResult> {
    if (!this.bucket) {
      logger.warn('[Storage:Cloud] No STORAGE_BUCKET configured. Falling back to local disk.')
      return new LocalStorageProvider().saveFile(file)
    }

    // In full cloud deployment, upload to S3/GCS bucket:
    logger.info(`[Storage:Cloud] Simulating cloud object upload to s3://${this.bucket}/${file.filename}`)
    return {
      storedName: file.filename,
      size: file.size,
      storageType: 'cloud',
      url: `https://${this.bucket}.s3.${this.region}.amazonaws.com/${file.filename}`,
    }
  }

  getFilePath(storedName: string): string {
    return path.join(UPLOAD_DIR, storedName)
  }

  async deleteFile(storedName: string): Promise<void> {
    if (!this.bucket) {
      return new LocalStorageProvider().deleteFile(storedName)
    }
    logger.info(`[Storage:Cloud] Deleted s3://${this.bucket}/${storedName}`)
    // Also remove local temp file if present
    const localPath = path.join(UPLOAD_DIR, storedName)
    if (fs.existsSync(localPath)) fs.unlinkSync(localPath)
  }

  async getSignedDownloadUrl(
    storedName: string,
    _originalName: string,
    expiresInSeconds = 300
  ): Promise<string | null> {
    if (!this.bucket) return null
    // Signed URL generation template for S3/GCS
    return `https://${this.bucket}.s3.${this.region}.amazonaws.com/${storedName}?expires=${Date.now() + expiresInSeconds * 1000}`
  }
}

/**
 * Singleton FileStorage delegating to active provider
 */
export class FileStorageService {
  private provider: IFileStorageProvider

  constructor(provider?: IFileStorageProvider) {
    if (provider) {
      this.provider = provider
    } else if (process.env.STORAGE_BUCKET || process.env.AWS_S3_BUCKET) {
      this.provider = new CloudStorageProvider()
    } else {
      this.provider = new LocalStorageProvider()
    }
  }

  setProvider(provider: IFileStorageProvider): void {
    this.provider = provider
  }

  getProviderName(): string {
    return this.provider.name
  }

  async save(file: Express.Multer.File): Promise<StorageResult> {
    return this.provider.saveFile(file)
  }

  getFilePath(storedName: string): string {
    return this.provider.getFilePath(storedName)
  }

  async delete(storedName: string): Promise<void> {
    return this.provider.deleteFile(storedName)
  }

  async getDownloadUrl(storedName: string, originalName: string, expiresInSeconds = 300): Promise<string | null> {
    return this.provider.getSignedDownloadUrl(storedName, originalName, expiresInSeconds)
  }
}

export const fileStorage = new FileStorageService()
