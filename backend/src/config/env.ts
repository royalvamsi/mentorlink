/**
 * Environment variable loader & validator.
 *
 * Reads variables from process.env (after loading .env) and exposes them
 * as a strongly-typed config object. Enforces strict production secret,
 * origin, transaction-topology, email, and object-storage configuration checks.
 */
import 'dotenv/config'

const INSECURE_JWT_SECRETS = new Set([
  'replace_with_a_strong_random_secret',
  'test_jwt_secret_key_for_automated_testing_purposes_only',
  'secret',
  'jwt_secret',
  'changeme',
  'mentorlink_secret',
  'default_secret',
])

const MIN_PRODUCTION_JWT_SECRET_LENGTH = 32

export interface EnvConfig {
  readonly NODE_ENV: string
  readonly PORT: number
  readonly MONGO_URI: string
  readonly JWT_SECRET: string
  readonly JWT_EXPIRES_IN: string
  readonly CLIENT_ORIGIN: string
  readonly COOKIE_ONLY_AUTH: boolean
  readonly TRUST_PROXY: boolean | number
  readonly ENABLE_API_DOCS: boolean
  readonly SMTP_HOST?: string
  readonly SMTP_PORT: number
  readonly SMTP_SECURE: boolean
  readonly SMTP_USER?: string
  readonly SMTP_PASS?: string
  readonly EMAIL_FROM: string
  readonly RESEND_API_KEY?: string
  readonly STORAGE_BUCKET?: string
  readonly STORAGE_REGION: string
  readonly STORAGE_ENDPOINT?: string
  readonly STORAGE_FORCE_PATH_STYLE: boolean
  readonly AWS_ACCESS_KEY_ID?: string
  readonly AWS_SECRET_ACCESS_KEY?: string
}

function requireEnv(raw: NodeJS.ProcessEnv, key: string, testFallback?: string): string {
  const value = raw[key]?.trim()
  if (!value) {
    if (raw['NODE_ENV'] === 'test' && testFallback) {
      return testFallback
    }
    throw new Error(`Missing required environment variable: ${key}`)
  }
  return value
}

function optionalEnv(raw: NodeJS.ProcessEnv, key: string, defaultValue: string): string {
  const value = raw[key]
  return value !== undefined && value.trim() !== '' ? value.trim() : defaultValue
}

function optionalNullableEnv(raw: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = raw[key]?.trim()
  return value ? value : undefined
}

function parsePort(rawPort: string, label = 'PORT'): number {
  const parsed = Number.parseInt(rawPort, 10)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid ${label} environment variable: ${rawPort}`)
  }
  return parsed
}

function parseTrustProxy(rawValue: string | undefined, nodeEnv: string): boolean | number {
  if (rawValue === undefined || rawValue.trim() === '') {
    return nodeEnv === 'production' ? 1 : false
  }
  const normalized = rawValue.trim().toLowerCase()
  if (normalized === 'true') return true
  if (normalized === 'false') return false
  const hops = Number.parseInt(normalized, 10)
  if (Number.isInteger(hops) && hops >= 0) {
    return hops === 0 ? false : hops
  }
  throw new Error(`Invalid TRUST_PROXY value: ${rawValue}`)
}

function parseBooleanFlag(rawValue: string | undefined, defaultValue: boolean): boolean {
  if (rawValue === undefined || rawValue.trim() === '') return defaultValue
  const normalized = rawValue.trim().toLowerCase()
  if (normalized === 'true' || normalized === '1') return true
  if (normalized === 'false' || normalized === '0') return false
  throw new Error(`Invalid boolean environment variable value: ${rawValue}`)
}

/**
 * Parses and validates environment variables. Exported for startup and unit testing.
 */
export function loadEnv(raw: NodeJS.ProcessEnv = process.env): EnvConfig {
  const nodeEnv = optionalEnv(raw, 'NODE_ENV', 'development')
  const port = parsePort(optionalEnv(raw, 'PORT', '5000'), 'PORT')
  const mongoUri = requireEnv(raw, 'MONGO_URI', 'mongodb://127.0.0.1:27017/mentorlink_test')
  const jwtSecret = requireEnv(
    raw,
    'JWT_SECRET',
    'test_jwt_secret_key_for_automated_testing_purposes_only'
  )
  const jwtExpiresIn = optionalEnv(raw, 'JWT_EXPIRES_IN', '7d')
  const clientOrigin = optionalEnv(raw, 'CLIENT_ORIGIN', 'http://localhost:5173')
  const cookieOnlyAuth = parseBooleanFlag(
    raw['COOKIE_ONLY_AUTH'],
    nodeEnv === 'production'
  )
  const trustProxy = parseTrustProxy(raw['TRUST_PROXY'], nodeEnv)
  const enableApiDocs = parseBooleanFlag(raw['ENABLE_API_DOCS'], nodeEnv !== 'production')

  const smtpHost = optionalNullableEnv(raw, 'SMTP_HOST')
  const smtpPort = parsePort(optionalEnv(raw, 'SMTP_PORT', '587'), 'SMTP_PORT')
  const smtpSecure = parseBooleanFlag(raw['SMTP_SECURE'], smtpPort === 465)
  const smtpUser = optionalNullableEnv(raw, 'SMTP_USER')
  const smtpPass = optionalNullableEnv(raw, 'SMTP_PASS')
  const emailFrom = optionalEnv(raw, 'EMAIL_FROM', 'MentorLink <noreply@mentorlink.edu>')
  const resendApiKey = optionalNullableEnv(raw, 'RESEND_API_KEY')

  const storageBucket =
    optionalNullableEnv(raw, 'STORAGE_BUCKET') ?? optionalNullableEnv(raw, 'AWS_S3_BUCKET')
  const storageRegion =
    optionalNullableEnv(raw, 'STORAGE_REGION') ?? optionalEnv(raw, 'AWS_REGION', 'us-east-1')
  const storageEndpoint = optionalNullableEnv(raw, 'STORAGE_ENDPOINT')
  const storageForcePathStyle = parseBooleanFlag(
    raw['STORAGE_FORCE_PATH_STYLE'],
    Boolean(storageEndpoint)
  )
  const awsAccessKeyId = optionalNullableEnv(raw, 'AWS_ACCESS_KEY_ID')
  const awsSecretAccessKey = optionalNullableEnv(raw, 'AWS_SECRET_ACCESS_KEY')

  if (storageEndpoint) {
    let parsedEndpoint: URL
    try {
      parsedEndpoint = new URL(storageEndpoint)
    } catch {
      throw new Error(`Invalid STORAGE_ENDPOINT URL: ${storageEndpoint}`)
    }
    if (parsedEndpoint.protocol !== 'http:' && parsedEndpoint.protocol !== 'https:') {
      throw new Error('STORAGE_ENDPOINT must use http:// or https:// protocol')
    }
  }

  if (!/^mongodb(\+srv)?:\/\/.+/.test(mongoUri)) {
    throw new Error('Invalid MONGO_URI format: must start with mongodb:// or mongodb+srv://')
  }

  if (nodeEnv === 'production') {
    if (!cookieOnlyAuth) {
      throw new Error(
        'Production requires COOKIE_ONLY_AUTH=true (HttpOnly cookie-only sessions without localStorage JWT leakage)'
      )
    }
    if (
      jwtSecret.length < MIN_PRODUCTION_JWT_SECRET_LENGTH ||
      INSECURE_JWT_SECRETS.has(jwtSecret.toLowerCase())
    ) {
      throw new Error(
        `Weak JWT_SECRET for production: must be at least ${MIN_PRODUCTION_JWT_SECRET_LENGTH} characters and not a placeholder value`
      )
    }

    const origins = clientOrigin
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean)
    if (origins.length === 0) {
      throw new Error('CLIENT_ORIGIN must contain at least one explicit origin in production')
    }
    for (const origin of origins) {
      if (origin === '*') {
        throw new Error('Wildcard CLIENT_ORIGIN (*) is not allowed in production')
      }
      let parsedOrigin: URL
      try {
        parsedOrigin = new URL(origin)
      } catch {
        throw new Error(`Invalid CLIENT_ORIGIN URL in production: ${origin}`)
      }
      if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
        throw new Error(`CLIENT_ORIGIN must use http: or https: protocol in production: ${origin}`)
      }
    }
  }

  return {
    NODE_ENV: nodeEnv,
    PORT: port,
    MONGO_URI: mongoUri,
    JWT_SECRET: jwtSecret,
    JWT_EXPIRES_IN: jwtExpiresIn,
    CLIENT_ORIGIN: clientOrigin,
    COOKIE_ONLY_AUTH: cookieOnlyAuth,
    TRUST_PROXY: trustProxy,
    ENABLE_API_DOCS: enableApiDocs,
    SMTP_HOST: smtpHost,
    SMTP_PORT: smtpPort,
    SMTP_SECURE: smtpSecure,
    SMTP_USER: smtpUser,
    SMTP_PASS: smtpPass,
    EMAIL_FROM: emailFrom,
    RESEND_API_KEY: resendApiKey,
    STORAGE_BUCKET: storageBucket,
    STORAGE_REGION: storageRegion,
    STORAGE_ENDPOINT: storageEndpoint,
    STORAGE_FORCE_PATH_STYLE: storageForcePathStyle,
    AWS_ACCESS_KEY_ID: awsAccessKeyId,
    AWS_SECRET_ACCESS_KEY: awsSecretAccessKey,
  }
}

/**
 * Validates that real email and object-storage integrations are configured before
 * starting a production server instance (never silently simulate delivery/storage).
 */
export function validateProductionIntegrations(config: EnvConfig = env): void {
  if (config.NODE_ENV !== 'production') return

  const hasEmailProvider = Boolean(config.RESEND_API_KEY || config.SMTP_HOST)
  if (!hasEmailProvider) {
    throw new Error(
      'Production requires real email configuration: set SMTP_HOST (and credentials) or RESEND_API_KEY'
    )
  }

  const hasStorageProvider = Boolean(
    config.STORAGE_BUCKET && config.AWS_ACCESS_KEY_ID && config.AWS_SECRET_ACCESS_KEY
  )
  if (!hasStorageProvider) {
    throw new Error(
      'Production requires S3-compatible object storage: set STORAGE_BUCKET, AWS_ACCESS_KEY_ID, and AWS_SECRET_ACCESS_KEY'
    )
  }
}

export const env: EnvConfig = loadEnv()

export function isCookieOnlyAuth(config: EnvConfig = env): boolean {
  const runtimeOverride = process.env['COOKIE_ONLY_AUTH']?.trim().toLowerCase()
  if (config.NODE_ENV === 'production' || process.env['NODE_ENV'] === 'production') {
    return true
  }
  if (runtimeOverride === 'true' || runtimeOverride === '1') return true
  if (runtimeOverride === 'false' || runtimeOverride === '0') return false
  return config.COOKIE_ONLY_AUTH
}
