/**
 * Environment variable loader & validator.
 *
 * Reads variables from process.env (after loading .env) and exposes them
 * as a strongly-typed config object. Enforces strict production secret and
 * origin validation at startup.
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
  readonly TRUST_PROXY: boolean | number
  readonly ENABLE_API_DOCS: boolean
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

function parsePort(rawPort: string): number {
  const parsed = Number.parseInt(rawPort, 10)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid PORT environment variable: ${rawPort}`)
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
  const port = parsePort(optionalEnv(raw, 'PORT', '5000'))
  const mongoUri = requireEnv(raw, 'MONGO_URI', 'mongodb://127.0.0.1:27017/mentorlink_test')
  const jwtSecret = requireEnv(raw, 'JWT_SECRET', 'test_jwt_secret_key_for_automated_testing_purposes_only')
  const jwtExpiresIn = optionalEnv(raw, 'JWT_EXPIRES_IN', '7d')
  const clientOrigin = optionalEnv(raw, 'CLIENT_ORIGIN', 'http://localhost:5173')
  const trustProxy = parseTrustProxy(raw['TRUST_PROXY'], nodeEnv)
  const enableApiDocs = parseBooleanFlag(raw['ENABLE_API_DOCS'], nodeEnv !== 'production')

  if (!/^mongodb(\+srv)?:\/\/.+/.test(mongoUri)) {
    throw new Error('Invalid MONGO_URI format: must start with mongodb:// or mongodb+srv://')
  }

  if (nodeEnv === 'production') {
    if (
      jwtSecret.length < MIN_PRODUCTION_JWT_SECRET_LENGTH ||
      INSECURE_JWT_SECRETS.has(jwtSecret.toLowerCase())
    ) {
      throw new Error(
        `Weak JWT_SECRET for production: must be at least ${MIN_PRODUCTION_JWT_SECRET_LENGTH} characters and not a placeholder value`
      )
    }

    const origins = clientOrigin.split(',').map((o) => o.trim()).filter(Boolean)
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
        throw new Error(`Invalid CLIENT_ORIGIN protocol in production: ${origin}`)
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
    TRUST_PROXY: trustProxy,
    ENABLE_API_DOCS: enableApiDocs,
  } as const
}

export const env: EnvConfig = loadEnv()
