import fs from 'node:fs'
import path from 'node:path'
import dotenv from 'dotenv'
import { redactMongoUri } from './migrationGuard'

export interface ScriptDatabaseEnvResult {
  mongoUri: string
  redactedUri: string
  uriDatabaseName: string
  envFileUsed: string | null
  explicitEnvFile: boolean
}

/**
 * Extracts `--env-file=<path>` or `--env-file <path>` from CLI arguments.
 * Throws if `--env-file` is passed with an empty path.
 */
export function parseEnvFileArg(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (!arg) continue
    if (arg === '--env-file') {
      const next = args[i + 1]?.trim()
      if (!next || next.startsWith('--')) {
        throw new Error('[ScriptEnv] Missing file path after --env-file')
      }
      return next
    }
    if (arg.startsWith('--env-file=')) {
      const val = arg.slice('--env-file='.length).trim()
      if (!val) {
        throw new Error('[ScriptEnv] Missing file path in --env-file=<path>')
      }
      return val
    }
  }
  return undefined
}

/**
 * Validates a MongoDB connection URI without ever returning or embedding raw credentials in errors.
 */
function validateMongoUri(rawUri: string | undefined, sourceLabel: string): {
  mongoUri: string
  uriDatabaseName: string
} {
  const mongoUri = rawUri?.trim() ?? ''
  if (!mongoUri) {
    throw new Error(`[ScriptEnv] Missing required MONGO_URI in ${sourceLabel}`)
  }
  if (!/^mongodb(\+srv)?:\/\/.+/.test(mongoUri)) {
    throw new Error(
      `[ScriptEnv] Invalid MONGO_URI format in ${sourceLabel}: must start with mongodb:// or mongodb+srv://`
    )
  }

  let parsed: URL
  try {
    parsed = new URL(mongoUri)
  } catch {
    throw new Error(`[ScriptEnv] Malformed MONGO_URI in ${sourceLabel}`)
  }

  const uriDatabaseName = parsed.pathname.replace(/^\//, '').trim()
  if (!uriDatabaseName) {
    throw new Error(
      `[ScriptEnv] MONGO_URI in ${sourceLabel} must specify an explicit target database name in the URI path`
    )
  }

  return { mongoUri, uriDatabaseName }
}

/**
 * Safely resolves `MONGO_URI` for database-only CLI scripts without requiring full
 * application secrets (such as `JWT_SECRET`) and without letting inherited environment
 * variables override an explicitly selected `--env-file`.
 */
export function loadScriptDatabaseEnv(options: {
  args?: string[]
  env?: NodeJS.ProcessEnv
  cwd?: string
} = {}): ScriptDatabaseEnvResult {
  const args = options.args ?? process.argv.slice(2)
  const runtimeEnv = options.env ?? process.env
  const cwd = options.cwd ?? process.cwd()

  const envFileArg = parseEnvFileArg(args)
  if (envFileArg !== undefined) {
    const resolvedPath = path.resolve(cwd, envFileArg)
    if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
      throw new Error(`[ScriptEnv] Specified --env-file does not exist: ${resolvedPath}`)
    }
    const rawContent = fs.readFileSync(resolvedPath, 'utf8')
    const parsed = dotenv.parse(rawContent)
    const { mongoUri, uriDatabaseName } = validateMongoUri(
      parsed['MONGO_URI'],
      `env file '${resolvedPath}'`
    )
    return {
      mongoUri,
      redactedUri: redactMongoUri(mongoUri),
      uriDatabaseName,
      envFileUsed: resolvedPath,
      explicitEnvFile: true,
    }
  }

  // Fallback when `--env-file` is omitted: honor explicit runtime MONGO_URI (e.g. CI/Render shell),
  // otherwise read local `.env` in cwd without falling back to unrelated secrets.
  const inheritedUri = runtimeEnv['MONGO_URI']?.trim()
  if (inheritedUri) {
    const { mongoUri, uriDatabaseName } = validateMongoUri(inheritedUri, 'process.env.MONGO_URI')
    return {
      mongoUri,
      redactedUri: redactMongoUri(mongoUri),
      uriDatabaseName,
      envFileUsed: null,
      explicitEnvFile: false,
    }
  }

  const defaultEnvPath = path.resolve(cwd, '.env')
  if (!fs.existsSync(defaultEnvPath) || !fs.statSync(defaultEnvPath).isFile()) {
    throw new Error(
      `[ScriptEnv] Missing MONGO_URI: pass --env-file=<path>, set MONGO_URI, or provide ${defaultEnvPath}`
    )
  }

  const rawContent = fs.readFileSync(defaultEnvPath, 'utf8')
  const parsed = dotenv.parse(rawContent)
  const { mongoUri, uriDatabaseName } = validateMongoUri(
    parsed['MONGO_URI'],
    `default env file '${defaultEnvPath}'`
  )
  return {
    mongoUri,
    redactedUri: redactMongoUri(mongoUri),
    uriDatabaseName,
    envFileUsed: defaultEnvPath,
    explicitEnvFile: false,
  }
}
